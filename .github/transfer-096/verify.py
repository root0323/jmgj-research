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

expected = '123f35c1f5933305ddff05061aebf44110644e5b608ed126b39c2cdc4400af2f'
package = Path('out/AstroSky-0.9.6-Android.apk')
base = verified('app-release-unsigned.apk','cff5525b987c298c50ac9a897253afb614231fe28166daa087f5a73a51dbe58d')
delta = verified('android-096.delta','87fae43747da4a3a97b5e9ec89f7b70db2447433d8c97afc02089d42b60f8b18')
source = verified('previous/AstroSky-0.9.5-Android.apk','c76d8b82f92b489448a0b7ee1f86e61aee978e905a9d2f7a19c06c892879310d')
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
