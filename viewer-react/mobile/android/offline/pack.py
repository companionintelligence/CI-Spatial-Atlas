"""Compile verified device-maps and the client's indexed PCM voice for Android. No network."""
from pathlib import Path
import gzip
import hashlib
import io
import json
import re
import struct
import sys
import wave

root = Path(__file__).resolve().parents[3]
source = root / 'src/offline'


def require(condition):
    if not condition:
        raise ValueError('Invalid regional map, catalog or voice asset')


def pack(region, metadata, out):
    key = metadata['sha256']
    require(re.fullmatch('[0-9a-f]{64}', key) and 12 < metadata['bytes'] <= 256*1024**2)
    file = region / (key+'.cimap')
    require(file.stat().st_size == metadata['bytes'])
    payload = file.read_bytes()
    require(hashlib.sha256(payload).hexdigest() == key and payload[:8] == b'CIMAP01\n')
    offset = 12 + struct.unpack('<I', payload[8:12])[0]
    require(12 < offset < len(payload))
    with gzip.GzipFile(fileobj=io.BytesIO(payload[12:offset])) as z:
        data = z.read(64*1024**2+1)
    require(len(data) <= 64*1024**2)
    value = json.loads(data)
    require(value['name'] == metadata['name'] and re.fullmatch(r'[^\x00-\x1f]{1,80}', value['name']))
    roads, places, tiles = value['roads'], value['places'], value['tiles']
    require(0 < len(roads) <= 50000 and 0 < len(places) <= 100000 and 0 < len(tiles) <= 100000)
    require(sum(len(r[5]) for r in roads) <= 1000000)
    with (out/(key+'.bin')).open('wb') as f:
        def emit(fmt, *values):
            f.write(struct.pack('>'+fmt, *values))

        def text(s):
            b = s.encode('utf8')
            require(len(b) <= 1200)
            emit('H', len(b))
            f.write(b)
        emit('I4dI', 0x43494e31, *value['bounds'], len(roads))
        for rid, name, kind, circle, speeds, xy, delay, rules in roads:
            require(4 <= len(xy) and len(xy)%2 == 0 and len(rules) <= 256)
            require(all(0 <= n <= 10000 for n in speeds))
            blocked = kind in ('via_ferrata','elevator','steps','cycleway','footway','bridleway','path')
            emit('q?ii', rid, circle, 0 if blocked else speeds[0], 0 if blocked else speeds[1])
            text(name)
            emit('I', len(xy)//2)
            emit(str(len(xy))+'i', *xy)
            emit('I', len(delay))
            for i, a, b, _, _ in delay:
                require(0 <= i < len(xy)//2 and min(a,b) >= -1)
                emit('iii', i, a, b)
            emit('I', len(rules))
            for target, t, via in rules:
                require(1 <= t <= 7)
                emit('qiq', target, t, via)
        emit('I', len(places))
        for name, lon, lat in places:
            text(name)
            emit('dd', lon, lat)
        emit('I', len(tiles))
        cursor = 0
        for z, x, y, size in tiles:
            require(0 <= z <= 20 and 0 <= x < 2**z and 0 <= y < 2**z and 0 < size <= 1048576)
            require(payload[offset+cursor:offset+cursor+8] == b'\x89PNG\r\n\x1a\n')
            emit('5i', z, x, y, cursor, size)
            cursor += size
        require(cursor+offset == len(payload))
    (out/(key+'.pngs')).write_bytes(payload[offset:])
    return key+' '+value['name']


def compile_assets(folder, target):
    folder, target = Path(folder), Path(target)/'ci-drive'
    target.mkdir(parents=True, exist_ok=True)
    catalog = json.loads((folder/'catalog.json').read_bytes())
    require(0 < len(catalog) <= 200)
    names = [pack(folder, item, target) for item in catalog]
    (target/'regions.txt').write_text('\n'.join(names)+'\n')
    voice = source/'guidance-en.wav'
    index = (source/'voiceIndex.ts').read_text()
    require(hashlib.sha256(voice.read_bytes()).hexdigest() in index)
    with wave.open(str(voice)) as w:
        require((w.getnchannels(), w.getsampwidth(), w.getframerate()) == (1, 2, 16000))
        raw = w.readframes(w.getnframes())
    keys = set()
    for key, a, b in re.findall(r"'([a-z0-9-]+)': \[(\d+), (\d+)\]", index):
        start, end = 2*int(a), 2*(int(a)+int(b))
        require(0 <= start < end <= len(raw) and key not in keys)
        keys.add(key)
        (target/(key+'.pcm')).write_bytes(raw[start:end])
    require({'right','left','exit-3','arrive','reroute','lost','ahead','in-75'} <= keys)


if __name__ == '__main__':
    compile_assets(*sys.argv[1:])
