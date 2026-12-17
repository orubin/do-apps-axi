// Blanks personal data and secrets in free text before it is printed. Pattern matching is never
// complete: it lowers what reaches the agent, it does not guarantee that nothing does.

const RULES: [RegExp, string][] = [
  // credentials inside URLs: scheme://user:pass@host
  [/(\b[a-z][\w+.-]*:\/\/[^:/\s@]*:)[^@\s]+@/gi, "$1<hidden>@"],
  // well-known key formats
  [/\bAKIA[0-9A-Z]{16}\b/g, "<key>"],
  [/\b[sr]k_(?:live|test)_[0-9A-Za-z]{10,}\b/g, "<key>"],
  [/\bgh[pousr]_[0-9A-Za-z]{30,}\b/g, "<key>"],
  // quoted values of secret-looking keys: hide the whole quoted value
  [
    /((?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|encryption[_-]?key|client[_-]?secret|authorization|cookie|session|(?<![\w-])[\w-]*_pass(?:wd|word)?)[\w-]*["']?\s*[=:]\s*)(["'])[^"'\n]*\2/gi,
    "$1$2<hidden>$2",
  ],
  // key=value / key: value where the key looks secret
  [
    /((?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|encryption[_-]?key|client[_-]?secret|authorization|cookie|session|(?<![\w-])[\w-]*_pass(?:wd|word)?)[\w-]*["']?\s*[=:]\s*["']?)(?:(?:Bearer|Basic|Token|Digest)\s+)?[^\s"',;&]+/gi,
    "$1<hidden>",
  ],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/g, "Bearer <hidden>"],
  [/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/g, "<jwt>"],
  // the lookbehind starts a match only at the start of a run, so a long run without @ is scanned once, not once per character
  [/(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, "<email>"],
  [/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, "<ip>"],
  [/\b(?:[0-9a-f]{1,4}:){4,7}[0-9a-f]{1,4}\b/gi, "<ip>"],
  // compressed IPv6 (2001:db8::1, ::1)
  [/(?<![\w:])(?:[0-9a-f]{1,4}:){1,6}:(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,5})?(?![\w:])|(?<![\w:])::[0-9a-f]{1,4}\b/gi, "<ip>"],
  // phone numbers: international with +, or local with a leading 0 (dates, ids and timestamps are left alone)
  [/\+\d[\d -]{7,}\d\b/g, "<phone>"],
  [/\b0\d{1,2}[- ]\d{3}[- ]?\d{4}\b/g, "<phone>"],
  // long hex or base64-like strings (keys, tokens, hashes)
  [/\b[0-9a-f]{32,}\b/gi, "<hex>"],
  [/\b[A-Za-z0-9+/_-]{40,}={0,2}/g, "<token>"],
];

const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;

function redactPart(text: string): string {
  let out = text;
  for (const [re, to] of RULES) out = out.replace(re, to);
  return out;
}

/** Longest line that is redacted and printed; the rest of a longer line is dropped, never printed unredacted. */
export const MAX_LINE = 4000;

/** Cuts a line over MAX_LINE at the last space before the limit (so no half token stays), and says how long it was. */
function capLine(line: string): string {
  if (line.length <= MAX_LINE) return line;
  const space = line.lastIndexOf(" ", MAX_LINE);
  let head = line.slice(0, space > MAX_LINE - 200 ? space : MAX_LINE - 200);
  // no space near the limit: drop the cut word too, so half an email (no longer matching the email rule) is never printed
  if (space <= MAX_LINE - 200) head = head.replace(/[A-Za-z0-9._%+@-]*$/, "");
  return `${head} ... (line cut, ${line.length} chars)`;
}

/** UUIDs are ids, not personal data, and the phone rule would eat their digits: keep them whole. */
export function redact(input: string): string {
  const text = input.split("\n").map(capLine).join("\n");
  const parts = text.split(UUID);
  const ids = text.match(UUID) ?? [];
  return parts.map((p, i) => redactPart(p) + (ids[i] ?? "")).join("");
}
