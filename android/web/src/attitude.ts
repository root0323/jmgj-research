import type { StellariumEngine } from '@/components/SkyViewer/types';
import { directionVector, smoothVector } from './compass';

type Vec = [number,number,number];
export type Pose = { aim: Vec; top: Vec };
const rad = Math.PI / 180;
function distance(a: Pose,b: Pose) {
  const chord = (x: Vec,y: Vec) => Math.hypot(x[0]-y[0],x[1]-y[1],x[2]-y[2]);
  return Math.max(chord(a.aim,b.aim),chord(a.top,b.top));
}

/** Two rays in the same observed (north, east, up) frame as the Stellarium renderer.
 * Keeping screen top as a ray avoids a roll discontinuity at the zenith. */
export function devicePose(azimuth:number, altitude:number, roll:number): Pose | null {
  const aim = directionVector(azimuth,altitude);
  if (!aim || !Number.isFinite(roll)) return null;
  const a=azimuth*rad, h=altitude*rad, r=roll*rad;
  const u=Math.cos(r), v=Math.sin(r);
  return {aim,top:[
    -u*Math.sin(h)*Math.cos(a)-v*Math.sin(a),
    -u*Math.sin(h)*Math.sin(a)+v*Math.cos(a),
    u*Math.cos(h),
  ]};
}

export function renderPose(engine:StellariumEngine,pose:Pose) {
  const [x,y,z]=pose.aim, [n,e,u]=pose.top;
  const a=Math.atan2(y,x);
  const side=e*Math.cos(a)-n*Math.sin(a);
  const vertical=u*Math.hypot(x,y)-z*(n*Math.cos(a)+e*Math.sin(a));
  engine.lookAt?.(pose.aim,0);
  const observer=engine.observer ?? engine.core?.observer as StellariumEngine['observer'];
  if (observer && typeof observer.roll==='number') observer.roll=Math.atan2(side,vertical);
}

/** Shorten latency while panning. At rest, average noise in 3D using sensor time. */
export class AttitudeFilter {
  private value: Pose|null=null;
  private sent: Pose|null=null;
  private time=-Infinity;
  private display=-1;
  reset() { this.value=this.sent=null; this.time=-Infinity; this.display=-1; }
  update(next:Pose, time:number, display:number):Pose|null {
    if (!Number.isFinite(time) || time<=this.time) return null;
    const dt=time-this.time;
    const delta=this.value ? distance(next,this.value) / rad : Infinity;
    if (!this.value || dt>300 || this.display!==display || delta>25) {
      this.value=next; this.sent=null;
    } else {
      const tau=12 + 102 / (1+(delta/0.72)**3);
      const blend=1-Math.exp(-dt/tau);
      this.value={aim:smoothVector(this.value.aim,next.aim,blend),top:smoothVector(this.value.top,next.top,blend)};
    }
    this.time=time; this.display=display;
    if (this.sent && distance(this.sent,this.value)<0.065*rad) return null;
    return this.sent=this.value;
  }
}
