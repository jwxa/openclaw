import {
  applyAccountNameToChannelSection,
  buildChannelConfigSchema,
  chunkTextForOutbound,
  DEFAULT_ACCOUNT_ID,
  deleteAccountFromConfigSection,
  formatPairingApproveHint,
  migrateBaseNameToDefaultAccount,
  normalizeAccountId,
  PAIRING_APPROVED_MESSAGE,
  resolveAllowlistProviderRuntimeGroupPolicy,
  resolveChannelAccountConfigBasePath,
  resolveDefaultGroupPolicy,
  setAccountEnabledInConfigSection,
  type ChannelPlugin,
  type OpenClawConfig,
} from "openclaw/plugin-sdk";
import {
  listFeishuWebAccountIds,
  resolveDefaultFeishuWebAccountId,
  resolveFeishuWebAccount,
} from "./accounts.js";
import { normalizeFeishuWebTarget, probeFeishuWebBridge } from "./bridge.js";
import { FeishuWebConfigSchema } from "./config-schema.js";
import { monitorFeishuWebProvider } from "./monitor.js";
import { sendOutboundFeishuWeb, sendTextFeishuWeb } from "./send.js";
import {
  DEFAULT_FEISHU_WEB_BRIDGE_URL,
  DEFAULT_TEXT_CHUNK_LIMIT,
  FEISHU_WEB_CHANNEL_ID,
  type ResolvedFeishuWebAccount,
} from "./types.js";

const meta = {
  id: FEISHU_WEB_CHANNEL_ID,
  label: "Feishu Web",
  selectionLabel: "Feishu Web (飞书网页)",
  detailLabel: "Feishu Web via LarkAgentX",
  docsPath: "/channels/feishu-web",
  docsLabel: "feishu-web",
  blurb: "Feishu web sessions via local LarkAgentX bridge (text + image-url messages).",
  aliases: ["lark-web", "feishuweb"],
  order: 36,
  quickstartAllowFrom: true,
};

function formatAllowFromEntry(entry: string): string {
  return entry.trim().toLowerCase();
}

function normalizeMessagingTarget(raw: string): string | undefined {
  const normalized = normalizeFeishuWebTarget(raw);
  if (!normalized) {
    return undefined;
  }
  if (normalized.userId) {
    return `user:${normalized.userId}`;
  }
  if (normalized.chatId) {
    return `chat:${normalized.chatId}`;
  }
  return undefined;
}

function resolveOutboundTarget(params: {
  to?: string;
  cfg: OpenClawConfig;
  accountId?: string | null;
}): string | undefined {
  const raw = params.to?.trim();
  if (raw) {
    return normalizeMessagingTarget(raw);
  }
  const account = resolveFeishuWebAccount({
    cfg: params.cfg,
    accountId: params.accountId,
  });
  return account.config.defaultTo?.trim()
    ? normalizeMessagingTarget(account.config.defaultTo)
    : undefined;
}

