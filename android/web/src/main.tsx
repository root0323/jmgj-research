import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import SkyViewer from '@/components/SkyViewer/SkyViewer';
import type { StellariumEngine } from '@/components/SkyViewer/types';
import { trySetValue } from '@/components/SkyViewer/engineControls';
import '@/styles/globals.css';
import { installApi } from './api';
import { native, type Capabilities } from './native';
import { CompassFilter, directionVector, NORTH_OFFSET_KEY, normalizeAzimuth, readNorthOffset } from './compass';
import './mobile.css';
import { SightWindow, correctDirection, signedAngle, type Correction, type Reference } from './sight';
import { UpdateWindow } from './UpdateWindow';

function MobileApp({ capabilities }: { capabilities: Capabilities }) {
  const [engine, setEngine] = useState<StellariumEngine | null>(null);
  const [following, setFollowing] = useState(false);
  const [alignmentOpen, setAlignmentOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [updateOpen, setUpdateOpen] = useState(false);
  const openUpdate = useCallback(() => setUpdateOpen(true), []);
  const [location, setLocation] = useState({ latitude: 37.5665, longitude: 126.978 });
  const filter = useRef(new CompassFilter());
  const generation = useRef(0);
  const rawDirection = useRef<{ azimuth: number; altitude: number; time: number } | null>(null);
  const [sensorReady, setSensorReady] = useState(false);
  const [accuracy, setAccuracy] = useState(3);
  const [northOffset, setNorthOffset] = useState<number | null>(() => readNorthOffset(localStorage));
  const offset = useRef(northOffset);
  const sight = useRef(new SightWindow());
  const [reference, setReference] = useState<Reference|null>(null);
  const [liveRequest, setLiveRequest] = useState(0);
  const star = useRef<Correction|null>(null);
  const [starCorrection, setStarCorrection] = useState<Correction|null>(null);
  const invalidateSight = useCallback(() => {
    sight.current.reset(); star.current = null; setStarCorrection(null);
  }, []);
  const stopFollowing = useCallback(() => {
    generation.current += 1;
    invalidateSight(); setMessage('');
    rawDirection.current = null;
    filter.current.reset();
    setSensorReady(false);
    setFollowing(false);
    setAlignmentOpen(false);
  }, [invalidateSight]);
  const toggleFollowing = useCallback(async () => {
    if (!capabilities.compass) { setMessage('이 기기에는 나침반 센서가 없습니다. 화면을 손으로 움직여 주세요.'); return; }
    if (following) { stopFollowing(); return; }
    // Safari requests sensor permission from this button's user gesture.
    if (capabilities.pwa) {
      try { await native('permission'); }
      catch { setMessage('방향 센서 사용을 허용해 주세요. 권한이 없으면 화면을 손으로 움직일 수 있습니다.'); return; }
    }
    rawDirection.current = null;
    filter.current.reset();
    setSensorReady(false);
    setMessage(capabilities.pwa ? '새 방향값을 기다리는 동안 기기를 조금 기울여 주세요. 실제 방향과 차이가 있으면 북쪽 정렬을 사용해 주세요.' : '');
    setFollowing(true);
  }, [capabilities.compass, capabilities.pwa, following, stopFollowing]);
  function setAlignment(value: number | null) {
    invalidateSight();
    offset.current = value;
    setNorthOffset(value);
    filter.current.reset();
    try {
      if (value === null) localStorage.removeItem(NORTH_OFFSET_KEY);
      else localStorage.setItem(NORTH_OFFSET_KEY, String(value));
      setMessage('');
    } catch { setMessage('정렬은 적용했지만 저장하지 못했어요. 다음 실행에서 다시 정렬해 주세요.'); }
    const raw = rawDirection.current;
    if (engine && raw && performance.now() - raw.time < 2000) {
      const d = correctDirection(raw.azimuth, raw.altitude, value, null);
      const next = filter.current.update(d.azimuth, d.altitude, performance.now());
      if (next) engine.lookAt?.(next, 0);
    }
    setAlignmentOpen(false);
  }
  function alignNorth() {
    try { setAlignment(normalizeAzimuth(sight.current.sight(performance.now()).azimuth)); }
    catch (error) { setMessage((error as Error).message); }
  }
  function alignStar() {
    if (!reference || !following) return;
    try {
      const correction = sight.current.sight(performance.now(), reference);
      star.current = correction;
      setStarCorrection(correction);
      filter.current.reset();
      engine?.lookAt?.(directionVector(reference.azimuthDegrees, reference.altitudeDegrees)!, 0);
      setMessage(''); setAlignmentOpen(false);
    } catch (error) { setMessage((error as Error).message); }
  }
  const onLocation = useCallback((next: typeof location) => setLocation(next), []);
  useEffect(() => {
    const stream = ++generation.current;
    invalidateSight();
    setSensorReady(false);
    const directionFilter = filter.current;
    let frame = 0;
    let accuracyValue: number | null = null;
    let pendingDirection: [number, number, number] | null = null;
    let pendingOffset = offset.current;
    let pendingStar = star.current;
    window.__astroskyDirection = (azimuth, altitude, sensorAccuracy, sensorGeneration) => {
      if (!following || !engine || stream !== generation.current || sensorGeneration !== stream || document.hidden) return;
      if (!directionVector(azimuth, altitude)) return;
      const first = rawDirection.current === null;
      rawDirection.current = { azimuth, altitude, time: performance.now() };
      if (first) setSensorReady(true);
      if (accuracyValue !== sensorAccuracy) { accuracyValue = sensorAccuracy; setAccuracy(sensorAccuracy); }
      sight.current.push({...rawDirection.current, accuracy:sensorAccuracy});
      const d = correctDirection(azimuth, altitude, offset.current, star.current);
      const next = directionFilter.update(d.azimuth, d.altitude, rawDirection.current.time);
      if (!next) return;
      pendingDirection = next;
      pendingOffset = offset.current; pendingStar = star.current;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const direction = pendingDirection;
        pendingDirection = null;
        if (!direction || pendingStar !== star.current || pendingOffset !== offset.current || stream !== generation.current || document.hidden) return;
        engine.lookAt?.(direction, 0);
      });
    };
    if (following && engine) trySetValue(engine, ['lock'], null);
    native('follow', { enabled: following, generation: stream, ...location }).catch(() => setMessage('방향 센서 연결을 확인해 주세요.'));
    const reset = () => { invalidateSight(); rawDirection.current = null; pendingDirection = null; directionFilter.reset(); setSensorReady(false); };
    document.addEventListener('visibilitychange', reset);
    const staleCheck = window.setInterval(() => {
      if (rawDirection.current && performance.now() - rawDirection.current.time > 2000) reset();
    }, 1000);
    return () => {
      window.__astroskyDirection = undefined;
      if (frame) cancelAnimationFrame(frame);
      clearInterval(staleCheck);
      document.removeEventListener('visibilitychange', reset);
      rawDirection.current = null;
      directionFilter.reset();
      native('follow', { enabled: false, generation: stream, ...location }).catch(() => {});
    };
  }, [following, engine, location, invalidateSight]);
  useEffect(() => {
    window.__astroskyBack = () => {
      const dialog = document.querySelector<HTMLDialogElement>('.update-window[open], dialog[open]');
      if (dialog) { dialog.dispatchEvent(new Event('cancel', { cancelable: true })); return true; }
      if (alignmentOpen) { setAlignmentOpen(false); setMessage(''); return true; }
      if (following) { stopFollowing(); return true; }
      const panel = document.querySelector<HTMLButtonElement>('button[aria-label="관측 패널 닫기"]');
      if (panel) { panel.click(); return true; }
      return false;
    };
    return () => { window.__astroskyBack = undefined; };
  }, [alignmentOpen, following, stopFollowing]);
  useEffect(() => {
    if (!alignmentOpen) return;
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setAlignmentOpen(false); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [alignmentOpen]);
  // Sensor status and the alignment panel need not rebuild the sky's React tree.
  const sky = useMemo(() => <SkyViewer mobile onSightReference={capabilities.android ? setReference : undefined} liveRequest={liveRequest} onEngineReady={setEngine} onLocationChange={onLocation} onAppUpdate={openUpdate} appVersion={capabilities.version} compassFollowing={following} onManualViewChange={stopFollowing} compassControl={
      <button type="button" className="compass-button" aria-label="나침반 따라가기" title="나침반 따라가기" aria-pressed={following} disabled={!engine} onClick={toggleFollowing}>
        <svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="13" fill="none" stroke="currentColor" strokeWidth="1.5"/><path d="M21 7l-2 12-12 6 6-12z" fill="currentColor"/><path d="M16 16l5-9-2 12z" fill="#071426"/></svg>
      </button>
    } />, [engine, following, capabilities.android, liveRequest, capabilities.version, onLocation, openUpdate, stopFollowing, toggleFollowing]);
  return <main className={`mobile-app${capabilities.pwa ? ' pwa-app' : ''}`}>
    {sky}
    <aside className="compass-controls">
      {following && <button type="button" className="alignment-toggle" aria-expanded={alignmentOpen} aria-controls="north-alignment" onClick={() => { setAlignmentOpen(open => !open); setMessage(''); }}>
        {capabilities.android ? (starCorrection ? '별 정렬' : '방향 정렬') : '북쪽 정렬'} {(northOffset !== null || starCorrection) && <span aria-label="정렬 적용됨">✓</span>}
      </button>}
      {following && alignmentOpen && <section id="north-alignment" className="compass-alignment" aria-label="나침반 정렬">
        <header><strong>{capabilities.android ? '방향 정렬' : '북쪽 정렬'}</strong><button type="button" aria-label="정렬 창 닫기" onClick={() => { setAlignmentOpen(false); setMessage(''); }}>×</button></header>
        {capabilities.android && <>
          <p>위도 {location.latitude.toFixed(3)}° · 경도 {location.longitude.toFixed(3)}°</p>
          <p>{reference ? reference.name + '  방위 ' + normalizeAzimuth(Math.round(reference.azimuthDegrees * 10) / 10).toFixed(1) + '° · 고도 ' + reference.altitudeDegrees.toFixed(1) + '°' : '먼저 검색에서 밝은 별을 선택한 뒤 나침반을 켜세요.'}</p>
          {reference && (!reference.realtime || Math.abs(Date.now()-reference.time)>30000) &&
            <button type="button" onClick={()=>{setLiveRequest(v=>v+1);setMessage('');}}>현재 시각으로 돌아가기</button>}
          {reference && <><p>후면 카메라를 실제 별 쪽으로 향하고 1초간 고정하세요. 추적을 끄면 별 정렬이 풀려요.</p>
            <button type="button" className="sight-action" disabled={!sensorReady} onClick={alignStar}>선택한 별에 맞추기</button></>}
          {starCorrection && <small>{starCorrection.name} 기준 · 방위 보정 {signedAngle(-starCorrection.azimuth).toFixed(1)}° · 고도 보정 {(-starCorrection.altitude).toFixed(1)}°</small>}
        </>}
        <p>{sensorReady ? '북쪽 기준으로 저장하려면 후면 카메라를 진북으로 향하세요.' : '새 방향값을 기다리는 중…'}</p>
        <div><button type="button" disabled={!sensorReady} onClick={alignNorth}>북쪽 정렬</button>
          <button type="button" disabled={northOffset === null && !starCorrection} onClick={() => setAlignment(null)}>정렬 초기화</button></div>
        {!starCorrection && northOffset !== null && <small>북쪽 정렬 적용됨</small>}
        {accuracy < 2 && <small role="status">방향 신호 불안정 · 자석이 있는 케이스를 멀리해 주세요.</small>}
        {message && <small role="status">{message}</small>}
      </section>}
      {following && sensorReady && accuracy < 2 && !alignmentOpen && !message && <p role="status">방향 신호 불안정 · 자석이 있는 케이스를 멀리해 주세요.</p>}
      {message && !alignmentOpen && <p role="status">{message}<button aria-label="안내 닫기" onClick={() => setMessage('')}>×</button></p>}
    </aside>
    {updateOpen && <UpdateWindow version={capabilities.version} onClose={() => setUpdateOpen(false)} />}
  </main>;
}
async function start() {
  try {
    const capabilities = await native('capabilities') as unknown as Capabilities;
    window.AstroSkyCredentials = {
      read: async () => { const value = await native('credential', { operation: 'read' }); return typeof value.key === 'string' ? value.key : null; },
      save: async key => { await native('credential', { operation: 'save', key }); },
      clear: async () => { await native('credential', { operation: 'clear' }); },
    };
    installApi();
    createRoot(document.getElementById('root')!).render(<MobileApp capabilities={capabilities} />);
  } catch {
    document.getElementById('root')!.textContent = window.AstroSkyPWA ? '앱 연결에 실패했습니다. 최신 Safari에서 앱을 다시 열어 주세요.' : 'Android 연결에 실패했습니다. 앱을 다시 열거나 Android System WebView를 업데이트해 주세요.';
  }
}
void start();
