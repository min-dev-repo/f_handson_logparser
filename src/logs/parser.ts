const LOG_LEVELS = ["debug", "info", "warn", "error"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export type ParseError =
  | "invalid_input"
  | "line_too_long"
  | "empty_line"
  | "invalid_character"
  | "empty_key"
  | "missing_equals"
  | "unexpected_quote"
  | "unclosed_quote"
  | "invalid_escape"
  | "trailing_garbage"
  | "forbidden_key"
  | "duplicate_key"
  | "missing_ts"
  | "invalid_ts"
  | "missing_level"
  | "invalid_level";

/** Names an ordinary object would inherit from `Object.prototype`. */
type ObjectPrototypeMember =
  | "constructor"
  | "hasOwnProperty"
  | "isPrototypeOf"
  | "propertyIsEnumerable"
  | "toLocaleString"
  | "toString"
  | "valueOf";

/**
 * Every key in the line, including `ts` and `level`, on a frozen null-prototype object.
 * Nothing is inherited, so names such as `toString` are optional string data, not methods.
 */
export type LogFields = { readonly [key: string]: string } & {
  readonly [K in ObjectPrototypeMember]?: string;
};

/** Writable form of `LogFields`, used only while the fields object is being built. */
type MutableLogFields = { [key: string]: string } & { [K in ObjectPrototypeMember]?: string };

export interface ParsedLog {
  readonly ts: string;
  readonly level: LogLevel;
  readonly fields: LogFields;
}

type Failure = { readonly ok: false; readonly error: ParseError };

export type ParseResult = { readonly ok: true; readonly value: ParsedLog } | Failure;

/** Maximum accepted line size, in UTF-8 bytes. */
const MAX_LINE_BYTES = 65_536;

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);
const LEVEL_SET: ReadonlySet<string> = new Set(LOG_LEVELS);

const TAB = 0x09;
const SPACE = 0x20;
const QUOTE = 0x22;
const EQUALS = 0x3d;
const BACKSLASH = 0x5c;

// Uppercase `T`/`Z` only; date-only, missing offset, and `HHMM` offsets are rejected.
const RFC3339_TIMESTAMP =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:Z|[+-](\d{2}):(\d{2}))$/;

type Tokens = { readonly ok: true; readonly pairs: readonly (readonly [string, string])[] } | Failure;
type QuotedValue = { readonly ok: true; readonly value: string; readonly next: number } | Failure;

function fail(error: ParseError): Failure {
  return { ok: false, error };
}

function isSeparator(code: number): boolean {
  return code === SPACE || code === TAB;
}

// C0 controls (including tab, CR, LF), DEL, and C1 controls.
function isControl(code: number): boolean {
  return code < 0x20 || (code >= 0x7f && code <= 0x9f);
}

/**
 * Whether the UTF-8 encoding of `line` is longer than `limit` bytes. Unpaired surrogates
 * count as U+FFFD (3 bytes), matching `TextEncoder`.
 */
function exceedsUtf8Bytes(line: string, limit: number): boolean {
  // Every UTF-16 code unit encodes to at least one byte, so this rejects without scanning.
  if (line.length > limit) return true;
  let bytes = 0;
  for (let i = 0; i < line.length; i++) {
    const code = line.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && isLowSurrogate(line.charCodeAt(i + 1))) {
      bytes += 4;
      i++;
    } else {
      bytes += 3;
    }
    if (bytes > limit) return true;
  }
  return false;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

function skipSeparators(line: string, start: number): number {
  let i = start;
  while (i < line.length && isSeparator(line.charCodeAt(i))) i++;
  return i;
}

/** Scans a quoted value whose opening quote sits just before `start`. */
function scanQuoted(line: string, start: number): QuotedValue {
  let out = "";
  let segmentStart = start;
  let i = start;
  while (i < line.length) {
    const code = line.charCodeAt(i);
    if (code === QUOTE) {
      return { ok: true, value: out + line.slice(segmentStart, i), next: i + 1 };
    }
    if (code === BACKSLASH) {
      if (i + 1 >= line.length) return fail("unclosed_quote");
      const escaped = line.charCodeAt(i + 1);
      if (escaped !== QUOTE && escaped !== BACKSLASH) return fail("invalid_escape");
      out += line.slice(segmentStart, i) + line.charAt(i + 1);
      i += 2;
      segmentStart = i;
      continue;
    }
    if (isControl(code)) return fail("invalid_character");
    i++;
  }
  return fail("unclosed_quote");
}

