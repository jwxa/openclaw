import { describe, expect, it } from "vitest";
import { feishuWebPlugin } from "./channel.js";

describe("feishu-web channel plugin", () => {
  it("exports expected channel id and metadata", () => {
    expect(feishuWebPlugin.id).toBe("feishu-web");
    expect(feishuWebPlugin.meta.label).toBe("Feishu Web");
    expect(feishuWebPlugin.meta.docsPath).toBe("/channels/feishu-web");
  });

  it("normalizes outbound target", () => {
    const resolved = feishuWebPlugin.outbound?.resolveTarget?.({
      cfg: {
        channels: {
          "feishu-web": {
            defaultTo: "user:ou_123",
          },
        },
      } as any,
      to: undefined,
      accountId: "default",
    });
    expect(resolved).toEqual({ ok: true, to: "user:ou_123" });
  });
});
