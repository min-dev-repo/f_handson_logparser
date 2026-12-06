import { describe, expect, expectTypeOf, it } from "vitest";
import { parseLogLine, type ParsedLog, type ParseError } from "./parser";

const TS = "2026-12-06T10:00:00Z";
const BASE = `ts=${TS} level=info`;

function expectOk(line: unknown): ParsedLog {
  const result = parseLogLine(line);
  if (!result.ok) {
    throw new Error(`expected ok for ${JSON.stringify(line)}, got "${result.error}"`);
  }
  return result.value;
}

function expectError(line: unknown, error: ParseError): void {
  expect(parseLogLine(line)).toEqual({ ok: false, error });
}

describe("parseLogLine: happy path", () => {
  it("parses the README example exactly", () => {
    const line = String.raw`ts=2026-12-06T10:00:00Z level=info msg="user \"kim\" logged in" latency=42`;
    expect(parseLogLine(line)).toEqual({
      ok: true,
      value: {
        ts: TS,
        level: "info",
        fields: { ts: TS, level: "info", msg: 'user "kim" logged in', latency: "42" },
      },
    });
  });

  it.each(["debug", "info", "warn", "error"] as const)("accepts level=%s", (level) => {
    const value = expectOk(`ts=${TS} level=${level}`);
    expect(value.level).toBe(level);
    expect(value.fields).toEqual({ ts: TS, level });
  });

  it("accepts fields in any order", () => {
    expect(expectOk(`a=1 level=warn b=2 ts=${TS}`).fields).toEqual({
      a: "1",
      level: "warn",
      b: "2",
      ts: TS,
    });
  });

  it("keeps every value as a string", () => {
    const { fields } = expectOk(`${BASE} latency=42 ok=true ratio=0.5 neg=-1`);
    expect(fields).toEqual({ ts: TS, level: "info", latency: "42", ok: "true", ratio: "0.5", neg: "-1" });
  });

  it("accepts quoted ts and level values", () => {
    expect(expectOk(`ts="${TS}" level="error"`)).toEqual({
      ts: TS,
      level: "error",
      fields: { ts: TS, level: "error" },
    });
  });
});

describe("parseLogLine: values, quoting, and escapes", () => {
  it.each<[string, string]>([
    ["k=", ""],
    ['k=""', ""],
    ["k=plain", "plain"],
    ['k="a b=c"', "a b=c"],
    ['k="="', "="],
    ['k=" "', " "],
    ['k="  padded  "', "  padded  "],
    [String.raw`k="a\"b"`, 'a"b'],
    [String.raw`k="a\\b"`, "a\\b"],
    [String.raw`k="a\\"`, "a\\"],
    [String.raw`k="\"\""`, '""'],
    [String.raw`k="\\\""`, '\\"'],
    [String.raw`k="\\\\"`, "\\\\"],
    ["k='single'", "'single'"],
    ["k=a,b;c:d/e?f&g", "a,b;c:d/e?f&g"],
    ['k="안녕 세계"', "안녕 세계"],
    ["k=김", "김"],
    ["k=a\u00a0b", "a\u00a0b"],
    ["k=🙂", "🙂"],
  ])("%s parses to %j", (pair, expected) => {
    expect(expectOk(`${BASE} ${pair}`).fields["k"]).toBe(expected);
  });

  it("accepts keys with punctuation and non-ASCII characters", () => {
    const { fields } = expectOk(`${BASE} http.status=200 user-id=7 a:b=1 키=값`);
    expect(fields).toEqual({
      ts: TS,
      level: "info",
      "http.status": "200",
      "user-id": "7",
      "a:b": "1",
      키: "값",
    });
  });
});

describe("parseLogLine: syntax errors", () => {
  it.each<[string, ParseError]>([
    ['k="abc', "unclosed_quote"],
    ['k="', "unclosed_quote"],
    ['k="abc other=1', "unclosed_quote"],
    [String.raw`k="a\"`, "unclosed_quote"],
    ['k="a\\', "unclosed_quote"],
    [String.raw`k="a\\\"`, "unclosed_quote"],
    ['k="a"b', "trailing_garbage"],
    ['k="a""b"', "trailing_garbage"],
    ['k="a"=', "trailing_garbage"],
    ['k=""x', "trailing_garbage"],
    ['k=a"b', "unexpected_quote"],
    ['k=a"', "unexpected_quote"],
    ['"k"=v', "unexpected_quote"],
    ['k"=v', "unexpected_quote"],
    ['"=v', "unexpected_quote"],
    [String.raw`k="\n"`, "invalid_escape"],
    [String.raw`k="\t"`, "invalid_escape"],
    [String.raw`k="\x41"`, "invalid_escape"],
    [String.raw`k="\u0041"`, "invalid_escape"],
    [String.raw`k="\'"`, "invalid_escape"],
    [String.raw`k="\/"`, "invalid_escape"],
    [String.raw`k="\ "`, "invalid_escape"],
    ["k==v", "invalid_character"],
    ["a=b=c", "invalid_character"],
    ["k=v=", "invalid_character"],
    [String.raw`k=a\b`, "invalid_character"],
    ["k=\\", "invalid_character"],
    [String.raw`a\b=1`, "invalid_character"],
    ["=v", "empty_key"],
    ["=", "empty_key"],
    ['=""', "empty_key"],
    ["k", "missing_equals"],
    ["flag", "missing_equals"],
    ["k =v", "missing_equals"],
    ["k= v", "missing_equals"],
  ])("%j -> %s", (pair, error) => {
    expectError(`${BASE} ${pair}`, error);
  });

  it("rejects a line that is only a bare word", () => {
    expectError("hello", "missing_equals");
  });
});

