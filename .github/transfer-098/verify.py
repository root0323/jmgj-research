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

expected = 'a7d88b66569ffa0cae701ac59b30c1b20e09da2c25bf2cd1044e0ff199fa5b58'
package = Path('out/AstroSky-0.9.8-Android.apk')
base = verified('app-release-unsigned.apk','b3d63c20820f4169e1f807bf588fd489f451975c54941d4a00cdc031b5d7c3b0')
delta = verified('android-098.delta','1ab86accb7b957a4e277336a625d3c54e307ba82c0ab3b3ded63d19c6c829494')
source = verified('previous/AstroSky-0.9.7-Android.apk','90416b72bdf22833f5c097bb682786f0732a77180e526e76c18baed04d895016')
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
    assert changes == {'AndroidManifest.xml','classes.dex','assets/web/index.html','assets/web/assets/index-7U1DTJjx.js','assets/web/mobile-model/model.zip'}
    assert digest(apk.read('assets/web/assets/index-7U1DTJjx.js')) == '0c3d31b22f8fdad2c3681543cdf4ded7f5674088183541f2d8c6332e03adbeaa'
    def bundle(z):
        return zipfile.ZipFile(io.BytesIO(z.read('assets/web/mobile-model/model.zip')))
    with bundle(apk) as model, bundle(previous) as old:
        assert sorted(model.namelist()) == sorted(old.namelist())
        changed = {n for n in model.namelist() if model.read(n) != old.read(n)}
        expected_modules = {"backend/src/app/api/endpoints/difficulty.py":"d435c0b61845cd12b956f67f1256438c6562c33a","backend/src/app/services/sky_brightness_model/core/directional.py":"5d96b2d1b031b33d504e94f893fb96f4ea9342a6","backend/src/mobile.py":"6f15588b1678e6c95c4d7f2a115ae3786dd3f504"}
        assert changed == set(expected_modules)
        from hashlib import sha1
        for n in changed:
            value = model.read(n)
            assert sha1(b'blob '+str(len(value)).encode()+b'\0'+value).hexdigest() == expected_modules[n]
    print('Verified changes to the Android application and exact source modules')
