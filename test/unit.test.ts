import { describe, expect, it } from "vitest";
import { findApp, type App } from "../src/api.js";
import { cleanMessage, groupErrors, isError, kindOf, parseLog } from "../src/logs.js";
import { MAX_LINE, redact } from "../src/redact.js";
import { formatDuration, formatTime, truncate } from "../src/util.js";

describe("redact", () => {
  const cases: [string, string][] = [
    ["user jane.doe@example.com logged in", "user <email> logged in"],
    ["from 203.0.113.9 and 2001:db8:85a3:0:0:8a2e:370:7334", "from <ip> and <ip>"],
    ["postgres://runner:s3cr3t@db.internal:5432/q", "postgres://runner:<hidden>@db.internal:5432/q"],
    ["password=hunter2 next", "password=<hidden> next"],
    ['{"api_key": "abc123xyz"}', '{"api_key": "<hidden>"}'],
    ["Authorization: Bearer abcdefghijklmnop", "Authorization: <hidden>"],
    ["sent Bearer abcdefghijklmnopqrstu", "sent Bearer <hidden>"],
    ["jwt eyJhbGciOi.eyJzdWIiOiIx.SflKxwRJSMeKKF2QT4", "jwt <jwt>"],
    ["call +972 54 123 4567 now", "call <phone> now"],
    [`hash ${"a".repeat(40)}`, "hash <hex>"],
  ];
  for (const [input, want] of cases) it(`hides: ${want}`, () => expect(redact(input)).toBe(want));

  const more: [string, string][] = [
    ["ping 2001:db8::1 and ::1", "ping <ip> and <ip>"],
    ["Authorization: Basic dXNlcjpwYXNz", "Authorization: <hidden>"],
    ["DB_PASS=hunter2 ok", "DB_PASS=<hidden> ok"],
    ["redis://:hunter2@redis:6379", "redis://:<hidden>@redis:6379"],
    ['password="correct horse" next', 'password="<hidden>" next'],
    ["key AKIAABCDEFGHIJKLMNOP used", "key <key> used"],
    [`stripe ${"sk_live_"}abcdefghijklmnop1234`, "stripe <key>"],
  ];
  for (const [input, want] of more) it(`hides: ${want}`, () => expect(redact(input)).toBe(want));

  it("leaves dates, clock times and long ids alone", () => {
    for (const s of ["at 2026-12-15 08:01:02 ok", "requestId=17654321098", "took 08:01:02", "std::string"]) expect(redact(s)).toBe(s);
  });

  it("keeps UUIDs whole", () => {
    expect(redact("request 3f1c9a2e-1111-4222-8333-444455556666 failed")).toBe("request 3f1c9a2e-1111-4222-8333-444455556666 failed");
  });

  it("leaves ordinary text alone", () => {
    const s = "GET /api/items/42 200 12ms (שלום, emoji 🚀, comma, \"quote\")";
    expect(redact(s)).toBe(s);
  });
});

describe("log parsing and grouping", () => {
  const text = [
    "web 2026-12-15T08:30:03.1Z \u001b[31mERROR\u001b[39m QueryFailedError: relation \"audit_3\" does not exist",
    "web 2026-12-15T08:30:04.1Z LOG GET /x 200",
    "web 2026-12-15T08:31:04.1Z ERROR QueryFailedError: relation \"audit_11\" does not exist",
    "web 2026-12-15T08:32:00.1Z build finished with 0 errors",
    "a line without a prefix",
  ].join("\n");

  it("splits component, time and message, and strips colors", () => {
    const lines = parseLog(text);
    expect(lines).toHaveLength(5);
    expect(lines[0]).toMatchObject({ component: "web", time: "2026-12-15T08:30:03.1Z" });
    expect(lines[0].message.startsWith("ERROR QueryFailedError")).toBe(true);
    expect(lines[4]).toEqual({ component: "", message: "a line without a prefix" });
  });

  it("knows an error line from a normal one", () => {
    expect(isError("ERROR boom")).toBe(true);
    expect(isError('{"level":"error","msg":"x"}')).toBe(true);
    expect(isError("TypeError: x is undefined")).toBe(true);
    expect(isError("panic: runtime error")).toBe(true);
    expect(isError("build finished with 0 errors")).toBe(false);
    expect(isError("GET /errors-page 200")).toBe(false);
  });

  it("groups the same error with different values into one kind", () => {
    const { groups, errorLines } = groupErrors(parseLog(text));
    expect(errorLines).toBe(2);
    expect(groups).toHaveLength(1);
    expect(groups[0].count).toBe(2);
    expect(groups[0].first).toBe("2026-12-15T08:30:03.1Z");
    expect(groups[0].last).toBe("2026-12-15T08:31:04.1Z");
    expect(groups[0].example).toContain("audit_3");
  });

  it("normalizes ids, numbers and quoted values in the kind", () => {
    expect(kindOf("ERROR user 3f1c9a2e-1111-4222-8333-444455556666 failed 3 times on 'x'")).toBe('ERROR user <id> failed N times on "N"');
  });

  it("drops the Nest prefix but keeps the level", () => {
    expect(cleanMessage("[Nest] 1  - 12/15/2026, 8:30:00 AM   ERROR [X] boom")).toBe("ERROR [X] boom");
  });
});

