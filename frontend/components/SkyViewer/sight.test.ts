import {it, expect,describe} from 'vitest';
import { SightWindow, correctDirection } from '../../../android/web/src/sight';
import { brightnessMinute } from './timeUtils';
const ref={azimuthDegrees:343,altitudeDegrees:32,name:'Vega',time:90000,realtime:true,daylight:false};
const readings=(accuracy=3, turn=0)=>{
 const w=new SightWindow();
 for(let i=0;i<=17;i++) w.push({time:40*i,azimuth:(i%2 ? 359 : 1)+turn*i,altitude:34,accuracy});
 return w;
};
describe('single sight and time sampling',()=>{
 it('averages across north and removes both offsets without double correction',()=>{
  const s=readings().sight(700,ref,90000);
  expect(s.azimuth).toBeCloseTo(17);expect(s.altitude).toBe(2);
  expect(correctDirection(0,34,87,s)).toEqual({azimuth:343,altitude:32});
  expect(correctDirection(107,50,87,s)).toEqual({azimuth:90,altitude:48});
  expect(correctDirection(107,50,87,null)).toEqual({azimuth:20,altitude:50});
 });
 it('rejects inaccurate, moving, missing, stale and unsuitable observations',()=>{
  for(const w of [readings(0),readings(1),readings(3,1),new SightWindow()])expect(()=>w.sight(700)).toThrow();
  expect(()=>readings().sight(1200)).toThrow();
  for(const diff of [{time:0},{realtime:false},{altitudeDegrees:82},{altitudeDegrees:0},{altitudeDegrees:50},{daylight:true},{name:'Sun'},{azimuthDegrees:NaN}])
   expect(()=>readings().sight(700,{...ref,...diff},90000)).toThrow();
  const r=readings();r.reset();expect(()=>r.sight(700)).toThrow();
 });
 it('keeps north alignment independent of elevation and crosses the zenith',()=>{
  expect(readings().sight(700).altitude).toBe(0);
  expect(correctDirection(30,89,null,{azimuth:10,altitude:-3,name:'A'})).toEqual({azimuth:200,altitude:88});
 });
 it('uses the selected minute across midnight, with no change within the minute',()=>{
  expect(brightnessMinute('2026-10-28T21:59:59+09:00')).toBe('2026-10-28T12:59:00.000Z');
  expect(brightnessMinute('2026-10-29T00:00:15+09:00')).toBe('2026-10-28T15:00:00.000Z');
 });
});
