import { representativeName } from "./deepSkyNames";
import type { SkyRecord } from "./deepSkyNames";
import type { BrightStar } from "./types";

export type Waypoint = { label: string; vector: number[]; mag: number | null; hip?: number | null };
const rad = Math.PI / 180;
const directions = ["북", "북동", "동", "남동", "남", "남서", "서", "북서"];

export function unit(ra: number, dec: number) {
  return [Math.cos(dec*rad)*Math.cos(ra*rad), Math.cos(dec*rad)*Math.sin(ra*rad), Math.sin(dec*rad)];
}

export function separation(a: number[], b: number[]) {
  const cosine = a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  return Math.acos(Math.min(1,Math.max(-1,cosine))) / rad;
}

// Position angle measured from celestial north towards increasing right ascension.
export function leg(a: number[], b: number[]) {
  const ra = Math.atan2(a[1], a[0]);
  const east = -Math.sin(ra)*b[0]+Math.cos(ra)*b[1];
  const north = Math.hypot(a[0],a[1])*b[2]-a[2]*(Math.cos(ra)*b[0]+Math.sin(ra)*b[1]);
  const angle = (Math.atan2(east, north)/rad+360)%360;
  return { degrees: separation(a,b), direction: directions[Math.round(angle/45)%8], angle };
}

export function guideStars(stars: BrightStar[]): Waypoint[] {
  return stars.filter(s => s.vmag <= 5.5 && [s.vmag,s.ra,s.dec].every(Number.isFinite))
    .map(s => ({
      hip: s.hip, label: s.name.trim().replace(/\s+/g, " "), mag: s.vmag, vector: unit(s.ra,s.dec),
    }));
}

export function hopGoal(item?: SkyRecord): Waypoint | null {
  if (!item || item.historical || item.ra == null || item.dec == null) return null;
  return { label: representativeName(item), mag: null, vector: unit(item.ra,item.dec) };
}

// Work outwards from the destination. Only actual HYG stars can be waypoints.
// A leg always brings the observer closer and must fit inside a 5° finder field.
export function planHops(stars: Waypoint[], goal: Waypoint): Waypoint[] {
  const nodes = stars.filter(s => s.mag !== null && s.mag <= 5.5)
    .map(s => ({ star: s, distance: separation(s.vector,goal.vector) }))
    .filter(n => n.distance >= 0.15 && n.distance <= 22)
    .sort((a,b) => a.distance-b.distance);
  const paths = [{ star:goal, distance:0, cost:0, path:[goal] }];
  let choice: Waypoint[] = [], best = Infinity;
  for (const {star, distance} of nodes) {
    let suffix: Waypoint[] = [], min = Infinity;
    for (const p of paths) {
      if (p.path.length > 6 || distance-p.distance < 0.12 || distance-p.distance > 5) continue;
      const span = separation(star.vector, p.star.vector);
      if (span > 5) continue;
      // Prefer short, easily identified hops over long gaps and faint stars.
      const cost = p.cost + 0.85 + (span/2.25)**2 + Math.max(0,star.mag!-3.5)*0.42;
      if (cost < min) { min=cost; suffix=p.path; }
    }
    if (!suffix.length) continue;
    const path=[star,...suffix];
    paths.push({star, distance, cost:min, path});
    const score = min + star.mag!*1.15;
    if (star.mag! <= 3.5 && score < best) { choice=path; best=score; }
  }
  return choice;
}

export function routeView(path: Waypoint[], step: number) {
  const nodes = step === 0 ? path : path.slice(step-1,step+1);
  const mid = [0,1,2].map(i => nodes.reduce((sum,node) => sum+node.vector[i],0));
  const center = mid.map(v => v/Math.hypot(...mid));
  const radius = Math.max(...nodes.map(n => separation(n.vector,center)));
  return {center, fov: Math.max(2.4,radius*3.65)*rad};
}
