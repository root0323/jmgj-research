"""Transfer an offline-signed Android APK, verifying every referenced public asset.
Signing keys never reach this job. Only the exact verified digest may be published."""
from pathlib import Path
from hashlib import sha256
import base64, json, zipfile, zlib, io, sys

def digest(b):
    return sha256(b).hexdigest()

def verified(path, expected):
    data = Path(path).read_bytes()
    if digest(data) != expected:
        raise ValueError('Unexpected file digest: ' + str(path))
    return data

def deflate(data):
    comp = zlib.compressobj(6, zlib.DEFLATED, -15)
    return comp.compress(data) + comp.flush()

expected = 'd91207cea281b78673525406cd661537e55f813b960ee1567fd1536544fee074'
package = Path('out/AstroSky-0.9.9-Android.apk')
base = verified('app-release-unsigned.apk','956cc42ace5edf4f8179f1037894b4cf01cef8c98e3477a17c3af97e5073319d')
delta = verified('android-099.delta','8120883419b177f03db50a242b1bb8f61b19dbe34fa5c429825a2c85057490f1')
source = verified('previous/AstroSky-0.9.8-Android.apk','a7d88b66569ffa0cae701ac59b30c1b20e09da2c25bf2cd1044e0ff199fa5b58')
data = json.loads(zlib.decompress(delta))
literal = base64.b64decode(data['verbatim'], validate=True)
bad = []
with zipfile.ZipFile(io.BytesIO(source)) as old, package.open('wb') as out:
    for kind, *part in data['parts']:
        if kind in ['native','literal']:
            index, size = part
            blob = base if kind == 'native' else literal
            out.write(blob[index:index+size])
        elif kind == 'asset':
            name, method, raw_hash, packed_hash = part
            if name not in old.namelist():
                bad.append(('missing',name)); continue
            raw = old.read(name)
            if digest(raw) != raw_hash:
                bad.append(('asset',name)); continue
            compressed = deflate(raw) if method == 8 else raw
            if digest(compressed) != packed_hash:
                bad.append(('encoding',name)); continue
            out.write(compressed)
        else:
            raise ValueError(kind)
if bad:
    print('Differing resources:',bad,flush=True)
    sys.exit(1)
verified(package,expected)
with zipfile.ZipFile(package) as apk, zipfile.ZipFile(io.BytesIO(base)) as native:
    if apk.testzip() or len(set(apk.namelist())) != len(apk.namelist()):
        raise ValueError('Corrupt package')
    for name in native.namelist():
        if apk.read(name) != native.read(name):
            raise ValueError('Native binary mismatch: '+name)
    if len([n for n in apk.namelist() if n.startswith('assets/web/')])!=207:
        raise ValueError('Asset count mismatch')
print('Verified exact offline-signed APK', expected)
with zipfile.ZipFile(package) as apk, zipfile.ZipFile(io.BytesIO(source)) as previous:
    assert not any(n.endswith(('.jks','.p12','.pem','.key','.env')) or '/datasets/' in n for n in apk.namelist())
    changes = {n for n in apk.namelist() if n not in previous.namelist() or digest(apk.read(n)) != digest(previous.read(n))}
    assert changes == {'AndroidManifest.xml','classes.dex','assets/web/index.html','assets/web/assets/index-BEq92WPf.js','assets/web/mobile-model/model.zip'}
    assert digest(apk.read('assets/web/assets/index-BEq92WPf.js')) == '34cf3cee2ffd65d84d23c838ecea972fb90c2ee052e14a5915983173242229b4'
    def bundle(z):
        return zipfile.ZipFile(io.BytesIO(z.read('assets/web/mobile-model/model.zip')))
    with bundle(apk) as model, bundle(previous) as old:
        assert sorted(model.namelist()) == sorted(old.namelist())
        changed = {n for n in model.namelist() if model.read(n) != old.read(n)}
        expected_modules = {"backend/src/app/api/endpoints/difficulty.py":"60e22d9bf586cfebcd396b457f9dceee6fb4e3af","backend/src/app/services/sky_brightness_model/core/calculator.py":"527ac898797785d5b41a96326483087945471021"}
        assert changed == set(expected_modules)
        from hashlib import sha1
        for n in changed:
            value = model.read(n)
            assert sha1(b'blob '+str(len(value)).encode()+b'\0'+value).hexdigest() == expected_modules[n]
    print('Verified changes to the Android application and exact source modules')
