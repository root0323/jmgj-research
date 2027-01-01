import { describe, expect, it, vi } from "vitest";
import { displayTitle, getDeepSkySearchCandidates } from "./skyCatalog";
import { commonNames } from "./deepSkyAliases";
import { catalogueSuggestion, matchingDeepSkyNames, namedDeepSky } from "./deepSkyNames";
import { ensureDssDataSource } from "./engineControls";
import type { StellariumEngine } from "./types";

describe("deep-sky name search", () => {
  it("resolves Korean and English names, spacing variants and catalogue numbers", () => {
    for (const term of ["안드로메다 은하", "안드로메다은하", "Andromeda Galaxy", "안드로메다 은하 (M31)", "M031"]) {
      expect(getDeepSkySearchCandidates(term)[0]).toBe("M 31");
    }
    expect(getDeepSkySearchCandidates("오리온성운")[0]).toBe("M 42");
    expect(getDeepSkySearchCandidates("IC434")[0]).toBe("IC 434");
    expect(getDeepSkySearchCandidates("시리우스")).toEqual([]);
  });
  it("shows one title without changing the selected component", () => {
    for (const name of ["NGC2244","NGC2239","C49","C50","장미성운","Rosette Nebula","NGC2237","NGC2246"]) {
      const suggestion = catalogueSuggestion(namedDeepSky(name)!, name);
      expect(displayTitle(suggestion.label)).toBe("장미 성운");
      expect(suggestion.detail).toBeFalsy();
    }
    expect(displayTitle(namedDeepSky("NGC1976")!.label)).toBe("오리온 성운");
    expect(displayTitle("Polaris")).toBe("북극성");
    expect(displayTitle(namedDeepSky("NGC7840")!.label)).toBe("NGC7840");
    expect(namedDeepSky("NGC2244")!.ra).not.toBe(namedDeepSky("장미성운")!.ra);
  });

  it("keeps foregrounds, cluster members and nebular components distinct", () => {
    expect(matchingDeepSkyNames("안드로")[0].id).toBe("M 31");
    expect(matchingDeepSkyNames("말머리")[0].id).toBe("B 33");
    expect(namedDeepSky("Barnard 33")).toBe(namedDeepSky("말머리성운"));
    expect(namedDeepSky("IC434")).not.toBe(namedDeepSky("B33"));
    expect(namedDeepSky("IC434")?.name).toContain("배경");
    expect(namedDeepSky("NGC2244")).toBe(namedDeepSky("NGC2239"));
    expect(namedDeepSky("NGC2244")).not.toBe(namedDeepSky("장미성운"));
    expect(matchingDeepSkyNames("장미성운").map(r => r.primary)).toEqual(
      expect.arrayContaining(["NGC 2237", "NGC 2238", "NGC 2246", "NGC 2239"]));
  });

  it.each([
    ["NGC 1499", "캘리포니아성운", "캘리포니아 성운", "California NEBULA", "ＮＧＣ－０１４９９", "LBN756", "Sh 2-220"],
    ["NGC 2238", "장미 성운", "장미성운", "로제트성운", "rosette nebula", "C49", "Caldwell 049", "Sh2-275"],
    ["NGC 1976", "오리온대성운", "Orion Nebula", "메시에 42", "M-0042", "messier42"],
    ["NGC 224", "M31", "PGC 2557", "UGC454", "안드로메다 은하", "Andromeda Galaxy"],
    ["IC 4715", "M24", "메시에24"],
    ["NGC 1909", "IC2118", "마녀 머리 성운", "Witch Head Nebula"],
    ["NGC 5866", "M102", "방추 은하"],
    ["NGC 7000", "북아메리카성운", "C20", "North America Nebula"],
  ])("resolves all aliases for %s and ranks the exact object first", (primary, ...queries) => {
    const item = namedDeepSky(primary)!;
    expect(item.primary).toBe(primary);
    for (const query of queries) {
      expect(namedDeepSky(query), query).toBe(item);
      expect(matchingDeepSkyNames(query)[0], query).toBe(item);
      expect(namedDeepSky(item.label)).toBe(item);
      expect(getDeepSkySearchCandidates(query)).toContain(primary);
    }
  });

  it("resolves every curated entry and each numbered catalogue without sky tiles", () => {
    for (const [id, name] of commonNames) {
      expect(namedDeepSky(id)?.name, id).toBe(name);
      expect(namedDeepSky(name), name).toBe(namedDeepSky(id));
    }
    const missing: string[] = [], noPosition: string[] = [];
    for (const [catalog, count] of [["NGC", 7840], ["IC", 5386], ["M", 110], ["C", 109]] as const) {
      for (let n = 1; n <= count; n++) {
        const term = catalog + n;
        const record = namedDeepSky(term);
        if (!record || namedDeepSky(record.label) !== record) { missing.push(term); continue; }
        const {vector, unavailable} = catalogueSuggestion(record, term);
        if (unavailable) noPosition.push(term);
        else if (!vector || !(Math.abs(Math.hypot(...vector) - 1) < 1e-12)) missing.push(term);
      }
    }
    expect(missing).toEqual([]);
    expect(noPosition).toEqual(["IC1064", "IC1326", "IC1642", "IC2688", "IC2915", "IC3398", "IC5112"]);
  });

  it("handles suffixes and exact numbers before longer suggestions", () => {
    expect(matchingDeepSkyNames("M1")[0]).toBe(namedDeepSky("게성운"));
    expect(matchingDeepSkyNames("ngc 1")[0]).toBe(namedDeepSky("NGC 1"));
    expect(namedDeepSky("NGC 5866B")?.primary).toBe("NGC 5866B");
    expect(namedDeepSky("NGC 5866B")).not.toBe(namedDeepSky("NGC 5866"));
    expect(namedDeepSky("NGC 99999")).toBeUndefined();
    expect(namedDeepSky("NGC 0")).toBeUndefined();
    expect(namedDeepSky("IC 1064")?.ra).toBeNull();
    expect(namedDeepSky("M45")?.primary).toBe("Mel 22");
    expect(namedDeepSky("M40")?.primary).toBe("M 40");
    expect(namedDeepSky("M101")).not.toBe(namedDeepSky("M102"));
    expect(namedDeepSky("NGC 1499")?.ra).toBeCloseTo(60.81008, 4);
    expect(namedDeepSky("NGC 1499")?.dec).toBeCloseTo(36.36747, 4);
  });
  it("does not mark a failed DSS registration as loaded, and can retry successfully", () => {
    const loaded = new Set<string>();
    const dss = { update: vi.fn() };
    const engine = { core: { dss } } as unknown as StellariumEngine;
    expect(ensureDssDataSource(engine, loaded)).toBe(false);
    expect(loaded.has("dss")).toBe(false);
    const addDataSource = vi.fn();
    Object.assign(dss, { addDataSource });
    expect(ensureDssDataSource(engine, loaded)).toBe(true);
    expect(ensureDssDataSource(engine, loaded)).toBe(true);
    expect(addDataSource).toHaveBeenCalledTimes(1);
    expect(addDataSource.mock.calls[0][0].url).toMatch(/^https:/);
  });
});
