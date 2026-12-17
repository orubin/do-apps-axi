import { runAxiCli } from "axi-sdk-js";
import { BIN, deploy, deploys, errors, health, home, logs } from "./commands.js";
import { VERSION } from "./version.js";

export const DESCRIPTION = "Read DigitalOcean App Platform apps: deploys, why they failed, errors in the logs, health";

export const TOP_LEVEL_HELP = `usage: ${BIN} [command] [app] [flags]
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
  ${BIN}
  ${BIN} deploy shop-api
  ${BIN} errors api.example.com --type restarted
  ${BIN} logs shop-api --grep timeout
`;

const COMMAND_HELP: Record<string, string> = {
  deploys: `usage: ${BIN} deploys <app> [--limit 10]
The recent deploys of one app, newest first: phase, when, cause. Counts by phase.
flags[1]:
  --limit <n>  deploys to show (default 10, at most 100)
examples:
  ${BIN} deploys shop-api
`,
  deploy: `usage: ${BIN} deploy <app> [<deploy id>] [--full] [--lines 15]
One deploy (default: the newest): phase, cause, commit, time taken, steps. When it failed: the failing step, its component
and reason, and the last lines of the build or deploy log. <deploy id> may be the first 8 characters.
flags[2]:
  --lines <n>  log lines to show (default 15)
  --full       do not truncate the log tail
examples:
  ${BIN} deploy shop-api
  ${BIN} deploy shop-api 4f07418f
`,
  errors: `usage: ${BIN} errors <app> [flags]
Error lines (ERROR, FATAL, exceptions, panics, level=error) grouped by kind: ids, numbers and quoted values normalized.
DigitalOcean serves only the newest part of a run log (about 100 lines for a running app).
flags[5]:
  --type <t>          run (default), restarted (the container before the last restart), deploy, build
  --component <name>  one component (default: all)
  --deployment <id>   another deploy than the live one
  --limit <n>         kinds to show (default 20)
  --full              do not truncate the example lines
examples:
  ${BIN} errors shop-api
  ${BIN} errors shop-api --type restarted
`,
  logs: `usage: ${BIN} logs <app> [flags]
The log lines, newest last, with emails, IPs, tokens and secret values hidden.
flags[6]:
  --type <t>          run (default), restarted, deploy, build
  --component <name>  one component (default: all)
  --deployment <id>   another deploy than the live one
  --grep <text>       only lines containing text (case-insensitive)
  --limit <n>         lines to show (default 40)
  --full              do not truncate long lines
examples:
  ${BIN} logs shop-api --grep QueryFailedError
  ${BIN} logs shop-api --type deploy --deployment 4f07418f --limit 200
`,
  health: `usage: ${BIN} health [<app>]
GET of each app's public URL plus its health-check path (from the app spec, else /), with an 8 second timeout.
examples:
  ${BIN} health
  ${BIN} health shop-api
`,
};

export async function main(argv = process.argv.slice(2)): Promise<void> {
  await runAxiCli({
    description: DESCRIPTION,
    version: VERSION,
    argv,
    topLevelHelp: TOP_LEVEL_HELP,
    getCommandHelp: (command) => (Object.hasOwn(COMMAND_HELP, command) ? COMMAND_HELP[command] : undefined),
    home: () => home(),
    commands: Object.assign(Object.create(null) as Record<string, (args: string[]) => unknown>, {
      // not on npm: the SDK's built-in update would install whatever package has this name
      update: () => updateHelp(),
      deploys: (args: string[]) => deploys(args),
      deploy: (args: string[]) => deploy(args),
      errors: (args: string[]) => errors(args),
      logs: (args: string[]) => logs(args),
      health: (args: string[]) => health(args),
    }) as never,
  });
}

/** How to update: the tool is not on npm, so it never installs itself from there. */
export function updateHelp(): Record<string, unknown> {
  return {
    update: `${BIN} ${VERSION} is not published to npm, so it does not update itself`,
    help: [
      "In its clone: `git pull && npm install && npm run build`",
      "As a Claude Code plugin: update it from its marketplace with /plugin",
    ],
  };
}
