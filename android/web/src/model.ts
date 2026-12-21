import { download } from './native';
import { validLocation } from '@/lib/meteoblue';

type State = { enabled: true; state: string; message: string; dem?: boolean; blackMarble?: boolean };
const states = new Map<string, State>();
const retries = new Map<string, number>();
let preparation: Promise<void> | null = null;
let worker: Worker | null = null;
let sequence = 0;
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
function failWorker(owner: Worker, error: Error) {
  if (owner !== worker) return;
  worker = null;
  owner.terminate();
  states.clear();
  for (const work of pending.values()) work.reject(error);
  pending.clear();
}
function modelWorker() {
  if (worker) return worker;
  const owner = worker = new Worker('/mobile-model/worker.js');
  worker.onmessage = async ({ data }) => {
    if (owner !== worker) return;
    if (data.download) {
      try { const path = await download(data.url, data.name, data.hash ?? '', data.bytes ?? 0); if (worker === owner) owner.postMessage({ downloadResult: data.id, path }); }
      catch (e) { if (worker === owner) owner.postMessage({ downloadResult: data.id, error: e instanceof Error ? e.message : '자료 다운로드 실패' }); }
      return;
    }
    if (data.progress) { const state = states.get(data.key); if (state) state.message = data.progress; return; }
    const work = pending.get(data.id); if (!work) return;
    pending.delete(data.id); if (data.error) work.reject(new Error(data.error)); else work.resolve(data.value);
  };
  worker.onerror = worker.onmessageerror = () => failWorker(owner, new Error('계산 준비에 실패했습니다. 다시 시도해 주세요.'));
  return worker;
}
function call(action: string, payload: unknown): Promise<unknown> {
  const id = ++sequence;
  return new Promise((resolve, reject) => {
    const owner = modelWorker();
    const timer = setTimeout(() => {
      if (pending.has(id)) failWorker(owner, new Error("sky-timeout"));
    }, action === "evaluate" ? 45000 : 180000);
    pending.set(id, {
      resolve(value) { clearTimeout(timer); resolve(value); },
      reject(error) { clearTimeout(timer); reject(error); },
    });
    try { owner.postMessage({id,action,payload}); }
    catch { failWorker(owner, new Error('계산 요청 실패')); }
  });
}
export function terrainState(location: unknown, retry = 0): State {
  if (!validLocation(location)) return { enabled: true, state: 'error', message: '관측 위치를 확인하세요.' };
  const key = `${location.latitude.toFixed(6)},${location.longitude.toFixed(6)}`;
  if (retries.get(key) !== retry && states.get(key)?.state === 'error') states.delete(key);
  retries.set(key, retry);
  const current = states.get(key); if (current) return current;
  if ([...states.values()].some(value => value.state === 'running')) return { enabled: true, state: 'waiting', message: '이전 장소의 자료를 저장한 뒤 준비합니다…' };
  const state: State = { enabled: true, state: 'running', message: '기기 내 계산·지역 자료 준비 중…' }; states.set(key, state);
  preparation = call('prepare', { ...location, key }).then(value => {
    for (const old of (value as { evicted?: string[] }).evicted ?? []) { states.delete(old); retries.delete(old); }
    states.set(key, { enabled: true, state: 'ready', message: '지형·야간광 자료 준비됨', dem: true, blackMarble: true });
  })
    .catch(e => { states.set(key, { enabled: true, state: 'error', message: e.message }); })
    .finally(() => { preparation = null; });
  return state;
}
// Keep only one active calculation. Superseded directions never enter the worker queue.
let evaluationTail = Promise.resolve();
export function evaluateModel(payload: unknown, signal?: AbortSignal) {
  const result = evaluationTail.then(async () => {
    if (signal?.aborted) throw signal.reason;
    // An expired worker loses its in-memory mosaic, not the durable tiles.
    // Rehydrate on an explicit retry before evaluating in the new worker.
    const location = (payload as {location?: unknown})?.location;
    if (validLocation(location)) {
      const key = location.latitude.toFixed(6) + ',' + location.longitude.toFixed(6);
      // Terrain restore/download has a separate deadline. Never spend the
      // evaluation budget waiting for the mosaic or start an obsolete ray.
      if (preparation) await preparation;
      if (signal?.aborted) throw signal.reason;
      if (!states.has(key)) terrainState(location);
      if (preparation) await preparation;
      if (signal?.aborted) throw signal.reason;
      if (states.get(key)?.state === 'error') throw Error('지형·야간광 준비 실패');
    }
    const value = await call('evaluate', payload);
    if (signal?.aborted) throw signal.reason;
    return value;
  });
  evaluationTail = result.then(() => undefined, () => undefined);
  return result;
}
