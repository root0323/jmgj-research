import {expect,it} from "vitest";
import {historyState,weatherAt} from "./weather-evaluation";
import type {WeatherSnapshot} from "./meteoblue";

it("respects the four previous KST days and distinguishes cached values from API access",()=>{
  const now=Date.parse("2026-12-21T23:59:59+09:00");
  expect(historyState(new Date("2026-12-17T00:00:00+09:00"),null,now).outside).toBe(false);
  const old=new Date("2026-12-16T23:59:59+09:00");
  expect(historyState(old,{aod:0,cloudCover:0},now).message).toContain("저장 기상 자료 사용");
  expect(historyState(old,null,now).message).toContain("API로 불러올 수 없어요");
  expect(historyState(new Date(now-2000),null,now).message).toBe("");
  expect(historyState(new Date(now+80000),null,now).message).toBe("");
});
it("excludes bad interpolation endpoints but retains valid ensemble members and zeros",()=>{
  const time=["2026-01-20 18:00","2026-01-20 21:00"];
  const snapshot={results:[
    {package:"airquality-3h",data:{data_3h:{time,aod550:[-1,1.4]}}},
    {package:"ensemble-1h",data:{gfsensemble_1h:{time,totalcloudcover:[[20,40],[-1,60],[0,0]]}}},
  ]} as unknown as WeatherSnapshot;
  const v=weatherAt(snapshot,new Date("2026-01-20T19:30:00+09:00"));
  expect(v.aod).toBeNull();
  expect(v.cloudCover).toBe(15);
});