describe("parseLogLine: whitespace and control characters", () => {
  it("accepts leading, trailing, repeated, and tab separators", () => {
    const value = expectOk(`  \tts=${TS} \t level=info\t\tk=v  \t`);
    expect(value.fields).toEqual({ ts: TS, level: "info", k: "v" });
  });

  it.each(["", " ", "\t", " \t \t "])("rejects empty or whitespace-only line %j", (line) => {
    expectError(line, "empty_line");
  });

  it.each<[string, string]>([
    ["trailing CR", `${BASE}\r`],
    ["trailing LF", `${BASE}\n`],
    ["CRLF line ending", `${BASE}\r\n`],
    ["lone LF", "\n"],
    ["embedded newline before a new pair", `${BASE} k=v\nlevel=error`],
    ["tab inside quotes", `${BASE} k="a\tb"`],
    ["LF inside quotes", `${BASE} k="a\nb"`],
    ["NUL in a bare value", `${BASE} k=a\u0000b`],
    ["NUL in a key", `${BASE} \u0000=1`],
    ["DEL", `${BASE} k=\u007f`],
    ["C1 NEL", `${BASE} k="\u0085"`],
    ["ANSI escape sequence", `${BASE} k="\u001b[31mred"`],
  ])("rejects %s", (_label, line) => {
    expectError(line, "invalid_character");
  });
});

describe("parseLogLine: non-string input", () => {
  it.each<[string, unknown]>([
    ["null", null],
    ["undefined", undefined],
    ["number", 42],
    ["NaN", Number.NaN],
    ["boolean", true],
    ["bigint", 10n],
    ["symbol", Symbol("line")],
    ["plain object", {}],
    ["array", [BASE]],
    ["function", () => BASE],
    ["String object", new String(BASE)],
    [
      "object with throwing toString",
      {
        toString(): string {
          throw new Error("must not be called");
        },
      },
    ],
  ])("returns invalid_input for %s", (_label, input) => {
    expectError(input, "invalid_input");
  });
});

describe("parseLogLine: required fields", () => {
  it.each<[string, ParseError]>([
    ["level=info", "missing_ts"],
    ["level=info k=v", "missing_ts"],
    [`TS=${TS} level=info`, "missing_ts"],
    [`timestamp=${TS} level=info`, "missing_ts"],
    ["k=v", "missing_ts"],
    ["level=bogus", "missing_ts"],
    ["ts=bogus level=bogus", "invalid_ts"],
    ["ts=bogus", "invalid_ts"],
    [`ts=${TS}`, "missing_level"],
    [`ts=${TS} LEVEL=info`, "missing_level"],
    [`ts=${TS} lvl=info`, "missing_level"],
  ])("%j -> %s", (line, error) => {
    expectError(line, error);
  });

  it.each([
    "2026-12-06T10:00:00Z",
    "2026-12-06T10:00:00.1Z",
    "2026-12-06T10:00:00.123Z",
    "2026-12-06T10:00:00.123456789Z",
    "2026-12-06T19:00:00+09:00",
    "2026-12-06T05:00:00-05:30",
    "2026-12-06T10:00:00+00:00",
    "2026-12-06T10:00:00.5-00:00",
    "2026-12-06T10:00:00+23:59",
    "2024-02-29T00:00:00Z",
    "2000-02-29T00:00:00Z",
    "0000-01-01T00:00:00Z",
    "9999-12-31T23:59:59Z",
    "2026-01-31T00:00:00Z",
    "2026-04-30T00:00:00Z",
  ])("accepts ts=%s", (ts) => {
    expect(expectOk(`ts=${ts} level=info`).ts).toBe(ts);
  });

  it.each([
    "",
    "now",
    "1765015200",
    "2026-12-06",
    "2026-12-06T10:00",
    "2026-12-06T10:00:00",
    "2026-12-06 10:00:00Z",
    "2026-12-06t10:00:00Z",
    "2026-12-06T10:00:00z",
    "2026-12-06T10:00:00.Z",
    "2026-12-06T10:00:00.1234567890Z",
    "2026-12-06T10:00:00,5Z",
    "2026-02-29T00:00:00Z",
    "1900-02-29T00:00:00Z",
    "2026-02-30T00:00:00Z",
    "2026-04-31T00:00:00Z",
    "2026-13-01T00:00:00Z",
    "2026-00-10T00:00:00Z",
    "2026-12-00T00:00:00Z",
    "2026-12-32T00:00:00Z",
    "2026-12-06T24:00:00Z",
    "2026-12-06T10:60:00Z",
    "2026-12-06T10:00:60Z",
    "2026-12-06T10:00:00+24:00",
    "2026-12-06T10:00:00+09:60",
    "2026-12-06T10:00:00+0900",
    "2026-12-06T10:00:00+09",
    "2026-12-06T10:00:00Z+09:00",
    "26-12-06T10:00:00Z",
    "+02026-12-06T10:00:00Z",
    "2026-1-6T10:00:00Z",
    "２026-12-06T10:00:00Z",
    " 2026-12-06T10:00:00Z",
    "2026-12-06T10:00:00Z ",
  ])("rejects ts=%j", (ts) => {
    expectError(`ts="${ts}" level=info`, "invalid_ts");
  });

  it.each(["INFO", "Info", "trace", "warning", "fatal", "err", "", " info", "info "])(
    "rejects level=%j",
    (level) => {
      expectError(`ts=${TS} level="${level}"`, "invalid_level");
    },
  );
});

