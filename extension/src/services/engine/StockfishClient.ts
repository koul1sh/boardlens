import {
  formatGoCommand,
  parseUciLine,
  type EngineEvent,
  type EngineLine,
} from './protocol';

export interface SearchRequest {
  fen: string;
  /** UCI moves played since the FEN, passed with `position fen ... moves ...`. */
  moves?: string[];
  depth?: number;
  movetime?: number;
  skill?: number;
  multiPv?: number;
}

export interface SearchHandlers {
  /** Called for every `info` line during this search. */
  onInfo?: (line: EngineLine, all: EngineLine[]) => void;
}

export interface SearchResult {
  bestmove: string | null;
  ponder: string | null;
  /** Final lines sorted by multipv (index 0 = best). */
  lines: EngineLine[];
  /** True when the search ended because cancel() was called. */
  cancelled: boolean;
}

interface ActiveSearch {
  request: SearchRequest;
  handlers: SearchHandlers;
  resolve: (result: SearchResult) => void;
  reject: (error: Error) => void;
  lines: Map<number, EngineLine>;
  cancelled: boolean;
}

export interface StockfishClientOptions {
  /** URL of the packaged engine worker. Defaults to the extension's copy. */
  workerUrl?: string;
  /** Factory override for tests. */
  createWorker?: (url: string) => Worker;
  /** How long to wait for the engine to finish booting. */
  startTimeoutMs?: number;
}

function defaultWorkerUrl(): string {
  if (typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
    return chrome.runtime.getURL('engine/stockfish-19-lite-single.js');
  }
  return 'engine/stockfish-19-lite-single.js';
}

function toText(data: unknown): string {
  if (typeof data === 'string') return data;
  if (data && typeof data === 'object' && 'data' in data) return String((data as { data: unknown }).data ?? '');
  return String(data ?? '');
}

function sortedLines(map: Map<number, EngineLine>): EngineLine[] {
  return [...map.entries()].sort((a, b) => a[0] - b[0]).map((entry) => entry[1]);
}

/**
 * Thin, typed UCI client over the Stockfish WASM worker. The worker is created
 * lazily on the first search so opening the workspace costs nothing and the
 * ~1.8 MB engine is only fetched when the user actually plays or analyses.
 */
export class StockfishClient {
  private worker: Worker | null = null;
  private readonly workerUrl: string;
  private readonly createWorker: (url: string) => Worker;
  private readonly startTimeoutMs: number;

  private state: 'idle' | 'booting' | 'ready' | 'closed' = 'idle';
  private bootPromise: Promise<void> | null = null;
  private readyWaiters: Array<{ resolve: () => void; reject: (error: Error) => void }> = [];
  private uciWaiters: Array<() => void> = [];
  private active: ActiveSearch | null = null;
  private queue: Array<() => void> = [];
  private appliedSkill: number | null = null;
  private appliedMultiPv: number | null = null;
  private engineName = '';
  /** Set by handleCrash() so a boot in progress can fail instead of hanging. */
  private crashError: Error | null = null;

  constructor(options: StockfishClientOptions = {}) {
    this.workerUrl = options.workerUrl ?? defaultWorkerUrl();
    this.createWorker = options.createWorker ?? ((url) => new Worker(url));
    this.startTimeoutMs = options.startTimeoutMs ?? 20_000;
  }

  get isReady(): boolean {
    return this.state === 'ready';
  }

  get isSearching(): boolean {
    return this.active !== null;
  }

  get name(): string {
    return this.engineName;
  }

  /** Start the worker and complete the UCI handshake. Idempotent. */
  async start(): Promise<void> {
    if (this.state === 'ready') return;
    if (this.bootPromise) return this.bootPromise;
    this.state = 'booting';
    this.bootPromise = this.boot().catch((error: unknown) => {
      this.teardown();
      this.state = 'idle';
      throw error instanceof Error ? error : new Error('The chess engine could not start.');
    });
    try {
      await this.bootPromise;
    } finally {
      this.bootPromise = null;
    }
  }

