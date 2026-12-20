import { afterEach, expect, it, vi } from 'vitest';
import { evaluateModel, terrainState } from '../../android/web/src/model';

vi.mock('../../android/web/src/native', () => ({ download: vi.fn() }));

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
it('frees a stalled worker, restores its terrain, and accepts a fresh result', async () => {
  vi.useFakeTimers();
  const calls: string[] = [];
  let workers = 0;
  class WorkerStub {
    index = ++workers;
    onmessage!: (ev: unknown) => void;
    terminate() { calls.push('terminated'); }
    postMessage({id,action}: {id:number;action:string}) {
      calls.push(action);
      if (action === 'prepare' || this.index > 1)
        void Promise.resolve().then(() => this.onmessage({data:{id,value:action==='prepare'?{evicted:[]}:{sqm:19}}}));
    }
  }
  vi.stubGlobal('Worker',WorkerStub);
  const location = {latitude:37,longitude:127};
  terrainState(location);
  await vi.advanceTimersByTimeAsync(0);
  const first = expect(evaluateModel({location})).rejects.toThrow('sky-timeout');
  await vi.advanceTimersByTimeAsync(45001);
  await first;
  expect(await evaluateModel({location})).toEqual({sqm:19});
  expect(calls).toEqual(['prepare','evaluate','terminated','prepare','evaluate']);
  expect(vi.getTimerCount()).toBe(0);
});
