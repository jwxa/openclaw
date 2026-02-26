import type { OpenClawPluginApi } from "openclaw/plugin-sdk";
import { emptyPluginConfigSchema } from "openclaw/plugin-sdk";
import { feishuWebPlugin } from "./src/channel.js";
import { setFeishuWebRuntime } from "./src/runtime.js";

export { feishuWebPlugin } from "./src/channel.js";
export { monitorFeishuWebProvider } from "./src/monitor.js";
export {
  normalizeFeishuWebTarget,
  probeFeishuWebBridge,
  resolveBridgeWebSocketUrl,
  sendTextViaBridge,
} from "./src/bridge.js";
export { sendTextFeishuWeb } from "./src/send.js";

const plugin = {
  id: "feishu-web",
  name: "Feishu Web",
  description: "Feishu web channel plugin via LarkAgentX bridge",
  configSchema: emptyPluginConfigSchema(),
  register(api: OpenClawPluginApi) {
    setFeishuWebRuntime(api.runtime);
    api.registerChannel({ plugin: feishuWebPlugin });
  },
};

export default plugin;
