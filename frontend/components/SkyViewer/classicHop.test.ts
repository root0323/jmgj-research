import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { namedDeepSky } from "./deepSkyNames";
import { classicHop, guides, onArc } from "./classicHop";
import { guideStars, hopGoal, separation, unit } from "./starHop";

const stars = guideStars(JSON.parse(readFileSync("public/catalogs/hyg-star-catalog.json","utf8")).stars);
function lookup(id: string) {
  const item = namedDeepSky(id);
  return classicHop(stars,item,hopGoal(item));
}

describe("finder constructions on the celestial sphere", () => {
  it("maps every published guide to unique real stars and the original target coordinates", () => {
    const ids = new Set<string>();
    for (const [names,a,b] of guides) for (const id of names.split(" ")) {
      expect(ids.has(id),id).toBe(false);
      ids.add(id);
      const g = lookup(id)!;
      expect(g,id).toBeTruthy();
      expect(g.path.map(p=>p.hip).slice(0,2),id).toEqual([a,b]);
      expect(g.path[3].vector,id).toEqual(hopGoal(namedDeepSky(id))!.vector);
      expect(g.path[2].mag).toBeNull();
      expect(g.correction.degrees,id).toBeLessThan(4);
      expect(g.steps.join(" "),id).not.toMatch(/undefined|NaN/);
      expect(Math.hypot(...g.path[2].vector),id).toBeCloseTo(1,9);
      if (g.kind !== "triangle") expect(separation(g.path[0].vector,g.path[2].vector),id).toBeCloseTo(g.span*g.ratio,6);
    }
  });
  it("retains the same finder geometry through aliases and resolves the correct component", () => {
    expect(lookup("장미성운")!.path[2].vector).toEqual(lookup("NGC2244")!.path[2].vector);
    expect(lookup("장미성운")!.path[3].vector).not.toEqual(lookup("NGC2244")!.path[3].vector);
    expect(lookup("NGC2244")!.path[3].label).toBe("장미 성운");
    expect(lookup("C49")!.ratio).toBeCloseTo(1/3);
    expect(lookup("NGC1976")!.ratio).toBe(0.5);
    expect(lookup("NGC224")!.ratio).toBe(2);
    expect(lookup("M57")!.ratio).toBe(0.6);
    expect(lookup("M81")!.path[2].label).toBe("+1배");
    expect(lookup("M33")!.path[2].label).toBe("+2배");
    expect(lookup("M31")!.correction.degrees).toBeLessThan(0.1);
  });
  it("supports a real spherical equilateral triangle and RA wrap", () => {
    const g = lookup("M101")!;
    for(const star of g.path.slice(0,2)) expect(separation(star.vector,g.path[2].vector)).toBeCloseTo(g.span,7);
    expect(separation(onArc(unit(358,0),unit(1,0),2),unit(4,0))).toBeLessThan(0.00001);
  });
  it("leaves automatic and unavailable routes untouched", () => {
    expect(lookup("NGC7840")).toBeNull();
    expect(lookup("IC1064")).toBeNull();
    expect(lookup("북극성")).toBeNull();
    const item=namedDeepSky("M31");
    expect(classicHop([],item,hopGoal(item))).toBeNull();
  });
});
