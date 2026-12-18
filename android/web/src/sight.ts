import { normalizeAzimuth } from './compass';
type Reading = { azimuth:number; altitude:number; time:number; accuracy:number };
export type Reference = { name:string; azimuthDegrees:number; altitudeDegrees:number; time:number; realtime:boolean; daylight:boolean };
export type Correction = { azimuth:number; altitude:number; name:string };
export function signedAngle(deg:number) { return normalizeAzimuth(deg + 180) - 180; }
export function correctDirection(azimuth:number, altitude:number, north:number|null, star:Correction|null) {
  // A star sight uses uncorrected azimuth, never stack it on top of a stored north offset.
  const h=altitude-(star?.altitude ?? 0);
  const flip=Math.abs(h)>90;
  return { azimuth:normalizeAzimuth(azimuth-(star?.azimuth ?? north ?? 0)+(flip?180:0)),
    altitude: flip ? Math.sign(h)*(180-Math.abs(h)) : h };
}
export class SightWindow {
  private samples: Reading[]=[];
  reset() {this.samples=[];}
  push(s:Reading) {
    if(![s.azimuth,s.altitude,s.accuracy,s.time].every(Number.isFinite) || Math.abs(s.altitude)>90) return;
    const prev=this.samples.at(-1);
    if(prev && s.time<=prev.time) return;
    if(prev && s.time-prev.time>250) this.reset();
    this.samples=this.samples.filter(r=>s.time-r.time<=800);
    this.samples.push(s);
  }
  sight(now:number,ref?:Reference,clock=Date.now()):Correction {
    const a=this.samples,last=a.at(-1);
    if(!last || now-last.time>250 || a.length<5 || last.time-a[0].time<500)
      throw Error('패드를 움직이지 말고 1초간 유지해 주세요.');
    if(a.some(r=>r.accuracy<2)) throw Error('방향 신호가 불안정해요. 자석이 있는 케이스를 멀리하고 다시 시도하세요.');
    const az=normalizeAzimuth(last.azimuth+a.reduce((s,r)=>s+signedAngle(r.azimuth-last.azimuth),0)/a.length);
    const alt=a.reduce((s,r)=>s+r.altitude,0)/a.length;
    if(a.some(r=>Math.abs(signedAngle(r.azimuth-az))>2 || Math.abs(r.altitude-alt)>1.5))
      throw Error('패드가 움직였어요. 방향을 고정한 뒤 다시 눌러 주세요.');
    if(Math.abs(alt)>80) throw Error('머리 바로 위에서는 방위각을 맞추기 어려워요. 더 낮은 별을 선택하세요.');
    if(!ref) return {azimuth:az,altitude:0,name:'북쪽'};
    if(!ref.realtime || !Number.isFinite(ref.time) || Math.abs(ref.time-clock)>30000)
      throw Error('현재 시각과 실시간 재생으로 맞춘 뒤 정렬하세요.');
    if(ref.daylight || /^(?:태양|해|(?:NAME )?Sun)(?:$|\s|\()/i.test(ref.name.trim())) throw Error('별 정렬은 해가 진 뒤에만 사용할 수 있어요.');
    if(![ref.altitudeDegrees,ref.azimuthDegrees].every(Number.isFinite) || ref.altitudeDegrees<10 || ref.altitudeDegrees>75)
      throw Error('고도 10~75°에 있는 밝은 별을 선택하세요.');
    const tilt=alt-ref.altitudeDegrees;
    if(Math.abs(tilt)>8) throw Error('고도 차이가 8°보다 커요. 장소와 선택한 별을 확인하세요.');
    return {name:ref.name,azimuth:normalizeAzimuth(az-ref.azimuthDegrees),altitude:tilt};
  }
}