describe("findApp", () => {
  const apps = [
    { id: "a1a1a1a1-0000-4000-8000-000000000001", live_url: "https://shop-abc.ondigitalocean.app", spec: { name: "shop-api", domains: [{ domain: "api.shop.test" }] } },
    { id: "b2b2b2b2-0000-4000-8000-000000000002", spec: { name: "shop-worker" } },
  ] as App[];

  it("finds by name, domain, live URL, id and id prefix", () => {
    expect(findApp(apps, "shop-api").id).toBe(apps[0].id);
    expect(findApp(apps, "API.shop.test").id).toBe(apps[0].id);
    expect(findApp(apps, "https://api.shop.test/").id).toBe(apps[0].id);
    expect(findApp(apps, "shop-abc.ondigitalocean.app").id).toBe(apps[0].id);
    expect(findApp(apps, apps[1].id).id).toBe(apps[1].id);
    expect(findApp(apps, "b2b2b2b2").id).toBe(apps[1].id);
  });

  it("says which apps exist when none match", () => {
    expect(() => findApp(apps, "nope")).toThrow(/no app named "nope"/);
    try {
      findApp(apps, "b2b2");
    } catch (e) {
      expect((e as { code?: string }).code).toBe("NOT_FOUND");
    }
  });
});

describe("util", () => {
  it("truncates with a size hint", () => {
    expect(truncate("abcdef", 10).text).toBe("abcdef");
    expect(truncate("x".repeat(30), 10).text).toBe(`${"x".repeat(10)}... (truncated, 30 chars total)`);
  });
  it("formats durations and times", () => {
    expect(formatDuration(450)).toBe("450ms");
    expect(formatDuration(272_000)).toBe("4m 32s");
    expect(formatDuration(3_900_000)).toBe("1h 5m");
    expect(formatTime("2026-12-15T07:33:00Z")).toBe("2026-12-15 07:33 UTC");
    expect(formatTime(undefined)).toBe("?");
  });
});

describe("redact on very long lines", () => {
  it("handles a 50,000-character token fast and never prints it", () => {
    const secret = "A".repeat(50000);
    const started = performance.now();
    const out = redact(`token ${secret}`);
    expect(performance.now() - started).toBeLessThan(500);
    expect(out).not.toContain("A".repeat(41));
    expect(out).toContain("(line cut, 50006 chars)");
  });

  it("cuts at a space so no half token is left at the end", () => {
    const words = Array.from({ length: 2000 }, (_, i) => `w${i}`).join(" ");
    const out = redact(words);
    expect(out.length).toBeLessThan(MAX_LINE + 40);
    expect(out).toMatch(/w\d+ \.\.\. \(line cut, \d+ chars\)$/);
  });

  it("never prints half an email when the cut lands inside one", () => {
    const line = `${"a,".repeat(1899)}jane.doe@example.com,${"b".repeat(500)}`;
    const out = redact(line);
    expect(out).not.toMatch(/jane|doe@/);
    expect(out).toContain("(line cut,");
  });

  it("still finds an email at the start of a long line, and keeps short lines whole", () => {
    expect(redact(`jane@example.com ${"x".repeat(60000)}`)).toMatch(/^<email> /);
    expect(redact("ok\nline two")).toBe("ok\nline two");
  });

  it("stays fast on many long lines", () => {
    const text = Array.from({ length: 50 }, () => "1".repeat(MAX_LINE)).join("\n");
    const started = performance.now();
    redact(text);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe("the line cut never leaks part of a secret", () => {
  // each secret, and the parts of it that must never be printed
  const secrets: [string, string[]][] = [
    ['password="zulu yankee xray whiskey"', ["zulu", "yankee", "xray", "whiskey"]],
    ['"password": "zulu yankee xray"', ["zulu", "yankee", "xray"]],
    ["token='zulu yankee xray'", ["zulu", "yankee", "xray"]],
    ['client_secret="zulu\'s yankee xray"', ["zulu", "yankee", "xray"]],
    ["Authorization: Bearer zuluyankeexray12345", ["zulu", "yankee", "12345"]],
    ["api_key=zuluyankeexray99", ["zulu", "yankee", "xray99"]],
    ["mail zulu.yankee@example.com now", ["zulu", "yankee"]],
    ["postgres://admin:zuluyankee@db.internal/app", ["zulu", "yankee"]],
    ["call +972 54 777 8899 now", ["777", "8899"]],
  ];
  const fillers = { spaces: "lorem ", commas: "lorem," };
  for (const [secret, parts] of secrets) {
    for (const [kind, unit] of Object.entries(fillers)) {
      it(`${secret.slice(0, 24)}... across the cut (${kind})`, () => {
        const leaks: number[] = [];
        for (let start = MAX_LINE - secret.length - 2; start <= MAX_LINE + 2; start++) {
          const before = unit.repeat(Math.ceil(start / unit.length)).slice(0, start - 1) + " ";
          const out = redact(before + secret + " tail".repeat(300));
          if (parts.some((w) => out.includes(w))) leaks.push(start);
        }
        expect(leaks).toEqual([]);
      });
    }
  }
});
