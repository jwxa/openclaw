import fs from 'node:fs';

const CDP_HOST = '127.0.0.1';
const CDP_PORT = 9222;
const OUTPUT = 'C:/Users/Jwxa-DesktopVM/Documents/Code/openclaw/tmp/feishu-image-capture-alltargets.jsonl';
const RUNTIME_MS = Number(process.env.RUNTIME_MS || 300000);
const URL_PATTERNS = ['/im/gateway/', 'internal-api-lark-api.feishu.cn'];

function now() {
  return new Date().toISOString();
}

function append(obj) {
  fs.appendFileSync(OUTPUT, `${JSON.stringify(obj)}\n`, 'utf8');
}

function matchesUrl(url) {
  if (!url) return false;
  return URL_PATTERNS.some((p) => url.includes(p));
}

function parsePacketHeaderFromBase64(base64Str) {
  if (!base64Str || typeof base64Str !== 'string') return null;
  try {
    const bytes = Buffer.from(base64Str, 'base64');
    if (!bytes.length) return null;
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

async function fetchJson(path) {
  const res = await fetch(`http://${CDP_HOST}:${CDP_PORT}${path}`);
  if (!res.ok) throw new Error(`HTTP ${res.status} ${path}`);
  return res.json();
}

async function main() {
  fs.mkdirSync('C:/Users/Jwxa-DesktopVM/Documents/Code/openclaw/tmp', { recursive: true });
  fs.writeFileSync(OUTPUT, '');

  const version = await fetchJson('/json/version');
  const browserWs = version.webSocketDebuggerUrl;
  if (!browserWs) throw new Error('No browser webSocketDebuggerUrl from /json/version');

  append({ ts: now(), event: 'browser_attached', browser: version.Browser, protocol: version['Protocol-Version'] });

  const ws = new WebSocket(browserWs);
  let nextId = 1;
  const pending = new Map();
  const reqMap = new Map();
  const targetBySession = new Map();

  const send = (method, params = {}, sessionId = undefined) => {
    const id = nextId++;
    const msg = { id, method, params };
    if (sessionId) msg.sessionId = sessionId;
    ws.send(JSON.stringify(msg));
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject, method });
      setTimeout(() => {
        if (!pending.has(id)) return;
        pending.delete(id);
        reject(new Error(`CDP timeout for ${method}`));
      }, 10000);
    });
  };

  ws.addEventListener('message', async (evt) => {
    const msg = JSON.parse(evt.data);

    if (msg.id) {
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
      else p.resolve(msg.result || {});
      return;
    }

    const method = msg.method;
    const params = msg.params || {};
    const sessionId = msg.sessionId;

    if (method === 'Target.attachedToTarget') {
      const targetInfo = params.targetInfo || {};
      targetBySession.set(params.sessionId, targetInfo);
      append({
        ts: now(),
        event: method,
        sessionId: params.sessionId,
        targetId: targetInfo.targetId,
        type: targetInfo.type,
        url: targetInfo.url,
        title: targetInfo.title,
      });

      try {
        await send('Network.enable', { maxPostDataSize: 20 * 1024 * 1024 }, params.sessionId);
        await send('Page.enable', {}, params.sessionId).catch(() => {});
        await send('Runtime.enable', {}, params.sessionId).catch(() => {});
      } catch (err) {
        append({ ts: now(), event: 'target_enable.error', sessionId: params.sessionId, error: String(err) });
      }
      return;
    }

    if (method === 'Target.detachedFromTarget') {
      targetBySession.delete(params.sessionId);
      append({ ts: now(), event: method, sessionId: params.sessionId, targetId: params.targetId });
      return;
    }

    if (method !== 'Network.requestWillBeSent' && method !== 'Network.requestWillBeSentExtraInfo' && method !== 'Network.responseReceived' && method !== 'Network.loadingFinished') {
      return;
    }

    const requestId = params.requestId;
    const targetInfo = targetBySession.get(sessionId) || {};

    if (method === 'Network.requestWillBeSent') {
      const url = params.request?.url || '';
      if (!matchesUrl(url)) return;

      const headers = params.request?.headers || {};
      const entry = reqMap.get(requestId) || { requestId, sessionId };
      entry.url = url;
      entry.method = params.request?.method;
      entry.headers = headers;
      entry.postData = params.request?.postData;
      entry.targetInfo = targetInfo;
      reqMap.set(requestId, entry);

      append({
        ts: now(),
        event: method,
        sessionId,
        requestId,
        targetType: targetInfo.type || null,
        targetUrl: targetInfo.url || null,
        url,
        xCommand: headers['x-command'] || headers['X-Command'] || null,
        contentType: headers['content-type'] || headers['Content-Type'] || null,
        hasPostData: Boolean(entry.postData),
        postDataPreview: typeof entry.postData === 'string' ? entry.postData.slice(0, 180) : null,
        packetHeader: parsePacketHeaderFromBase64(entry.postData),
      });

      if (!entry.postData) {
        try {
          const pd = await send('Network.getRequestPostData', { requestId }, sessionId);
          if (pd?.postData) {
            entry.postData = pd.postData;
            append({
              ts: now(),
              event: 'Network.getRequestPostData',
              sessionId,
              requestId,
              postDataPreview: pd.postData.slice(0, 220),
              packetHeader: parsePacketHeaderFromBase64(pd.postData),
            });
          }
        } catch (err) {
          append({ ts: now(), event: 'Network.getRequestPostData.error', sessionId, requestId, error: String(err) });
        }
      }
      return;
    }

    const entry = reqMap.get(requestId);
    if (!entry) return;

    if (method === 'Network.requestWillBeSentExtraInfo') {
      const headers = params.headers || {};
      append({
        ts: now(),
        event: method,
        sessionId,
        requestId,
        xCommand: headers['x-command'] || headers['X-Command'] || null,
        contentType: headers['content-type'] || headers['Content-Type'] || null,
      });
      return;
    }

    if (method === 'Network.responseReceived') {
      append({
        ts: now(),
        event: method,
        sessionId,
        requestId,
        status: params.response?.status,
        mimeType: params.response?.mimeType,
      });
      return;
    }

    if (method === 'Network.loadingFinished') {
      append({ ts: now(), event: method, sessionId, requestId, encodedDataLength: params.encodedDataLength });
      return;
    }
  });

  ws.addEventListener('open', async () => {
    try {
      await send('Target.setDiscoverTargets', { discover: true });
      await send('Target.setAutoAttach', {
        autoAttach: true,
        waitForDebuggerOnStart: false,
        flatten: true,
        filter: [
          { type: 'page', exclude: false },
          { type: 'iframe', exclude: false },
          { type: 'worker', exclude: false },
          { type: 'service_worker', exclude: false },
          { type: 'shared_worker', exclude: false },
        ],
      });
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
  fs.appendFileSync(OUTPUT, `${JSON.stringify({ ts: new Date().toISOString(), event: 'fatal', error: String(err) })}\n`);
  process.exitCode = 1;
});
