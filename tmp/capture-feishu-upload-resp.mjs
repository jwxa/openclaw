import fs from 'node:fs';

const OUTPUT = 'C:/Users/Jwxa-DesktopVM/Documents/Code/openclaw/tmp/feishu-upload-response-capture.jsonl';
const RUNTIME_MS = Number(process.env.RUNTIME_MS || 300000);
const URL_MATCH = ['internal-api-lark-file.feishu.cn/upload/', 'internal-api-lark-api.feishu.cn/im/gateway/'];

const now = () => new Date().toISOString();
const append = (o) => fs.appendFileSync(OUTPUT, JSON.stringify(o) + '\n', 'utf8');
const shouldTrack = (url = '') => URL_MATCH.some((m) => url.includes(m));

async function fetchJson(path) {
  const res = await fetch(`http://127.0.0.1:9222${path}`);
  if (!res.ok) throw new Error(`HTTP ${res.status} ${path}`);
  return res.json();
}

async function main() {
  fs.mkdirSync('C:/Users/Jwxa-DesktopVM/Documents/Code/openclaw/tmp', { recursive: true });
  fs.writeFileSync(OUTPUT, '');

  const version = await fetchJson('/json/version');
  const ws = new WebSocket(version.webSocketDebuggerUrl);

  let id = 0;
  const pending = new Map();
  const targetBySession = new Map();
  const tracked = new Map();

  const send = (method, params = {}, sessionId) => {
    id += 1;
    const msg = { id, method, params };
    if (sessionId) msg.sessionId = sessionId;
    ws.send(JSON.stringify(msg));
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject, method });
      setTimeout(() => {
        if (!pending.has(id)) return;
        pending.delete(id);
        reject(new Error(`timeout ${method}`));
      }, 12000);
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

    const { method, params = {}, sessionId } = msg;

    if (method === 'Target.attachedToTarget') {
      const ti = params.targetInfo || {};
      targetBySession.set(params.sessionId, ti);
      append({ ts: now(), event: method, sessionId: params.sessionId, type: ti.type, url: ti.url, title: ti.title });
      try {
        await send('Network.enable', { maxPostDataSize: 40 * 1024 * 1024 }, params.sessionId);
      } catch (err) {
        append({ ts: now(), event: 'enable.error', sessionId: params.sessionId, error: String(err) });
      }
      return;
    }

    if (method === 'Target.detachedFromTarget') {
      targetBySession.delete(params.sessionId);
      return;
    }

    if (method === 'Network.requestWillBeSent') {
      const req = params.request || {};
      const url = req.url || '';
      if (!shouldTrack(url)) return;
      const t = targetBySession.get(sessionId) || {};
      const requestId = params.requestId;
      tracked.set(requestId, { sessionId, url, method: req.method });

      append({
        ts: now(),
        event: method,
        sessionId,
        requestId,
        targetType: t.type || null,
        targetUrl: t.url || null,
        method: req.method,
        url,
        headers: req.headers || {},
        postDataPreview: typeof req.postData === 'string' ? req.postData.slice(0, 240) : null,
      });

      if (typeof req.postData !== 'string' && ['POST', 'PUT', 'PATCH'].includes((req.method || '').toUpperCase())) {
        try {
          const pd = await send('Network.getRequestPostData', { requestId }, sessionId);
          append({ ts: now(), event: 'Network.getRequestPostData', sessionId, requestId, url, postData: pd.postData || null });
        } catch (err) {
          append({ ts: now(), event: 'Network.getRequestPostData.error', sessionId, requestId, url, error: String(err) });
        }
      }
      return;
    }

    if (method === 'Network.responseReceived') {
      const tr = tracked.get(params.requestId);
      if (!tr) return;
      append({ ts: now(), event: method, sessionId, requestId: params.requestId, url: tr.url, status: params.response?.status, mimeType: params.response?.mimeType, headers: params.response?.headers || {} });
      return;
    }

    if (method === 'Network.loadingFinished') {
      const tr = tracked.get(params.requestId);
      if (!tr) return;
      append({ ts: now(), event: method, sessionId, requestId: params.requestId, url: tr.url, encodedDataLength: params.encodedDataLength });
      try {
        const body = await send('Network.getResponseBody', { requestId: params.requestId }, sessionId);
        append({
          ts: now(),
          event: 'Network.getResponseBody',
          sessionId,
          requestId: params.requestId,
          url: tr.url,
          base64Encoded: Boolean(body?.base64Encoded),
          bodyPreview: typeof body?.body === 'string' ? body.body.slice(0, 300) : null,
          bodyLength: typeof body?.body === 'string' ? body.body.length : null,
        });
      } catch (err) {
        append({ ts: now(), event: 'Network.getResponseBody.error', sessionId, requestId: params.requestId, url: tr.url, error: String(err) });
      }
      return;
    }
  });

  ws.addEventListener('open', async () => {
    append({ ts: now(), event: 'browser_attached' });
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
      append({ ts: now(), event: 'listening', runtimeMs: RUNTIME_MS });
    } catch (err) {
      append({ ts: now(), event: 'setup.error', error: String(err) });
      ws.close();
      return;
    }

    setTimeout(() => {
      append({ ts: now(), event: 'done' });
      ws.close();
    }, RUNTIME_MS);
  });

  ws.addEventListener('close', () => append({ ts: now(), event: 'closed' }));
  ws.addEventListener('error', (e) => append({ ts: now(), event: 'ws.error', error: String(e?.message || e) }));
}

main().catch((err) => {
  fs.appendFileSync(OUTPUT, JSON.stringify({ ts: now(), event: 'fatal', error: String(err) }) + '\n');
  process.exitCode = 1;
});
