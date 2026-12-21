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

expected = '8080c5c1cd3c1914a1f07e1c2bc816452a5a63a11dfb75ae17ac4430e970a807'
package = Path('out/AstroSky-0.9.10-Android.apk')
base = verified('app-release-unsigned.apk','f7f3cc1ca923b8bd49234598be3fda5733dfbf1ddbc2b19e80405e03032f19fe')
delta = verified('android-0910.delta','d3584f4c1c7de413d4691906bb093ccd3d66a9bf38d031f4cbdfd76767da87e1')
source = verified('previous/AstroSky-0.9.9-Android.apk','d91207cea281b78673525406cd661537e55f813b960ee1567fd1536544fee074')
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
    assert changes == {'AndroidManifest.xml','classes.dex','assets/web/index.html','assets/web/assets/index-BqoYZMv4.js','assets/web/mobile-model/model.zip','assets/web/mobile-model/worker.js','assets/web/stellarium/stellarium-web-engine.js'}
    assert digest(apk.read('assets/web/mobile-model/worker.js')) == '4289117d8b0b5a580995555ee12cc097dd9d6c3d7bf45c68c82d2fbd45355693'
    assert digest(apk.read('assets/web/stellarium/stellarium-web-engine.js')) == 'c9273d5acc626313972da9804333f160fc3c43aab1733cf02641498c13a7b986'
    assert digest(apk.read('assets/web/assets/index-BqoYZMv4.js')) == '708af69924b536cb0c36a3da75f140e8c64d33d5bc34063b514e9e156c379e0f'
    def bundle(z):
        return zipfile.ZipFile(io.BytesIO(z.read('assets/web/mobile-model/model.zip')))
    with bundle(apk) as model, bundle(previous) as old:
        assert sorted(model.namelist()) == sorted(old.namelist()+['backend/src/app/services/sky_brightness_model/core/regional.py'])
        changed = {n for n in model.namelist() if n not in old.namelist() or model.read(n) != old.read(n)}
        expected_modules = {"backend/src/app/api/endpoints/difficulty.py":"77672934ccc06cee3f26bca2de52dc4df72a0b62","backend/src/app/services/sky_brightness_model/core/regional.py":"4069877e5225693683c5324574e8d493343fadc1","backend/src/mobile.py":"f22b9b21e3be5746686a34cb034a9f0aa3729cd6","backend/src/app/services/sky_brightness_model/core/radiative_transfer.py":"a0b851a5172481768ae090d746e27bb9c774ea1f","backend/src/app/services/sky_brightness_model/core/modern_sky.py":"e12240de59376b667cc63c847267ade4a5d706d7"}
        assert changed == set(expected_modules)
        from hashlib import sha1
        for n in changed:
            value = model.read(n)
            assert sha1(b'blob '+str(len(value)).encode()+b'\0'+value).hexdigest() == expected_modules[n]
    print('Verified changes to the Android application and exact source modules')
