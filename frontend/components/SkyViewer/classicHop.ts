import type { SkyRecord } from "./deepSkyNames";
import type { Waypoint } from "./starHop";
import { leg, separation } from "./starHop";

// Guide references are listed in dataSources.ts. HIP numbers refer to the
// bundled HYG coordinates. Fractions are practical estimates along the arc,
// not replacements for the target's catalogue position.
type Rule = readonly [ids: string, a: number, b: number, numerator: number, denominator: number, source: string];
export const guides: readonly Rule[] = [
  ["NGC2238 NGC2237 NGC2246 NGC2239", 27989, 37279, 1, 3, "rose"],
  ["NGC1499", 15863, 21421, 2, 5, "cal"],
  ["B33 IC434", 26727, 27366, 1, 12, "fas"],
  ["M42 M43", 26237, 26241, 1, 2, "sword"],
  ["M31 M32 M110", 5447, 4436, 2, 1, "fas"],
  ["M33", 4436, 5447, 3, 1, "fas"],
  ["M81 M82", 58001, 54061, 2, 1, "fas"],
  ["M13", 81833, 81693, 1, 3, "fas"],
  ["M57", 93194, 92420, 3, 5, "ring"],
  ["M3", 69673, 63125, 1, 2, "mar"],
  ["M4", 80763, 80112, 1, 2, "antares"],
  ["M44", 42911, 42806, 1, 2, "fas"],
  ["C14 NGC869 NGC884", 6686, 14328, 1, 2, "fas"],
  ["M35", 31681, 25428, 1, 2, "fas"],
  ["M15", 109427, 107315, 3, 2, "fas"],
  ["M2", 113963, 109427, 7, 4, "fas"],
  ["M7", 85927, 88635, 1, 2, "fas"],
  ["M6", 92855, 89931, 2, 1, "fas"],
  ["M8 M20 M21", 92855, 90496, 2, 1, "mar"],
  ["M27", 98920, 95947, 1, 4, "fas"],
  ["M11", 97649, 95501, 5, 2, "fas"],
  ["M34", 14576, 9640, 1, 2, "fas"],
  ["NGC457", 8886, 6686, 3, 2, "fas"],
  ["M51", 67301, 63125, 1, 4, "mar"],
  ["M101", 65378, 67301, 0, 1, "pin"],
  ["M45", 26311, 21421, 8, 5, "mar"],
  ["M1", 26451, 25428, 1, 7, "mar"],
  ["M36 M37", 25428, 28380, 1, 2, "mar"],
  ["M38", 24608, 25428, 2, 3, "mar"],
  ["M67", 49669, 37279, 1, 2, "mar"],
  ["M95 M96 M105", 49669, 57632, 1, 3, "mar"],
  ["M65 M66 NGC3628", 54879, 55642, 1, 2, "mar"],
  ["M84 M86 M87", 57632, 63608, 1, 2, "mar"],
  ["M102", 80331, 67301, 1, 2, "mar"],
  ["M64", 63125, 63608, 3, 5, "mar"],
  ["M106", 54061, 58001, 7, 4, "mar"],
  ["M56", 93194, 95947, 1, 2, "mar"],
  ["M71", 98337, 97365, 1, 2, "mar"],
  ["M79", 25985, 25606, 5, 2, "mar"],
  ["M30", 113368, 100345, 1, 2, "mar"],
  ["M70", 90185, 93506, 1, 2, "mar"],
  ["M16 IC4703", 90185, 89931, 9, 2, "mar"],
  ["M17 M18", 90185, 89931, 4, 1, "mar"],
  ["M24", 90185, 89931, 7, 2, "mar"],
  ["M83", 65474, 68933, 3, 4, "mar"],
  ["M59 M60", 63608, 57632, 1, 4, "mar"],
  ["NGC2169", 29426, 29038, 1, 2, "hp"],
  ["M97 M108", 53910, 58001, 1, 4, "mar"],
  ["M104", 60965, 64238, 2, 5, "som"],
  ["NGC7000", 104060, 102098, 1, 4, "na"],
  ["NGC6888", 100453, 95947, 1, 6, "fas"],
  ["M72", 109074, 106278, 2, 1, "mar"],
  ["M55", 89931, 93506, 2, 1, "mar"],
  ["M63", 67301, 63125, 2, 3, "mar"],
  ["IC5070", 102098, 104060, 1, 2, "fas"],
  ["NGC2024", 26727, 27989, 1, 40, "fas"],
];

const rules = new Map<string, Rule>();
for (const row of guides) for (const id of row[0].split(" ")) rules.set(id, row);

