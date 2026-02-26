import type { PluginRuntime } from "openclaw/plugin-sdk";

let runtime: PluginRuntime | null = null;

export function setFeishuWebRuntime(next: PluginRuntime) {
  runtime = next;
}

export function getFeishuWebRuntime(): PluginRuntime {
  if (!runtime) {
    throw new Error("Feishu Web runtime not initialized");
  }
  return runtime;
}
