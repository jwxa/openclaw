export const FEISHU_WEB_CHANNEL_ID = "feishu-web";
export const DEFAULT_FEISHU_WEB_BRIDGE_URL = "ws://127.0.0.1:19190/openclaw";
export const DEFAULT_TEXT_CHUNK_LIMIT = 2000;
export const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;
export const DEFAULT_RECONNECT_DELAY_MS = 2_000;
export const DEFAULT_MAX_RECONNECT_DELAY_MS = 30_000;

export type FeishuWebDmPolicy = "pairing" | "allowlist" | "open" | "disabled";
export type FeishuWebGroupPolicy = "open" | "allowlist" | "disabled";

export type FeishuWebAccountConfig = {
  name?: string;
  enabled?: boolean;
  url?: string;
  token?: string;
  triggerPrefixes?: string[];
  dmPolicy?: FeishuWebDmPolicy;
  allowFrom?: string[];
  groupPolicy?: FeishuWebGroupPolicy;
  groupAllowFrom?: string[];
  defaultTo?: string;
  textChunkLimit?: number;
  requestTimeoutMs?: number;
  reconnectDelayMs?: number;
  maxReconnectDelayMs?: number;
  blockStreaming?: boolean;
  blockStreamingCoalesce?: {
    minChars?: number;
    idleMs?: number;
  };
};

export type FeishuWebConfig = FeishuWebAccountConfig & {
  accounts?: Record<string, FeishuWebAccountConfig | undefined>;
};

export type FeishuWebResolvedConfig = {
  triggerPrefixes: string[];
  dmPolicy: FeishuWebDmPolicy;
  allowFrom: string[];
  groupPolicy: FeishuWebGroupPolicy;
  groupAllowFrom: string[];
  defaultTo?: string;
  textChunkLimit: number;
  requestTimeoutMs: number;
  reconnectDelayMs: number;
  maxReconnectDelayMs: number;
  blockStreaming?: boolean;
  blockStreamingCoalesce?: {
    minChars?: number;
    idleMs?: number;
  };
};

export type ResolvedFeishuWebAccount = {
  accountId: string;
  enabled: boolean;
  configured: boolean;
  name?: string;
  url: string;
  token: string;
  tokenSource: "env" | "config" | "none";
  config: FeishuWebResolvedConfig;
};

export type BridgeInboundMessage = {
  message_id?: string;
  chat_id?: string;
  chat_type?: "group" | "p2p";
  message_type?: "text";
  content?: {
    text?: string;
  };
  sender?: {
    user_id?: string;
    user_name?: string;
  };
  group_name?: string | null;
  timestamp_ms?: number;
};

export type BridgeEnvelope =
  | {
      type: "message";
      message?: BridgeInboundMessage;
    }
  | {
      type: "send_text_result";
      request_id?: string;
      ok?: boolean;
      chat_id?: string;
      message_id?: string;
      error?: string;
    }
  | {
      type: "send_image_result";
      request_id?: string;
      ok?: boolean;
      chat_id?: string;
      message_id?: string;
      image_url?: string;
      error?: string;
    }
  | {
      type: "auth_result";
      ok?: boolean;
      error?: string;
    }
  | {
      type: "error";
      error?: string;
    }
  | {
      type: "pong";
      ts?: number;
    }
  | {
      type: string;
      [key: string]: unknown;
    };

export type BridgeSendTextResult = {
  type: "send_text_result";
  request_id?: string;
  ok?: boolean;
  chat_id?: string;
  message_id?: string;
  error?: string;
};

export type BridgeSendImageResult = {
  type: "send_image_result";
  request_id?: string;
  ok?: boolean;
  chat_id?: string;
  message_id?: string;
  image_url?: string;
  error?: string;
};

export type FeishuWebTarget = {
  chatId?: string;
  userId?: string;
};
