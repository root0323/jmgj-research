const fs=require('fs'),path=require('path');
const root=path.resolve('pwa/build/mobile-model');
const dir=path.join(root,'pyodide');
const {loadPyodide}=require(path.join(dir,'pyodide.js'));
globalThis.fetch=async()=>{throw Error('offline test')};
(async()=>{
const py=await loadPyodide({indexURL:dir+'/',stdout:console.log,stderr:console.warn});
await py.loadPackage(['numpy','rasterio','h5py','fastapi','httpx','requests','sqlite3'],{messageCallback:()=>{}});
py.FS.mkdir('/research');py.FS.writeFile('/model.zip',fs.readFileSync(path.join(root,'model.zip')));
await py.runPythonAsync(`
import zipfile,sys,json,time
zipfile.ZipFile('/model.zip').extractall('/research')
sys.path.insert(0,'/research/backend/src')
import mobile
import math,time,sys
import numpy as np
from app.services.sky_brightness_model.core import regional as reg, calculator as calc
from app.services.sky_brightness_model.core.config import EnvironmentConfig
from affine import Affine
from app.api.endpoints.difficulty import radiance_to_sqm
lat,lon=35.,128.
site=(lat,lon)
dem=(np.zeros((801,801)),Affine(.001,0,lon-.4005,0,-.001,lat+.4005))
rng=np.random.default_rng(117)
n=1000
s=np.column_stack((np.full(n,15.),rng.uniform(2.,12.,n),rng.uniform(-.36,.36,n),np.zeros(n)))
cfg=EnvironmentConfig(aod=.3,cloud_fraction=0.,cloud_base_h=30.)
def old(s,alt,az):
 a=calc.calculate_artificial_light_batch_numba(*(v.copy() for v in s.T),math.radians(90-alt),math.radians(az),30.,cfg.pixel_area,cfg.tau0_m,cfg.aod,cfg.scale_height,cfg.rho_albedo,cfg.gamma,cfg.omega_a,cfg.g,cfg.Q,cfg.q,cfg.H_max,0.)
 return radiance_to_sqm((a*1e-5+calc.LightPollutionModel(cfg).calculate_background())*cfg.k_multi_scatter)
column_cache={}
def new(s,alt,az):
 return radiance_to_sqm(reg.evaluate(s,site,(90-alt,az),(104.,120.),cfg,dem,30.,{},column_cache))
from statistics import median
assert new(s,90,0)==new(s,90,270)
assert abs(new(s,90,0)-new(s,10,0))<abs(old(s,90,0)-old(s,10,0))
assert new(s,10,0)<new(s,10,180)
assert abs(new(s,89.99,0)-new(s,89.99,180))<.01
for alt in (90.,89.99,10.):
 for fn in (old,new):
  sqm=fn(s,alt,0.)
  assert 8<sqm<23
  timings=[]
  for _ in range(3):
   t=time.perf_counter()
   assert fn(s,alt,0.)==sqm
   timings.append((time.perf_counter()-t)*1000)
  print('WASM synthetic 1000 rays',fn.__name__,alt,round(sqm,3),'SQM',round(median(timings),2),'ms')
`);
})().catch(error=>{console.error(error);process.exitCode=1;});
