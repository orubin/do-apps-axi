// Small helpers shared by the commands.

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;

export function stripAnsi(text: string): string {
  return text.replace(ANSI, "");
}

/** Cuts `text` to `limit` chars and says how much was left out. */
export function truncate(text: string, limit: number): { text: string; truncated: boolean } {
  if (text.length <= limit) return { text, truncated: false };
  return { text: `${text.slice(0, limit)}... (truncated, ${text.length} chars total)`, truncated: true };
}

/** Like truncate, but keeps the end: for log tails, where the newest lines matter. */
export function truncateStart(text: string, limit: number): { text: string; truncated: boolean } {
  if (text.length <= limit) return { text, truncated: false };
  return { text: `(truncated, ${text.length} chars total) ...${text.slice(-limit)}`, truncated: true };
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "?";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const s = ms / 1000;
  if (s < 60) return `${Math.round(s)}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${Math.round(s % 60)}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

/** "2026-12-07T00:14:32.523Z" -> "2026-12-07 00:14 UTC" */
export function formatTime(iso: string | undefined): string {
  if (!iso) return "?";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/** "2026-12-07T00:14:32.523Z" -> "00:14:32" */
export function clock(iso: string | undefined): string {
  if (!iso) return "?";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "?" : d.toISOString().slice(11, 19);
}

export function between(a: string | undefined, b: string | undefined): number {
  if (!a || !b) return NaN;
  return Date.parse(b) - Date.parse(a);
}

export function plural(n: number, word: string, many = `${word}s`): string {
  return `${n} ${n === 1 ? word : many}`;
}

export function short(id: string): string {
  return id.slice(0, 8);
}
