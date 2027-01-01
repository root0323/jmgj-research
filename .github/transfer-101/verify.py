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

expected = '0189c910fcc81fff87bf6ff49330850bab3377ad7eb542dd8b9158c5a96c56e3'
package = Path('out/AstroSky-1.0.1-Android.apk')
base = verified('app-release-unsigned.apk','1df684e2102e71eebee469374c5ec4b88c7c8e78d29d6768f10c217ffa4e9cd2')
delta = verified('android-101.delta','f3f1039a7277e86b486fb882dd853df853f17f8731870f2228741cd73d6ca276')
source = verified('previous/AstroSky-1.0.0-Android.apk','c1665ea12d02e82b28f1676b836626199e624606cb3b73f2bf8b47d3c2058612')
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
    changed = {
        "assets/web/assets/index-DxWJ5CAG.js": "fd8c1c012676fe8ec181e64cfda1c54a6f569a2a37e51779c8287121a35d02e6",
        "assets/web/assets/index-nCgFi8rd.css": "b864318361488f88a1286cc7a534618812917721daef6a840a1d6416a362ca84",
        "assets/web/index.html": "ab0a5beafe14c5cdb8e5597c92a11fe74ee3afd2505f86e28ab89a7ce5078cf1"
}
    web = {n for n in apk.namelist() if n.startswith('assets/web/')}
    baseline = {n for n in previous.namelist() if n.startswith('assets/web/')}
    retained = {n for n in baseline if n != 'assets/web/index.html' and not n.startswith('assets/web/assets/')}
    assert web == set(changed) | retained
    assert len(retained)==204
    assert all(apk.read(n)==previous.read(n) for n in retained)
    for n,h in changed.items():
        assert digest(apk.read(n))==h
        if n.endswith(('.js','.css')): assert Path(n).name.encode() in apk.read('assets/web/index.html')
    print('Verified new UI, complete original model and unchanged public resources')
