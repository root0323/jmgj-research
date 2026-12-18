const fs=require('fs'),path=require('path');
const root=path.resolve(process.argv[2] || 'runtime');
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
from app.services.sky_brightness_model.core import directional as sky
from app.services.sky_brightness_model.core import modern_sky as modern
from app.api.endpoints import difficulty as route
from affine import Affine
import numpy as np
lat,lon=sky.CENTER
loc={'latitude':lat,'longitude':lon}
dt='2026-01-03T23:00:00+09:00'
astro=dict(source='stellarium',location=loc,datetime=dt,altitude=33.,azimuth=130.,phaseAngle=80.)
def block(var,vals):
 return {'data_3h':{'time':['2026-01-03 21:00','2026-01-04 00:00'],var:vals}}
res={'p2':block('aod550',[.21,.24]),'p3':block('totalcloudcover',[65,70]),'p4':block('convectivecloudbase_pressure',[0,900])}
payload=dict(datetime=dt,location=loc,altitude=45.,azimuth=70.,astronomy=astro,responses=res)
def evaluate():return json.loads(mobile.evaluate(json.dumps(payload)))
x=evaluate()
assert x['sqm'] is None and x['reason']=='terrain'
payload['altitude']=-4
assert evaluate()['reason']=='horizon'
payload['altitude']=37
payload['astronomy']=None
assert evaluate()['reason']=='moon'
payload['astronomy']=astro
# Exercise the actual mobile radiance pipeline with a synthetic asymmetric light field.
from pathlib import Path
Path('/light.h5').touch()
Path('/flat.tif').touch()
route.cached_region=lambda *_:{'blackMarble':['/light.h5'],'dem':'/flat.tif','month':None,'year':2025}
route.setting=lambda k,d='':d
pixels=[dict(distance_km=2.,phi_c_rad=1.,radiance=9000.,shield_deg=0.)]
def at(y,x):
 loc.update(latitude=y,longitude=x)
 fingerprint=[(str(p),p.stat().st_size,p.stat().st_mtime_ns) for p in [Path('/light.h5'),Path('/flat.tif')]]
 key=f"{fingerprint}|{y:.4f}|{x:.4f}|30.0|1000|0.990"
 dem=(np.zeros((100,100)),Affine(.01,0,x-.5,0,-.01,y+.5))
 route.BLACK_MARBLE_GEOMETRY_CACHE[key]=dict(pixels=pixels,pixelCount=len(pixels),dem=dem)
def physical():
 r=evaluate()
 assert r['source']=='black-marble-dem' and r['assetsReady'] and r['blackMarblePixelCount']==1,r
 assert 8 <= r['sqm'] <= 23 and not r['canRefine']
 return r
for y,x in [(37.56,126.98),(35.17,129.07),(33.5,126.45)]:
 at(y,x)
 payload['responses']=res
 a=physical()
 assert a['environment']['assumedCloudBase']
 payload['responses']={}
 b=physical()
 assert b['environment']['assumedClear'] and b['environment']['assumedAod']
 payload['azimuth']=250.
 c=physical()
 assert b['sqm']!=c['sqm'],(b['sqm'],c['sqm'])
 payload['azimuth']=70.
print('Three sites with no weather, partial and directional checks passed')
at(lat,lon)
payload['responses']=res
res['p3']=block('totalcloudcover',[0,0])
assert not physical()['environment']['assumedClear']
res['p3']=block('totalcloudcover',[95,95])
assert physical()['environment']['assumedCloudBase']
res['p3']=block('totalcloudcover',[60,60])
res['p4']=block('convectivecloudbase_pressure',[900,900])
a=evaluate()
assert a['canRefine'] and not a['environment']['assumedCloudBase']
payload['refine']=True
x=evaluate()
assert x['source']=='sqm-l-directional' and 8<=x['sqm']<=23 and not x['canRefine']
print('WASM PASS')
`);
})().catch(e=>{console.error(String(e).slice(-1350));process.exitCode=1});