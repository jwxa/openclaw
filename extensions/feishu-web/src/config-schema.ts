import {
  BlockStreamingCoalesceSchema,
  DmPolicySchema,
  GroupPolicySchema,
  requireOpenAllowFrom,
} from "openclaw/plugin-sdk";
import { z } from "zod";

const FeishuWebAccountSchemaBase = z
  .object({
    name: z.string().optional(),
    enabled: z.boolean().optional(),
    url: z.string().optional(),
    token: z.string().optional(),
    triggerPrefixes: z.array(z.string()).optional(),
    dmPolicy: DmPolicySchema.optional().default("pairing"),
    allowFrom: z.array(z.string()).optional(),
    groupPolicy: GroupPolicySchema.optional().default("allowlist"),
    groupAllowFrom: z.array(z.string()).optional(),
    defaultTo: z.string().optional(),
    textChunkLimit: z.number().int().positive().optional(),
    requestTimeoutMs: z.number().int().min(1000).optional(),
    reconnectDelayMs: z.number().int().min(200).optional(),
    maxReconnectDelayMs: z.number().int().min(500).optional(),
    blockStreaming: z.boolean().optional(),
    blockStreamingCoalesce: BlockStreamingCoalesceSchema.optional(),
  })
  .strict();

export const FeishuWebAccountSchema = FeishuWebAccountSchemaBase.superRefine((value, ctx) => {
  requireOpenAllowFrom({
    policy: value.dmPolicy,
    allowFrom: value.allowFrom,
    ctx,
    path: ["allowFrom"],
    message:
      'channels.feishu-web.dmPolicy="open" requires channels.feishu-web.allowFrom to include "*"',
  });
});

export const FeishuWebConfigSchema = FeishuWebAccountSchemaBase.extend({
  accounts: z.record(z.string(), FeishuWebAccountSchema.optional()).optional(),
}).superRefine((value, ctx) => {
  requireOpenAllowFrom({
    policy: value.dmPolicy,
    allowFrom: value.allowFrom,
    ctx,
    path: ["allowFrom"],
    message:
      'channels.feishu-web.dmPolicy="open" requires channels.feishu-web.allowFrom to include "*"',
  });
});
