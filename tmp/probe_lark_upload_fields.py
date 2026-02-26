import base64
import os
import random
import string
from pathlib import Path
import requests
from app.api.auth import get_auth


def v(n):
    out = bytearray()
    while True:
        b = n & 0x7F
        n >>= 7
        if n:
            out.append(b | 0x80)
        else:
            out.append(b)
            break
    return bytes(out)

def f_varint(field, value):
    return v((field << 3) | 0) + v(value)

def f_bytes(field, b):
    return v((field << 3) | 2) + v(len(b)) + b

def parse_varint(buf, i):
    shift = 0
    n = 0
    while True:
        b = buf[i]
        i += 1
        n |= (b & 0x7F) << shift
        if not (b & 0x80):
            break
        shift += 7
    return n, i

def parse_fields(buf):
    i = 0
    out = []
    L = len(buf)
    while i < L:
        key, i = parse_varint(buf, i)
        field = key >> 3
        wire = key & 7
        if wire == 0:
            val, i = parse_varint(buf, i)
            out.append((field, wire, val))
        elif wire == 2:
            ln, i = parse_varint(buf, i)
            b = buf[i:i+ln]
            i += ln
            out.append((field, wire, b))
        else:
            out.append((field, wire, None))
            break
    return out

def dump(buf, label):
    print('---', label, 'len', len(buf))
    fs = parse_fields(buf)
    for f,w,val in fs:
        if w==0:
            print(' field',f,'varint',val)
        elif w==2:
            preview = val[:80]
            try:
                s = val.decode('utf-8')
                print(' field',f,'bytes utf8',repr(s[:120]))
            except Exception:
                print(' field',f,'bytes',preview)
                inner = parse_fields(val)
                if inner:
                    print('  maybe nested:')
                    for ff,ww,vv in inner[:6]:
                        if ww==0:
                            print('   -',ff,'varint',vv)
                        elif ww==2:
                            try:
                                print('   -',ff,'bytes utf8',repr(vv.decode("utf-8")[:60]))
                            except Exception:
                                print('   -',ff,'bytes',vv[:40])


# create random png-like bytes (not valid image but upload API may not care)
size = 12345
payload = os.urandom(size)
filename = 'codex-test-' + ''.join(random.choice(string.ascii_lowercase) for _ in range(6)) + '.png'

auth = get_auth('FEISHU')
headers = {
    'accept': 'application/json, text/plain, */*',
    'content-type': 'application/x-protobuf',
    'x-lgw-os-type': '1',
    'x-lgw-terminal-type': '2',
    'x-source': 'web',
    'x-lsc-version': '1',
    'x-lsc-bizid': '1',
    'x-appid': '161471',
    'x-web-version': '7.61.0',
    'locale': 'zh-CN',
    'user-agent': 'Mozilla/5.0',
}

create_body = f_varint(3, 2) + f_bytes(5, filename.encode()) + f_varint(6, len(payload))
r = requests.post('https://internal-api-lark-file.feishu.cn/upload/create', headers=headers, cookies=auth.cookie, data=create_body, timeout=30)
print('create status', r.status_code)
dump(r.content, 'create_resp')

fields = parse_fields(r.content)
upload_id = None
for f,w,val in fields:
    if f==1 and w==2:
        try:
            s = val.decode('utf-8')
            if s.startswith('img_v3_'):
                upload_id = s
        except Exception:
            pass
print('upload_id', upload_id)
if not upload_id:
    raise SystemExit(1)

part_url = f'https://internal-api-lark-file.feishu.cn/upload/part?upload_id={upload_id}&part_id=1&offset={len(payload)}'
r2 = requests.post(part_url, headers={**headers, 'content-type': 'application/octet-stream'}, cookies=auth.cookie, data=payload, timeout=30)
print('part status', r2.status_code)
dump(r2.content, 'part_resp')

# try complete with guessed crc from part response field2 varint
part_fields = parse_fields(r2.content)
part_checksum = None
for f,w,val in part_fields:
    if f==2 and w==0:
        part_checksum = val
if part_checksum is None:
    part_checksum = len(payload)
print('part_checksum', part_checksum)

part_info = f_varint(1, 1) + f_varint(2, part_checksum)
complete_body = f_bytes(1, upload_id.encode()) + f_varint(2, 2) + f_bytes(3, part_info) + f_bytes(4, b'') + f_bytes(5, b'')
r3 = requests.post('https://internal-api-lark-file.feishu.cn/upload/complete', headers=headers, cookies=auth.cookie, data=complete_body, timeout=30)
print('complete status', r3.status_code)
dump(r3.content, 'complete_resp')
