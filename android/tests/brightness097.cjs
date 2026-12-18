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
print('Local and fallback branch checks')
assert x['source']=='sqm-l-local' and x['environment']['assumedCloudBase']
loc['latitude']=35.
assert evaluate()['source']=='cached-weather-fallback'
loc['latitude']=lat
payload['altitude']=20
assert evaluate()['source']=='cached-weather-fallback'
payload['altitude']=45.
res['p3']=block('totalcloudcover',[10,10])
assert evaluate()['source']=='cached-weather-fallback'
res['p3']=block('totalcloudcover',[65,70])
res['p4']=block('convectivecloudbase_pressure',[850,890])
assert not evaluate()['environment']['assumedCloudBase']
print('WASM endpoint checks passed')
env=x['environment']
env['directional']=((-34.,252.),2.,True)
dem=(np.zeros((100,100)),Affine(.01,0,lon-.5,0,-.01,lat+.5))
pixels=[dict(distance_km=3.,phi_c_rad=1.,radiance=40.,shield_deg=2.)]
for z in [45.,30.,0.]:
 t=time.monotonic()
 val=sky.predict(env,(lat,lon),(z,70.),(57.,130.),pixels,dem)
 print('Synthetic column, degrees and seconds',z,time.monotonic()-t)
 assert 0<val<30
print('WASM PASS')
`);
})().catch(e=>{console.error(String(e).slice(-1200));process.exitCode=1});