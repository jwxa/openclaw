import WebSocket from "ws";
import type {
  BridgeEnvelope,
  BridgeSendImageResult,
  BridgeSendTextResult,
  FeishuWebTarget,
  ResolvedFeishuWebAccount,
} from "./types.js";

function parseRawMessage(data: WebSocket.RawData): string {
  if (typeof data === "string") {
    return data;
  }
  if (data instanceof Buffer) {
    return data.toString("utf8");
  }
  if (Array.isArray(data)) {
    return Buffer.concat(data).toString("utf8");
  }
  return data.toString();
}

function reasonToString(reason: Buffer | string): string {
  if (typeof reason === "string") {
    return reason;
  }
  return reason.length > 0 ? reason.toString("utf8") : "";
}

function withBridgeToken(url: string, token: string): string {
  if (!token) {
    return url;
  }
  try {
    const parsed = new URL(url);
    if (!parsed.searchParams.get("token")) {
      parsed.searchParams.set("token", token);
    }
    return parsed.toString();
  } catch {
    const separator = url.includes("?") ? "&" : "?";
    return `${url}${separator}token=${encodeURIComponent(token)}`;
  }
}

function buildCloseError(code: number, reason: Buffer | string): Error {
  const text = reasonToString(reason);
  const suffix = text ? ` ${text}` : "";
  return new Error(`bridge websocket closed (${code})${suffix}`);
}

function closeBridgeSocketQuietly(ws: WebSocket): void {
  ws.removeAllListeners();
  // ws may emit an async error while closing CONNECTING sockets.
  ws.on("error", () => undefined);
  try {
    if (ws.readyState === WebSocket.CONNECTING) {
      ws.terminate();
      return;
    }
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CLOSING) {
      ws.close();
    }
  } catch {
    // Ignore close errors while finishing.
  }
}

function resolveEnvelopeError(error: unknown, fallback: string): string {
  if (typeof error === "string" && error.trim()) {
    return error;
  }
  return fallback;
}

export function resolveBridgeWebSocketUrl(account: ResolvedFeishuWebAccount): string {
  return withBridgeToken(account.url, account.token);
}

export function parseBridgeEnvelope(data: WebSocket.RawData): BridgeEnvelope | null {
  try {
    const parsed = JSON.parse(parseRawMessage(data)) as BridgeEnvelope;
    return parsed && typeof parsed.type === "string" ? parsed : null;
  } catch {
    return null;
  }
}

export function normalizeFeishuWebTarget(raw: string): FeishuWebTarget | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }

  const withoutPrefix = trimmed.replace(/^(feishu[-_]?web|lark[-_]?web):/i, "");
  if (/^user:/i.test(withoutPrefix)) {
    const userId = withoutPrefix.replace(/^user:/i, "").trim();
    return userId ? { userId } : null;
  }
  if (/^chat:/i.test(withoutPrefix)) {
    const chatId = withoutPrefix.replace(/^chat:/i, "").trim();
    return chatId ? { chatId } : null;
  }

  // Common Feishu IDs:
  // - ou_* user open_id
  // - oc_* chat_id
  if (/^ou_[A-Za-z0-9_-]+$/i.test(withoutPrefix)) {
    return { userId: withoutPrefix };
  }
  if (/^oc_[A-Za-z0-9_-]+$/i.test(withoutPrefix)) {
    return { chatId: withoutPrefix };
  }

  return { chatId: withoutPrefix };
}

export function formatFeishuWebTarget(target: FeishuWebTarget): string {
  if (target.userId) {
    return `user:${target.userId}`;
  }
  if (target.chatId) {
    return `chat:${target.chatId}`;
  }
  return "";
}

