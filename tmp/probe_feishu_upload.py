import base64
import requests
from app.api.auth import get_auth

img_b64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+Y2kAAAAASUVORK5CYII='
img = base64.b64decode(img_b64)
size = len(img)

auth = get_auth('FEISHU')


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

headers = {
    'accept': 'application/json, text/plain, */*',
    'content-type': 'application/x-protobuf',
    'x-lgw-os-type': '1',
    'x-lgw-terminal-type': '2',
    'x-source': 'web',
    'user-agent': 'Mozilla/5.0',
}

create_body = f_varint(3, 2) + f_bytes(5, b'') + f_varint(6, size)
r = requests.post('https://internal-api-lark-file.feishu.cn/upload/create', headers=headers, cookies=auth.cookie, data=create_body, timeout=20)
print('create', r.status_code, len(r.content))

resp = r.content
upload_id = None
for marker in (b'img_v3_00', b'img_v3_01', b'img_v3_02', b'img_v3_'):
    i = resp.find(marker)
    if i >= 0:
        j = i
        while j < len(resp) and resp[j] not in b'\x00\x01\x02\x03\x04\x05\x06\x07\x08\t\n\r\x10\x11\x12\x13\x14\x15\x16\x17\x18\x19\x1a\x1b\x1c\x1d\x1e\x1f "':
            j += 1
        upload_id = resp[i:j].decode('utf-8', 'ignore')
        break
print('upload_id', upload_id)
if not upload_id:
    print('create head', resp[:200])
    raise SystemExit(1)

part_url = f'https://internal-api-lark-file.feishu.cn/upload/part?upload_id={upload_id}&part_id=1&offset={size}'
r2 = requests.post(part_url, headers={**headers, 'content-type': 'application/octet-stream'}, cookies=auth.cookie, data=img, timeout=20)
print('part', r2.status_code, len(r2.content))

part_info = f_varint(1, 1) + f_varint(2, size)
complete_body = f_bytes(1, upload_id.encode()) + f_varint(2, 2) + f_bytes(3, part_info) + f_bytes(4, b'') + f_bytes(5, b'')
r3 = requests.post('https://internal-api-lark-file.feishu.cn/upload/complete', headers=headers, cookies=auth.cookie, data=complete_body, timeout=20)
print('complete', r3.status_code, len(r3.content))

resp3 = r3.content
image_key = None
for marker in (b'img_v3_02', b'img_v3_01', b'img_v3_'):
    i = resp3.find(marker)
    if i >= 0:
        j = i
        while j < len(resp3) and resp3[j] not in b'\x00\x01\x02\x03\x04\x05\x06\x07\x08\t\n\r\x10\x11\x12\x13\x14\x15\x16\x17\x18\x19\x1a\x1b\x1c\x1d\x1e\x1f "':
            j += 1
        image_key = resp3[i:j].decode('utf-8', 'ignore')
        break
print('image_key', image_key)
if not image_key:
    print('complete head', resp3[:240])
