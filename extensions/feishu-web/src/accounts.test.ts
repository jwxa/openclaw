import { describe, expect, it } from "vitest";
import {
  listFeishuWebAccountIds,
  resolveDefaultFeishuWebAccountId,
  resolveFeishuWebAccount,
} from "./accounts.js";

describe("feishu-web accounts", () => {
  it("falls back to default account id when config is empty", () => {
    const cfg = {} as any;
    expect(listFeishuWebAccountIds(cfg)).toEqual(["default"]);
    expect(resolveDefaultFeishuWebAccountId(cfg)).toBe("default");
  });

  it("merges base config with account override", () => {
    const cfg = {
      channels: {
        "feishu-web": {
          url: "ws://127.0.0.1:19190/openclaw",
          dmPolicy: "pairing",
          allowFrom: ["ou_base"],
          accounts: {
            sales: {
              enabled: true,
              token: "account-token",
              allowFrom: ["ou_sales"],
            },
          },
        },
      },
    } as any;

    const account = resolveFeishuWebAccount({ cfg, accountId: "sales" });
    expect(account.accountId).toBe("sales");
    expect(account.url).toBe("ws://127.0.0.1:19190/openclaw");
    expect(account.token).toBe("account-token");
    expect(account.config.allowFrom).toEqual(["ou_sales"]);
  });

  it("applies default bridge url when url missing", () => {
    const cfg = {
      channels: {
        "feishu-web": {
          enabled: true,
        },
      },
    } as any;
    const account = resolveFeishuWebAccount({ cfg, accountId: "default" });
    expect(account.url).toBe("ws://127.0.0.1:19190/openclaw");
    expect(account.configured).toBe(true);
  });

  it("normalizes trigger prefixes", () => {
    const cfg = {
      channels: {
        "feishu-web": {
          triggerPrefixes: [" !bot ", "!BOT", "##"],
        },
      },
    } as any;
    const account = resolveFeishuWebAccount({ cfg, accountId: "default" });
    expect(account.config.triggerPrefixes).toEqual(["!bot", "##"]);
  });
});