export async function sendTextViaBridge(params: {
  account: ResolvedFeishuWebAccount;
  target: FeishuWebTarget;
  text: string;
  requestId?: string;
  timeoutMs?: number;
}): Promise<BridgeSendTextResult> {
  const text = params.text.trim();
  if (!text) {
    throw new Error("Feishu Web send failed: empty text");
  }
  if (!params.target.chatId && !params.target.userId) {
    throw new Error("Feishu Web send failed: target requires chatId or userId");
  }

  const wsUrl = resolveBridgeWebSocketUrl(params.account);
  const timeoutMs = params.timeoutMs ?? params.account.config.requestTimeoutMs;
  const requestId =
    params.requestId ?? `oc_feishu_web_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;

  const ws = new WebSocket(wsUrl);

  return await new Promise<BridgeSendTextResult>((resolve, reject) => {
    let settled = false;
    let opened = false;

    const finish = (handler: (value?: unknown) => void, value?: unknown) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      closeBridgeSocketQuietly(ws);
      handler(value);
    };

    const timer = setTimeout(() => {
      finish((value) => reject(value as Error), new Error("Feishu Web bridge send timed out"));
    }, timeoutMs);

    ws.on("open", () => {
      opened = true;
      ws.send(
        JSON.stringify({
          type: "send_text",
          request_id: requestId,
          text,
          ...(params.target.chatId ? { chat_id: params.target.chatId } : {}),
          ...(params.target.userId ? { user_id: params.target.userId } : {}),
        }),
      );
    });

    ws.on("message", (raw) => {
      const envelope = parseBridgeEnvelope(raw);
      if (!envelope) {
        return;
      }
      if (envelope.type === "auth_result" && envelope.ok === false) {
        finish(
          (value) => reject(value as Error),
          new Error(
            resolveEnvelopeError(envelope.error, "Feishu Web bridge authentication failed"),
          ),
        );
        return;
      }
      if (envelope.type !== "send_text_result") {
        return;
      }
      if (envelope.request_id && envelope.request_id !== requestId) {
        return;
      }
      if (envelope.ok !== true) {
        finish(
          (value) => reject(value as Error),
          new Error(resolveEnvelopeError(envelope.error, "Feishu Web bridge send failed")),
        );
        return;
      }
      finish((value) => resolve(value as BridgeSendTextResult), envelope as BridgeSendTextResult);
    });

    ws.on("error", (error) => {
      finish(
        (value) => reject(value as Error),
        new Error(`Feishu Web bridge socket error: ${String(error)}`),
      );
    });

    ws.on("close", (code, reason) => {
      if (!opened) {
        finish((value) => reject(value as Error), buildCloseError(code, reason));
        return;
      }
      finish((value) => reject(value as Error), buildCloseError(code, reason));
    });
  });
}

export async function sendImageViaBridge(params: {
  account: ResolvedFeishuWebAccount;
  target: FeishuWebTarget;
  imageUrl: string;
  text?: string;
  requestId?: string;
  timeoutMs?: number;
}): Promise<BridgeSendImageResult> {
  const imageUrl = params.imageUrl.trim();
  if (!imageUrl) {
    throw new Error("Feishu Web send failed: empty image url");
  }
  if (!params.target.chatId && !params.target.userId) {
    throw new Error("Feishu Web send failed: target requires chatId or userId");
  }

  const wsUrl = resolveBridgeWebSocketUrl(params.account);
  const timeoutMs = params.timeoutMs ?? params.account.config.requestTimeoutMs;
  const requestId =
    params.requestId ?? `oc_feishu_web_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;

  const ws = new WebSocket(wsUrl);

  return await new Promise<BridgeSendImageResult>((resolve, reject) => {
    let settled = false;
    let opened = false;

    const finish = (handler: (value?: unknown) => void, value?: unknown) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      closeBridgeSocketQuietly(ws);
      handler(value);
    };

    const timer = setTimeout(() => {
      finish((value) => reject(value as Error), new Error("Feishu Web bridge send timed out"));
    }, timeoutMs);

    ws.on("open", () => {
      opened = true;
      ws.send(
        JSON.stringify({
          type: "send_image",
          request_id: requestId,
          image_url: imageUrl,
          ...(params.text?.trim() ? { text: params.text.trim() } : {}),
          ...(params.target.chatId ? { chat_id: params.target.chatId } : {}),
          ...(params.target.userId ? { user_id: params.target.userId } : {}),
        }),
      );
    });

    ws.on("message", (raw) => {
      const envelope = parseBridgeEnvelope(raw);
      if (!envelope) {
        return;
      }
      if (envelope.type === "auth_result" && envelope.ok === false) {
        finish(
          (value) => reject(value as Error),
          new Error(
            resolveEnvelopeError(envelope.error, "Feishu Web bridge authentication failed"),
          ),
        );
        return;
      }
      if (envelope.type !== "send_image_result") {
        return;
      }
      if (envelope.request_id && envelope.request_id !== requestId) {
        return;
      }
      if (envelope.ok !== true) {
        finish(
          (value) => reject(value as Error),
          new Error(resolveEnvelopeError(envelope.error, "Feishu Web bridge image send failed")),
        );
        return;
      }
      finish((value) => resolve(value as BridgeSendImageResult), envelope as BridgeSendImageResult);
    });

    ws.on("error", (error) => {
      finish(
        (value) => reject(value as Error),
        new Error(`Feishu Web bridge socket error: ${String(error)}`),
      );
    });

    ws.on("close", (code, reason) => {
      if (!opened) {
        finish((value) => reject(value as Error), buildCloseError(code, reason));
        return;
      }
      finish((value) => reject(value as Error), buildCloseError(code, reason));
    });
  });
}

export async function probeFeishuWebBridge(
  account: ResolvedFeishuWebAccount,
  timeoutMs: number,
): Promise<{ ok: boolean; error?: string }> {
  const ws = new WebSocket(resolveBridgeWebSocketUrl(account));
  return await new Promise<{ ok: boolean; error?: string }>((resolve) => {
    let settled = false;
    const finish = (value: { ok: boolean; error?: string }) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      closeBridgeSocketQuietly(ws);
      resolve(value);
    };
    const timer = setTimeout(() => finish({ ok: false, error: "timeout" }), timeoutMs);
    ws.on("open", () => {
      // Keep a short window for auth failures emitted after connect.
      setTimeout(() => finish({ ok: true }), 300);
    });
    ws.on("message", (raw) => {
      const envelope = parseBridgeEnvelope(raw);
      if (envelope?.type === "auth_result" && envelope.ok === false) {
        finish({ ok: false, error: resolveEnvelopeError(envelope.error, "unauthorized") });
      }
    });
    ws.on("error", (error) => {
      finish({ ok: false, error: String(error) });
    });
    ws.on("close", (code, reason) => {
      if (!settled) {
        finish({ ok: false, error: buildCloseError(code, reason).message });
      }
    });
  });
}
