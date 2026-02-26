import {
  createReplyPrefixOptions,
  logInboundDrop,
  resolveControlCommandGate,
  resolveAllowlistProviderRuntimeGroupPolicy,
  resolveDefaultGroupPolicy,
  warnMissingProviderGroupPolicyFallbackOnce,
  type ChannelAccountSnapshot,
  type OpenClawConfig,
  type RuntimeEnv,
} from "openclaw/plugin-sdk";
import WebSocket from "ws";
import { resolveFeishuWebAccount } from "./accounts.js";
import {
  formatFeishuWebTarget,
  normalizeFeishuWebTarget,
  parseBridgeEnvelope,
  resolveBridgeWebSocketUrl,
  sendTextViaBridge,
} from "./bridge.js";
import { getFeishuWebRuntime } from "./runtime.js";
import {
  FEISHU_WEB_CHANNEL_ID,
  type BridgeInboundMessage,
  type ResolvedFeishuWebAccount,
} from "./types.js";
import { resolveFeishuWebTriggeredBody } from "./trigger-prefix.js";

type MonitorFeishuWebOpts = {
  config?: OpenClawConfig;
  runtime?: RuntimeEnv;
  accountId?: string;
  account?: ResolvedFeishuWebAccount;
  abortSignal?: AbortSignal;
  statusSink?: (patch: Partial<ChannelAccountSnapshot>) => void;
};

function normalizeAllowEntry(entry: string): string {
  return entry.trim().toLowerCase();
}

function normalizeAllowList(entries: Array<string | number>): string[] {
  const normalized = entries.map((entry) => normalizeAllowEntry(String(entry))).filter(Boolean);
  return Array.from(new Set(normalized));
}

function isSenderAllowed(params: {
  senderId: string;
  senderName?: string;
  allowFrom: string[];
}): boolean {
  const allowFrom = params.allowFrom;
  if (allowFrom.length === 0) {
    return false;
  }
  if (allowFrom.includes("*")) {
    return true;
  }
  const senderId = normalizeAllowEntry(params.senderId);
  const senderName = params.senderName ? normalizeAllowEntry(params.senderName) : "";
  return allowFrom.some((entry) => entry === senderId || (senderName && entry === senderName));
}

function resolveInboundTarget(params: {
  isGroup: boolean;
  senderId: string;
  chatId: string;
}): string {
  if (params.isGroup) {
    return `chat:${params.chatId}`;
  }
  return `user:${params.senderId}`;
}

function waitAbortable(ms: number, abortSignal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (abortSignal?.aborted) {
      resolve();
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      abortSignal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    abortSignal?.addEventListener("abort", onAbort, { once: true });
  });
}

function resolveEnvelopeError(error: unknown, fallback: string): string {
  if (typeof error === "string" && error.trim()) {
    return error;
  }
  return fallback;
}

async function sendPairingReply(params: {
  account: ResolvedFeishuWebAccount;
  senderId: string;
  senderName?: string;
}) {
  const core = getFeishuWebRuntime();
  const { code, created } = await core.channel.pairing.upsertPairingRequest({
    channel: FEISHU_WEB_CHANNEL_ID,
    id: params.senderId,
    meta: params.senderName ? { name: params.senderName } : undefined,
  });
  if (!created) {
    return;
  }
  await sendTextViaBridge({
    account: params.account,
    target: { userId: params.senderId },
    text: core.channel.pairing.buildPairingReply({
      channel: FEISHU_WEB_CHANNEL_ID,
      idLine: `Your Feishu user id: ${params.senderId}`,
      code,
    }),
  });
}

