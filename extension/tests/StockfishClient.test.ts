import { afterEach, describe, expect, it, vi } from 'vitest';
import { StockfishClient } from '../src/services/engine/StockfishClient';

const INITIAL_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

class FakeWorker {
  posted: string[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  terminated = false;

  constructor(readonly url: string) {}

  postMessage(command: string): void {
    this.posted.push(command);
    if (command === 'uci') queueMicrotask(() => this.emit('id name Stockfish 19\nuciok'));
    else if (command === 'isready') queueMicrotask(() => this.emit('readyok'));
  }

  emit(text: string): void {
    this.onmessage?.({ data: text } as MessageEvent);
  }

  fail(message: string): void {
    this.onerror?.({ message } as ErrorEvent);
  }

  terminate(): void {
    this.terminated = true;
  }
}

function setup(options: { startTimeoutMs?: number } = {}) {
  const workers: FakeWorker[] = [];
  const client = new StockfishClient({
    createWorker: (url) => {
      const worker = new FakeWorker(url);
      workers.push(worker);
      return worker as unknown as Worker;
    },
    ...options,
  });
  return { client, workers };
}

async function waitForGo(worker: FakeWorker): Promise<void> {
  await vi.waitFor(() => {
    expect(worker.posted.some((command) => command.startsWith('go'))).toBe(true);
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('StockfishClient', () => {
  it('creates the worker lazily, performs the UCI handshake and runs a search', async () => {
    const { client, workers } = setup();
    expect(workers).toHaveLength(0);
    expect(client.isReady).toBe(false);

    const pending = client.search({ fen: INITIAL_FEN, depth: 8, skill: 5, multiPv: 1 });
    await vi.waitFor(() => expect(workers).toHaveLength(1));
    const worker = workers[0]!;
    await waitForGo(worker);

    expect(worker.url).toBe('engine/stockfish-19-lite-single.js');
    expect(worker.posted.slice(0, 3)).toEqual(['uci', 'setoption name Hash value 16', 'setoption name Threads value 1']);
    expect(worker.posted).toContain('isready');
    expect(worker.posted).toContain('setoption name Skill Level value 5');
    expect(worker.posted).toContain('setoption name MultiPV value 1');
    expect(worker.posted).toContain(`position fen ${INITIAL_FEN}`);
    expect(worker.posted).toContain('go depth 8');
    expect(client.isReady).toBe(true);
    expect(client.isSearching).toBe(true);
    expect(client.name).toBe('Stockfish 19');

    const info: Array<{ depth: number; pv: string[] }> = [];
    // Re-run the search with a progress handler to observe info lines.
    worker.emit('info depth 6 multipv 1 score cp 25 nodes 1200 nps 40000 pv e2e4 e7e5');
    worker.emit('info depth 8 multipv 1 score cp 30 nodes 5000 nps 60000 time 80 pv e2e4 e7e5 g1f3');
    void info;
    worker.emit('bestmove e2e4 ponder e7e5');

    const result = await pending;
    expect(result.cancelled).toBe(false);
    expect(result.bestmove).toBe('e2e4');
    expect(result.ponder).toBe('e7e5');
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]!.depth).toBe(8);
    expect(result.lines[0]!.score).toEqual({ type: 'cp', value: 30 });
    expect(result.lines[0]!.pv).toEqual(['e2e4', 'e7e5', 'g1f3']);
    expect(client.isSearching).toBe(false);
  });

  it('streams info lines to the handler and keeps the deepest line per multipv', async () => {
    const { client, workers } = setup();
    const seen: string[][] = [];
    const pending = client.search(
      { fen: INITIAL_FEN, depth: 10 },
      {
        onInfo: (_line, all) => {
          seen.push(all.map((entry) => `#${entry.multipv}:${entry.depth}`));
        },
      },
    );
    await vi.waitFor(() => expect(workers).toHaveLength(1));
    const worker = workers[0]!;
    await waitForGo(worker);

    worker.emit('info depth 2 multipv 1 score cp 10 pv e2e4');
    worker.emit('info depth 2 multipv 2 score cp 5 pv d2d4');
    worker.emit('info depth 5 multipv 1 score cp 20 pv e2e4 e7e5');
    worker.emit('info depth 3 multipv 1 score cp 15 pv d2d4'); // shallower: must not replace depth 5
    worker.emit('bestmove e2e4');

    const result = await pending;
    expect(seen).toEqual([['#1:2'], ['#1:2', '#2:2'], ['#1:5', '#2:2'], ['#1:5', '#2:2']]);
    expect(result.lines.map((line) => `${line.multipv}:${line.depth}:${line.pv[0]}`)).toEqual(['1:5:e2e4', '2:2:d2d4']);
  });

  it('appends the move history to the position command and reuses options', async () => {
    const { client, workers } = setup();
    const first = client.search({ fen: INITIAL_FEN, moves: ['e2e4', 'e7e5'], depth: 6, skill: 3 });
    await vi.waitFor(() => expect(workers).toHaveLength(1));
    const worker = workers[0]!;
    await waitForGo(worker);
    expect(worker.posted).toContain(`position fen ${INITIAL_FEN} moves e2e4 e7e5`);
    worker.emit('bestmove g1f3');
    await first;

    const second = client.search({ fen: INITIAL_FEN, depth: 4, skill: 3 });
    await vi.waitFor(() => expect(worker.posted.filter((command) => command.startsWith('go ')).length).toBe(2));
    expect(worker.posted.filter((command) => command === 'setoption name Skill Level value 3')).toHaveLength(1);
    expect(worker.posted.filter((command) => command === `position fen ${INITIAL_FEN}`)).toHaveLength(1);
    expect(worker.posted).toContain('go depth 4');
    worker.emit('bestmove d2d4');
    await second;
    expect(workers).toHaveLength(1);
  });

  it('cancels an active search and resolves it with cancelled=true', async () => {
    const { client, workers } = setup();
    const pending = client.search({ fen: INITIAL_FEN, depth: 30 });
    await vi.waitFor(() => expect(workers).toHaveLength(1));
    const worker = workers[0]!;
    await waitForGo(worker);

    const cancelled = client.cancel();
    expect(worker.posted).toContain('stop');
    worker.emit('bestmove e2e4');
    await cancelled;
    const result = await pending;
    expect(result.cancelled).toBe(true);
    expect(result.bestmove).toBe('e2e4');
    expect(client.isSearching).toBe(false);
  });

  it('resolves immediately from cancel() when nothing is running', async () => {
    const { client } = setup();
    await expect(client.cancel()).resolves.toBeUndefined();
  });

  it('rejects the active search and restarts cleanly after a worker crash', async () => {
    const { client, workers } = setup();
    const first = client.search({ fen: INITIAL_FEN, depth: 12 });
    await vi.waitFor(() => expect(workers).toHaveLength(1));
    await waitForGo(workers[0]!);
    workers[0]!.fail('engine exploded');
    await expect(first).rejects.toThrow('engine exploded');
    expect(workers[0]!.terminated).toBe(true);
    expect(client.isSearching).toBe(false);
    expect(client.isReady).toBe(false);

    const second = client.search({ fen: INITIAL_FEN, depth: 5 });
    await vi.waitFor(() => expect(workers).toHaveLength(2));
    const worker = workers[1]!;
    await waitForGo(worker);
    expect(worker.posted[0]).toBe('uci');
    worker.emit('bestmove e2e4');
    await expect(second).resolves.toMatchObject({ bestmove: 'e2e4', cancelled: false });
  });

  it('cancels the previous search when a new one starts', async () => {
    const { client, workers } = setup();
    const first = client.search({ fen: INITIAL_FEN, depth: 30 });
    await vi.waitFor(() => expect(workers).toHaveLength(1));
    const worker = workers[0]!;
    await waitForGo(worker);

    const second = client.search({ fen: INITIAL_FEN, depth: 5 });
    await vi.waitFor(() => expect(worker.posted).toContain('stop'));
    worker.emit('bestmove e2e4');
    const firstResult = await first;
    expect(firstResult.cancelled).toBe(true);

    await vi.waitFor(() => expect(worker.posted.filter((command) => command.startsWith('go ')).length).toBe(2));
    worker.emit('bestmove d2d4');
    const secondResult = await second;
    expect(secondResult.cancelled).toBe(false);
    expect(secondResult.bestmove).toBe('d2d4');
  });

  it('sends ucinewgame only when the engine is running', async () => {
    const { client, workers } = setup();
    client.newGame();
    expect(workers).toHaveLength(0);
    const pending = client.search({ fen: INITIAL_FEN, depth: 3 });
    await vi.waitFor(() => expect(workers).toHaveLength(1));
    const worker = workers[0]!;
    await waitForGo(worker);
    client.newGame();
    expect(worker.posted).toContain('ucinewgame');
    worker.emit('bestmove e2e4');
    await pending;
  });

  it('disposes the worker, resolves the active search as cancelled and can be reset', async () => {
    const { client, workers } = setup();
    const pending = client.search({ fen: INITIAL_FEN, depth: 30 });
    await vi.waitFor(() => expect(workers).toHaveLength(1));
    await waitForGo(workers[0]!);

    client.dispose();
    expect(workers[0]!.terminated).toBe(true);
    const result = await pending;
    expect(result.cancelled).toBe(true);
    expect(result.bestmove).toBeNull();
    expect(client.isReady).toBe(false);

    client.reset();
    const again = client.search({ fen: INITIAL_FEN, depth: 4 });
    await vi.waitFor(() => expect(workers).toHaveLength(2));
    await waitForGo(workers[1]!);
    workers[1]!.emit('bestmove g1f3');
    await expect(again).resolves.toMatchObject({ bestmove: 'g1f3' });
  });

  it('rejects a search when the worker throws while posting', async () => {
    const { client, workers } = setup();
    const pending = client.search({ fen: INITIAL_FEN, depth: 5 });
    await vi.waitFor(() => expect(workers).toHaveLength(1));
    const worker = workers[0]!;
    // Simulate a worker that dies during the handshake.
    worker.postMessage = () => {
      throw new Error('channel closed');
    };
    worker.emit('uciok'); // triggers setoption/isready through the broken channel
    await expect(pending).rejects.toThrow('channel closed');
  });
});
