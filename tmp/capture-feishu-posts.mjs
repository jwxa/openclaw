import fs from 'node:fs';

const OUTPUT = 'C:/Users/Jwxa-DesktopVM/Documents/Code/openclaw/tmp/feishu-post-capture.jsonl';
const RUNTIME_MS = Number(process.env.RUNTIME_MS || 180000);

function now() { return new Date().toISOString(); }
function append(obj) { fs.appendFileSync(OUTPUT, JSON.stringify(obj) + '\n', 'utf8'); }

async function fetchJson(path) {
  const res = await fetch(`http://127.0.0.1:9222${path}`);
  if (!res.ok) throw new Error(`HTTP ${res.status} ${path}`);
  return res.json();
}

function shouldLogRequest(req) {
  const url = req?.url || '';
  if (!url.includes('feishu.cn')) return false;
  const method = (req?.method || '').toUpperCase();
  if (!['POST', 'PUT', 'PATCH'].includes(method)) return false;
  return true;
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
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    ws.send(JSON.stringify(payload));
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

    const method = msg.method;
    const params = msg.params || {};
    const sessionId = msg.sessionId;

    if (method === 'Target.attachedToTarget') {
      const ti = params.targetInfo || {};
      targetBySession.set(params.sessionId, ti);
      append({ ts: now(), event: method, sessionId: params.sessionId, targetType: ti.type, targetUrl: ti.url, title: ti.title });
      try {
        await send('Network.enable', { maxPostDataSize: 25 * 1024 * 1024 }, params.sessionId);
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
      if (!shouldLogRequest(req)) return;

      const target = targetBySession.get(sessionId) || {};
      const requestId = params.requestId;
      const entry = {
        ts: now(),
        event: method,
        sessionId,
        requestId,
        targetType: target.type || null,
        targetUrl: target.url || null,
        method: req.method,
        url: req.url,
        contentType: req.headers?.['content-type'] || req.headers?.['Content-Type'] || null,
        xCommand: req.headers?.['x-command'] || req.headers?.['X-Command'] || null,
        postDataPreview: typeof req.postData === 'string' ? req.postData.slice(0, 280) : null,
      };
      append(entry);
      tracked.set(requestId, { sessionId, url: req.url });

      if (!req.postData) {
        try {
          const pd = await send('Network.getRequestPostData', { requestId }, sessionId);
          append({
            ts: now(),
            event: 'Network.getRequestPostData',
            sessionId,
            requestId,
            url: req.url,
            postDataPreview: typeof pd.postData === 'string' ? pd.postData.slice(0, 280) : null,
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