describe("parseLogLine: duplicate keys", () => {
  it.each([
    `${BASE} a=1 a=2`,
    `${BASE} a=1 a=1`,
    `${BASE} a=1 a=""`,
    `${BASE} ts=${TS}`,
    `${BASE} level=info`,
    `${BASE} level=error`,
  ])("rejects %j", (line) => {
    expectError(line, "duplicate_key");
  });

  it("treats keys as case-sensitive", () => {
    expect(expectOk(`${BASE} A=1 a=2`).fields).toEqual({ ts: TS, level: "info", A: "1", a: "2" });
  });
});

describe("parseLogLine: security", () => {
  it.each(["__proto__", "constructor", "prototype"])("rejects the %s key", (key) => {
    expectError(`${BASE} ${key}=polluted`, "forbidden_key");
    expectError(`${BASE} ${key}="{}"`, "forbidden_key");
    expectError(`${key}=x ${BASE}`, "forbidden_key");
  });

  it("does not pollute Object.prototype", () => {
    for (const key of ["__proto__", "constructor", "prototype"]) {
      parseLogLine(`${BASE} ${key}=polluted polluted=yes`);
    }
    expect(Object.hasOwn(Object.prototype, "polluted")).toBe(false);
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
  });

  it.each(["__proto", "_proto_", "__proto__x", "Constructor", "PROTOTYPE", "toString", "hasOwnProperty", "valueOf"])(
    "stores the look-alike key %s as plain data",
    (key) => {
      const { fields } = expectOk(`${BASE} ${key}=v`);
      expect(Object.hasOwn(fields, key)).toBe(true);
      expect(fields[key]).toBe("v");
    },
  );

  it("returns a null-prototype, frozen fields object", () => {
    const { fields } = expectOk(BASE);
    expect(Object.getPrototypeOf(fields)).toBeNull();
    expect(Object.isFrozen(fields)).toBe(true);
    expect(() => {
      (fields as Record<string, string>)["level"] = "error";
    }).toThrow(TypeError);
    expect(fields["level"]).toBe("info");
  });

  it("types inherited Object method names as optional string data", () => {
    const { fields } = expectOk(BASE);
    expectTypeOf(fields.toString).toEqualTypeOf<string | undefined>();
    expectTypeOf(fields.hasOwnProperty).toEqualTypeOf<string | undefined>();
    expectTypeOf(fields.constructor).toEqualTypeOf<string | undefined>();
    expect(fields.toString).toBeUndefined();
    expect(fields.hasOwnProperty).toBeUndefined();
    expect(expectOk(`${BASE} toString=v`).fields.toString).toBe("v");
  });

  it("ignores inherited ts and level properties", () => {
    Object.defineProperty(Object.prototype, "ts", { value: TS, configurable: true });
    Object.defineProperty(Object.prototype, "level", { value: "info", configurable: true });
    try {
      expectError("k=v", "missing_ts");
      expectError(`ts=${TS}`, "missing_level");
    } finally {
      delete (Object.prototype as Record<string, unknown>)["ts"];
      delete (Object.prototype as Record<string, unknown>)["level"];
    }
    expect(Object.hasOwn(Object.prototype, "ts")).toBe(false);
  });

  it("handles maximum-size escape-heavy input", () => {
    const prefix = `${BASE} k="`;
    const body = String.raw`\"`.repeat(Math.floor((65_536 - prefix.length) / 2));
    expectError(prefix + body, "unclosed_quote");
    const closed = prefix + body.slice(0, -2) + '"';
    expect(expectOk(closed).fields["k"]).toBe('"'.repeat(body.length / 2 - 1));
  });
});

