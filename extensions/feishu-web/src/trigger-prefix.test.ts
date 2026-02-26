import { describe, expect, it } from "vitest";
import {
  normalizeFeishuWebTriggerPrefixes,
  resolveFeishuWebTriggeredBody,
} from "./trigger-prefix.js";

describe("feishu-web trigger prefixes", () => {
  it("normalizes and deduplicates trigger prefixes", () => {
    expect(normalizeFeishuWebTriggerPrefixes([" !bot ", "!BOT", "##", "", "b"])).toEqual([
      "!bot",
      "##",
      "b",
    ]);
  });

  it("returns trimmed body when prefixes are not configured", () => {
    expect(resolveFeishuWebTriggeredBody({ rawBody: "  hello  ", triggerPrefixes: [] })).toBe(
      "hello",
    );
  });

  it("matches prefix and strips it before dispatch", () => {
    expect(
      resolveFeishuWebTriggeredBody({
        rawBody: "!bot   hi",
        triggerPrefixes: ["!bot"],
      }),
    ).toBe("hi");
  });

  it("treats non-latin follow-up text as valid boundary", () => {
    expect(
      resolveFeishuWebTriggeredBody({
        rawBody: "!bot你好",
        triggerPrefixes: ["!bot"],
      }),
    ).toBe("你好");
  });

  it("does not match word-extended prefixes", () => {
    expect(
      resolveFeishuWebTriggeredBody({
        rawBody: "!botname hi",
        triggerPrefixes: ["!bot"],
      }),
    ).toBeNull();
  });

  it("ignores prefix-only messages", () => {
    expect(
      resolveFeishuWebTriggeredBody({
        rawBody: "!bot",
        triggerPrefixes: ["!bot"],
      }),
    ).toBeNull();
  });
});
