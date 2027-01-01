import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { namedDeepSky } from "./deepSkyNames";
import { guideStars, hopGoal, leg, planHops, routeView, separation, unit } from "./starHop";

const stars = guideStars(JSON.parse(readFileSync("public/catalogs/hyg-star-catalog.json","utf8")).stars);

describe("star hopping on the packaged sky", () => {
  it.each(["장미성운","캘리포니아 성운","M31","M42","M1","M45","B33"])("uses real stars up to %s", name => {
    const goal = hopGoal(namedDeepSky(name))!;
    const path = planHops(stars,goal);
    expect(path.length).toBeGreaterThan(1);
    expect(path.length).toBeLessThanOrEqual(7);
    expect(path[0].mag).toBeLessThanOrEqual(3.5);
    expect(path[path.length-1]).toBe(goal);
    path.slice(0,-1).forEach((s,i) => {
      expect(stars.includes(s)).toBe(true);
      expect(s.mag).toBeLessThanOrEqual(5.5);
      expect(separation(s.vector,path[i+1].vector)).toBeLessThanOrEqual(5);
      expect(separation(s.vector,goal.vector)).toBeGreaterThan(separation(path[i+1].vector,goal.vector));
    });
    const view = routeView(path,0);
    for (const s of path) expect(separation(s.vector,view.center)).toBeLessThan(view.fov*90/Math.PI);
    expect(separation(routeView(path,path.length).center,goal.vector)).toBeLessThan(0.00001);
  });
  it("returns no route without a bright start or when a gap exceeds 5 degrees",() => {
    const goal = {label:"goal",vector:unit(0,0),mag:null};
    const start = {label:"start",vector:unit(8,0),mag:2};
    const via = {label:"via",vector:unit(4,0),mag:5};
    expect(planHops([],goal)).toEqual([]);
    expect(planHops([via],goal)).toEqual([]);
    expect(planHops([start],goal)).toEqual([]);
    expect(planHops([start,via],goal)).toEqual([start,via,goal]);
    expect(hopGoal(undefined)).toBeNull();
    expect(hopGoal(namedDeepSky("IC1064"))).toBeNull();
    expect(hopGoal(namedDeepSky("NGC412"))).toBeNull();
  });
  it("uses celestial directions even across zero RA",() => {
    const east = leg(unit(359,0),unit(1,0));
    expect(east.direction).toBe("동");
    expect(east.degrees).toBeCloseTo(2);
    expect(leg(unit(0,87),unit(180,89)).direction).toBe("북");
  });
});
