import { modelResponses, type WeatherLocation, type WeatherSnapshot } from "./meteoblue";
import type { SkyBrightnessDirection } from "@/components/SkyViewer/difficulty";
import type { getLunarContext } from "@/components/SkyViewer/coordinates";

export type SkyReading = { sqm: number | null; source: string; canRefine?: boolean };
const missing: Record<string,string> = {
  direction: "천체를 선택하세요",
  horizon: "지평선 아래",
  daylight: "태양 고도 −5° 초과 · 야간 계산 범위 밖",
  moon: "달 위치를 확인할 수 없음",
  terrain: "지형·야간광 확인 필요",
  calculation: "방향별 계산 실패",
};

export async function readDirectionalSky(
  location: WeatherLocation, time: Date, direction: SkyBrightnessDirection,
  weather: WeatherSnapshot | null, moon: ReturnType<typeof getLunarContext>,
  signal: AbortSignal, refine = false
): Promise<SkyReading> {
  const failed = (reason: string): SkyReading => ({ sqm: null, source: missing[reason] ?? missing.calculation });
  if (direction.altitude == null || direction.azimuth == null) return failed("direction");
  if (direction.altitude <= 0) return failed("horizon");
  if (!moon) return failed("moon");
  try {
    const response = await fetch("/api/research/evaluate", {
      method: "POST", headers: { "Content-Type": "application/json" }, signal,
      body: JSON.stringify({
        location, datetime: time.toISOString(), altitude: direction.altitude,
        azimuth: direction.azimuth, responses: weather ? modelResponses(weather) : {},
        astronomy: moon, ...(refine ? { refine: true } : {}),
      }),
    });
    if (!response.ok) return failed("calculation");
    const data = await response.json();
    if (data?.assetsReady !== true || !["black-marble-dem", "sqm-l-directional"].includes(data.source)
      || !Number.isFinite(data.sqm) || data.sqm < 8 || data.sqm > 23) return failed(data?.reason);
    const env = data.environment;
    const parts = [data.source === "sqm-l-directional" ? "SQM-L 방향 보정" : "위성 야간광·지형"];
    if (env?.assumedClear) parts.push("맑은 하늘 기준");
    if (env?.assumedAod) parts.push("AOD 0.30 가정");
    if (env?.assumedCloudBase) parts.push("구름 높이 2 km 가정");
    return { sqm: data.sqm, source: parts.join(" · "), canRefine: data.canRefine === true };
  } catch {
    return failed("calculation");
  }
}