const names: Record<number,string> = {
  27989: "베텔게우스",
  37279: "프로키온",
  15863: "미르파크",
  21421: "알데바란",
  26727: "알니타크",
  27366: "사이프",
  26237: "오리온자리 42",
  26241: "하티사",
  5447: "미라크",
  4436: "안드로메다자리 μ",
  58001: "페크다",
  54061: "두베",
  81833: "헤르쿨레스자리 η",
  81693: "헤르쿨레스자리 ζ",
  93194: "술라파트",
  92420: "셸리아크",
  69673: "아크투루스",
  63125: "코르 카롤리",
  80763: "안타레스",
  80112: "알니야트",
  42911: "게자리 δ",
  42806: "게자리 γ",
  6686: "루크바",
  14328: "페르세우스자리 γ",
  31681: "알헤나",
  25428: "엘나스",
  109427: "비함",
  107315: "에니프",
  113963: "마르카브",
  85927: "샤울라",
  88635: "알나슬",
  92855: "눈키",
  89931: "카우스 메디아",
  90496: "카우스 보레알리스",
  98920: "화살자리 η",
  95947: "알비레오",
  97649: "알타이르",
  95501: "독수리자리 δ",
  14576: "알골",
  9640: "알마크",
  8886: "세긴",
  67301: "알카이드",
  65378: "미자르",
  26311: "알닐람",
  26451: "황소자리 ζ",
  28380: "마하심",
  24608: "카펠라",
  49669: "레굴루스",
  57632: "데네볼라",
  54879: "체르탄",
  55642: "사자자리 ι",
  63608: "빈데미아트릭스",
  80331: "용자리 η",
  98337: "화살자리 γ",
  97365: "화살자리 δ",
  25985: "아르네브",
  25606: "니할",
  113368: "포말하우트",
  100345: "다비흐",
  90185: "카우스 아우스트랄리스",
  93506: "아셀라",
  65474: "스피카",
  68933: "멘켄트",
  29426: "오리온자리 ξ",
  29038: "오리온자리 ν",
  53910: "메라크",
  60965: "알고라브",
  64238: "처녀자리 θ",
  104060: "백조자리 ξ",
  102098: "데네브",
  100453: "사드르",
  109074: "사달멜리크",
  106278: "사달수드",
};

const rad = Math.PI/180;
const normalize = (v: number[]) => v.map(x => x / Math.hypot(...v));

// Spherical interpolation also handles extrapolation through the second star.
export function onArc(a: number[], b: number[], t: number) {
  const angle = separation(a,b)*rad;
  if (angle < 1e-8) return a;
  return normalize(a.map((x,i) => x*Math.sin((1-t)*angle) + b[i]*Math.sin(t*angle)));
}

// On a sphere the two equal-side vertices lie on opposite sides of the
// great circle. Pick the side with the intended target, not the other one.
function triangle(a: number[], b: number[], goal: number[]) {
  const mid = onArc(a,b,0.5);
  const normal = normalize([a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]);
  const angle = separation(a,b)*rad;
  const c = Math.cos(angle)/Math.cos(angle/2);
  const side = normal.reduce((s,x,i) => s+x*goal[i],0) < 0 ? -1 : 1;
  return mid.map((x,i) => x*c + side*normal[i]*Math.sqrt(1-c*c));
}

function distanceText(value: number) {
  return value < 0.5 ? (value*60).toFixed(1) + "′" : value.toFixed(2) + "°";
}

export function classicHop(stars: Waypoint[], target: SkyRecord | undefined, goal: Waypoint | null) {
  if (!goal || !target || target.historical) return null;
  const rule = rules.get(target.id.replace(/\s/g,"")) ?? rules.get(target.primary.replace(/\s/g,""));
  if (!rule) return null;
  const [,hipA,hipB,n,d] = rule;
  const first = stars.find(star => star.hip === hipA);
  const second = stars.find(star => star.hip === hipB);
  if (!first || !second) return null;
  const a = {...first, label:names[hipA]}, b = {...second, label:names[hipB]};
  const span = separation(a.vector,b.vector);
  if (!(span > 0 && span < 60)) return null;
  const kind = n === 0 ? "triangle" : n > d ? "extend" : "inside";
  const vector = kind === "triangle" ? triangle(a.vector,b.vector,goal.vector) : onArc(a.vector,b.vector,n/d);
  const start = kind === "extend" ? b : a;
  const extra = d === 1 ? String(n-d) : (n-d) + "/" + d;
  const fraction = n + "/" + d;
  const label = kind === "triangle" ? "꼭짓점" : kind === "extend" ? "+" + extra + "배" :
    n*2 === d ? "중점" : fraction + " 지점";
  const mark: Waypoint = { label, vector, mag:null };
  const correction = leg(vector,goal.vector);
  const offset = correction.degrees < 0.001 ? "목표가 이 지점에 있어요." :
    "여기서 천구의 " + correction.direction + "쪽으로 " + distanceText(correction.degrees) + " 이동";
  const instruction = kind === "triangle" ? "두 별을 밑변으로 북동쪽에 정삼각형을 그리세요." :
    kind === "extend" ? b.label + "에서 같은 방향으로 두 별 간격의 " + extra + "배 더 연장" :
    n*2 === d ? "두 별을 이은 선의 중점을 찾으세요." :
    a.label + "에서 " + b.label + " 방향으로 " + fraction + " 지점까지 이동";
  const titles = [goal.label, "두 기준별 잇기", kind === "extend" ? "기준선 연장" :
    kind === "triangle" ? "정삼각형 그리기" : label + " 찾기", goal.label + " 위치 확인"];
  const steps = [a.label + " → " + b.label + " · " + label,
    a.label + " → " + b.label + " · 두 별 간격 " + distanceText(span),
    instruction + (kind === "triangle" ? "" : " (" + distanceText(separation(start.vector,vector)) + ")"),
    offset + (correction.degrees < 0.001 ? "" : " · 위치각 " + Math.round(correction.angle)%360 + "°")];
  return {path:[a,b,mark,goal], kind, titles, steps, ratio:n/d, span, correction};
}

export type ClassicHop = NonNullable<ReturnType<typeof classicHop>>;