describe("parseLogLine: line size limit of 65,536 UTF-8 bytes", () => {
  const prefix = `${BASE} msg=`;
  const utf8Bytes = (text: string): number => new TextEncoder().encode(text).length;

  it.each<[string, string]>([
    ["1-byte", "a"],
    ["2-byte", "é"],
    ["3-byte", "가"],
    ["4-byte", "🙂"],
    ["unpaired surrogate", "\ud800"],
  ])("accepts 65,536 bytes and rejects 65,537 bytes of %s characters", (_label, char) => {
    const width = utf8Bytes(char);
    const count = Math.floor((65_536 - prefix.length) / width);
    const atLimit = prefix + char.repeat(count) + "a".repeat(65_536 - prefix.length - count * width);
    const overLimit = `${atLimit}a`;
    expect(utf8Bytes(atLimit)).toBe(65_536);
    expect(utf8Bytes(overLimit)).toBe(65_537);
    expect(parseLogLine(atLimit).ok).toBe(true);
    expectError(overLimit, "line_too_long");
  });

  it("rejects oversized lines before scanning them", () => {
    expectError(" ".repeat(65_537), "line_too_long");
    expectError("\u0000".repeat(65_537), "line_too_long");
  });
});

describe("parseLogLine: error precedence", () => {
  it.each<[string, string, ParseError]>([
    ["syntax errors beat key errors", `${BASE} a=1 a=2 b="x`, "unclosed_quote"],
    ["syntax errors beat forbidden keys", `__proto__=1 ${BASE} k=a"b`, "unexpected_quote"],
    ["the first syntax error wins", `${BASE} k="a"b m=a"b`, "trailing_garbage"],
    ["the first key error wins (forbidden first)", `${BASE} __proto__=1 a=1 a=1`, "forbidden_key"],
    ["the first key error wins (duplicate first)", `${BASE} a=1 a=1 __proto__=1`, "duplicate_key"],
    ["key errors beat missing fields", "__proto__=1", "forbidden_key"],
    ["ts is checked before level", "level=bogus", "missing_ts"],
    ["an invalid ts beats an invalid level", "ts=bad level=bad", "invalid_ts"],
  ])("%s", (_label, line, error) => {
    expectError(line, error);
  });
});

describe("parseLogLine: contract", () => {
  it.each<[string, string, ParseError]>([
    ["empty", "", "empty_line"],
    ["lone equals sign", "=", "empty_key"],
    ["lone quote", '"', "unexpected_quote"],
    ["lone backslash", "\\", "invalid_character"],
    ["empty key with an open quote", '="', "empty_key"],
    ["quoted key", '""=""', "unexpected_quote"],
    ["quoted value ending in a backslash", 'k="\\', "unclosed_quote"],
    ["quoted value ending in an escaped quote", 'k="\\"', "unclosed_quote"],
    ["NUL", "\u0000", "invalid_character"],
    ["unpaired surrogate", "\ud800", "missing_equals"],
    ["64 KiB bare word", "a".repeat(65_536), "missing_equals"],
    ["1,000 equals signs", "=".repeat(1000), "empty_key"],
    ["1,000 quotes", '"'.repeat(1000), "unexpected_quote"],
    ["1,000 backslashes", "\\".repeat(1000), "invalid_character"],
    ["1,000 repeated pairs", `${BASE} ${"k=v ".repeat(1000)}`, "duplicate_key"],
  ])("returns the exact error without throwing: %s", (_label, line, error) => {
    expectError(line, error);
  });

  it.each(["__proto__[polluted]", "constructor.prototype.polluted"])(
    "stores the path-like key %s as plain data",
    (key) => {
      const { fields } = expectOk(`${BASE} ${key}=1`);
      expect(fields[key]).toBe("1");
      expect(Object.hasOwn(Object.prototype, "polluted")).toBe(false);
    },
  );

  it("is deterministic and returns fresh objects per call", () => {
    const line = `${BASE} msg="hello world"`;
    const first = parseLogLine(line);
    const second = parseLogLine(line);
    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    if (first.ok && second.ok) expect(first.value.fields).not.toBe(second.value.fields);
  });

  it("is not affected by a preceding failed parse", () => {
    expectError(`${BASE} k="unclosed`, "unclosed_quote");
    expect(expectOk(BASE).fields).toEqual({ ts: TS, level: "info" });
  });
});
