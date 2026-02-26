import { describe, expect, it } from "vitest";
import {
  normalizeFeishuWebTarget,
  probeFeishuWebBridge,
  resolveBridgeWebSocketUrl,
} from "./bridge.js";

describe("feishu-web bridge helpers", () => {
  it("normalizes user/chat targets", () => {
    expect(normalizeFeishuWebTarget("user:ou_123")).toEqual({ userId: "ou_123" });
    expect(normalizeFeishuWebTarget("chat:oc_123")).toEqual({ chatId: "oc_123" });
    expect(normalizeFeishuWebTarget("ou_123")).toEqual({ userId: "ou_123" });
    expect(normalizeFeishuWebTarget("oc_123")).toEqual({ chatId: "oc_123" });
  });

  it("injects token query into bridge url when missing", () => {
    const url = resolveBridgeWebSocketUrl({
      accountId: "default",
      enabled: true,
      configured: true,
      url: "ws://127.0.0.1:19190/openclaw",
      token: "abc",
      tokenSource: "config",
      config: {
        triggerPrefixes: [],
        dmPolicy: "pairing",
        allowFrom: [],
        groupPolicy: "allowlist",
        groupAllowFrom: [],
        textChunkLimit: 2000,
        requestTimeoutMs: 10000,
        reconnectDelayMs: 2000,
        maxReconnectDelayMs: 30000,
      },
    });
    expect(url).toContain("token=abc");
  });

  it("probe handles connect-time failures without crashing", async () => {
    const result = await probeFeishuWebBridge(
      {
        accountId: "default",
        enabled: true,
        configured: true,
        url: "ws://127.0.0.1:1/openclaw",
        token: "",
        tokenSource: "none",
        config: {
          triggerPrefixes: [],
          dmPolicy: "pairing",
          allowFrom: [],
          groupPolicy: "allowlist",
          groupAllowFrom: [],
          textChunkLimit: 2000,
          requestTimeoutMs: 10000,
          reconnectDelayMs: 2000,
          maxReconnectDelayMs: 30000,
        },
      },
      100,
    );

    expect(result.ok).toBe(false);
    expect(result.error).toBeTruthy();
  });
});
