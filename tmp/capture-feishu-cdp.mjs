import fs from 'node:fs';

const CDP_HOST = '127.0.0.1';
const CDP_PORT = 9222;
const TARGET_MATCH = 'feishu.cn/next/messenger';
const OUTPUT = 'C:/Users/Jwxa-DesktopVM/Documents/Code/openclaw/tmp/feishu-image-capture.jsonl';
const RUNTIME_MS = Number(process.env.RUNTIME_MS || 300000);

function now() { return new Date().toISOString(); }

async function fetchJson(path) {
  const res = await fetch(`http://${CDP_HOST}:${CDP_PORT}${path}`);
  if (!res.ok) throw new Error(`HTTP ${res.status} ${path}`);
  return res.json();
}

function append(obj) {
  fs.appendFileSync(OUTPUT, JSON.stringify(obj) + '\n', 'utf8');
}

function parsePacketHeaderFromBase64(base64Str) {
  try {
    const bytes = Buffer.from(base64Str, 'base64');
    let i = 0;
    const readVarint = () => {
      let shift = 0;
      let value = 0;
      while (i < bytes.length) {
        const b = bytes[i++];
        value |= (b & 0x7f) << shift;
        if ((b & 0x80) === 0) return value >>> 0;
        shift += 7;
      }
      return null;
    };
    const key1 = readVarint();
    const payloadType = readVarint();
    const key2 = readVarint();
    const cmd = readVarint();
    if (key1 == null || payloadType == null || key2 == null || cmd == null) return null;
    return { key1, payloadType, key2, cmd, bytesLength: bytes.length };
  } catch {
    return null;
  }
}

async function main() {
  fs.mkdirSync('C:/Users/Jwxa-DesktopVM/Documents/Code/openclaw/tmp', { recursive: true });
  fs.writeFileSync(OUTPUT, '');

  const targets = await fetchJson('/json/list');
  const target = targets.find((t) => t.type === 'page' && (t.url || '').includes(TARGET_MATCH));
  if (!target?.webSocketDebuggerUrl) throw new Error('Feishu messenger page target not found');

  append({ ts: now(), event: 'attached', targetId: target.id, url: target.url, title: target.title });

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let nextId = 1;
  const pending = new Map();
  const reqMap = new Map();

  const send = (method, params = {}) => {
    const id = nextId++;
    ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject, method });
      setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          reject(new Error(`CDP timeout for ${method}`));
        }
      }, 8000);
    });
  };

  ws.addEventListener('message', async (evt) => {
    const msg = JSON.parse(evt.data);

    if (msg.id) {
      const p = pending.get(msg.id);
      if (p) {
        pending.delete(msg.id);
        if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
        else p.resolve(msg.result || {});
      }
      return;
    }

    if (!msg.method) return;
    const { method, params } = msg;

    if (method === 'Network.requestWillBeSent') {
      const url = params?.request?.url || '';
      if (!url.includes('/im/gateway/')) return;
      const requestId = params.requestId;
      const entry = reqMap.get(requestId) || { requestId };
      entry.url = url;
      entry.tsRequest = now();
      entry.method = params.request?.method;
      entry.headers = params.request?.headers || {};
      entry.postData = params.request?.postData;
      reqMap.set(requestId, entry);

      append({
        ts: now(),
        event: method,
        requestId,
        url,
        xCommand: entry.headers['x-command'] || entry.headers['X-Command'] || null,
        contentType: entry.headers['content-type'] || entry.headers['Content-Type'] || null,
        postDataPreview: typeof entry.postData === 'string' ? entry.postData.slice(0, 200) : null,
      });

      if (!entry.postData) {
        try {
          const data = await send('Network.getRequestPostData', { requestId });
          if (data?.postData) {
            entry.postData = data.postData;
            append({
              ts: now(),
              event: 'Network.getRequestPostData',
              requestId,
              postDataPreview: data.postData.slice(0, 240),
              packetHeader: parsePacketHeaderFromBase64(data.postData),
            });
          }
        } catch (err) {
          append({ ts: now(), event: 'Network.getRequestPostData.error', requestId, error: String(err) });
        }
      } else {
        append({
          ts: now(),
          event: 'packetHeader',
          requestId,
          packetHeader: parsePacketHeaderFromBase64(entry.postData),
        });
      }
      return;
    }

    if (method === 'Network.requestWillBeSentExtraInfo') {
      const requestId = params?.requestId;
      const entry = reqMap.get(requestId);
      if (!entry) return;
      entry.extraHeaders = params.headers || {};
      append({
        ts: now(),
        event: method,
        requestId,
        xCommand: entry.extraHeaders['x-command'] || entry.extraHeaders['X-Command'] || null,
        contentType: entry.extraHeaders['content-type'] || entry.extraHeaders['Content-Type'] || null,
      });
      return;
    }

    if (method === 'Network.responseReceived') {
      const requestId = params?.requestId;
      const entry = reqMap.get(requestId);
      if (!entry) return;
      entry.status = params?.response?.status;
      append({
        ts: now(),
        event: method,
        requestId,
        status: params?.response?.status,
        mimeType: params?.response?.mimeType,
      });
      return;
    }

    if (method === 'Network.loadingFinished') {
      const requestId = params?.requestId;
      const entry = reqMap.get(requestId);
      if (!entry) return;
      append({ ts: now(), event: method, requestId, encodedDataLength: params?.encodedDataLength });
      return;
    }
  });

  ws.addEventListener('open', async () => {
    try {
      await send('Page.enable');
      await send('Network.enable', { maxPostDataSize: 10 * 1024 * 1024 });
      append({ ts: now(), event: 'listening', runtimeMs: RUNTIME_MS, output: OUTPUT });
    } catch (err) {
      append({ ts: now(), event: 'setup.error', error: String(err) });
      ws.close();
      return;
    }

    setTimeout(() => {
      append({ ts: now(), event: 'done', requestsSeen: reqMap.size });
      ws.close();
    }, RUNTIME_MS);
  });

  ws.addEventListener('error', (err) => {
    append({ ts: now(), event: 'ws.error', error: String(err?.message || err) });
  });

  ws.addEventListener('close', () => {
    append({ ts: now(), event: 'closed' });
  });
}

main().catch((err) => {
  fs.mkdirSync('C:/Users/Jwxa-DesktopVM/Documents/Code/openclaw/tmp', { recursive: true });
  fs.appendFileSync('C:/Users/Jwxa-DesktopVM/Documents/Code/openclaw/tmp/feishu-image-capture.jsonl', JSON.stringify({ ts: new Date().toISOString(), event: 'fatal', error: String(err) }) + '\n');
  process.exitCode = 1;
});