async function handleBridgeInboundMessage(params: {
  message: BridgeInboundMessage;
  account: ResolvedFeishuWebAccount;
  cfg: OpenClawConfig;
  runtime: RuntimeEnv;
  statusSink?: (patch: Partial<ChannelAccountSnapshot>) => void;
}) {
  const core = getFeishuWebRuntime();
  const rawBody = params.message.content?.text?.trim() ?? "";
  if (!rawBody) {
    return;
  }

  const senderId = params.message.sender?.user_id?.trim() ?? "";
  if (!senderId) {
    return;
  }
  const senderName = params.message.sender?.user_name?.trim() || senderId;
  const chatId = params.message.chat_id?.trim() || senderId;
  const isGroup = params.message.chat_type === "group";
  const chatType = isGroup ? "group" : "direct";
  const target = resolveInboundTarget({
    isGroup,
    senderId,
    chatId,
  });
  const messageId = params.message.message_id?.trim() || undefined;
  const timestamp =
    typeof params.message.timestamp_ms === "number" ? params.message.timestamp_ms : Date.now();
  params.statusSink?.({ lastInboundAt: Date.now() });

  const dmPolicy = params.account.config.dmPolicy ?? "pairing";
  const defaultGroupPolicy = resolveDefaultGroupPolicy(params.cfg);
  const { groupPolicy, providerMissingFallbackApplied } =
    resolveAllowlistProviderRuntimeGroupPolicy({
      providerConfigPresent: params.cfg.channels?.["feishu-web"] !== undefined,
      groupPolicy: params.account.config.groupPolicy,
      defaultGroupPolicy,
    });
  warnMissingProviderGroupPolicyFallbackOnce({
    providerMissingFallbackApplied,
    providerKey: FEISHU_WEB_CHANNEL_ID,
    accountId: params.account.accountId,
    log: (message) => params.runtime.log?.(message),
  });

  const configAllowFrom = normalizeAllowList(params.account.config.allowFrom ?? []);
  const configGroupAllowFrom = normalizeAllowList(params.account.config.groupAllowFrom ?? []);
  const pairingAllowFrom = normalizeAllowList(
    dmPolicy === "allowlist"
      ? []
      : await core.channel.pairing.readAllowFromStore(FEISHU_WEB_CHANNEL_ID).catch(() => []),
  );
  const effectiveAllowFrom = Array.from(new Set([...configAllowFrom, ...pairingAllowFrom]));
  const effectiveGroupAllowFrom = Array.from(
    new Set([
      ...(configGroupAllowFrom.length > 0 ? configGroupAllowFrom : configAllowFrom),
      ...pairingAllowFrom,
    ]),
  );
  const senderAllowedDm = isSenderAllowed({
    senderId,
    senderName,
    allowFrom: effectiveAllowFrom,
  });
  const senderAllowedGroup = isSenderAllowed({
    senderId,
    senderName,
    allowFrom: effectiveGroupAllowFrom,
  });

  let commandAuthorized = false;

  if (!isGroup) {
    if (dmPolicy === "disabled") {
      return;
    }
    if (dmPolicy !== "open" && !senderAllowedDm) {
      if (dmPolicy === "pairing") {
        try {
          await sendPairingReply({
            account: params.account,
            senderId,
            senderName,
          });
          params.statusSink?.({ lastOutboundAt: Date.now() });
        } catch (error) {
          params.runtime.error?.(
            `feishu-web pairing reply failed for ${senderId}: ${String(error)}`,
          );
        }
      }
      return;
    }
  } else {
    if (groupPolicy === "disabled") {
      return;
    }
    if (groupPolicy === "allowlist") {
      if (effectiveGroupAllowFrom.length === 0 || !senderAllowedGroup) {
        return;
      }
    }
  }

  const inboundBody = resolveFeishuWebTriggeredBody({
    rawBody,
    triggerPrefixes: params.account.config.triggerPrefixes,
  });
  if (!inboundBody) {
    if (params.account.config.triggerPrefixes.length > 0) {
      logInboundDrop({
        log: (message) => params.runtime.log?.(message),
        channel: FEISHU_WEB_CHANNEL_ID,
        reason: "missing trigger prefix",
        target: senderId,
      });
    }
    return;
  }

  const allowTextCommands = core.channel.commands.shouldHandleTextCommands({
    cfg: params.cfg,
    surface: FEISHU_WEB_CHANNEL_ID,
  });
  const hasControlCommand = core.channel.text.hasControlCommand(inboundBody, params.cfg);
  const commandGate = resolveControlCommandGate({
    useAccessGroups: params.cfg.commands?.useAccessGroups !== false,
    authorizers: [
      {
        configured: (isGroup ? effectiveGroupAllowFrom : effectiveAllowFrom).length > 0,
        allowed: isGroup ? senderAllowedGroup : senderAllowedDm,
      },
    ],
    allowTextCommands,
    hasControlCommand,
  });

  if (!isGroup) {
    commandAuthorized = dmPolicy === "open" || senderAllowedDm;
  } else {
    if (commandGate.shouldBlock) {
      logInboundDrop({
        log: (message) => params.runtime.log?.(message),
        channel: FEISHU_WEB_CHANNEL_ID,
        reason: "control command (unauthorized)",
        target: senderId,
      });
      return;
    }
    commandAuthorized = commandGate.commandAuthorized;
  }

  const route = core.channel.routing.resolveAgentRoute({
    cfg: params.cfg,
    channel: FEISHU_WEB_CHANNEL_ID,
    accountId: params.account.accountId,
    peer: {
      kind: isGroup ? "group" : "direct",
      id: isGroup ? chatId : senderId,
    },
  });

  const fromLabel = isGroup ? params.message.group_name?.trim() || chatId : senderName;
  const body = core.channel.reply.formatInboundEnvelope({
    channel: "Feishu Web",
    from: fromLabel,
    timestamp,
    body: inboundBody,
    chatType,
    sender: {
      id: senderId,
      name: senderName,
    },
  });

  const ctxPayload = core.channel.reply.finalizeInboundContext({
    Body: body,
    BodyForAgent: inboundBody,
    RawBody: inboundBody,
    CommandBody: inboundBody,
    From: isGroup ? `feishu-web:group:${chatId}` : `feishu-web:${senderId}`,
    To: target,
    SessionKey: route.sessionKey,
    AccountId: route.accountId,
    ChatType: chatType,
    ConversationLabel: fromLabel,
    SenderName: senderName,
    SenderId: senderId,
    GroupSubject: isGroup ? params.message.group_name?.trim() || chatId : undefined,
    Provider: FEISHU_WEB_CHANNEL_ID,
    Surface: FEISHU_WEB_CHANNEL_ID,
    MessageSid: messageId,
    Timestamp: timestamp,
    OriginatingChannel: FEISHU_WEB_CHANNEL_ID,
    OriginatingTo: target,
    CommandAuthorized: commandAuthorized,
  });

  const storePath = core.channel.session.resolveStorePath(params.cfg.session?.store, {
    agentId: route.agentId,
  });
  await core.channel.session.recordInboundSession({
    storePath,
    sessionKey: ctxPayload.SessionKey ?? route.sessionKey,
    ctx: ctxPayload,
    onRecordError: (error) => {
      params.runtime.error?.(`feishu-web failed updating session meta: ${String(error)}`);
    },
  });

  const { onModelSelected, ...prefixOptions } = createReplyPrefixOptions({
    cfg: params.cfg,
    agentId: route.agentId,
    channel: FEISHU_WEB_CHANNEL_ID,
    accountId: params.account.accountId,
  });

  await core.channel.reply.dispatchReplyWithBufferedBlockDispatcher({
    ctx: ctxPayload,
    cfg: params.cfg,
    dispatcherOptions: {
      ...prefixOptions,
      deliver: async (payload) => {
        const baseText = payload.text?.trim() ?? "";
        const mediaUrls = payload.mediaUrls?.length
          ? payload.mediaUrls
          : payload.mediaUrl
            ? [payload.mediaUrl]
            : [];
        const mediaBlock = mediaUrls.map((url) => `Attachment: ${url}`).join("\n");
        const text =
          baseText && mediaBlock ? `${baseText}\n\n${mediaBlock}` : baseText || mediaBlock;
        if (!text.trim()) {
          return;
        }
        const normalizedTarget = normalizeFeishuWebTarget(target);
        if (!normalizedTarget) {
          throw new Error(`Invalid outbound target: ${target}`);
        }
        await sendTextViaBridge({
          account: params.account,
          target: normalizedTarget,
          text,
        });
        params.statusSink?.({ lastOutboundAt: Date.now() });
      },
      onError: (error, info) => {
        params.runtime.error?.(`feishu-web ${info.kind} reply failed: ${String(error)}`);
      },
    },
    replyOptions: {
      onModelSelected,
      disableBlockStreaming:
        typeof params.account.config.blockStreaming === "boolean"
          ? !params.account.config.blockStreaming
          : undefined,
    },
  });
}

