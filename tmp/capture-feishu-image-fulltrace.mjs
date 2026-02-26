import fs from 'node:fs';

const OUTPUT = 'C:/Users/Jwxa-DesktopVM/Documents/Code/openclaw/tmp/feishu-image-fulltrace.jsonl';
const RUNTIME_MS = Number(process.env.RUNTIME_MS || 240000);
const URL_HINTS = ['upload', 'image', 'img', 'media', 'resource', 'tos', '/im/gateway/'];

function now() { return new Date().toISOString(); }
function append(obj) { fs.appendFileSync(OUTPUT, JSON.stringify(obj) + '\n', 'utf8'); }
function shouldTrack(req) {
  const url = req?.url || '';
  const method = (req?.method || '').toUpperCase();
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return true;
  return URL_HINTS.some((h) => url.toLowerCase().includes(h));
}
function selectHeaders(h = {}) {
  return {
    'content-type': h['content-type'] || h['Content-Type'] || null,
    'x-command': h['x-command'] || h['X-Command'] || null,
    origin: h.origin || h.Origin || null,
    referer: h.referer || h.Referer || null,
  };
}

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
  let seq = 0;
  const pending = new Map();
  const targetBySession = new Map();
  const tracked = new Map();

  const send = (method, params = {}, sessionId) => {
    seq += 1;
    const msg = { id: seq, method, params };
    if (sessionId) msg.sessionId = sessionId;
    ws.send(JSON.stringify(msg));
    return new Promise((resolve, reject) => {
      pending.set(seq, { resolve, reject, method });
      setTimeout(() => {
        if (!pending.has(seq)) return;
        pending.delete(seq);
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
      const t = params.targetInfo || {};
      targetBySession.set(params.sessionId, t);
      append({ ts: now(), event: method, sessionId: params.sessionId, targetType: t.type, targetUrl: t.url, title: t.title });
      try {
        await send('Network.enable', { maxPostDataSize: 35 * 1024 * 1024 }, params.sessionId);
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
      if (!shouldTrack(req)) return;
      const t = targetBySession.get(sessionId) || {};
      const requestId = params.requestId;
      tracked.set(requestId, { sessionId, url: req.url });
      append({
        ts: now(),
        event: method,
        sessionId,
        requestId,
        targetType: t.type || null,
        targetUrl: t.url || null,
        method: req.method,
        url: req.url,
        headers: selectHeaders(req.headers),
        hasPostData: typeof req.postData === 'string',
        postDataPreview: typeof req.postData === 'string' ? req.postData.slice(0, 220) : null,
      });

      if (typeof req.postData !== 'string' && ['POST', 'PUT', 'PATCH', 'DELETE'].includes((req.method || '').toUpperCase())) {
        try {
          const pd = await send('Network.getRequestPostData', { requestId }, sessionId);
          append({
            ts: now(),
            event: 'Network.getRequestPostData',
            sessionId,
            requestId,
            url: req.url,
            postDataPreview: typeof pd.postData === 'string' ? pd.postData.slice(0, 220) : null,
          });
        } catch (err) {
          append({ ts: now(), event: 'Network.getRequestPostData.error', sessionId, requestId, url: req.url, error: String(err) });
        }
      }
      return;
    }

    if (method === 'Network.responseReceived') {
      const t = tracked.get(params.requestId);
      if (!t) return;
      append({ ts: now(), event: method, sessionId, requestId: params.requestId, url: t.url, status: params.response?.status, mimeType: params.response?.mimeType });
      return;
    }

    if (method === 'Network.loadingFinished') {
      const t = tracked.get(params.requestId);
      if (!t) return;
      append({ ts: now(), event: method, sessionId, requestId: params.requestId, url: t.url, encodedDataLength: params.encodedDataLength });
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
