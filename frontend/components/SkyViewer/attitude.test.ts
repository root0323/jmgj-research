import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { beforeAll, expect, it } from 'vitest';
import { AttitudeFilter, devicePose, renderPose } from '../../../android/web/src/attitude';
import { CompassFilter } from '../../../android/web/src/compass';
import { patchWasmMemoryHelpers, keepHorizonLevel } from './engineControls';
import type { StellariumEngine, SweObj } from './types';

let engine:StellariumEngine;
beforeAll(async () => {
  const require=createRequire(import.meta.url);
  engine=await require('../../public/stellarium/stellarium-web-engine.js')({
    wasmBinary:readFileSync(new URL('../../public/stellarium/stellarium-web-engine.wasm',import.meta.url)),
  });
  patchWasmMemoryHelpers(engine);
  engine.observer=engine.core?.observer as SweObj;
});
const ray=(axis:number[])=>engine.convertFrame!(engine.observer!,'VIEW','OBSERVED',[...axis,0]).slice(0,3);
it('round-trips aim AND screen top through the bundled sky engine without selecting a target',()=>{
  for (const az of [0,30,90,175,270,359.8]) for(const alt of [-90,-32,0,70,89.9,90]) for(const roll of [-180,-90,-17,0,35,90,179]) {
    const pose=devicePose(az,alt,roll)!;
    renderPose(engine,pose);
    engine._observer_update!(engine.observer!.v,false);
    const forward=ray([0,0,-1]), top=ray([0,1,0]);
    for (let i=0;i<3;i++) {
      expect(forward[i]).toBeCloseTo(pose.aim[i],5);
      expect(top[i]).toBeCloseTo(pose.top[i],5);
    }
  }
  keepHorizonLevel(engine);
  expect(engine.observer!.roll).toBe(0);
});
it('keeps top continuous while crossing zenith and during a roll-only turn',()=>{
  const filter=new AttitudeFilter();
  const a=filter.update(devicePose(0,89.9,0)!,0,0)!;
  let b=a;
  for(let i=1;i<=12;i++) b=filter.update(devicePose(180,89.9,180)!,20*i,0) ?? b;
  expect(a.top[0]).toBeLessThan(-.999);
  expect(b.top[0]).toBeLessThan(-.999);
  expect(b.aim[0]).toBeLessThan(0);
  expect(filter.update(devicePose(180,89.9,90)!,260,0)!.top[1]).toBeLessThan(-.99);
  expect(filter.update(devicePose(180,89.9,180)!,280,1)!.top[0]).toBeLessThan(-.999);
  expect(filter.update(devicePose(0,0,0)!,270,1)).toBeNull();
  filter.reset();
  expect(filter.update(devicePose(0,0,0)!,0,1)!.aim[0]).toBe(1);
});
it('reduces simulated steady pan lag vs 0.9.5 and damps small jitter at rest',()=>{
  const old=new CompassFilter(), fresh=new AttitudeFilter();
  let prev=old.update(330,0,0)!, next=fresh.update(devicePose(330,0,0)!,0,0)!;
  const error=(v:number[],a:number)=>Math.acos(Math.min(1,v[0]*Math.cos(a*Math.PI/180)+v[1]*Math.sin(a*Math.PI/180)))*180/Math.PI;
  let prior=0,now=0;
  for(let i=1;i<=60;i++) {
    const a=330+i;
    prev=old.update(a,0,i*1000/30) ?? prev;
    next=fresh.update(devicePose(a,0,0)!,i*1000/30,0) ?? next;
    if (i>15) { prior+=error(prev,a)/45; now+=error(next.aim,a)/45; }
  }
  console.log('30 deg/s at 30 Hz, mean filter error in degrees',prior,now);
  expect(now).toBeLessThan(.6); expect(now).toBeLessThan(prior*.3);
  fresh.reset();
  const start=fresh.update(devicePose(0,0,0)!,0,0)!;
  let last=start;
  for(let t=1;t<=100;t++) {
    last=fresh.update(devicePose(t%2 ? .18 : -.18,0,0)!,t*20,0) ?? last;
    expect(error(last.aim,0)).toBeLessThan(.08);
  }
  expect(devicePose(0,80,NaN)).toBeNull();
});