async function consumeBridgeConnection(params: {
  account: ResolvedFeishuWebAccount;
  cfg: OpenClawConfig;
  runtime: RuntimeEnv;
  abortSignal?: AbortSignal;
  statusSink?: (patch: Partial<ChannelAccountSnapshot>) => void;
}) {
  const ws = new WebSocket(resolveBridgeWebSocketUrl(params.account));
  const connectTimeoutMs = params.account.config.requestTimeoutMs;

  await new Promise<void>((resolve, reject) => {
    let opened = false;
    let authError: Error | null = null;

    const finish = (handler: (value?: unknown) => void, value?: unknown) => {
      clearTimeout(connectTimer);
      ws.removeAllListeners();
      params.abortSignal?.removeEventListener("abort", onAbort);
      handler(value);
    };

    const connectTimer = setTimeout(() => {
      finish(
        (value) => reject(value as Error),
        new Error(`Feishu Web bridge connect timeout (${connectTimeoutMs}ms)`),
      );
      try {
        ws.terminate();
      } catch {
        // Ignore termination errors after timeout.
      }
    }, connectTimeoutMs);

    const onAbort = () => {
      clearTimeout(connectTimer);
      try {
        ws.terminate();
      } catch {
        // Ignore termination errors on abort.
      }
    };
    params.abortSignal?.addEventListener("abort", onAbort, { once: true });

    ws.on("open", () => {
      opened = true;
      clearTimeout(connectTimer);
      params.statusSink?.({
        connected: true,
        lastConnectedAt: Date.now(),
        lastError: null,
      });
    });

    ws.on("message", (raw) => {
      const envelope = parseBridgeEnvelope(raw);
      if (!envelope) {
        return;
      }
      if (envelope.type === "auth_result" && envelope.ok === false) {
        authError = new Error(
          resolveEnvelopeError(envelope.error, "Feishu Web bridge authentication failed"),
        );
        params.statusSink?.({ lastError: authError.message });
        try {
          ws.close(1008, "auth failed");
        } catch {
          // Ignore close errors after auth failure.
        }
        return;
      }
      if (envelope.type !== "message" || !envelope.message) {
        return;
      }
      void handleBridgeInboundMessage({
        message: envelope.message,
        account: params.account,
        cfg: params.cfg,
        runtime: params.runtime,
        statusSink: params.statusSink,
      }).catch((error) => {
        params.runtime.error?.(`feishu-web inbound handler failed: ${String(error)}`);
      });
    });

    ws.on("close", (code, reason) => {
      params.statusSink?.({
        connected: false,
        lastDisconnect: {
          at: Date.now(),
          status: code,
          error: typeof reason === "string" ? reason : reason.toString("utf8"),
        },
      });
      if (!opened) {
        finish(
          (value) => reject(value as Error),
          new Error("Feishu Web bridge closed before open"),
        );
        return;
      }
      if (authError) {
        finish((value) => reject(value as Error), authError);
        return;
      }
      finish(() => resolve());
    });

    ws.on("error", (error) => {
      params.statusSink?.({
        connected: false,
        lastError: String(error),
      });
      if (!opened) {
        finish((value) => reject(value as Error), new Error(String(error)));
      }
    });
  });
}

