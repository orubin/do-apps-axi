import { DESCRIPTION, TOP_LEVEL_HELP } from "./cli.js";
import { BIN } from "./commands.js";

/**
 * SKILL.md, generated from the CLI's own help so the two never drift.
 * Never `npx -y <name>`: the package is not on npm, so whoever registers the name would run instead.
 */
export function createSkillMarkdown(): string {
  return `---
name: ${BIN}
description: Use whenever a question is about a DigitalOcean App Platform app - did the deploy go live, why did a build or deploy fail, what is the app logging, did it restart, is it healthy. Use instead of the DigitalOcean MCP's apps-get-deployment-status / apps-get-logs, \`doctl apps\`, or curling log URLs and piping them through tail and grep. Read-only.
---

# ${BIN}

${DESCRIPTION}. One call answers what otherwise takes a deployment dump, a log URL, a curl and several filters.

Call it as \`node "\${CLAUDE_PLUGIN_ROOT}/plugin/${BIN}.mjs" <command>\` in the plugin, or as \`${BIN} <command>\` after installing it from its clone (\`npm install && npm run build && npm link\`). It is not on npm, so never run it with npx. Run it with no arguments first: every app, its newest deploy and its health. Needs \`DIGITALOCEAN_TOKEN\` (or \`DIGITALOCEAN_ACCESS_TOKEN\`) with the app:read scope; never print or echo it. Every output ends with \`help\` lines naming the next command.

\`\`\`
${TOP_LEVEL_HELP.trim()}
\`\`\`
`;
}
