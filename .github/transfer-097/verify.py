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

expected = '90416b72bdf22833f5c097bb682786f0732a77180e526e76c18baed04d895016'
package = Path('out/AstroSky-0.9.7-Android.apk')
base = verified('app-release-unsigned.apk','36f393f3285958d38f3c1478d0ff8e8ad963ecad7cdf985759daaf893e7acd94')
delta = verified('android-097.delta','26b77d0cd4777786751730711307fd3e4fa07c59454f1f4f6fa094aae9169113')
source = verified('previous/AstroSky-0.9.6-Android.apk','123f35c1f5933305ddff05061aebf44110644e5b608ed126b39c2cdc4400af2f')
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
