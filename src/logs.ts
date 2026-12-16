// Parsing and grouping App Platform log lines.
import { redact } from "./redact.js";
import { stripAnsi } from "./util.js";

export interface LogLine {
  component: string;
  time?: string;
  message: string;
}

const PREFIX = /^(\S+)\s+(\d{4}-\d\d-\d\dT[\d:.]+Z)\s?(.*)$/;

export function parseLog(text: string): LogLine[] {
  const out: LogLine[] = [];
  for (const raw of stripAnsi(text).split("\n")) {
    if (!raw.trim()) continue;
    const m = raw.match(PREFIX);
    if (m) out.push({ component: m[1], time: m[2], message: m[3] });
    else out.push({ component: "", message: raw });
  }
  return out;
}

const ERROR =
  /\b(ERROR|FATAL|CRITICAL|PANIC)\b|"level"\s*:\s*"(error|fatal)"|\blevel=(error|fatal)\b|\b\w*(Error|Exception):|Unhandled ?Rejection|Uncaught|^panic:|Traceback \(most recent/i;
const NOT_ERROR = /\b(0 errors?|no errors?|errors?: 0)\b/i;

export function isError(message: string): boolean {
  return ERROR.test(message) && !NOT_ERROR.test(message);
}

/** The message without framework prefixes, redacted. */
export function cleanMessage(message: string): string {
  return redact(
    message
      .replace(/^\[Nest\]\s+\d+\s+-\s+.*?\s+(?=(ERROR|WARN|LOG|DEBUG|FATAL)\b)/, "")
      .replace(/^\d{4}-\d\d-\d\d[T ][\d:.,]+Z?\s*/, "")
      .trim(),
  );
}

/** A grouping key: ids, numbers, quoted values and paths normalized so the same error groups together. */
export function kindOf(message: string): string {
  return cleanMessage(message)
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "<id>")
    .replace(/"[^"]*"|'[^']*'/g, '"N"')
    .replace(/\+\d+ms\b/g, "")
    .replace(/\b\d+(\.\d+)?\b/g, "N")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
}

export interface ErrorGroup {
  count: number;
  first?: string;
  last?: string;
  kind: string;
  example: string;
  components: Set<string>;
}

export function groupErrors(lines: LogLine[]): { groups: ErrorGroup[]; errorLines: number } {
  const map = new Map<string, ErrorGroup>();
  let errorLines = 0;
  for (const l of lines) {
    if (!isError(l.message)) continue;
    errorLines += 1;
    const kind = kindOf(l.message);
    let g = map.get(kind);
    if (!g) map.set(kind, (g = { count: 0, kind, example: cleanMessage(l.message), components: new Set() }));
    g.count += 1;
    if (l.time) {
      if (!g.first || l.time < g.first) g.first = l.time;
      if (!g.last || l.time > g.last) g.last = l.time;
    }
    if (l.component) g.components.add(l.component);
  }
  return { groups: [...map.values()].sort((a, b) => b.count - a.count || (b.last ?? "").localeCompare(a.last ?? "")), errorLines };
}
