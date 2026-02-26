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

def show(name, content):
    print(name, 'len', len(content), 'hex', content[:40].hex())
    try:
        fs = parse_fields(content)
        for f,w,val in fs:
            if w==0:
                print(' ',f,'varint',val)
            else:
                try:
                    s=val.decode('utf-8')
                    print(' ',f,'bytes utf8',repr(s[:120]))
                except Exception:
                    print(' ',f,'bytes',val[:40].hex())
    except Exception as e:
        print(' parse err',e)

img_path = Path('/mnt/c/Users/Jwxa-DesktopVM/Documents/Code/openclaw/docs/images/feishu-step2-create-app.png')
img = img_path.read_bytes()
size = len(img)
print('size', size)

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

create_body = f_varint(3, 2) + f_bytes(5, img_path.name.encode()) + f_varint(6, size)
r = requests.post('https://internal-api-lark-file.feishu.cn/upload/create', headers=headers, cookies=auth.cookie, data=create_body, timeout=60)
print('create status', r.status_code)
show('create', r.content)

upload_id = None
need_upload = None
for f,w,val in parse_fields(r.content):
    if f==1 and w==2:
        upload_id = val.decode('utf-8', 'ignore')
    if f==2 and w==0:
        need_upload = val
print('upload_id', upload_id, 'flag2', need_upload)

if need_upload == 0:
    part_url = f'https://internal-api-lark-file.feishu.cn/upload/part?upload_id={upload_id}&part_id=1&offset={size}'
    r2 = requests.post(part_url, headers={**headers, 'content-type': 'application/octet-stream'}, cookies=auth.cookie, data=img, timeout=120)
    print('part status', r2.status_code)
    show('part', r2.content)

    crc = None
    for f,w,val in parse_fields(r2.content):
        if f==2 and w==0:
            crc = val
    print('crc', crc)

    part_info = f_varint(1, 1) + f_varint(2, crc if crc is not None else size)
    complete_body = f_bytes(1, upload_id.encode()) + f_varint(2, 2) + f_bytes(3, part_info) + f_bytes(4, b'') + f_bytes(5, b'')
    r3 = requests.post('https://internal-api-lark-file.feishu.cn/upload/complete', headers=headers, cookies=auth.cookie, data=complete_body, timeout=60)
    print('complete status', r3.status_code)
    show('complete', r3.content)