export const feishuWebPlugin: ChannelPlugin<ResolvedFeishuWebAccount> = {
  id: FEISHU_WEB_CHANNEL_ID,
  meta: { ...meta },
  capabilities: {
    chatTypes: ["direct", "group"],
    reactions: false,
    threads: false,
    media: true,
    nativeCommands: false,
    blockStreaming: true,
  },
  reload: { configPrefixes: ["channels.feishu-web"] },
  configSchema: buildChannelConfigSchema(FeishuWebConfigSchema),
  config: {
    listAccountIds: (cfg) => listFeishuWebAccountIds(cfg),
    resolveAccount: (cfg, accountId) => resolveFeishuWebAccount({ cfg, accountId }),
    defaultAccountId: (cfg) => resolveDefaultFeishuWebAccountId(cfg),
    setAccountEnabled: ({ cfg, accountId, enabled }) =>
      setAccountEnabledInConfigSection({
        cfg,
        sectionKey: FEISHU_WEB_CHANNEL_ID,
        accountId,
        enabled,
        allowTopLevel: true,
      }),
    deleteAccount: ({ cfg, accountId }) =>
      deleteAccountFromConfigSection({
        cfg,
        sectionKey: FEISHU_WEB_CHANNEL_ID,
        accountId,
        clearBaseFields: ["url", "token", "name"],
      }),
    isConfigured: (account) => Boolean(account.url),
    unconfiguredReason: () =>
      'Set channels.feishu-web.url (defaults to "ws://127.0.0.1:19190/openclaw").',
    describeAccount: (account) => ({
      accountId: account.accountId,
      name: account.name,
      enabled: account.enabled,
      configured: account.configured,
      baseUrl: account.url,
      tokenSource: account.tokenSource,
      dmPolicy: account.config.dmPolicy,
    }),
    resolveAllowFrom: ({ cfg, accountId }) =>
      resolveFeishuWebAccount({ cfg, accountId }).config.allowFrom,
    formatAllowFrom: ({ allowFrom }) =>
      allowFrom.map((entry) => formatAllowFromEntry(String(entry))).filter(Boolean),
    resolveDefaultTo: ({ cfg, accountId }) =>
      resolveFeishuWebAccount({ cfg, accountId }).config.defaultTo ?? undefined,
  },
  setup: {
    resolveAccountId: ({ accountId }) => normalizeAccountId(accountId),
    applyAccountName: ({ cfg, accountId, name }) =>
      applyAccountNameToChannelSection({
        cfg,
        channelKey: FEISHU_WEB_CHANNEL_ID,
        accountId,
        name,
      }),
    validateInput: ({ accountId, input }) => {
      if (input.useEnv && accountId !== DEFAULT_ACCOUNT_ID) {
        return "FEISHU_WEB_BRIDGE_URL/FEISHU_WEB_BRIDGE_TOKEN env vars only support the default account.";
      }
      const url = input.url?.trim();
      if (url) {
        try {
          const parsed = new URL(url);
          if (parsed.protocol !== "ws:" && parsed.protocol !== "wss:") {
            return "Feishu Web --url must use ws:// or wss://.";
          }
        } catch {
          return "Feishu Web --url must be a valid websocket URL.";
        }
      }
      return null;
    },
    applyAccountConfig: ({ cfg, accountId, input }) => {
      const namedConfig = applyAccountNameToChannelSection({
        cfg,
        channelKey: FEISHU_WEB_CHANNEL_ID,
        accountId,
        name: input.name,
      });
      const next =
        accountId !== DEFAULT_ACCOUNT_ID
          ? migrateBaseNameToDefaultAccount({
              cfg: namedConfig,
              channelKey: FEISHU_WEB_CHANNEL_ID,
            })
          : namedConfig;
      const url = input.url?.trim();
      const token = input.token?.trim();

      if (accountId === DEFAULT_ACCOUNT_ID) {
        return {
          ...next,
          channels: {
            ...next.channels,
            [FEISHU_WEB_CHANNEL_ID]: {
              ...next.channels?.[FEISHU_WEB_CHANNEL_ID],
              enabled: true,
              ...(input.useEnv ? {} : { ...(url ? { url } : {}), ...(token ? { token } : {}) }),
            },
          },
        } as OpenClawConfig;
      }

      return {
        ...next,
        channels: {
          ...next.channels,
          [FEISHU_WEB_CHANNEL_ID]: {
            ...next.channels?.[FEISHU_WEB_CHANNEL_ID],
            enabled: true,
            accounts: {
              ...next.channels?.[FEISHU_WEB_CHANNEL_ID]?.accounts,
              [accountId]: {
                ...next.channels?.[FEISHU_WEB_CHANNEL_ID]?.accounts?.[accountId],
                enabled: true,
                ...(url ? { url } : {}),
                ...(token ? { token } : {}),
              },
            },
          },
        },
      } as OpenClawConfig;
    },
  },
  pairing: {
    idLabel: "feishuWebUserId",
    normalizeAllowEntry: (entry) => formatAllowFromEntry(entry),
    notifyApproval: async ({ cfg, id }) => {
      await sendTextFeishuWeb({
        cfg,
        to: `user:${id}`,
        text: PAIRING_APPROVED_MESSAGE,
      });
    },
  },
  security: {
    resolveDmPolicy: ({ cfg, accountId, account }) => {
      const resolvedAccountId = accountId ?? account.accountId ?? DEFAULT_ACCOUNT_ID;
      const basePath = resolveChannelAccountConfigBasePath({
        cfg,
        channelKey: FEISHU_WEB_CHANNEL_ID,
        accountId: resolvedAccountId,
      });
      return {
        policy: account.config.dmPolicy,
        allowFrom: account.config.allowFrom,
        policyPath: `${basePath}dmPolicy`,
        allowFromPath: basePath,
        approveHint: formatPairingApproveHint(FEISHU_WEB_CHANNEL_ID),
        normalizeEntry: (raw) => formatAllowFromEntry(raw),
      };
    },
    collectWarnings: ({ account, cfg }) => {
      const warnings: string[] = [];
      if (!account.url?.trim()) {
        warnings.push("- Feishu Web bridge URL is missing.");
      }
      if (account.config.dmPolicy === "open" && !account.config.allowFrom.includes("*")) {
        warnings.push(
          '- Feishu Web dmPolicy="open" should include "*" in allowFrom to avoid confusion.',
        );
      }
      const defaultGroupPolicy = resolveDefaultGroupPolicy(cfg);
      const { groupPolicy } = resolveAllowlistProviderRuntimeGroupPolicy({
        providerConfigPresent: cfg.channels?.["feishu-web"] !== undefined,
        groupPolicy: account.config.groupPolicy,
        defaultGroupPolicy,
      });
      if (groupPolicy === "open") {
        warnings.push(
          '- Feishu Web groupPolicy="open" allows any group message to trigger the bot.',
        );
      }
      return warnings;
    },
  },
  messaging: {
    normalizeTarget: normalizeMessagingTarget,
    targetResolver: {
      looksLikeId: (raw, normalized) => Boolean(normalizeFeishuWebTarget(normalized ?? raw)),
      hint: "<user:ou_xxx|chat:oc_xxx>",
    },
  },
  outbound: {
    deliveryMode: "direct",
    chunker: chunkTextForOutbound,
    chunkerMode: "text",
    textChunkLimit: DEFAULT_TEXT_CHUNK_LIMIT,
    resolveTarget: ({ cfg, to, accountId }) => {
      const resolved = cfg ? resolveOutboundTarget({ cfg, to, accountId }) : undefined;
      if (!resolved) {
        return {
          ok: false as const,
          error: new Error(
            "Feishu Web target missing. Use --to user:<open_id> or --to chat:<chat_id>, or set channels.feishu-web.defaultTo.",
          ),
        };
      }
      return { ok: true as const, to: resolved };
    },
    sendText: async ({ cfg, to, text, accountId }) => {
      const result = await sendTextFeishuWeb({
        cfg,
        accountId,
        to,
        text,
      });
      return {
        channel: FEISHU_WEB_CHANNEL_ID,
        messageId: result.messageId,
        chatId: result.chatId,
      };
    },
    sendMedia: async ({ cfg, to, text, mediaUrl, accountId }) => {
      const result = await sendOutboundFeishuWeb({
        cfg,
        accountId,
        to,
        text,
        mediaUrl,
      });
      return {
        channel: FEISHU_WEB_CHANNEL_ID,
        messageId: result.messageId,
        chatId: result.chatId,
      };
    },
  },
  status: {
    defaultRuntime: {
      accountId: DEFAULT_ACCOUNT_ID,
      running: false,
      connected: false,
      lastConnectedAt: null,
      lastDisconnect: null,
      lastStartAt: null,
      lastStopAt: null,
      lastError: null,
    },
    buildChannelSummary: ({ snapshot }) => ({
      configured: snapshot.configured ?? false,
      running: snapshot.running ?? false,
      connected: snapshot.connected ?? false,
      baseUrl: snapshot.baseUrl ?? null,
      tokenSource: snapshot.tokenSource ?? "none",
      lastStartAt: snapshot.lastStartAt ?? null,
      lastStopAt: snapshot.lastStopAt ?? null,
      lastError: snapshot.lastError ?? null,
      probe: snapshot.probe,
      lastProbeAt: snapshot.lastProbeAt ?? null,
    }),
    probeAccount: async ({ account, timeoutMs }) => probeFeishuWebBridge(account, timeoutMs),
    buildAccountSnapshot: ({ account, runtime, probe }) => ({
      accountId: account.accountId,
      name: account.name,
      enabled: account.enabled,
      configured: account.configured,
      baseUrl: account.url,
      tokenSource: account.tokenSource,
      dmPolicy: account.config.dmPolicy,
      running: runtime?.running ?? false,
      connected: runtime?.connected ?? false,
      lastConnectedAt: runtime?.lastConnectedAt ?? null,
      lastDisconnect: runtime?.lastDisconnect ?? null,
      lastStartAt: runtime?.lastStartAt ?? null,
      lastStopAt: runtime?.lastStopAt ?? null,
      lastError: runtime?.lastError ?? null,
      lastInboundAt: runtime?.lastInboundAt ?? null,
      lastOutboundAt: runtime?.lastOutboundAt ?? null,
      probe,
    }),
  },
  gateway: {
    startAccount: async (ctx) => {
      const account = ctx.account;
      ctx.log?.info(`[${account.accountId}] starting Feishu Web monitor (${account.url})`);
      ctx.setStatus({
        accountId: account.accountId,
        baseUrl: account.url,
        tokenSource: account.tokenSource,
        running: true,
        lastStartAt: Date.now(),
        lastError: null,
      });
      await monitorFeishuWebProvider({
        config: ctx.cfg,
        runtime: ctx.runtime,
        account,
        abortSignal: ctx.abortSignal,
        statusSink: (patch) => ctx.setStatus({ accountId: account.accountId, ...patch }),
      });
    },
  },
  agentPrompt: {
    messageToolHints: () => [
      "",
      "### Feishu Web formatting",
      "This channel sends plain text only via LarkAgentX bridge.",
      "If you need to share links or files, paste direct URLs in the message body.",
    ],
  },
};

export function resolveFeishuWebDefaultUrlForDocs(): string {
  return DEFAULT_FEISHU_WEB_BRIDGE_URL;
}
