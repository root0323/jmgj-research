import catalogue from "../../data/openngc-search.json";
import { commonNames } from "./deepSkyAliases";
import type { SearchSuggestion } from "./types";

// Do not strip the sign from compound catalogues (e.g. ESO 56-115).
const prefixes: Record<string, string> = {
  messier: "m", "메시에": "m", "메시어": "m", "메시예": "m", "엠": "m",
  caldwell: "c", "칼드웰": "c", "콜드웰": "c", "엔지씨": "ngc", "아이씨": "ic",
  barnard: "b", "바너드": "b", "버나드": "b", sharpless: "sh", melotte: "mel",
};
function keyOf(text: string): string {
  const s = text.normalize("NFKC").toLowerCase().trim()
    .replace(/^name\s+/, "").replace(/[\s’'‘._·()]/g, "").replace(/[‐‑­–—−]/g, "-");
  // Also accept SH 2-275, Sh2 275 and Sharpless 2-275.
  const match = s.match(/^([a-z가-힣]+)-?0*(\d+)([a-z]?|ned0*\d+|[-+]\d+[a-z]?)$/);
  if (!match) return s;
  const [, prefix, number, suffix] = match;
  const name = prefixes[prefix] ?? prefix;
  if (name === "sh") return name + number + suffix.replace(/-/g, "");
  return name + number + suffix.replace(/^ned0*/, "ned");
}
const displayCode = (s: string) => s.replace(/^([A-Z]+) 0*(\d+)/, "$1$2");
type RecordRow = [string, number | null, number | null, string, string];
export type SkyRecord = {
  id: string;
  name: string;
  primary: string;
  label: string;
  aliases: string[];
  detail: string;
  ra: number | null;
  dec: number | null;
  historical: boolean;
};
type Index = {
  byKey: Map<string, SkyRecord>;
  numbered: [string, SkyRecord][];
  words: [string, SkyRecord][];
};

let cache: Index | undefined;
function index(): Index {
  if (cache) return cache;
  const byKey = new Map<string, SkyRecord>();
  const numbered: Index["numbered"] = [], words: Index["words"] = [];
  const records: SkyRecord[] = [];
  for (const [primary, ra, dec, type, names] of catalogue.rows as RecordRow[]) {
    const aliases = names ? names.split("|") : [];
    const item = { primary, ra, dec, aliases, historical: type === "NonEx",
      id: primary, label: "", name: "", detail: "" };
    byKey.set(keyOf(primary), item);
    records.push(item);
  }
  // Collect cross-identifications before applying names keyed by M or Caldwell number.
  for (const item of records) {
    for (const alias of item.aliases) {
      const key = keyOf(alias);
      if (!byKey.has(key)) byKey.set(key, item);
    }
  }
  for (const [id, name, ...aliases] of commonNames) {
    const item = byKey.get(keyOf(id));
    if (!item) continue;
    item.name = name;
    item.aliases = [...new Set([name, ...aliases, ...item.aliases])];
    // Curated names take precedence over secondary names of nearby objects.
    byKey.set(keyOf(name), item);
    for (const alias of aliases) if (!byKey.has(keyOf(alias))) byKey.set(keyOf(alias), item);
  }
  for (const item of records) {
    const codes = [item.primary, ...item.aliases].filter(v => /^(NGC|IC|M|C|B) \d/.test(v));
    const m = codes.find(s => /^M \d+$/.test(s));
    item.id = m ?? item.primary;
    const display = [...new Set([item.id, ...codes].map(displayCode))].join(" · ");
    const english = item.aliases.find(v => /^[a-z]/i.test(v) && !/\d/.test(v));
    item.name ||= english ?? "";
    item.label = item.name ? item.name + " (" + display + ")" : display;
    item.detail = item.historical
      ? (item.ra === null ? "목록에 위치 자료가 없습니다" : "실재가 확인되지 않은 기록 · 기록 좌표")
      : (english && item.name !== english ? english : "");
    byKey.set(keyOf(item.label), item);
    if (m && item.name) byKey.set(keyOf(item.name + "(" + m + ")"), item);
    for (const alias of [item.primary, ...item.aliases]) {
      const key = keyOf(alias);
      if (/^(ngc|ic|m|c|b|pgc|ugc|lbn|mel|sh)\d/.test(key)) numbered.push([key, item]);
      else if (!/\d/.test(key)) words.push([key, item]);
    }
  }
  // Numeric order prevents NGC 1000 from appearing ahead of NGC 10.
  numbered.sort(([a], [b]) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0));
  return cache = { byKey, numbered, words };
}

export function namedDeepSky(term: string) {
  return index().byKey.get(keyOf(term));
}

// The title is for display only. Component coordinates, aliases and the native
// lookup still use the original catalogue record, even for shared titles.
const rosette = new Set(["NGC 2237", "NGC 2238", "NGC 2239", "NGC 2244", "NGC 2246"]);
export function representativeName(record: SkyRecord): string {
  if (rosette.has(record.primary)) return "장미 성운";
  return record.name || displayCode(record.id);
}

export function matchingDeepSkyNames(term: string) {
  const key = keyOf(term);
  if (key.length < 2) return [];
  const { byKey, numbered, words } = index();
  const exact = byKey.get(key);
  const found = new Set<SkyRecord>();
  if (exact) found.add(exact);
  const numeric = /^(?:ngc|ic|m|c|b|pgc|ugc|lbn|mel|sh)(?:\d.*)?$/.test(key);
  if (numeric) {
    for (const [code, item] of numbered) {
      if (code.startsWith(key)) found.add(item);
      if (found.size === 8) break;
    }
  } else {
    for (const [word, item] of words) if (word.startsWith(key)) found.add(item);
    for (const [word, item] of words) if (word.includes(key)) found.add(item);
  }
  return [...found].slice(0, 8);
}

// This is a coordinate reference only. Never pass its sentinel to the WASM engine.
export function catalogueSuggestion(item: SkyRecord, query: string): SearchSuggestion {
  const { ra, dec, label, primary } = item;
  const alpha = (ra ?? 0) * Math.PI / 180, delta = (dec ?? 0) * Math.PI / 180;
  const vector = ra === null || dec === null ? undefined :
    [Math.cos(alpha) * Math.cos(delta), Math.sin(alpha) * Math.cos(delta), Math.sin(delta)];
  const exact = namedDeepSky(query) === item;
  return {
    key: exact ? query.trim().toLowerCase() : primary.toLowerCase(),
    kind: "deepSky", label, detail: item.historical ? item.detail : undefined, unavailable: !vector,
    priority: exact ? 105 : 36, vector,
    obj: { v: 0, id: primary, name: primary, radec: vector,
      designations: () => [primary, ...item.aliases] },
  };
}
