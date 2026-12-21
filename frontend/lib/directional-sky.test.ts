import { expect, it } from 'vitest';
import { skyResponses, stableSkyDirection } from './directional-sky';

it('does not discard a pending result while azimuth spins near zenith', () => {
  const start = stableSkyDirection(null, 89.9, 0);
  for (let a=0; a<=720; ++a) expect(stableSkyDirection(start,89.9,a)).toBe(start);
  const pole = stableSkyDirection(start,90,NaN);
  expect(pole).toEqual({ altitude:90, azimuth:0 });
  expect(stableSkyDirection(pole,90,227)).toBe(pole);
  expect(stableSkyDirection(pole,89.9,180)).toBe(pole);
  expect(stableSkyDirection(pole,89.4,180)).not.toBe(pole);
});
it('handles north wrap, long turns, horizon crossings and invalid coordinates', () => {
  const x = stableSkyDirection(null,10,359.9);
  expect(stableSkyDirection(x,10,0.1)).toBe(x);
  expect(stableSkyDirection(x,10,1)).not.toBe(x);
  expect(stableSkyDirection(x,10,null)).toBeNull();
  expect(stableSkyDirection({altitude:-.1,azimuth:5},.05,5)?.altitude).toBe(.05);
});

it('sends only the three sky fields, retaining valid zeros and times',()=>{
  const time=['2026-01-20 21:00'];
  const result=skyResponses({results:[
    {package:'seeing-1h',data:{data_1h:{time,seeing_arcsec:[1]}}},
    {package:'airquality-3h',data:{data_3h:{time,aod550:[0],ozone:[3]}}},
    {package:'ensemble-1h',data:{gfsensemble_1h:{time,totalcloudcover:[[0]]}}},
    {package:'air-1h',data:{data_1h:{time,convectivecloudbase_pressure:[830]}}},
  ]} as unknown as import('./meteoblue').WeatherSnapshot);
  expect(result).toEqual({p2:{data_3h:{time,aod550:[0]}},p3:{gfsensemble_1h:{time,totalcloudcover:[[0]]}},
     p4:{data_1h:{time,convectivecloudbase_pressure:[830]}}});
});