  private async boot(): Promise<void> {
    let worker: Worker;
    try {
      worker = this.createWorker(this.workerUrl);
    } catch (error) {
      throw new Error(
        `The chess engine worker could not be created${error instanceof Error ? `: ${error.message}` : '.'}`,
      );
    }
    this.worker = worker;
    this.crashError = null;
    worker.onmessage = (event: MessageEvent) => this.handleMessage(toText(event.data));
    worker.onerror = (event) => {
      const message =
        event && typeof event === 'object' && 'message' in event && event.message
          ? String(event.message)
          : 'The chess engine crashed.';
      this.handleCrash(message);
    };
    worker.onmessageerror = () => this.handleCrash('The chess engine sent an unreadable message.');

    const booted = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('The chess engine took too long to start.'));
      }, this.startTimeoutMs);
      this.uciWaiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });

    this.send('uci');
    await booted;
    this.throwIfCrashed();
    this.send('setoption name Hash value 16');
    this.send('setoption name Threads value 1');
    this.throwIfCrashed();
    await this.waitReady();
    this.throwIfCrashed();
    this.state = 'ready';
  }

  private waitReady(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      // Register first: if postMessage throws, handleCrash() can still reject.
      this.readyWaiters.push({ resolve, reject });
      this.send('isready');
    });
  }

  private throwIfCrashed(): void {
    const error = this.crashError;
    if (!error) return;
    this.crashError = null;
    throw error;
  }

  private send(command: string): void {
    const worker = this.worker;
    if (!worker) return;
    try {
      worker.postMessage(command);
    } catch (error) {
      this.handleCrash(error instanceof Error ? error.message : 'Could not talk to the chess engine.');
    }
  }

  private handleCrash(message: string): void {
    const error = new Error(message);
    this.crashError = error;
    const active = this.active;
    this.active = null;
    this.teardown();
    this.state = 'idle';
    for (const waiter of this.readyWaiters.splice(0)) waiter.reject(error);
    for (const waiter of this.uciWaiters.splice(0)) waiter();
    active?.reject(error);
    this.drainQueue();
  }

  private teardown(): void {
    const worker = this.worker;
    this.worker = null;
    if (worker) {
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      try {
        worker.terminate();
      } catch {
        // Already terminated.
      }
    }
    this.appliedSkill = null;
    this.appliedMultiPv = null;
  }

  private dispatch(event: EngineEvent, raw: string): void {
    switch (event.type) {
      case 'uciok': {
        for (const waiter of this.uciWaiters.splice(0)) waiter();
        break;
      }
      case 'ready': {
        for (const waiter of this.readyWaiters.splice(0)) waiter.resolve();
        break;
      }
      case 'id': {
        if (event.name === 'name') this.engineName = event.value;
        break;
      }
      case 'info': {
        const active = this.active;
        if (!active) break;
        const previous = active.lines.get(event.line.multipv);
        // A later depth always supersedes; equal depth keeps the newer line
        // unless the new one is an unfinished snapshot of a bound. Stockfish
        // emits completed lines at a depth after partial ones, so newer wins.
        if (!previous || event.line.depth >= previous.depth) {
          active.lines.set(event.line.multipv, { ...event.line, pv: [...event.line.pv] });
        }
        active.handlers.onInfo?.(event.line, sortedLines(active.lines));
        break;
      }
      case 'bestmove': {
        const active = this.active;
        if (!active) break;
        this.active = null;
        active.resolve({
          bestmove: event.bestmove,
          ponder: event.ponder,
          lines: sortedLines(active.lines),
          cancelled: active.cancelled,
        });
        this.drainQueue();
        break;
      }
      case 'string':
      case 'option':
      case 'other':
      default:
        void raw;
        break;
    }
  }

  private handleMessage(text: string): void {
    const lines = text.split(/\r?\n/);
    for (const line of lines) {
      const event = parseUciLine(line);
      if (event) this.dispatch(event, line);
    }
  }

  private drainQueue(): void {
    const next = this.queue.shift();
    if (next) next();
  }

  private configure(request: SearchRequest): void {
    const skill = Math.max(0, Math.min(20, Math.round(request.skill ?? 20)));
    if (this.appliedSkill !== skill) {
      this.send(`setoption name Skill Level value ${skill}`);
      this.appliedSkill = skill;
    }
    const multiPv = Math.max(1, Math.min(3, Math.round(request.multiPv ?? 1)));
    if (this.appliedMultiPv !== multiPv) {
      this.send(`setoption name MultiPV value ${multiPv}`);
      this.appliedMultiPv = multiPv;
    }
  }

  /** Ask the engine to forget the current game (keeps options). */
  newGame(): void {
    if (this.state !== 'ready' && this.state !== 'booting') return;
    this.send('ucinewgame');
  }

  /**
   * Run a search. If another search is active it is cancelled first. The
   * returned promise resolves with the engine's bestmove and final lines even
   * when cancelled, and rejects only on engine failure.
   */
  async search(request: SearchRequest, handlers: SearchHandlers = {}): Promise<SearchResult> {
    await this.start();
    if (this.active) await this.cancel();
    return this.enqueue(request, handlers);
  }

  private enqueue(request: SearchRequest, handlers: SearchHandlers): Promise<SearchResult> {
    return new Promise<SearchResult>((resolve, reject) => {
      const launch = () => {
        if (this.state !== 'ready' || !this.worker) {
          reject(new Error('The chess engine is not running.'));
          return;
        }
        const active: ActiveSearch = {
          request,
          handlers,
          resolve,
          reject,
          lines: new Map(),
          cancelled: false,
        };
        this.active = active;
        this.configure(request);
        const moves = request.moves && request.moves.length > 0 ? ` moves ${request.moves.join(' ')}` : '';
        this.send(`position fen ${request.fen}${moves}`);
        this.send(formatGoCommand({ depth: request.depth, movetime: request.movetime }));
      };
      if (this.active) this.queue.push(launch);
      else launch();
    });
  }

  /**
   * Stop the current search. Resolves once the engine has answered with a
   * bestmove (which the pending search receives with cancelled=true).
   */
  async cancel(): Promise<void> {
    const active = this.active;
    if (!active) return;
    active.cancelled = true;
    this.send('stop');
    // If the engine does not acknowledge stop (e.g. busy in a long native
    // call) fall back to terminating the worker so the UI never hangs.
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        if (this.active === active) this.handleCrash('The chess engine stopped responding and was restarted.');
        resolve();
      }, 2500);
      const check = () => {
        if (this.active !== active) {
          clearTimeout(timer);
          resolve();
        } else {
          setTimeout(check, 50);
        }
      };
      setTimeout(check, 50);
    });
  }

  /** Immediately terminate the engine worker. */
  dispose(): void {
    const active = this.active;
    this.active = null;
    this.teardown();
    this.state = 'closed';
    this.queue.length = 0;
    for (const waiter of this.readyWaiters.splice(0)) waiter.reject(new Error('The chess engine was shut down.'));
    for (const waiter of this.uciWaiters.splice(0)) waiter();
    if (active) {
      active.resolve({ bestmove: null, ponder: null, lines: sortedLines(active.lines), cancelled: true });
    }
  }

  /** Restart after dispose() so the client can be reused. */
  reset(): void {
    this.teardown();
    this.crashError = null;
    this.state = 'idle';
    this.bootPromise = null;
    this.queue.length = 0;
  }
}
