---
name: do-apps-axi
description: Use whenever a question is about a DigitalOcean App Platform app - did the deploy go live, why did a build or deploy fail, what is the app logging, did it restart, is it healthy. Use instead of the DigitalOcean MCP's apps-get-deployment-status / apps-get-logs, `doctl apps`, or curling log URLs and piping them through tail and grep. Read-only.
---

# do-apps-axi

Read DigitalOcean App Platform apps: deploys, why they failed, errors in the logs, health. One call answers what otherwise takes a deployment dump, a log URL, a curl and several filters.

Call it as `node "${CLAUDE_PLUGIN_ROOT}/plugin/do-apps-axi.mjs" <command>` in the plugin, or as `do-apps-axi <command>` after installing it from its clone (`npm install && npm run build && npm link`). It is not on npm, so never run it with npx. Run it with no arguments first: every app, its newest deploy and its health. Needs `DIGITALOCEAN_TOKEN` (or `DIGITALOCEAN_ACCESS_TOKEN`) with the app:read scope; never print or echo it. Every output ends with `help` lines naming the next command.

```
usage: do-apps-axi [command] [app] [flags]
commands[6]{command,description}:
  (none),"every app: newest deploy, live or failing, health check"
  deploys,"recent deploys of one app: phase, cause, when"
  deploy,"one deploy: steps, the failing step and why, the end of its log"
  errors,"error lines of a log grouped by kind, with counts and first and last time"
  logs,"the log lines themselves, redacted, newest last"
  health,"GET each app's health-check path: status and time"
app: an app name, one of its domains, or its id
auth: DIGITALOCEAN_TOKEN (or DIGITALOCEAN_ACCESS_TOKEN), a token with the app:read scope; never printed
examples:
  do-apps-axi
  do-apps-axi deploy shop-api
  do-apps-axi errors api.example.com --type restarted
  do-apps-axi logs shop-api --grep timeout
```
