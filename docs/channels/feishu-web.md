---
summary: "Feishu web channel via LarkAgentX bridge"
read_when:
  - You want to connect OpenClaw to Feishu web sessions
  - You run LarkAgentX as a local bridge service
title: "Feishu Web"
---

# Feishu Web

Status: plugin channel.  
This channel connects OpenClaw to a local LarkAgentX bridge over WebSocket.
It is intentionally minimal and supports plain text messages only.

## When to use this channel

- You already run a Feishu web session in LarkAgentX.
- You want to receive Feishu web messages in OpenClaw without creating a Feishu bot app.
- You only need normal text message in/out.

If you need official Feishu/Lark bot APIs (cards, bot permissions, Open Platform app setup), use [Feishu](/channels/feishu) instead.

## Install the plugin

```bash
openclaw plugins install @openclaw/feishu-web
```

If you develop inside the monorepo, you can also install from local extension path:

```bash
openclaw plugins install ./extensions/feishu-web
```

## Bridge prerequisites

Run the LarkAgentX OpenClaw bridge service first. The bridge defaults are:

- URL: `ws://127.0.0.1:19190/openclaw`
- Token env: `OPENCLAW_BRIDGE_TOKEN` (optional)

OpenClaw does not store Feishu cookies. Cookie handling stays inside LarkAgentX.

## Configure OpenClaw

### Quick setup with `channels add`

```bash
openclaw channels add --channel feishu-web --url ws://127.0.0.1:19190/openclaw --token "<bridge-token>"
```

### Config file example

```yaml
channels:
  feishu-web:
    enabled: true
    url: "ws://127.0.0.1:19190/openclaw"
    token: ""
    triggerPrefixes: ["!bot"]
    dmPolicy: pairing
    allowFrom: []
    groupPolicy: allowlist
    groupAllowFrom: []
    defaultTo: "user:ou_xxx"
```

You can also use environment variables for the default account:

- `FEISHU_WEB_BRIDGE_URL`
- `FEISHU_WEB_BRIDGE_TOKEN`

## Message trigger prefixes

Use `triggerPrefixes` to only process messages that start with one of your prefixes.
Messages that do not match are ignored.

Example:

```yaml
channels:
  feishu-web:
    triggerPrefixes: ["!bot"]
```

With this config:

- `!bot 帮我总结今天消息` -> processed
- `帮我总结今天消息` -> ignored

## Message targeting

Outbound target formats:

- `user:<open_id>` (DM)
- `chat:<chat_id>` (group chat)

Examples:

```bash
openclaw message send --channel feishu-web -m "hello" -t user:ou_xxx
openclaw message send --channel feishu-web -m "standup in 10m" -t chat:oc_xxx
```

## Security behavior

- DM policy defaults to `pairing`.
- Group policy defaults to `allowlist`.
- `allowFrom` and `groupAllowFrom` use lowercased id matching.
- In `pairing` mode, unknown DM senders receive a pairing code reply.

See [Pairing](/channels/pairing) and [Groups](/channels/groups).

## Verify and troubleshoot

Check channel runtime:

```bash
openclaw channels status --probe
```

Common checks:

- Bridge reachable at configured `url`.
- `token` matches LarkAgentX `OPENCLAW_BRIDGE_TOKEN`.
- LarkAgentX bridge path matches (default `/openclaw`).
- OpenClaw target uses `user:` or `chat:` prefixes.

## WSL2 runbook

If you run OpenClaw in WSL2 and LarkAgentX on the same host:

```bash
# 1) Stop old managed gateway service if it keeps auto-restarting old binaries
systemctl --user stop openclaw-gateway.service || true

# 2) Copy plugin source from /mnt/c to Linux filesystem (avoid world-writable path)
rsync -a --delete \
  --exclude node_modules \
  --exclude package-lock.json \
  /mnt/c/<path-to-openclaw>/extensions/feishu-web/ \
  ~/feishu-web-plugin-src/
chmod -R go-w ~/feishu-web-plugin-src

# 3) Use an isolated OpenClaw home for debugging
export OPENCLAW_HOME=~/.openclaw-feishu-web

# 4) Install plugin from Linux path
openclaw plugins install ~/feishu-web-plugin-src

# 5) Configure channel + gateway mode
openclaw channels add --channel feishu-web --url ws://127.0.0.1:19190/openclaw --token "<bridge-token>"
openclaw config set gateway.mode local

# 6) Run gateway (tmux recommended in WSL for long running process)
tmux new -d -s openclaw-feishu \
  "OPENCLAW_NO_RESPAWN=1 openclaw gateway run --bind loopback --port 18789 --force"

# 7) Verify runtime and bridge connectivity
openclaw channels status --probe
ss -ltnp | grep 18789
ss -tnp | grep 19190
```

## WSL2 common blockers

- `blocked plugin candidate: world-writable path`: plugin loaded from `/mnt/c/...`; copy plugin to Linux filesystem and run `chmod -R go-w`.
- `plugin not found: feishu-web`: usually follows the world-writable block; reinstall plugin from Linux path.
- `Gateway start blocked: set gateway.mode=local`: run `openclaw config set gateway.mode local`.
- Port `18789` busy with stale gateway service: run `systemctl --user stop openclaw-gateway.service`.

General channel debugging guide: [Channel troubleshooting](/channels/troubleshooting).
