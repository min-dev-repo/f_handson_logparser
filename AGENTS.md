# AGENTS.md

TypeScript (ESM) log parser tested with Vitest. Source lives in `src/`; tests sit next to code as `*.test.ts`.

## Tooling
- Use **pnpm** only (`pnpm install`, `pnpm add -D <pkg>`). Do not use npm or yarn, and do not edit `pnpm-lock.yaml` by hand.
- Before finishing any change, run all three and make them pass: `pnpm typecheck`, `pnpm lint`, `pnpm test`.

## Code rules
- Strict typing: keep `tsconfig.json` strict flags as they are. No `any`, no `@ts-ignore`, no non-null `!` assertions; narrow `unknown` with type guards.
- Fail closed: treat all input as untrusted. Reject anything malformed, missing, or invalid instead of guessing a default.
- Parsers return a result object (`{ ok: true, ... }` or `{ ok: false, error: string }`) and never throw on bad input.
- Store parsed keys in `Object.create(null)` or a `Map`, and reject `__proto__`, `constructor`, and `prototype` keys to prevent prototype pollution.

## Tests
- Every bug fix or feature needs Vitest tests, covering the happy path and edge cases.
- Required edge cases: empty and whitespace-only input, unclosed quotes, escaped `\"` and `\\`, spaces and `=` inside quotes, empty keys (`=value`), duplicate keys, missing or invalid required fields, and prototype-pollution keys.
