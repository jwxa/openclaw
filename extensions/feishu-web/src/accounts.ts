import { DEFAULT_ACCOUNT_ID, normalizeAccountId, type OpenClawConfig } from "openclaw/plugin-sdk";
import {
  DEFAULT_FEISHU_WEB_BRIDGE_URL,
  DEFAULT_MAX_RECONNECT_DELAY_MS,
  DEFAULT_RECONNECT_DELAY_MS,
  DEFAULT_REQUEST_TIMEOUT_MS,
  DEFAULT_TEXT_CHUNK_LIMIT,
  type FeishuWebAccountConfig,
  type FeishuWebConfig,
  type ResolvedFeishuWebAccount,
} from "./types.js";
import { normalizeFeishuWebTriggerPrefixes } from "./trigger-prefix.js";

function normalizeAllowList(entries: unknown): string[] {
  if (!Array.isArray(entries)) {
    return [];
  }
  const normalized = entries.map((entry) => String(entry).trim().toLowerCase()).filter(Boolean);
  return Array.from(new Set(normalized));
}

function resolveConfiguredAccountIds(cfg: OpenClawConfig): string[] {
  const accounts = (cfg.channels?.["feishu-web"] as FeishuWebConfig | undefined)?.accounts;
  if (!accounts || typeof accounts !== "object") {
    return [];
  }
  const ids = Object.keys(accounts)
    .map((id) => normalizeAccountId(id))
    .filter(Boolean);
  return Array.from(new Set(ids));
}

function resolveAccountConfig(
  cfg: OpenClawConfig,
  accountId: string,
): FeishuWebAccountConfig | undefined {
  const accounts = (cfg.channels?.["feishu-web"] as FeishuWebConfig | undefined)?.accounts;
  if (!accounts || typeof accounts !== "object") {
    return undefined;
  }
  const direct = accounts[accountId];
  if (direct) {
    return direct;
  }
  const normalizedAccountId = normalizeAccountId(accountId);
  const matchKey = Object.keys(accounts).find(
    (key) => normalizeAccountId(key) === normalizedAccountId,
  );
  if (!matchKey) {
    return undefined;
  }
  return accounts[matchKey];
}

function mergeFeishuWebAccountConfig(
  cfg: OpenClawConfig,
  accountId: string,
): FeishuWebAccountConfig {
  const channelConfig = (cfg.channels?.["feishu-web"] as FeishuWebConfig | undefined) ?? {};
  const { accounts: _ignored, ...base } = channelConfig;
  const account = resolveAccountConfig(cfg, accountId) ?? {};
  return {
    ...base,
    ...account,
  };
}

function resolveEnvBridgeUrl(accountId: string): string | undefined {
  if (accountId !== DEFAULT_ACCOUNT_ID) {
    return undefined;
  }
  return process.env.FEISHU_WEB_BRIDGE_URL?.trim() || undefined;
}

function resolveEnvBridgeToken(accountId: string): string | undefined {
  if (accountId !== DEFAULT_ACCOUNT_ID) {
    return undefined;
  }
  return process.env.FEISHU_WEB_BRIDGE_TOKEN?.trim() || undefined;
}

export function listFeishuWebAccountIds(cfg: OpenClawConfig): string[] {
  const configured = resolveConfiguredAccountIds(cfg);
  if (configured.length === 0) {
    return [DEFAULT_ACCOUNT_ID];
  }
  return configured.toSorted((a, b) => a.localeCompare(b));
}

export function resolveDefaultFeishuWebAccountId(cfg: OpenClawConfig): string {
  const ids = listFeishuWebAccountIds(cfg);
  if (ids.includes(DEFAULT_ACCOUNT_ID)) {
    return DEFAULT_ACCOUNT_ID;
  }
  return ids[0] ?? DEFAULT_ACCOUNT_ID;
}

export function resolveFeishuWebAccount(params: {
  cfg: OpenClawConfig;
  accountId?: string | null;
}): ResolvedFeishuWebAccount {
  const accountId = normalizeAccountId(params.accountId);
  const merged = mergeFeishuWebAccountConfig(params.cfg, accountId);
  const channelConfig = (params.cfg.channels?.["feishu-web"] as FeishuWebConfig | undefined) ?? {};

  const baseEnabled = channelConfig.enabled !== false;
  const enabled = baseEnabled && merged.enabled !== false;

  const envUrl = resolveEnvBridgeUrl(accountId);
  const envToken = resolveEnvBridgeToken(accountId);
  const configuredUrl = merged.url?.trim() || "";
  const configuredToken = merged.token?.trim() || "";

  const url = envUrl || configuredUrl || DEFAULT_FEISHU_WEB_BRIDGE_URL;
  const token = envToken || configuredToken || "";
  const tokenSource: ResolvedFeishuWebAccount["tokenSource"] = envToken
    ? "env"
    : configuredToken
      ? "config"
      : "none";

  return {
    accountId,
    enabled,
    configured: Boolean(url),
    name: merged.name?.trim() || undefined,
    url,
    token,
    tokenSource,
    config: {
      triggerPrefixes: normalizeFeishuWebTriggerPrefixes(merged.triggerPrefixes),
      dmPolicy: merged.dmPolicy ?? "pairing",
      allowFrom: normalizeAllowList(merged.allowFrom),
      groupPolicy: merged.groupPolicy ?? "allowlist",
      groupAllowFrom: normalizeAllowList(merged.groupAllowFrom),
      defaultTo: merged.defaultTo?.trim() || undefined,
      textChunkLimit:
        typeof merged.textChunkLimit === "number" && merged.textChunkLimit > 0
          ? Math.floor(merged.textChunkLimit)
          : DEFAULT_TEXT_CHUNK_LIMIT,
      requestTimeoutMs:
        typeof merged.requestTimeoutMs === "number" && merged.requestTimeoutMs > 0
          ? Math.floor(merged.requestTimeoutMs)
          : DEFAULT_REQUEST_TIMEOUT_MS,
      reconnectDelayMs:
        typeof merged.reconnectDelayMs === "number" && merged.reconnectDelayMs > 0
          ? Math.floor(merged.reconnectDelayMs)
          : DEFAULT_RECONNECT_DELAY_MS,
      maxReconnectDelayMs:
        typeof merged.maxReconnectDelayMs === "number" && merged.maxReconnectDelayMs > 0
          ? Math.floor(merged.maxReconnectDelayMs)
          : DEFAULT_MAX_RECONNECT_DELAY_MS,
      blockStreaming:
        typeof merged.blockStreaming === "boolean" ? merged.blockStreaming : undefined,
      blockStreamingCoalesce: merged.blockStreamingCoalesce,
    },
  };
}

export function listEnabledFeishuWebAccounts(cfg: OpenClawConfig): ResolvedFeishuWebAccount[] {
  return listFeishuWebAccountIds(cfg)
    .map((accountId) => resolveFeishuWebAccount({ cfg, accountId }))
    .filter((account) => account.enabled);
}
