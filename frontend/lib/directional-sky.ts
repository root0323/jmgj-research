import { modelResponses, type WeatherLocation, type WeatherSnapshot } from "./meteoblue";
import type { SkyBrightnessDirection } from "@/components/SkyViewer/difficulty";
import type { getLunarContext } from "@/components/SkyViewer/coordinates";

export type SkyReading = { sqm: number | null; source: string; canRefine?: boolean; retry?: boolean };

/** Keep the current calculation while the sky ray remains within half a degree
 * of its original position. Longitude alone is ill-conditioned at the pole. */
export function stableSkyDirection(
  current: SkyBrightnessDirection | null, altitude?: number | null, azimuth?: number | null
): SkyBrightnessDirection | null {
  if (altitude == null || !Number.isFinite(altitude) || Math.abs(altitude) > 90) return null;
  if (altitude === 90) return current?.altitude === 90 && current.azimuth === 0 ? current : {altitude, azimuth:0};
  if (azimuth == null || !Number.isFinite(azimuth)) return null;
  const rad = Math.PI / 180;
  if (current?.altitude != null && current.azimuth != null && (current.altitude > 0) === (altitude > 0)) {
    const h = Math.sin((altitude-current.altitude)*rad/2)**2 +
      Math.cos(altitude*rad)*Math.cos(current.altitude*rad)*Math.sin((azimuth-current.azimuth)*rad/2)**2;
    if (h < Math.sin(.25*rad)**2) return current;
  }
  const rounded = Math.round(altitude * 100) / 100;
  return {altitude: rounded || altitude, azimuth: rounded === 90 ? 0 : ((Math.round(azimuth*100)%36000+36000)%36000)/100};
}

const missing: Record<string,string> = {
  direction: "천체를 선택하세요",
  horizon: "지평선 아래",
  daylight: "태양 고도 −5° 초과 · 야간 계산 범위 밖",
  moon: "달 위치를 확인할 수 없음",
  terrain: "지형·야간광 확인 필요",
  calculation: "방향별 계산 실패",
  timeout: "계산 시간 초과",
};

// Keep the native bridge payload independent of unrelated weather packages.
export function skyResponses(snapshot: WeatherSnapshot) {
  const responses = modelResponses(snapshot);
  const result: Record<string,unknown> = {};
  for (const [key,field] of [["p2","aod550"],["p3","totalcloudcover"],["p4","convectivecloudbase_pressure"]]) {
    const raw = responses[key] as Record<string, Record<string,unknown>>;
    for (const name of ["gfsensemble_1h","data_1h","data_3h"]) {
      const block = raw?.[name];
      if (!block || !Array.isArray(block.time) || !Array.isArray(block[field])) continue;
      result[key] = { [name]: { time:block.time, [field]:block[field] } };
      break;
    }
  }
  return result;
}

export async function readDirectionalSky(
  location: WeatherLocation, time: Date, direction: SkyBrightnessDirection,
  weather: WeatherSnapshot | null, moon: ReturnType<typeof getLunarContext>,
  signal: AbortSignal, refine = false
): Promise<SkyReading> {
  const failed = (reason: string): SkyReading => ({ sqm: null, source: missing[reason] ?? missing.calculation, retry: !reason || reason === "timeout" || reason === "calculation" });
  if (direction.altitude == null || direction.azimuth == null) return failed("direction");
  if (direction.altitude <= 0) return failed("horizon");
  if (!moon) return failed("moon");
  try {
    const response = await fetch("/api/research/evaluate", {
      method: "POST", headers: { "Content-Type": "application/json", "X-AstroSky-Directional": "1" }, signal,
      body: JSON.stringify({
        location, datetime: time.toISOString(), altitude: direction.altitude,
        azimuth: direction.azimuth, responses: weather ? skyResponses(weather) : {},
        astronomy: moon, ...(refine ? { refine: true } : {}),
      }),
    });
    if (!response.ok) return failed(response.status === 504 ? "timeout" : "calculation");
    const data = await response.json();
    if (data?.assetsReady !== true || !["black-marble-dem", "sqm-l-directional"].includes(data.source)
      || !Number.isFinite(data.sqm) || data.sqm < 8 || data.sqm > 23) return failed(data?.reason);
    const env = data.environment;
    const parts = [data.source === "sqm-l-directional" ? "SQM-L 방향 보정" : "위성 야간광·지형"];
    if (env?.assumedClear) parts.push("맑은 하늘 기준");
    if (env?.assumedAod) parts.push("AOD 0.30 가정");
    if (env?.assumedCloudBase) parts.push("구름 높이 2 km 가정");
    else if (env?.cloudBaseAtSite) parts.push("관측지 부근 낮은 구름 · 높이 하한 0.1 km 적용");
    else if (Number.isFinite(env?.cloudBaseAboveSiteKm)) parts.push("관측지 위 구름 높이 " + env.cloudBaseAboveSiteKm.toFixed(2) + " km");
    return { sqm: data.sqm, source: parts.join(" · "), canRefine: data.canRefine === true };
  } catch {
    return failed("calculation");
  }
}
