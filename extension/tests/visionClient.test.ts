import { afterEach, describe, expect, it, vi } from 'vitest';
import { VisionClient } from '../src/services/visionClient';
import type { DetectionResult } from '../src/shared/types';
import type { VisionWorkerRequest, VisionWorkerResponse } from '../src/shared/messages';

const RESULT: DetectionResult = {
  image: { width: 100, height: 100 },
  boards: [],
  elapsedMs: 5,
  model: 'test',
};

class FakeWorker {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  readonly requests: VisionWorkerRequest[] = [];
  readonly transfers: Array<Transferable[] | undefined> = [];
  terminated = false;

  postMessage(message: VisionWorkerRequest, transfer?: Transferable[]): void {
    this.requests.push(message);
    this.transfers.push(transfer);
  }

  emit(message: VisionWorkerResponse): void {
    this.onmessage?.({ data: message } as MessageEvent);
  }

  fail(message: string): void {
    this.onerror?.({ message } as ErrorEvent);
  }

  terminate(): void {
    this.terminated = true;
  }
}

function setup() {
  const workers: FakeWorker[] = [];
  const client = new VisionClient(() => {
    const worker = new FakeWorker();
    workers.push(worker);
    return worker as unknown as Worker;
  });
  return { client, workers };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('VisionClient', () => {
  it('creates the worker lazily and sends the image buffer with the DETECT message', async () => {
    const { client, workers } = setup();
    expect(workers).toHaveLength(0);
    const pending = client.detect('data:image/png;base64,AAECAw==');
    await vi.waitFor(() => expect(workers).toHaveLength(1));
    const worker = workers[0]!;
    await vi.waitFor(() => expect(worker.requests).toHaveLength(1));
    const request = worker.requests[0]!;
    expect(request.type).toBe('DETECT');
    expect(request.id).toMatch(/^vision-/);
    expect(request.mime).toBe('image/png');
    expect(request.buffer.byteLength).toBe(4);
    expect(worker.transfers[0]).toEqual([request.buffer]);
    worker.emit({ type: 'RESULT', id: request.id, result: RESULT });
    await expect(pending).resolves.toEqual(RESULT);
  });

  it('reuses the worker for later detections', async () => {
    const { client, workers } = setup();
    const first = client.detect('data:image/png;base64,AAAA');
    await vi.waitFor(() => expect(workers).toHaveLength(1));
    const worker = workers[0]!;
    await vi.waitFor(() => expect(worker.requests).toHaveLength(1));
    worker.emit({ type: 'RESULT', id: worker.requests[0]!.id, result: RESULT });
    await first;

    const second = client.detect('data:image/jpeg;base64,AAAA');
    await vi.waitFor(() => expect(worker.requests).toHaveLength(2));
    expect(worker.requests[1]!.mime).toBe('image/jpeg');
    worker.emit({ type: 'RESULT', id: worker.requests[1]!.id, result: RESULT });
    await second;
    expect(workers).toHaveLength(1);
  });

  it('forwards progress messages until the result arrives', async () => {
    const { client, workers } = setup();
    const seen: Array<[number, string]> = [];
    const pending = client.detect('data:image/png;base64,AAAA', (percent, label) => seen.push([percent, label]));
    await vi.waitFor(() => expect(workers).toHaveLength(1));
    const worker = workers[0]!;
    await vi.waitFor(() => expect(worker.requests).toHaveLength(1));
    const id = worker.requests[0]!.id;
    worker.emit({ type: 'PROGRESS', id, percent: 10, label: 'Loading model' });
    worker.emit({ type: 'PROGRESS', id, percent: 60, label: 'Classifying squares' });
    worker.emit({ type: 'RESULT', id, result: RESULT });
    await pending;
    expect(seen).toEqual([
      [10, 'Loading model'],
      [60, 'Classifying squares'],
    ]);
  });

  it('rejects with the worker error message for this detection only', async () => {
    const { client, workers } = setup();
    const first = client.detect('data:image/png;base64,AAAA');
    const second = client.detect('data:image/png;base64,AAAA');
    await vi.waitFor(() => expect(workers).toHaveLength(1));
    const worker = workers[0]!;
    await vi.waitFor(() => expect(worker.requests).toHaveLength(2));
    const [requestA, requestB] = worker.requests;
    worker.emit({ type: 'ERROR', id: requestA!.id, message: 'Model failed.' });
    await expect(first).rejects.toThrow('Model failed.');
    worker.emit({ type: 'RESULT', id: requestB!.id, result: RESULT });
    await expect(second).resolves.toEqual(RESULT);
  });

  it('ignores messages for unknown detection ids', async () => {
    const { client, workers } = setup();
    const pending = client.detect('data:image/png;base64,AAAA');
    await vi.waitFor(() => expect(workers).toHaveLength(1));
    const worker = workers[0]!;
    await vi.waitFor(() => expect(worker.requests).toHaveLength(1));
    worker.emit({ type: 'RESULT', id: 'unknown', result: RESULT });
    worker.emit({ type: 'RESULT', id: worker.requests[0]!.id, result: RESULT });
    await expect(pending).resolves.toEqual(RESULT);
  });

  it('times out a detection and drops it from the pending set', async () => {
    const { client, workers } = setup();
    const pending = client.detect('data:image/png;base64,AAAA', undefined, 5);
    // Attach the rejection handler before the short timer can fire.
    const rejection = expect(pending).rejects.toThrow(/timed out/);
    await vi.waitFor(() => expect(workers).toHaveLength(1));
    await rejection;
    // A late result for the timed-out id is ignored without throwing.
    expect(() => workers[0]!.emit({ type: 'RESULT', id: 'vision-x', result: RESULT })).not.toThrow();
  });

  it('rejects everything and restarts when the worker crashes', async () => {
    const { client, workers } = setup();
    const pending = client.detect('data:image/png;base64,AAAA');
    await vi.waitFor(() => expect(workers).toHaveLength(1));
    workers[0]!.fail('worker exploded');
    await expect(pending).rejects.toThrow('worker exploded');
    expect(workers[0]!.terminated).toBe(true);
    const again = client.detect('data:image/png;base64,AAAA');
    await vi.waitFor(() => expect(workers).toHaveLength(2));
    const worker = workers[1]!;
    await vi.waitFor(() => expect(worker.requests).toHaveLength(1));
    worker.emit({ type: 'RESULT', id: worker.requests[0]!.id, result: RESULT });
    await expect(again).resolves.toEqual(RESULT);
  });

  it('dispose terminates the worker and cancels pending work', async () => {
    const { client, workers } = setup();
    const pending = client.detect('data:image/png;base64,AAAA');
    await vi.waitFor(() => expect(workers).toHaveLength(1));
    client.dispose();
    await expect(pending).rejects.toThrow(/cancelled/i);
    expect(workers[0]!.terminated).toBe(true);
  });
});
