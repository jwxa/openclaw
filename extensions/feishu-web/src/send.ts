import type { OpenClawConfig } from "openclaw/plugin-sdk";
import { resolveFeishuWebAccount } from "./accounts.js";
import {
  formatFeishuWebTarget,
  normalizeFeishuWebTarget,
  sendImageViaBridge,
  sendTextViaBridge,
} from "./bridge.js";
import type { FeishuWebTarget } from "./types.js";

export function resolveOutboundFeishuWebTarget(rawTarget: string): FeishuWebTarget {
  const target = normalizeFeishuWebTarget(rawTarget);
  if (!target) {
    throw new Error('Feishu Web target must be "user:<open_id>" or "chat:<chat_id>"');
  }
  return target;
}

export async function sendTextFeishuWeb(params: {
  cfg: OpenClawConfig;
  accountId?: string | null;
  to: string;
  text: string;
  timeoutMs?: number;
}): Promise<{ messageId: string; chatId: string; target: string }> {
  const account = resolveFeishuWebAccount({
    cfg: params.cfg,
    accountId: params.accountId,
  });
  const target = resolveOutboundFeishuWebTarget(params.to);
  const result = await sendTextViaBridge({
    account,
    target,
    text: params.text,
    timeoutMs: params.timeoutMs,
  });
  return {
    messageId: result.message_id ?? "",
    chatId: result.chat_id ?? target.chatId ?? target.userId ?? "",
    target: formatFeishuWebTarget(target),
  };
}

export async function sendImageFeishuWeb(params: {
  cfg: OpenClawConfig;
  accountId?: string | null;
  to: string;
  imageUrl: string;
  text?: string;
  timeoutMs?: number;
}): Promise<{ messageId: string; chatId: string; target: string }> {
  const account = resolveFeishuWebAccount({
    cfg: params.cfg,
    accountId: params.accountId,
  });
  const target = resolveOutboundFeishuWebTarget(params.to);
  const result = await sendImageViaBridge({
    account,
    target,
    imageUrl: params.imageUrl,
    text: params.text,
    timeoutMs: params.timeoutMs,
  });
  return {
    messageId: result.message_id ?? "",
    chatId: result.chat_id ?? target.chatId ?? target.userId ?? "",
    target: formatFeishuWebTarget(target),
  };
}

export async function sendOutboundFeishuWeb(params: {
  cfg: OpenClawConfig;
  accountId?: string | null;
  to: string;
  text?: string;
  mediaUrl?: string;
  mediaUrls?: string[];
  timeoutMs?: number;
}): Promise<{ messageId: string; chatId: string; target: string }> {
  const text = params.text?.trim() ?? "";
  const mediaList = params.mediaUrls?.length
    ? params.mediaUrls.map((item) => item.trim()).filter(Boolean)
    : params.mediaUrl?.trim()
      ? [params.mediaUrl.trim()]
      : [];

  if (mediaList.length === 0) {
    if (!text) {
      throw new Error("Feishu Web outbound payload is empty");
    }
    return await sendTextFeishuWeb({
      cfg: params.cfg,
      accountId: params.accountId,
      to: params.to,
      text,
      timeoutMs: params.timeoutMs,
    });
  }

  let lastResult: { messageId: string; chatId: string; target: string } | null = null;
  for (const [index, imageUrl] of mediaList.entries()) {
    lastResult = await sendImageFeishuWeb({
      cfg: params.cfg,
      accountId: params.accountId,
      to: params.to,
      imageUrl,
      text: index === 0 ? text : undefined,
      timeoutMs: params.timeoutMs,
    });
  }

  if (!lastResult) {
    throw new Error("Feishu Web outbound payload is empty");
  }
  return lastResult;
}
