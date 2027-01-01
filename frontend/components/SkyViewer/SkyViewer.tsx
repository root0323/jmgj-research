import {
  FormEvent,
  MouseEvent,
  type PointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import styles from "./SkyViewer.module.css";
import { useBackgrounds } from "./useBackgrounds";
import {
  getCoreNumber,
  getObjectInfo,
  getTargetVector,
  projectTargetToScreen,
  setDeepSkySupplementIndex,
} from "./coordinates";
import { loadDeepSkySupplementCatalog } from "./deepSkyCatalog";
import { catalogueSuggestion, matchingDeepSkyNames, namedDeepSky } from "./deepSkyNames";
import {
  DEG_TO_RAD,
  TOGGLE_PATHS,
  addDataSource,
  addOfficialPlanetDataSources,
  applyDeepSkyMode,
  applyNightSkyDefaults,
  configureEngineLandscape,
  configureEngineMilkyWay,
  createConstellationLineObjects,
  createMilkyWayOutlineObjects,
  ensureDssDataSource,
  focusEngineMilkyWay,
  getEngineModule,
  keepHorizonLevel,
  limitSkyFieldOfView,
  loadStellariumScript,
  patchWasmMemoryHelpers,
  setConstellationLineObjectVisible,
  setInitialHorizonView,
  setObservationTime,
  setObserverLocation,
  trySetAllValues,
  trySetValue,
} from "./engineControls";
import { ObjectInfoPanel } from "./ObjectInfoPanel";
import { SkyViewerControls } from "./SkyViewerControls";
import { PersonalWeatherPanel } from "./PersonalWeatherPanel";
import { usePersonalWeather } from "./usePersonalWeather";
import { readObserver, saveObserver } from "@/lib/personal-settings";
import { historyState, weatherAt } from "@/lib/weather-evaluation";
import { stableSkyDirection, readDirectionalSky, type SkyReading } from "@/lib/directional-sky";
import { getLunarContext } from "./coordinates";
import { useAutomaticSeeing } from "./useAutomaticSeeing";
import { useAutomaticTerrain } from "./useAutomaticTerrain";
import { readActiveEquipment, saveActiveEquipment, EMPTY_EYEPIECE } from "./equipmentSettings";
import type { EquipmentSettings } from "./equipmentSettings";
import { useFieldOfView } from "./useFieldOfView";
import { StarHopOverlay } from "./StarHopOverlay";
import type { Waypoint } from "./starHop";
import { AnnualTrajectoryOverlay } from "./AnnualTrajectoryOverlay";
import { ConstellationLabelsOverlay } from "./ConstellationLabelsOverlay";
import { SkyViewerToolbar } from "./SkyViewerToolbar";
import type { DisplayToggleName, DisplayToggles } from "./SkyViewerToolbar";
import {
  displayTitle,
  FEATURED_STAR_NAMES,
  getDeepSkySearchCandidates,
  getPreferredStarDisplayName,
  loadBrightStarCatalog,
  normalizeSearchKey,
  titleCaseName,
  updateVisibleStarCatalog,
} from "./skyCatalog";
import {
  DEFAULT_TIME,
  brightnessMinute,
  WEEKDAY_LABELS,
  formatDisplayDateTime,
  getCalendarDays,
  parseDateTimeLocalValue,
  toDateTimeLocalValue,
} from "./timeUtils";
import type { SkyBrightnessDirection } from "./difficulty";
import type {
  EngineStatus,
  ObjectInfo,
  ObserverLocation,
  SearchSuggestion,
  SelectedTarget,
  StellariumEngine,
  SweObj,
  TelescopeSettings,
} from "./types";

const SEOUL = {
  name: "서울",
  latitude: 37.5665,
  longitude: 126.978,
  elevation: 0,
};

const TIME_DISPLAY_UPDATE_INTERVAL_MS = 250;


const TIME_SPEEDS = [
  { label: "실시간", multiplier: 1 },
  { label: "초 12배", multiplier: 12 },
  { label: "초 60배", multiplier: 60 },
  { label: "분 12배", multiplier: 60 * 12 },
  { label: "분 60배", multiplier: 60 * 60 },
  { label: "시 12배", multiplier: 60 * 60 * 12 },
];

const DEFAULT_TELESCOPE_SETTINGS: TelescopeSettings = {
  focalLengthMm: 1000,
  apertureMm: 100,
};

const TELESCOPE_SETTINGS_STORAGE_KEY = "jmgj:telescope-settings";

function readStoredTelescopeSettings(): TelescopeSettings {
  if (typeof window === "undefined") return DEFAULT_TELESCOPE_SETTINGS;

  try {
    const raw = window.localStorage.getItem(TELESCOPE_SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_TELESCOPE_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<TelescopeSettings>;
    const focalLengthMm = Number(parsed.focalLengthMm);
    const apertureMm = Number(parsed.apertureMm);
    return {
      focalLengthMm:
        Number.isFinite(focalLengthMm) && focalLengthMm > 0
          ? focalLengthMm
          : DEFAULT_TELESCOPE_SETTINGS.focalLengthMm,
      apertureMm:
        Number.isFinite(apertureMm) && apertureMm > 0
          ? apertureMm
          : DEFAULT_TELESCOPE_SETTINGS.apertureMm,
    };
  } catch {
    return DEFAULT_TELESCOPE_SETTINGS;
  }
}

const DEEP_SKY_IMAGE_FOV = 8 * DEG_TO_RAD;

const SOLAR_SYSTEM_ALIASES = new Map(
  [
    ["태양", "Sun"],
    ["해", "Sun"],
    ["달", "Moon"],
    ["월", "Moon"],
    ["수성", "Mercury"],
    ["금성", "Venus"],
    ["화성", "Mars"],
    ["목성", "Jupiter"],
    ["토성", "Saturn"],
    ["천왕성", "Uranus"],
    ["해왕성", "Neptune"],
  ].map(([alias, target]) => [normalizeSearchKey(alias), target])
);

const SOLAR_SYSTEM_LABELS = new Map([
  ["Sun", "Sun"],
  ["Moon", "Moon"],
  ["Mercury", "Mercury"],
  ["Venus", "Venus"],
  ["Mars", "Mars"],
  ["Jupiter", "Jupiter"],
  ["Saturn", "Saturn"],
  ["Uranus", "Uranus"],
  ["Neptune", "Neptune"],
]);

const PLANET_SURVEY_KEYS = new Map(
  [
    ["Mercury", "mercury"],
    ["Venus", "venus"],
    ["Mars", "mars"],
    ["Jupiter", "jupiter"],
    ["Saturn", "saturn"],
    ["Uranus", "uranus"],
    ["Neptune", "neptune"],
  ].map(([name, key]) => [normalizeSearchKey(name), key])
);

function findEngineObject(engine: StellariumEngine, term: string) {
  const alias = SOLAR_SYSTEM_ALIASES.get(normalizeSearchKey(term));
  const candidates = [
    alias,
    ...getDeepSkySearchCandidates(term),
    term,
    `NAME ${term}`,
    term.toUpperCase(),
    term.toLowerCase(),
  ].filter(Boolean) as string[];
  for (const candidate of candidates) {
    try {
      const target = engine.getObj?.(candidate);
      if (target) return target;
    } catch {
      // Search is best-effort because engine builds differ in accepted names.
    }
  }

  return null;
}

function addSolarSystemTargets(
  engine: StellariumEngine,
  searchSuggestions: SearchSuggestion[],
  clickTargets: SearchSuggestion[]
) {
  for (const [name, label] of SOLAR_SYSTEM_LABELS) {
    const obj = findEngineObject(engine, name);
    if (!obj) continue;

    const suggestion = {
      key: normalizeSearchKey(name),
      label,
      obj,
      priority: 30,
    };

    searchSuggestions.push(suggestion);
    clickTargets.push(suggestion);
  }
}

function addPlanetSurveyIfNeeded(
  engine: StellariumEngine,
  label: string,
  loadedSurveys: Set<string>
) {
  const surveyKey = PLANET_SURVEY_KEYS.get(normalizeSearchKey(label));
  if (!surveyKey || loadedSurveys.has(surveyKey)) return;

  const planets = engine.core?.planets as SweObj | undefined;
  addDataSource(
    planets,
    `https://data.stellarium.org/surveys/${surveyKey}`,
    surveyKey
  );
  loadedSurveys.add(surveyKey);
  planets?.update?.();
  engine._core_update?.();
}

function addFeaturedEngineClickTargets(
  engine: StellariumEngine,
  clickTargets: SearchSuggestion[]
) {
  for (const key of FEATURED_STAR_NAMES) {
    const label = titleCaseName(key);
    const obj = findEngineObject(engine, label);
    if (!obj) continue;

    clickTargets.push({
      key,
      label,
      obj,
      priority: 8,
    });
  }
}

function getClickSelectionRadius(engine: StellariumEngine) {
  const rawFov = getCoreNumber(
    engine,
    "fov",
    getCoreNumber(engine, "zoom", Math.PI / 3)
  );
  const fov = rawFov > Math.PI ? (rawFov * Math.PI) / 180 : rawFov;

  return Math.min(46, Math.max(22, 18 + fov * 13));
}

function isSweObj(value: unknown): value is SweObj {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    typeof (value as { v?: unknown }).v === "number" &&
    (value as { v: number }).v !== 0
  );
}

function getEngineSelection(engine: StellariumEngine) {
  const direct = engine.core?.selection;
  if (isSweObj(direct)) return direct;

  const value = engine.getValue?.("selection");
  if (isSweObj(value)) return value;

  return null;
}

function setEngineSelection(engine: StellariumEngine, target: SweObj) {
  try {
    if (engine.core) {
      engine.core.selection = target;
    }
  } catch {
    // Some engine builds expose selection through setValue only.
  }

  trySetValue(engine, ["selection", "core.selection"], target);
  trySetValue(engine, ["pointer.visible"], true);
  (engine.core as SweObj | undefined)?.update?.();
  engine._core_update?.();
}

function clearEngineSelection(engine: StellariumEngine) {
  try {
    if (engine.core) {
      engine.core.selection = null;
    }
  } catch {
    // Some engine builds expose selection through setValue only.
  }

  trySetValue(engine, ["selection", "core.selection", "lock"], null);
  trySetValue(engine, ["pointer.visible"], false);
  (engine.core as SweObj | undefined)?.update?.();
  engine._core_update?.();
}

function labelForObject(
  target: SweObj,
  fallback: string,
  clickTargets: SearchSuggestion[]
) {
  const matched = clickTargets.find((item) => item.obj.v === target.v);
  if (matched?.label) return matched.label;

  try {
    const designations = target.designations?.() ?? [];
    if (designations.length > 0) {
      return getPreferredStarDisplayName(designations, fallback);
    }
  } catch {
    // Some engine-native objects do not expose designations safely.
  }

  if (target.name) {
    return getPreferredStarDisplayName([target.name], target.name);
  }
  if (target.id) {
    return getPreferredStarDisplayName([target.id], target.id);
  }

  return fallback;
}

function getObjectSearchKeys(target: SweObj) {
  const keys = new Set<string>();

  try {
    for (const designation of target.designations?.() ?? []) {
      const key = normalizeSearchKey(designation.replace(/^NAME\s+/i, ""));
      if (key) keys.add(key);
    }
  } catch {
    // Some engine-native objects do not expose designations safely.
  }

  for (const value of [target.name, target.id]) {
    if (!value) continue;
    const key = normalizeSearchKey(value.replace(/^NAME\s+/i, ""));
    if (key) keys.add(key);
  }

  return keys;
}

function findMatchingSearchTarget(
  target: SweObj,
  searchTargets: SearchSuggestion[]
) {
  const directMatch = searchTargets.find((item) => item.obj.v === target.v);
  if (directMatch) return directMatch;

  const keys = getObjectSearchKeys(target);
  if (keys.size === 0) return null;

  return (
    searchTargets.find((item) => keys.has(item.key)) ??
    searchTargets.find((item) => keys.has(normalizeSearchKey(item.label))) ??
    null
  );
}

function dedupeSearchSuggestions(items: SearchSuggestion[]) {
  const seen = new Set<string>();
  const unique: SearchSuggestion[] = [];

  for (const item of items) {
    const signature = normalizeSearchKey(displayTitle(item.label));
    if (seen.has(signature)) continue;

    seen.add(signature);
    unique.push(item);
  }

  return unique;
}

function getSafeObjectInfo(
  engine: StellariumEngine,
  target: SweObj,
  label: string,
  vector: number[] | undefined,
  skyBrightness: number | null,
  telescopeApertureMm: number,
  seeingArcsec?: number | null,
  daylight?: boolean,
  seeingLabel?: string
) {
  try {
    return getObjectInfo(engine, target, label, vector, {
      skyBrightness,
      telescopeApertureMm,
      seeingArcsec,
      seeingLabel,
      daylight,
    });
  } catch (error) {
    console.warn("Could not read object info", error);
    return null;
  }
}

function isSunAboveHorizon(engine: StellariumEngine) {
  const observer = engine.observer;
  const sun = findEngineObject(engine, "Sun");
  if (!observer || !sun || !engine.convertFrame) return false;

  const vector = getTargetVector(sun, observer);
  if (!vector) return false;

  const observedVector = engine.convertFrame(observer, "ICRF", "OBSERVED", vector);
  const radius = Math.hypot(
    observedVector[0] ?? 0,
    observedVector[1] ?? 0,
    observedVector[2] ?? 0
  );
  if (!Number.isFinite(radius) || radius <= 0) return false;

  return Math.asin((observedVector[2] ?? 0) / radius) > 0;
}

function CalculationInfoPanel({
  fields,
  isSkyBrightnessLoading,
  onRetry,
}: {
  fields: Array<[string, string]>;
  isSkyBrightnessLoading: boolean;
  onRetry?: () => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const skyBrightnessLabel = "\uC0AC\uC6A9\uB41C \uD558\uB298 \uBC1D\uAE30";
  const visibleFields = fields.filter(([label]) =>
    [
      skyBrightnessLabel, "자료", "계산 시각", "계산 방향", "과거 기상",
      "\uB9DD\uC6D0\uACBD \uD55C\uACC4 \uB4F1\uAE09",
      "\uC2DC\uC0C1",
    ].includes(label)
  );
  if (visibleFields.length === 0) return null;

  return (
    <aside className={styles.calculationPanel} aria-label="계산 기준">
      <button
        type="button"
        onClick={() => setIsOpen((current) => !current)}
        aria-expanded={isOpen}
      >
        <span className={styles.calculationTitle}>
          {"\uACC4\uC0B0 \uAE30\uC900"}
          {isSkyBrightnessLoading && (
            <span
              className={styles.calculationSpinner}
              aria-label="하늘 밝기 갱신 중"
              title="하늘 밝기 갱신 중"
            />
          )}
        </span>
        <span>{isOpen ? "\uC811\uAE30" : "\uD3BC\uCE58\uAE30"}</span>
      </button>
      {onRetry && <button type="button" onClick={onRetry}>밝기 계산 다시 시도</button>}
      {isOpen && (
        <dl>
          {visibleFields.map(([label, value]) => (
            <div key={`${label}:${value}`}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </aside>
  );
}
function releaseTracking(engine: StellariumEngine) {
  trySetAllValues(
    engine,
    [
      "tracking",
      "selection_tracking",
      "selection_lock",
      "observer.tracking",
    ],
    false
  );
  trySetValue(engine, ["lock"], null);
}

function centerTarget(
  engine: StellariumEngine,
  target: SweObj,
  vector?: number[],
  duration = 1.2,
  release = true
) {
  try {
    if (release) {
      releaseTracking(engine);
    }

    const observer = engine.observer ?? (engine.core?.observer as SweObj | undefined);
    if (!observer) return;

    const targetVector = getTargetVector(target, observer, vector, {
      preferFallback: Boolean(vector?.length),
    });
    if (!targetVector) return;

    const observedVector = engine.convertFrame?.(
      observer,
      "ICRF",
      "OBSERVED",
      targetVector
    );
    if (!Array.isArray(observedVector) || observedVector.length < 3) return;

    const lookVector = observedVector.slice(0, 3).map(Number);
    if (!lookVector.every(Number.isFinite)) return;

    engine.lookAt?.(lookVector as [number, number, number], duration);
  } catch (error) {
    console.warn("Could not center target", error);
  }
}

function centerTargetOnce(
  engine: StellariumEngine,
  target: SweObj,
  vector?: number[]
) {
  centerTarget(engine, target, vector, 1.2, true);
}

export default function SkyViewer({ mobile = false, onEngineReady, onLocationChange, compassControl, compassFollowing = false, compassLocation, onManualViewChange, onAppUpdate, appVersion, onSightReference, liveRequest = 0 }: { onSightReference?: (reference: (Pick<ObjectInfo, "name" | "azimuthDegrees" | "altitudeDegrees"> & { time: number; realtime: boolean; daylight: boolean }) | null) => void; liveRequest?: number; mobile?: boolean; onEngineReady?: (engine: StellariumEngine) => void; onLocationChange?: (location: ObserverLocation) => void; compassControl?: ReactNode; compassFollowing?: boolean; compassLocation?: ObserverLocation; onManualViewChange?: () => void; onAppUpdate?: () => void; appVersion?: string } = {}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<StellariumEngine | null>(null);
  const engineReadyCallbackRef = useRef(onEngineReady);
  useEffect(() => { engineReadyCallbackRef.current = onEngineReady; }, [onEngineReady]);
  const catalogSearchRef = useRef(new Map<string, SweObj>());
  const searchSuggestionsRef = useRef<SearchSuggestion[]>([]);
  const clickTargetsRef = useRef<SearchSuggestion[]>([]);
  const selectedTargetRef = useRef<SelectedTarget | null>(null);
  const trackingTargetRef = useRef<SelectedTarget | null>(null);
  const trackingActivationTimeoutRef = useRef<number | null>(null);
  const compassFollowingRef = useRef(compassFollowing);
  useEffect(() => {
    compassFollowingRef.current = compassFollowing;
    if (!compassFollowing) return;
    trackingTargetRef.current = null;
    if (trackingActivationTimeoutRef.current !== null) {
      window.clearTimeout(trackingActivationTimeoutRef.current);
      trackingActivationTimeoutRef.current = null;
    }
    if (engineRef.current) releaseTracking(engineRef.current);
  }, [compassFollowing]);
  function releaseCompassForManualView() {
    if (!compassFollowingRef.current) return;
    compassFollowingRef.current = false;
    onManualViewChange?.();
  }
  const constellationLineObjectsRef = useRef<SweObj[]>([]);
  const isConstellationLineObjectAddedRef = useRef(false);
  const milkyWayOutlineRef = useRef<SweObj[]>([]);
  const isMilkyWayOutlineAddedRef = useRef(false);
  const loadedPlanetSurveysRef = useRef(new Set<string>());
  const simulatedTimeRef = useRef(new Date());
  const lastTickRef = useRef<number | null>(null);
  const lastTimeDisplayUpdateRef = useRef<number | null>(null);
  const lastStarCatalogUpdateRef = useRef<number | null>(null);
  const isSkyViewerMountedRef = useRef(false);
  const dragStateRef = useRef({
    x: 0,
    y: 0,
  });
  const initialTimeRef = useRef(DEFAULT_TIME);
  const [status, setStatus] = useState<EngineStatus>("loading");
  const [query, setQuery] = useState("Saturn");
  const [suggestions, setSuggestions] = useState<SearchSuggestion[]>([]);
  const [selectedInfo, setSelectedInfo] = useState<ObjectInfo | null>(null);
  const [isObjectInfoOpen, setIsObjectInfoOpen] = useState(true);
  const [timeDraft, setTimeDraft] = useState(DEFAULT_TIME);
  const [timePickerDraft, setTimePickerDraft] = useState(DEFAULT_TIME);
  const [isEditingTime, setIsEditingTime] = useState(false);
  const [isTimePickerOpen, setIsTimePickerOpen] = useState(false);
  const [isTimePaused, setIsTimePaused] = useState(false);
  const [timePickerMonth, setTimePickerMonth] = useState(
    () => parseDateTimeLocalValue(DEFAULT_TIME)
  );
  const [timeSpeedIndex, setTimeSpeedIndex] = useState(0);
  const [timeDirection, setTimeDirection] = useState<1 | -1>(1);
  const [equipment, setEquipment] = useState(() => readActiveEquipment(readStoredTelescopeSettings()));
  const telescopeSettings = equipment.telescope;
  const backgrounds = useBackgrounds(engineRef, status === "ready");
  const fieldOfView = useFieldOfView(engineRef, selectedTargetRef, status === "ready", telescopeSettings.focalLengthMm, equipment.camera, equipment.eyepiece);
  const cameraFieldLabel = fieldOfView.field ? `${(fieldOfView.field.width * 180 / Math.PI).toFixed(2)}° × ${(fieldOfView.field.height * 180 / Math.PI).toFixed(2)}°${fieldOfView.field.pixelScale ? ` · ${fieldOfView.field.pixelScale.toFixed(2)}″/px` : ""}` : "";
  const eyepieceFieldLabel = fieldOfView.eyepieceField ? `약 ${(fieldOfView.eyepieceField.diameter * 180 / Math.PI).toFixed(2)}° · ${fieldOfView.eyepieceField.magnification.toFixed(1)}배` : "";
  const [skyBrightnessDirection, setSkyBrightnessDirection] =
    useState<SkyBrightnessDirection | null>(null);
  const [deepSkyMode, setDeepSkyMode] = useState(false);
  const [savedLocationName, setLocationQuery] = useState(SEOUL.name);
  const [savedLocation, setObserverLocationState] =
    useState<ObserverLocation>({
      latitude: SEOUL.latitude,
      longitude: SEOUL.longitude,
    });
  const initialObserverRef = useRef({ latitude: SEOUL.latitude, longitude: SEOUL.longitude });
  // A live fix belongs to this tracking session. Never overwrite the saved observing site.
  const observerLocation = compassLocation ?? savedLocation;
  const locationQuery = compassLocation ? "현재 위치" : savedLocationName;
  useEffect(() => {
    const engine = engineRef.current;
    if (engine && compassLocation) {
      setObserverLocation(engine, compassLocation.latitude, compassLocation.longitude);
      return () => {
        const site = initialObserverRef.current;
        setObserverLocation(engine, site.latitude, site.longitude);
      };
    }
  }, [compassLocation]);
  const [locationStorageWarning, setLocationStorageWarning] = useState(false);
  useEffect(() => {
    try {
      const saved = readObserver(window.localStorage);
      if (!saved) return;
      initialObserverRef.current = { latitude: saved.latitude, longitude: saved.longitude };
      setObserverLocationState(initialObserverRef.current);
      setLocationQuery(saved.name);
    } catch { setLocationStorageWarning(true); }
  }, []);
  useEffect(() => { onLocationChange?.(observerLocation); }, [observerLocation, onLocationChange]);
  const [hopStars, setHopStars] = useState<Waypoint[] | null>(null);
  const [hopSelection, setHopSelection] = useState({ label: "", serial: 0 });
  const hopFovRef = useRef<number | null>(null);
  const [toggles, setToggles] = useState<DisplayToggles>({
    horizontalCoordinates: false,
    equatorialCoordinates: false,
    constellationLines: false,
    annualTrajectory: false,
    starHop: false,
    equator: false,
    ecliptic: false,
    atmosphere: false,
    ground: true,
  });
  const [isControlPanelOpen, setIsControlPanelOpen] = useState(!mobile);
  const weather = usePersonalWeather(observerLocation);
  const terrain = useAutomaticTerrain(observerLocation);
  const weatherSnapshot = weather.snapshot;
  const applySelectedInfo = useCallback((info: ObjectInfo | null) => {
    setSelectedInfo(info);
    setSkyBrightnessDirection(current => info
      ? stableSkyDirection(current, info.altitudeDegrees, info.azimuthDegrees)
      : null);
  }, []);

  const statusText = useMemo(() => {
    if (status === "ready") return "엔진 연결됨";
    if (status === "error") return "엔진 오류";
    return "불러오는 중";
  }, [status]);
  const timeDraftDate = useMemo(
    () => parseDateTimeLocalValue(timePickerDraft),
    [timePickerDraft]
  );
  const calendarDays = useMemo(
    () => getCalendarDays(timePickerMonth),
    [timePickerMonth]
  );
  const skyBrightnessTimeKey = useMemo(() => brightnessMinute(timeDraft), [timeDraft]);
  // Invalidate a result synchronously when the direction, site, time or saved weather changes.
  const skyRequest = useMemo(() => ({
    site: { latitude: observerLocation.latitude, longitude: observerLocation.longitude },
    time: new Date(skyBrightnessTimeKey), direction: skyBrightnessDirection,
    terrainKey: terrain.readyKey, weather: weatherSnapshot, engineReady: status === "ready",
  }), [observerLocation.latitude, observerLocation.longitude, skyBrightnessTimeKey,
    skyBrightnessDirection, terrain.readyKey, weatherSnapshot, status]);
  const [skyRetry, retrySky] = useState(0);
  const [reading, setReading] = useState<(SkyReading & { request: typeof skyRequest }) | null>(null);
  const activeSky = reading?.request === skyRequest ? reading : null;
  const skyBrightness = activeSky?.sqm ?? null;
  const currentWeather = useMemo(() => skyRequest.weather
    ? weatherAt(skyRequest.weather, skyRequest.time) : null, [skyRequest.weather, skyRequest.time]);
  const seeingArcsec = currentWeather?.seeingArcsec ?? null;
  const weatherHistory = historyState(skyRequest.time, currentWeather);
  const hasDirection = skyRequest.direction?.altitude != null && skyRequest.direction.azimuth != null;
  const aboveHorizon = hasDirection && (skyRequest.direction?.altitude ?? 0) > 0;
  const isSkyBrightnessLoading = aboveHorizon && !activeSky && terrain.state !== "error";
  const weatherModelSource = !hasDirection ? "천체를 선택하면 방향별로 계산합니다"
    : !aboveHorizon ? "지평선 아래"
    : terrain.state === "error" ? "지형·야간광 준비 실패 · 관측 환경 자료에서 다시 시도"
    : !terrain.readyKey ? "지형·야간광 준비 중"
    : activeSky?.source ?? "방향별 밝기 계산 중";
  useEffect(() => {
    if (!onSightReference) return;
    const engine = engineRef.current;
    onSightReference(compassFollowing && selectedInfo && engine ? {
      name: displayTitle(selectedInfo.name), altitudeDegrees: selectedInfo.altitudeDegrees,
      azimuthDegrees: selectedInfo.azimuthDegrees, time: simulatedTimeRef.current.getTime(),
      realtime: !isTimePaused && timeSpeedIndex === 0 && timeDirection === 1 && !isEditingTime,
      daylight: isSunAboveHorizon(engine),
    } : null);
  }, [compassFollowing, onSightReference, selectedInfo, isTimePaused, timeSpeedIndex, timeDirection, isEditingTime]);
  const automaticSeeing = useAutomaticSeeing(observerLocation, parseDateTimeLocalValue(timeDraft));
  const seeingLabel = automaticSeeing.label ?? "정보 없음";

  useEffect(() => {
    isSkyViewerMountedRef.current = true;
    return () => {
      isSkyViewerMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let disposed = false;
    const catalogSearch = catalogSearchRef.current;
    const loadedPlanetSurveys = loadedPlanetSurveysRef.current;

    async function start() {
      try {
        const canvas = canvasRef.current;
        if (!canvas) return;

        await loadStellariumScript();
        if (disposed || !canvas.isConnected) return;

        const createEngine = window.StelWebEngine;
        if (!createEngine) {
          throw new Error("StelWebEngine was not registered on window");
        }

        const engine = await createEngine({
          canvasElement: canvas,
          res: [],
          wasmFile: "/stellarium/stellarium-web-engine.wasm",
        });

        if (disposed) return;

        engineRef.current = engine;
        engineReadyCallbackRef.current?.(engine);
        catalogSearch.clear();
        searchSuggestionsRef.current = [];
        clickTargetsRef.current = [];
        patchWasmMemoryHelpers(engine);
        addOfficialPlanetDataSources(engine);
        configureEngineLandscape(engine);
        configureEngineMilkyWay(engine);
        const milkyway = getEngineModule(engine, "milkyway");
        if (milkyway) {
          for (const alias of ["은하수", "Milky Way", "MilkyWay", "은하수 (Milky Way)"]) {
            searchSuggestionsRef.current.push({
              kind: "milkyWay",
              key: normalizeSearchKey(alias),
              label: "은하수 (Milky Way)",
              obj: milkyway,
              priority: 90,
            });
          }
        }
        setObserverLocation(
          engine,
          initialObserverRef.current.latitude,
          initialObserverRef.current.longitude,
          SEOUL.elevation
        );
        setObservationTime(engine, initialTimeRef.current);
        applyNightSkyDefaults(engine);
        applyDeepSkyMode(engine, false);
        setInitialHorizonView(engine);
        addSolarSystemTargets(
          engine,
          searchSuggestionsRef.current,
          clickTargetsRef.current
        );
        setStatus("ready");

        try {
          setDeepSkySupplementIndex(await loadDeepSkySupplementCatalog());
        } catch (error) {
          console.warn("Deep-sky supplement catalog was not loaded", error);
        }

        await loadBrightStarCatalog(
          engine,
          catalogSearch,
          searchSuggestionsRef.current,
          clickTargetsRef.current,
          stars => { if (!disposed) setHopStars(stars); }
        );
        addFeaturedEngineClickTargets(engine, clickTargetsRef.current);
        if (disposed) return;
      } catch (error) {
        console.error(error);
        if (!disposed) {
          setHopStars([]);
          setStatus("error");
        }
      }
    }

    void start();

    return () => {
      disposed = true;
      for (const outline of milkyWayOutlineRef.current) {
        if (isMilkyWayOutlineAddedRef.current) {
          (engineRef.current?.core as SweObj | undefined)?.remove?.(outline);
        }
        outline.destroy?.();
      }
      milkyWayOutlineRef.current = [];
      isMilkyWayOutlineAddedRef.current = false;
      engineRef.current = null;
      catalogSearch.clear();
      searchSuggestionsRef.current = [];
      clickTargetsRef.current = [];
      constellationLineObjectsRef.current = [];
      isConstellationLineObjectAddedRef.current = false;
      loadedPlanetSurveys.clear();
      if (trackingActivationTimeoutRef.current !== null) {
        window.clearTimeout(trackingActivationTimeoutRef.current);
        trackingActivationTimeoutRef.current = null;
      }
    };
  }, []);

  const submittedLabel = useRef<string | null>(null);
  function updateQuery(value: string) {
    submittedLabel.current = null;
    setQuery(value);

    const key = normalizeSearchKey(value);
    if (!key || key.length < 2) {
      setSuggestions([]);
      return;
    }

    const result = matchingDeepSkyNames(value).map(item => catalogueSuggestion(item, value));
    const compact = key.replace(/ /g, "");
    const others = namedDeepSky(value) ? [] : searchSuggestionsRef.current.filter(item =>
      item.key.includes(key) || (item.key.includes(" ") && item.key.replace(/ /g, "").includes(compact))
    ).map(item => item.key === key ? { ...item, priority: 100 } : item);
    const directStar = catalogSearchRef.current.get(key) ??
      catalogSearchRef.current.get(compact.replace(/^(hip|hd|hr|hyg)0*(\d+)$/, "$1 $2"));
    if (directStar && !others.some(item => item.obj === directStar)) {
      others.push({ obj: directStar, key, label: directStar.name ?? value.trim(), priority: 100 });
    }
    setSuggestions(dedupeSearchSuggestions([...result, ...others])
      .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0))
      .slice(0, 8));
  }

  function setMilkyWayOutlineVisible(visible: boolean) {
    const engine = engineRef.current;
    const core = engine?.core as SweObj | undefined;
    if (!engine || !core) return;
    if (visible && milkyWayOutlineRef.current.length === 0) {
      milkyWayOutlineRef.current = createMilkyWayOutlineObjects(engine);
    }
    if (milkyWayOutlineRef.current.length === 0 || isMilkyWayOutlineAddedRef.current === visible) return;
    for (const outline of milkyWayOutlineRef.current) {
      if (visible) core.add?.(outline);
      else core.remove?.(outline);
    }
    isMilkyWayOutlineAddedRef.current = visible;
    core.update?.();
    engine._core_update?.();
  }

  function focusTarget(target: SweObj, label: string, vector?: number[]) {
    const engine = engineRef.current;
    if (!engine) return;

    // Autocomplete clicks and Enter must take the same photographic path.
    if (getDeepSkySearchCandidates(label).length > 0) {
      setDeepSkyMode(true);
      ensureDssDataSource(engine, loadedPlanetSurveysRef.current);
      applyDeepSkyMode(engine, true);
      engine.zoomTo?.(DEEP_SKY_IMAGE_FOV, 1.2);
    }

    setMilkyWayOutlineVisible(false);
    const nextTarget = { label, obj: target, vector };
    selectedTargetRef.current = nextTarget;
    setHopSelection(previous => ({label, serial: previous.serial + 1}));
    if (toggles.starHop) setIsControlPanelOpen(false);
    hopFovRef.current = null;
    setIsObjectInfoOpen(true);
    if (target.v) setEngineSelection(engine, target);
    else clearEngineSelection(engine);
    trackingTargetRef.current = null;
    if (trackingActivationTimeoutRef.current !== null) {
      window.clearTimeout(trackingActivationTimeoutRef.current);
    }
    addPlanetSurveyIfNeeded(engine, label, loadedPlanetSurveysRef.current);
    submittedLabel.current = label;
    setQuery(displayTitle(label));
    applySelectedInfo(
      getSafeObjectInfo(
        engine,
        target,
        label,
        vector,
        skyBrightness,
        telescopeSettings.apertureMm,
        seeingArcsec,
        isSunAboveHorizon(engine),
        seeingLabel
      )
    );
    releaseCompassForManualView();
    centerTargetOnce(engine, target, vector);
    trackingActivationTimeoutRef.current = window.setTimeout(() => {
      if (!compassFollowingRef.current) trackingTargetRef.current = nextTarget;
      trackingActivationTimeoutRef.current = null;
    }, 1250);
    setSuggestions([]);
  }

  function selectTarget(target: SweObj, label: string, vector?: number[]) {
    const engine = engineRef.current;
    if (!engine) return;

    if (getDeepSkySearchCandidates(label).length > 0) {
      setDeepSkyMode(true);
      ensureDssDataSource(engine, loadedPlanetSurveysRef.current);
      applyDeepSkyMode(engine, true);
    }

    setMilkyWayOutlineVisible(false);
    selectedTargetRef.current = { label, obj: target, vector };
    setHopSelection(previous => ({label, serial: previous.serial + 1}));
    if (toggles.starHop) setIsControlPanelOpen(false);
    hopFovRef.current = null;
    setIsObjectInfoOpen(true);
    setEngineSelection(engine, target);
    cancelTargetTracking();
    addPlanetSurveyIfNeeded(engine, label, loadedPlanetSurveysRef.current);
    submittedLabel.current = label;
    setQuery(displayTitle(label));
    applySelectedInfo(
      getSafeObjectInfo(
        engine,
        target,
        label,
        vector,
        skyBrightness,
        telescopeSettings.apertureMm,
        seeingArcsec,
        isSunAboveHorizon(engine),
        seeingLabel
      )
    );
    setSuggestions([]);
  }

  function clearSelectedTarget() {
    const engine = engineRef.current;
    setMilkyWayOutlineVisible(false);
    submittedLabel.current = null;
    selectedTargetRef.current = null;
    hopFovRef.current = null;
    setHopSelection(previous => ({ label: "", serial: previous.serial+1 }));
    applySelectedInfo(null);
    cancelTargetTracking();
    setSuggestions([]);
    if (engine) {
      clearEngineSelection(engine);
    }
  }

  function focusSuggestion(item: SearchSuggestion) {
    const engine = engineRef.current;
    if (!engine) return;
    if (item.unavailable) return;
    if (item.kind === "deepSky") {
      // Look up one native object on selection, never eight on every keystroke.
      // Coordinates and aliases remain available even with unloaded sky tiles.
      const native = findEngineObject(engine, item.obj.id ?? item.label);
      focusTarget(native ?? item.obj, item.label, item.vector);
      return;
    }
    if (item.kind === "milkyWay") {
      releaseCompassForManualView();
      clearSelectedTarget();
      setIsObjectInfoOpen(false);
      setQuery(item.label);
      focusEngineMilkyWay(engine);
      setMilkyWayOutlineVisible(true);
      return;
    }
    focusTarget(item.obj, item.label, item.vector);
  }

  function cancelTargetTracking() {
    trackingTargetRef.current = null;
    if (trackingActivationTimeoutRef.current !== null) {
      window.clearTimeout(trackingActivationTimeoutRef.current);
      trackingActivationTimeoutRef.current = null;
    }
  }

  function handleCanvasPointerDown(event: PointerEvent<HTMLCanvasElement>) {
    if (mobile) {
      dragStateRef.current = { x: event.clientX, y: event.clientY };
      // Touch gestures must release both active and delayed tracking without
      // clearing the selected target or its information panel.
      cancelTargetTracking();
      if (engineRef.current) releaseTracking(engineRef.current);
    }
    releaseCompassForManualView();
  }

  function handleCanvasMouseDown(event: MouseEvent<HTMLCanvasElement>) {
    dragStateRef.current = {
      x: event.clientX,
      y: event.clientY,
    };
  }

  function handleCanvasMouseMove(event: MouseEvent<HTMLCanvasElement>) {
    if (!trackingTargetRef.current && trackingActivationTimeoutRef.current === null) return;
    if ((event.buttons & 1) !== 1) return;

    const dragDistance = Math.hypot(
      event.clientX - dragStateRef.current.x,
      event.clientY - dragStateRef.current.y
    );

    if (dragDistance > 4) {
      cancelTargetTracking();
    }
  }

  function handleCanvasWheel() {
    cancelTargetTracking();
  }

  function handleCanvasClick(event: MouseEvent<HTMLCanvasElement>) {
    const dragDistance = Math.hypot(
      event.clientX - dragStateRef.current.x,
      event.clientY - dragStateRef.current.y
    );

    if (dragDistance > 6) {
      cancelTargetTracking();
      return;
    }

    const engine = engineRef.current;
    const canvas = canvasRef.current;
    if (!engine || !canvas) return;

    const rect = canvas.getBoundingClientRect();
    const clickX = event.clientX - rect.left;
    const clickY = event.clientY - rect.top;
    const previousSelectionId = selectedTargetRef.current?.obj.v ?? null;

    window.setTimeout(() => {
      const selectionRadius = getClickSelectionRadius(engine);
      const nativeSelection = getEngineSelection(engine);
      if (nativeSelection) {
        const matchedNativeTarget = findMatchingSearchTarget(
          nativeSelection,
          [...clickTargetsRef.current, ...searchSuggestionsRef.current]
        );
        if (nativeSelection.v !== previousSelectionId) {
          const label = labelForObject(
            nativeSelection,
            "Selected object",
            clickTargetsRef.current
          );
          selectTarget(
            nativeSelection,
            matchedNativeTarget?.label ?? label,
            matchedNativeTarget?.vector
          );
          return;
        }

        const nativePoint = projectTargetToScreen(
          engine,
          canvas,
          nativeSelection,
          matchedNativeTarget?.vector
        );
        const nativeDistance = nativePoint
          ? Math.hypot(nativePoint.x - clickX, nativePoint.y - clickY)
          : Number.POSITIVE_INFINITY;
        if (nativeDistance > selectionRadius) {
          clearEngineSelection(engine);
        } else {
          const label = labelForObject(
            nativeSelection,
            "Selected object",
            clickTargetsRef.current
          );
          selectTarget(
            nativeSelection,
            matchedNativeTarget?.label ?? label,
            matchedNativeTarget?.vector
          );
          return;
        }
      }

      const solarSelectionRadius = Math.max(selectionRadius, 70);
      let closest: SearchSuggestion | null = null;
      let closestScore = Number.POSITIVE_INFINITY;

      for (const suggestion of clickTargetsRef.current) {
        const point = projectTargetToScreen(
          engine,
          canvas,
          suggestion.obj,
          suggestion.vector
        );
        if (!point) continue;
        if (
          point.x < -selectionRadius ||
          point.x > rect.width + selectionRadius ||
          point.y < -selectionRadius ||
          point.y > rect.height + selectionRadius
        ) {
          continue;
        }

        const distance = Math.hypot(point.x - clickX, point.y - clickY);
        const allowedRadius = suggestion.priority ? solarSelectionRadius : selectionRadius;
        if (distance > allowedRadius) continue;

        const score = distance / (suggestion.priority ?? 1);
        if (score < closestScore) {
          closest = suggestion;
          closestScore = score;
        }
      }

      if (closest) {
        selectTarget(closest.obj, closest.label, closest.vector);
        return;
      }

      clearSelectedTarget();
    }, 0);
  }

  function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const engine = engineRef.current;
    const term = query.trim();
    if (!engine || !term) return;

    try {
      // Enter on an unchanged short title must keep the selected component.
      const current = selectedTargetRef.current;
      if (current && submittedLabel.current === current.label && term === displayTitle(current.label)) {
        focusTarget(current.obj, current.label, current.vector);
        return;
      }
      const deep = namedDeepSky(term);
      if (deep) {
        focusSuggestion(catalogueSuggestion(deep, term));
        return;
      }
      if (suggestions.length) {
        focusSuggestion(suggestions[0]);
        return;
      }
      const normalizedTerm = normalizeSearchKey(term);
      const selectedTarget =
        selectedTargetRef.current &&
        normalizeSearchKey(selectedTargetRef.current.label) === normalizedTerm
          ? selectedTargetRef.current
          : null;
      const target = selectedTarget?.obj ?? catalogSearchRef.current.get(normalizedTerm)
        ?? findEngineObject(engine, term);
      if (!target) return;
      const matched = clickTargetsRef.current.find(item => item.obj.v === target.v);
      focusTarget(target,
        selectedTarget?.label ?? matched?.label ?? labelForObject(target, term, clickTargetsRef.current),
        selectedTarget?.vector ?? matched?.vector);
    } catch (error) {
      console.error(error);
    }
  }

  const updateSelectedInfo = useCallback(() => {
    const engine = engineRef.current;
    const selected = selectedTargetRef.current;
    if (!engine || !selected) return;

    applySelectedInfo(
      getSafeObjectInfo(
        engine,
        selected.obj,
        selected.label,
        selected.vector,
        skyBrightness,
        telescopeSettings.apertureMm,
        seeingArcsec,
        isSunAboveHorizon(engine),
        seeingLabel
      )
    );
  }, [applySelectedInfo, seeingArcsec, seeingLabel, skyBrightness, telescopeSettings.apertureMm]);

  useEffect(() => {
    updateSelectedInfo();
  }, [updateSelectedInfo]);

  useEffect(() => {
    const { site, time, direction, terrainKey, weather, engineReady } = skyRequest;
    if (!direction || !engineReady || !aboveHorizon || !terrainKey) return;
    const controller = new AbortController();
    const { signal } = controller;
    let refineTimer: number | undefined;
    const timer = window.setTimeout(async () => {
      const moon = engineRef.current ? getLunarContext(engineRef.current, time, site) : null;
      const first = await readDirectionalSky(site, time, direction, weather, moon, signal);
      if (signal.aborted) return;
      // Give every site the physical result before any optional regional refinement.
      if (!first.canRefine) {
        setReading({ ...first, request: skyRequest });
        return;
      }
      setReading({ ...first, request: skyRequest });
      // Let moving targets settle before starting the costly second pass.
      const refine = async () => {
        if (signal.aborted || document.hidden) return;
        document.removeEventListener("visibilitychange", refine);
        setReading({ ...first, source: first.source + " · 지역 보정 중", request: skyRequest });
        const precise = await readDirectionalSky(site, time, direction, weather, moon, signal, true);
        if (!signal.aborted) setReading({ ...(precise.sqm == null ? first : precise), request: skyRequest });
      };
      refineTimer = window.setTimeout(() => {
        if (document.hidden) {
          document.addEventListener("visibilitychange", refine);
          signal.addEventListener("abort", () => document.removeEventListener("visibilitychange", refine), {once:true});
        } else void refine();
      }, 700);
    }, 180);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(refineTimer);
      controller.abort();
    };
  }, [skyRequest, aboveHorizon, skyRetry]);

  useEffect(() => {
    if (!mobile) return;
    const flags = document.documentElement.dataset;
    flags.skyIdle = !compassFollowing && (isTimePaused || timeSpeedIndex === 0) ? "1" : "0";
    return () => { delete flags.skyIdle; };
  }, [mobile, compassFollowing, isTimePaused, timeSpeedIndex]);

  const applyObservationTime = useCallback((value: string | Date) => {
    const engine = engineRef.current;
    if (!engine) return false;

    if (setObservationTime(engine, value)) {
      return true;
    }

    return false;
  }, []);

  useEffect(() => {
    if (status !== "ready") return;

    let frameId = 0;

    const tick = () => {
      const now = performance.now();
      const lastTick = lastTickRef.current ?? now;
      const elapsedSeconds = (now - lastTick) / 1000;
      lastTickRef.current = now;

      const engine = engineRef.current;
      const lastStarCatalogUpdate = lastStarCatalogUpdateRef.current ?? 0;
      if (engine) {
        if (!compassFollowingRef.current) keepHorizonLevel(engine);
        limitSkyFieldOfView(engine);
      }
      if (engine && now - lastStarCatalogUpdate >= 600) {
        lastStarCatalogUpdateRef.current = now;
        updateVisibleStarCatalog(engine, clickTargetsRef.current);
      }

      if (isTimePaused) {
        frameId = window.requestAnimationFrame(tick);
        return;
      }

      const speed = TIME_SPEEDS[timeSpeedIndex] ?? TIME_SPEEDS[0];
      simulatedTimeRef.current = new Date(
        simulatedTimeRef.current.getTime() +
          elapsedSeconds * speed.multiplier * timeDirection * 1000
      );

      applyObservationTime(simulatedTimeRef.current);
      const trackingTarget = trackingTargetRef.current;
      if (engine && trackingTarget && !compassFollowingRef.current) {
        centerTarget(engine, trackingTarget.obj, trackingTarget.vector, 0, false);
      }

      const lastTimeDisplayUpdate = lastTimeDisplayUpdateRef.current ?? 0;
      if (
        !isEditingTime &&
        now - lastTimeDisplayUpdate >= TIME_DISPLAY_UPDATE_INTERVAL_MS
      ) {
        lastTimeDisplayUpdateRef.current = now;
        const nextTime = toDateTimeLocalValue(simulatedTimeRef.current);
        setTimeDraft(nextTime);
        updateSelectedInfo();
      }

      frameId = window.requestAnimationFrame(tick);
    };

    frameId = window.requestAnimationFrame(tick);

    return () => {
      lastTickRef.current = null;
      lastTimeDisplayUpdateRef.current = null;
      lastStarCatalogUpdateRef.current = null;
      window.cancelAnimationFrame(frameId);
    };
  }, [
    applyObservationTime,
    deepSkyMode,
    isEditingTime,
    isTimePaused,
    observerLocation,
    status,
    timeSpeedIndex,
    timeDirection,
    updateSelectedInfo,
  ]);

  function handleTimeChange(value: string) {
    setTimePickerDraft(value);
    setIsEditingTime(true);
  }

  function openTimePicker() {
    const draft = parseDateTimeLocalValue(timeDraft);
    setTimePickerDraft(timeDraft);
    setTimePickerMonth(new Date(draft.getFullYear(), draft.getMonth(), 1));
    setIsEditingTime(true);
    setIsTimePickerOpen(true);
  }

  function updateDraftDate(nextDate: Date) {
    const current = parseDateTimeLocalValue(timePickerDraft);
    const updated = new Date(nextDate);
    updated.setHours(current.getHours(), current.getMinutes(), 0, 0);
    handleTimeChange(toDateTimeLocalValue(updated));
  }

  function updateDraftTime(part: "hour" | "minute", value: string) {
    const current = parseDateTimeLocalValue(timePickerDraft);
    const nextValue = Number(value);
    if (!Number.isFinite(nextValue)) return;

    if (part === "hour") {
      current.setHours(nextValue);
    } else {
      current.setMinutes(nextValue);
    }
    current.setSeconds(0, 0);
    handleTimeChange(toDateTimeLocalValue(current));
  }

  function handleApplyTime() {
    const selectedTime = new Date(timePickerDraft);
    if (!Number.isFinite(selectedTime.getTime())) return;

    const appliedTime = toDateTimeLocalValue(selectedTime);
    simulatedTimeRef.current = selectedTime;
    lastTickRef.current = performance.now();
    setIsEditingTime(false);
    setIsTimePickerOpen(false);
    setTimeDraft(appliedTime);
    applyObservationTime(selectedTime);
  }

  function handleUseCurrentTime() {
    const now = new Date();
    simulatedTimeRef.current = now;
    lastTickRef.current = performance.now();
    const current = toDateTimeLocalValue(now);
    setIsEditingTime(false);
    setIsTimePickerOpen(false);
    setTimeDraft(current);
    setTimePickerDraft(current);
    applyObservationTime(now);
  }

  const lastLiveRequest = useRef(0);
  useEffect(() => {
    if (!liveRequest || lastLiveRequest.current === liveRequest) return;
    lastLiveRequest.current = liveRequest;
    setTimeSpeedIndex(0);
    setTimeDirection(1);
    setIsTimePaused(false);
    handleUseCurrentTime();
    updateSelectedInfo();
  }, [liveRequest, updateSelectedInfo]);

  async function handleToggle(name: DisplayToggleName, enabled?: boolean) {
    const engine = engineRef.current;
    if (!engine) return;
    const nextValue = enabled ?? !toggles[name];
    setToggles((current) => ({ ...current, [name]: nextValue }));

    if (name === "starHop") {
      const selected = selectedTargetRef.current;
      if (nextValue && selected) setIsControlPanelOpen(false);
      if (!nextValue && selected && hopFovRef.current !== null) {
        centerTarget(engine, selected.obj, selected.vector, 0.45);
        engine.zoomTo?.(hopFovRef.current, 0.45);
        hopFovRef.current = null;
      }
      return;
    }
    if (name === "annualTrajectory") return;
    trySetAllValues(engine, TOGGLE_PATHS[name], nextValue);
    if (name === "constellationLines") {
      trySetValue(engine, ["constellations.show_only_pointed"], false);
      getEngineModule(engine, "skycultures")?.update?.();
      getEngineModule(engine, "constellations")?.update?.();
      if (nextValue && constellationLineObjectsRef.current.length === 0) {
        constellationLineObjectsRef.current =
          await createConstellationLineObjects(engine);
      }
      setConstellationLineObjectVisible(
        engine,
        constellationLineObjectsRef.current,
        nextValue,
        isConstellationLineObjectAddedRef
      );
    }
  }

  function handleDeepSkyModeToggle() {
    const engine = engineRef.current;
    const nextValue = !deepSkyMode;
    setDeepSkyMode(nextValue);
    if (engine) {
      if (nextValue) {
        ensureDssDataSource(engine, loadedPlanetSurveysRef.current);
      }
      applyDeepSkyMode(engine, nextValue);
    }
  }

  function handleTimePlayPauseToggle() {
    lastTickRef.current = performance.now();
    setIsTimePaused((current) => !current);
  }

  function stepTimeSpeed(direction: 1 | -1) {
    lastTickRef.current = performance.now();
    setTimeSpeedIndex((current) =>
      !isTimePaused && timeDirection === direction
        ? (current + 1) % TIME_SPEEDS.length
        : current
    );
    setTimeDirection(direction);
    setIsTimePaused(false);
  }

  function handleTimeForwardStep() {
    stepTimeSpeed(1);
  }

  function handleTimeReverseStep() {
    stepTimeSpeed(-1);
  }

  function handleTelescopeSettingsChange(nextSettings: TelescopeSettings) {
    setEquipment(current => ({ ...current, telescope: nextSettings }));
  }

  function handleTelescopeSettingsSave() {
    saveActiveEquipment(equipment);
  }

  function handleApplyLocation(location: ObserverLocation, name?: string) {
    const engine = engineRef.current;
    if (!engine) return false;

    if (!setObserverLocation(engine, location.latitude, location.longitude)) {
      return false;
    }

    releaseCompassForManualView();
    setObserverLocationState(location);
    const locationName = (name?.trim() || "선택한 위치").slice(0, 200);
    setLocationQuery(locationName);
    initialObserverRef.current = location;
    try { setLocationStorageWarning(!saveObserver(window.localStorage, { ...location, name: locationName })); }
    catch { setLocationStorageWarning(true); }
    applyObservationTime(simulatedTimeRef.current);

    const selected = selectedTargetRef.current;
    if (selected) {
      applySelectedInfo(
        getSafeObjectInfo(
          engine,
          selected.obj,
          selected.label,
          selected.vector,
          skyBrightness,
          telescopeSettings.apertureMm,
          seeingArcsec,
          isSunAboveHorizon(engine),
          undefined
        )
      );
    }

    return true;
  }

  return (
    <main className={styles.shell}>
      {locationStorageWarning && <p role="status" className={styles.error}>선택한 장소를 저장하지 못했습니다. 앱 저장 공간을 확인해 주세요.</p>}
      <div className={`${styles.skyViewport} ${fieldOfView.preview ? styles.instrumentViewport : ""} ${fieldOfView.preview?.mode === "eyepiece" ? styles.eyepieceViewport : ""}`}
        style={fieldOfView.preview ? { "--optical-aspect": fieldOfView.preview.aspect } as CSSProperties : undefined}
        aria-label={fieldOfView.preview ? `${fieldOfView.preview.mode === "camera" ? "카메라" : "접안렌즈"} 시야` : "관측 하늘"}>
      <canvas
        ref={canvasRef}
        className={styles.canvas}
        onPointerDown={handleCanvasPointerDown}
        onMouseDown={handleCanvasMouseDown}
        onMouseMove={handleCanvasMouseMove}
        onWheel={handleCanvasWheel}
        onClick={handleCanvasClick}
      />
      {toggles.starHop && !fieldOfView.preview && (
        <StarHopOverlay key={hopSelection.serial} engineRef={engineRef} stars={hopStars}
          selectedName={hopSelection.label || selectedInfo?.name}
          target={namedDeepSky(hopSelection.label) ?? (selectedInfo ?
            (namedDeepSky(selectedInfo.name) ?? selectedInfo.aliases.map(namedDeepSky).find(Boolean)) : undefined)}
          showGround={toggles.ground}
          onClose={() => void handleToggle("starHop", false)}
          onHideGround={() => void handleToggle("ground", false)}
          onAim={(vector, fov) => {
            const engine = engineRef.current, selected = selectedTargetRef.current;
            if (!engine || !selected) return;
            hopFovRef.current ??= getCoreNumber(engine, "fov", DEEP_SKY_IMAGE_FOV);
            cancelTargetTracking();
            releaseCompassForManualView();
            centerTarget(engine, selected.obj, vector, 0.45);
            engine.zoomTo?.(fov, 0.45);
          }} />
      )}
      <AnnualTrajectoryOverlay engineRef={engineRef} targetRef={selectedTargetRef} timeRef={simulatedTimeRef}
        enabled={status === "ready" && toggles.annualTrajectory} showGround={toggles.ground} />
      <ConstellationLabelsOverlay engineRef={engineRef}
        enabled={status === "ready" && toggles.constellationLines} showGround={toggles.ground} />
      </div>
      {fieldOfView.preview && <header className={styles.instrumentHeading}>
        <div><strong>{fieldOfView.preview.mode === "camera" ? "카메라 시야" : "접안렌즈 시야"}</strong><span>{fieldOfView.preview.mode === "camera" ? cameraFieldLabel : eyepieceFieldLabel}</span></div>
        <button type="button" onClick={fieldOfView.close} aria-label="장비 시야 닫기" title="닫기 · Esc">×</button>
      </header>}

      {!fieldOfView.preview && <button
        type="button"
        className={styles.panelToggle}
        onClick={() => setIsControlPanelOpen((current) => !current)}
        aria-label={isControlPanelOpen ? "관측 패널 닫기" : "관측 패널 열기"}
        aria-expanded={isControlPanelOpen}
        title={isControlPanelOpen ? "관측 패널 닫기" : "관측 패널 열기"}
      >
        <span aria-hidden="true" />
      </button>}

      {isControlPanelOpen && !fieldOfView.preview && (
        <SkyViewerControls
          weatherPanel={<PersonalWeatherPanel weather={weather} seeing={automaticSeeing} location={observerLocation} locationName={locationQuery}
            observationTime={new Date(skyBrightnessTimeKey)} modelSource={weatherModelSource} terrain={terrain} />}
          calendarDays={calendarDays}
          deepSkyMode={deepSkyMode}
          formatDisplayDateTime={formatDisplayDateTime}
          isTimePaused={isTimePaused}
          isTimePickerOpen={isTimePickerOpen}
          locationName={locationQuery}
          observerLocation={observerLocation}
          query={query}
          status={status}
          statusText={statusText}
          suggestions={suggestions}
          timeDraft={timeDraft}
          timeDraftDate={timeDraftDate}
          timePickerMonth={timePickerMonth}
          timeDirection={timeDirection}
          toggles={toggles}
          weekdayLabels={WEEKDAY_LABELS}
          onApplyLocation={handleApplyLocation}
          onApplyTime={handleApplyTime}
          onDeepSkyModeToggle={handleDeepSkyModeToggle}
          onDraftDateChange={updateDraftDate}
          onDraftTimeChange={updateDraftTime}
          onOpenTimePicker={openTimePicker}
          onQueryChange={updateQuery}
          onSearchSubmit={handleSearch}
          onSuggestionSelect={focusSuggestion}
          onTimeForwardStep={handleTimeForwardStep}
          onTimePlayPauseToggle={handleTimePlayPauseToggle}
          onTimeReverseStep={handleTimeReverseStep}
          onTimePickerMonthChange={setTimePickerMonth}
          onToggle={handleToggle}
          onUseCurrentTime={handleUseCurrentTime}
        />
      )}

      <SkyViewerToolbar
        compassControl={compassControl}
        onAppUpdate={onAppUpdate}
        appVersion={appVersion}
        backgrounds={backgrounds}
        onShowGround={() => handleToggle("ground", true)}
        deepSkyMode={deepSkyMode}
        isEngineReady={status === "ready"}
        telescopeSettings={telescopeSettings}
        cameraSettings={equipment.camera}
        eyepieceSettings={equipment.eyepiece ?? EMPTY_EYEPIECE}
        onEyepieceSettingsChange={eyepiece => setEquipment(current => ({ ...current, eyepiece }))}
        selectedFilter={equipment.filter}
        onCameraSettingsChange={camera => setEquipment(current => ({ ...current, camera }))}
        onFilterChange={filter => setEquipment(current => ({ ...current, filter }))}
        onEquipmentApply={(next: EquipmentSettings) => { saveActiveEquipment(next); setEquipment(next); }}
        fieldOfViewStage={fieldOfView.stage}
        fieldOfViewLabel={cameraFieldLabel}
        fieldOfViewMessage={fieldOfView.message}
        onFieldOfViewToggle={fieldOfView.toggle}
        onFieldOfViewMessageDismiss={fieldOfView.dismissMessage}
        eyepieceFieldOfViewStage={fieldOfView.eyepieceStage}
        eyepieceFieldOfViewLabel={eyepieceFieldLabel}
        eyepieceFieldOfViewMessage={fieldOfView.eyepieceMessage}
        onEyepieceFieldOfViewToggle={fieldOfView.toggleEyepiece}
        toggles={toggles}
        onDeepSkyModeToggle={handleDeepSkyModeToggle}
        onTelescopeSettingsSave={handleTelescopeSettingsSave}
        onTelescopeSettingsChange={handleTelescopeSettingsChange}
        onToggle={handleToggle}
      />

      {!toggles.starHop && !fieldOfView.preview && <CalculationInfoPanel
        fields={selectedInfo ? [
          ...selectedInfo.calculationFields.map(([label, value]): [string,string] => {
            if (label !== "사용된 하늘 밝기") return [label,value];
            return [label, skyBrightness !== null ? skyBrightness.toFixed(2) + " mag/arcsec²" :
              isSkyBrightnessLoading ? "계산 중" : "계산값 없음"];
          }),
          ["자료", weatherModelSource],
          ...(weatherHistory.message ? [["과거 기상", (weatherHistory.outside ? "API 조회 범위 밖 · " : "") + weatherHistory.source] as [string,string]] : []),
          ["계산 시각", formatDisplayDateTime(skyBrightnessTimeKey).slice(0,-3)],
          ["계산 방향", !hasDirection ? "해당 없음" :
            skyBrightnessDirection?.altitude === 90 ? "천정 · 고도 90°" :
            "방위 " + skyBrightnessDirection?.azimuth + "° · 고도 " + skyBrightnessDirection?.altitude + "°"],
        ] : []}
        onRetry={activeSky?.retry ? () => { setReading(null); retrySky(n => n+1); } : undefined}
        isSkyBrightnessLoading={isSkyBrightnessLoading}
      />}
      {!toggles.starHop && !fieldOfView.preview && <ObjectInfoPanel info={isObjectInfoOpen && selectedInfo ? {
        ...selectedInfo,
        name: displayTitle(hopSelection.label || selectedInfo.name),
        calculationFields: skyBrightness === null
          ? selectedInfo.calculationFields.filter(([key]) => !["관측 난이도","난이도 설명","사용된 하늘 밝기"].includes(key))
          : selectedInfo.calculationFields,
        physicalFields: selectedInfo.physicalFields.filter(([key]) =>
          !["관측 난이도","난이도 설명","사용된 하늘 밝기"].includes(key)),
      } : null} onClose={() => setIsObjectInfoOpen(false)} />}
    </main>
  );
}
