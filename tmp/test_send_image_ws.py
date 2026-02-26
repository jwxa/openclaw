import asyncio
import json
import websockets

URI = 'ws://127.0.0.1:19190/openclaw?token=feishu-web-debug-token'

payload = {
    'type': 'send_image',
    'request_id': 'img-test-3',
    'chat_id': '7609925674593176514',
    'image_url': 'http://127.0.0.1:18080/docs/images/feishu-step2-create-app.png',
    'text': 'bridge image test local',
}

async def main():
    async with websockets.connect(URI, max_size=20*1024*1024, open_timeout=10) as ws:
        await ws.send(json.dumps(payload))
        while True:
            msg = await ws.recv()
            print(msg)
            data = json.loads(msg)
            if data.get('type') == 'send_image_result' and data.get('request_id') == 'img-test-3':
                break

asyncio.run(main())
