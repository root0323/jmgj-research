import { useEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import { getCoreNumber } from "./coordinates";
import { projectViewVector } from "./skyProjection";
import type { ScreenPoint } from "./skyProjection";
import type { SkyRecord } from "./deepSkyNames";
import type { StellariumEngine, SweObj } from "./types";
import { hopGoal, leg, planHops, routeView } from "./starHop";
import type { Waypoint } from "./starHop";
import styles from "./SkyViewer.module.css";

type Props = {
  engineRef: RefObject<StellariumEngine | null>;
  selectedName?: string;
  target?: SkyRecord;
  stars: Waypoint[] | null;
  showGround: boolean;
  onHideGround: () => void;
  onAim: (vector: number[], fov: number) => void;
  onClose: () => void;
};

export function StarHopOverlay({engineRef, selectedName, target, stars, showGround, onHideGround, onAim, onClose}: Props) {
  const svg = useRef<SVGSVGElement>(null);
  const aim = useRef(onAim);
  useEffect(() => { aim.current = onAim; }, [onAim]);
  const goal = useMemo(() => hopGoal(target), [target]);
  const path = useMemo(() => goal && stars ? planHops(stars,goal) : [], [goal,stars]);
  const [step, setStep] = useState(0);
  const [points, setPoints] = useState<(ScreenPoint | null)[]>([]);
  const [below, setBelow] = useState(false);
  const end = path.length - 1;
  const next = Math.min(end, Math.max(1,step));
  const move = end > 0 ? leg(path[next-1].vector,path[next].vector) : null;
  const center = (index: number) => {
    if (!path.length) return;
    const view = routeView(path,index);
    aim.current(view.center,view.fov);
  };
  useEffect(() => {
    if (!path.length) return;
    const view = routeView(path,0);
    aim.current(view.center,view.fov);
    setStep(0);
  }, [path]);
  function go(index: number) {
    setStep(index);
    center(index);
  }

  useEffect(() => {
    if (!path.length) return;
    let frame = 0, last = -Infinity, signature = "";
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      if (now-last < 50) return;
      last = now;
      const engine = engineRef.current, node = svg.current;
      const observer = engine?.observer ?? engine?.core?.observer as SweObj | undefined;
      if (!engine?.convertFrame || !observer || !node) return;
      const { width, height } = node.getBoundingClientRect();
      const raw = getCoreNumber(engine, "fov", Math.PI / 3);
      const fov = raw > Math.PI ? raw*Math.PI/180 : raw;
      const projection = getCoreNumber(engine, "projection", 1);
      let hidden = false;
      const projected = path.map(({vector}) => {
        const obs = engine.convertFrame!(observer, "ICRF", "OBSERVED", vector);
        if (obs[2] < 0) {
          hidden = true;
          if (showGround) return null;
        }
        const view = engine.convertFrame!(observer, "OBSERVED", "VIEW", [...obs.slice(0,3),0]);
        const p = projectViewVector(view,width,height,fov,projection);
        return p && { x: Math.round(p.x*2)/2, y: Math.round(p.y*2)/2 };
      });
      const id = JSON.stringify([hidden,projected]);
      if (id !== signature) {
        signature = id;
        setBelow(hidden);
        setPoints(projected);
      }
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [engineRef,path,showGround]);

  return <>
    {move && <svg ref={svg} className={styles.annualTrajectory} aria-label="호핑 경로">
      {points.map((b,i) => {
        const a = points[i-1];
        if (!a || !b) return null;
        const angle = Math.atan2(b.y-a.y,b.x-a.x)*180/Math.PI;
        const active = !step || i === step;
        return <g key={i} opacity={active ? 1 : 0.38}>
          <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#091427" strokeWidth="4.5" />
          <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#93e3ff" strokeWidth="2" strokeDasharray="7 5" />
          <path transform={`translate(${(a.x+b.x)/2} ${(a.y+b.y)/2}) rotate(${angle})`}
            d="M -8 -7 L 9 0 L -8 7 L -4 0 Z" fill="#a5eaff" stroke="#071526" strokeWidth="1.5" />
        </g>;
      })}
      {points.map((p,i) => {
        if (!p || !path[i]) return null;
        const color = i === end ? "#ffcf7c" : "#a5eaff";
        const active = step === 0 || i === step-1 || i === step;
        const other = points[i+1] ?? points[i-1];
        const left = other && other.x > p.x;
        return <g key={i} transform={`translate(${p.x} ${p.y})`} opacity={active ? 1 : .58}>
          <circle r={i === end ? 15 : 11} fill="none" stroke={color} strokeWidth="2" />
          <text x={left ? -13 : 13} y={other && other.y < p.y ? 27 : -18}
            textAnchor={left ? "end" : "start"} fill={color} stroke="#040b16"
            strokeWidth="4" paintOrder="stroke" fontWeight="600" fontSize="15">
            {i === 0 ? "출발" : i === end ? "목표" : i} · {path[i].label}
          </text>
        </g>;
      })}
    </svg>}
    <section className={styles.starHopPanel} aria-label="호핑 안내">
      <header><b>호핑{move ? " · " + (step === 0 ? "전체 경로" : step > end ? "목표 도착" : step + " / " + end + "단계") : ""}</b>
        <button type="button" onClick={onClose} aria-label="호핑 닫기">×</button></header>
      {!selectedName ? <span>호핑할 성운·성단·은하를 선택해 주세요.</span>
        : !stars && goal ? <span>길잡이별을 불러오는 중…</span>
        : !move ? <span role="status">호핑법이 없습니다.</span>
        : <>
          <div aria-live="polite">
            {step > end ? <strong>{path[end].label} · {target?.id}</strong>
              : <>
                <strong>{path[step ? next-1 : 0].label} ({path[step ? next-1 : 0].mag?.toFixed(1)}등급) → {path[step ? next : end].label}</strong>
                {!step && end > 1 ? <small>총 {end}단계 · 첫 경유별 {path[1].label}</small>
                  : <small>천구의 {move.direction}쪽으로 {move.degrees.toFixed(2)}° 이동 · 위치각 {Math.round(move.angle)%360}°</small>}
              </>}
          </div>
          {below && <aside>경로 일부가 지평선 아래에 있어요.
            {showGround && <button type="button" onClick={onHideGround}>지면 끄기</button>}</aside>}
          <nav>
            <button type="button" onClick={() => go(0)}>전체</button>
            <button type="button" disabled={!step} onClick={() => go(step-1)}>이전</button>
            <button type="button" aria-label="다음 호핑" onClick={() => go(Math.min(end+1,step+1))}>
              {step > end ? "다시 맞춤" : step === end ? "목표 보기" : step ? "다음" : "시작"}</button>
          </nav>
        </>}
    </section>
  </>;
}