export async function monitorFeishuWebProvider(opts: MonitorFeishuWebOpts = {}): Promise<void> {
  const core = getFeishuWebRuntime();
  const runtime =
    opts.runtime ??
    ({
      log: (...args: unknown[]) => console.log(...args),
      error: (...args: unknown[]) => console.error(...args),
      exit: (code: number) => {
        throw new Error(`exit ${code}`);
      },
    } satisfies RuntimeEnv);
  const cfg = opts.config ?? core.config.loadConfig();
  const account = opts.account ?? resolveFeishuWebAccount({ cfg, accountId: opts.accountId });
  if (!account.enabled) {
    runtime.log?.(`feishu-web[${account.accountId}] disabled; skipping monitor`);
    return;
  }
  if (!account.configured) {
    throw new Error(
      `Feishu Web account "${account.accountId}" not configured. Set channels.feishu-web.url.`,
    );
  }

  let retryDelay = account.config.reconnectDelayMs;
  runtime.log?.(`feishu-web[${account.accountId}] connecting to ${account.url}`);

  while (!opts.abortSignal?.aborted) {
    try {
      await consumeBridgeConnection({
        account,
        cfg,
        runtime,
        abortSignal: opts.abortSignal,
        statusSink: opts.statusSink,
      });
      retryDelay = account.config.reconnectDelayMs;
    } catch (error) {
      if (opts.abortSignal?.aborted) {
        break;
      }
      const message = String(error);
      opts.statusSink?.({ lastError: message, connected: false });
      runtime.error?.(`feishu-web[${account.accountId}] connection failed: ${message}`);
      await waitAbortable(retryDelay, opts.abortSignal);
      retryDelay = Math.min(retryDelay * 2, account.config.maxReconnectDelayMs);
    }
  }

  opts.statusSink?.({ connected: false });
  runtime.log?.(`feishu-web[${account.accountId}] monitor stopped`);
}

export function resolveFeishuWebInboundTargetForTest(message: BridgeInboundMessage): string {
  const senderId = message.sender?.user_id?.trim() ?? "";
  const chatId = message.chat_id?.trim() ?? senderId;
  const target = resolveInboundTarget({
    isGroup: message.chat_type === "group",
    senderId,
    chatId,
  });
  const normalized = normalizeFeishuWebTarget(target);
  if (!normalized) {
    throw new Error(`invalid target: ${target}`);
  }
  return formatFeishuWebTarget(normalized);
}
