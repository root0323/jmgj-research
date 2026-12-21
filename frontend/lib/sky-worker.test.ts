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

it('does not charge terrain restore time to the sky ray or send a cancelled ray',async()=>{
  vi.resetModules(); vi.useFakeTimers();
  const model=await import('../../android/web/src/model');
  const calls:string[]=[];
  class SlowTerrain {
    onmessage!: (ev: unknown) => void;
    terminate(){ calls.push('terminated'); }
    postMessage({id,action}: {id:number;action:string}){
      calls.push(action);
      setTimeout(()=>this.onmessage({data:{id,value:action==='prepare'?{evicted:[]}:{sqm:18}}}),action==='prepare'?50000:5);
    }
  }
  vi.stubGlobal('Worker',SlowTerrain);
  const location={latitude:36,longitude:128};
  const controller=new AbortController();
  const aborted=expect(model.evaluateModel({location},controller.signal)).rejects.toThrow('changed');
  await vi.advanceTimersByTimeAsync(100);
  controller.abort(new Error('changed'));
  const current=model.evaluateModel({location});
  await vi.advanceTimersByTimeAsync(46000);
  expect(calls).toEqual(['prepare']);
  await vi.advanceTimersByTimeAsync(5000);
  await aborted;
  expect(await current).toEqual({sqm:18});
  expect(calls).toEqual(['prepare','evaluate']);
});