function tokenize(line: string): Tokens {
  const pairs: (readonly [string, string])[] = [];
  const n = line.length;
  let i = skipSeparators(line, 0);
  if (i === n) return fail("empty_line");

  while (i < n) {
    const keyStart = i;
    while (i < n) {
      const code = line.charCodeAt(i);
      if (code === EQUALS || isSeparator(code)) break;
      if (code === QUOTE) return fail("unexpected_quote");
      if (code === BACKSLASH || isControl(code)) return fail("invalid_character");
      i++;
    }
    const key = line.slice(keyStart, i);
    if (i === n || line.charCodeAt(i) !== EQUALS) return fail("missing_equals");
    if (key === "") return fail("empty_key");
    i++;

    let value: string;
    if (i < n && line.charCodeAt(i) === QUOTE) {
      const quoted = scanQuoted(line, i + 1);
      if (!quoted.ok) return quoted;
      value = quoted.value;
      i = quoted.next;
      if (i < n && !isSeparator(line.charCodeAt(i))) return fail("trailing_garbage");
    } else {
      const valueStart = i;
      while (i < n) {
        const code = line.charCodeAt(i);
        if (isSeparator(code)) break;
        if (code === QUOTE) return fail("unexpected_quote");
        if (code === EQUALS || code === BACKSLASH || isControl(code)) {
          return fail("invalid_character");
        }
        i++;
      }
      value = line.slice(valueStart, i);
    }

    pairs.push([key, value]);
    i = skipSeparators(line, i);
  }
  return { ok: true, pairs };
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

function inRange(value: number, min: number, max: number): boolean {
  return value >= min && value <= max;
}

// Pure arithmetic (no Date) so the result never depends on the host timezone or engine leniency.
function isValidTimestamp(value: string): boolean {
  const match = RFC3339_TIMESTAMP.exec(value);
  if (match === null) return false;
  // Groups 1-6 always match; the offset groups are absent for `Z`.
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const offsetHour = Number(match[7] ?? 0);
  const offsetMinute = Number(match[8] ?? 0);
  return (
    inRange(month, 1, 12) &&
    inRange(day, 1, daysInMonth(year, month)) &&
    inRange(hour, 0, 23) &&
    inRange(minute, 0, 59) &&
    inRange(second, 0, 59) &&
    inRange(offsetHour, 0, 23) &&
    inRange(offsetMinute, 0, 59)
  );
}

function isLogLevel(value: string): value is LogLevel {
  return LEVEL_SET.has(value);
}

function ownValue(record: MutableLogFields, key: string): string | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/**
 * Parses one logfmt line. Never throws: every rejection is reported as `{ ok: false, error }`.
 * Errors are reported in a fixed order: input type, length, syntax (left to right),
 * keys (left to right), then `ts`, then `level`.
 */
export function parseLogLine(line: unknown): ParseResult {
  if (typeof line !== "string") return fail("invalid_input");
  if (exceedsUtf8Bytes(line, MAX_LINE_BYTES)) return fail("line_too_long");

  const tokens = tokenize(line);
  if (!tokens.ok) return tokens;

  const fields = Object.create(null) as MutableLogFields;
  for (const [key, value] of tokens.pairs) {
    if (FORBIDDEN_KEYS.has(key)) return fail("forbidden_key");
    if (Object.hasOwn(fields, key)) return fail("duplicate_key");
    fields[key] = value;
  }

  const ts = ownValue(fields, "ts");
  if (ts === undefined) return fail("missing_ts");
  if (!isValidTimestamp(ts)) return fail("invalid_ts");

  const level = ownValue(fields, "level");
  if (level === undefined) return fail("missing_level");
  if (!isLogLevel(level)) return fail("invalid_level");

  return { ok: true, value: { ts, level, fields: Object.freeze(fields) } };
}
