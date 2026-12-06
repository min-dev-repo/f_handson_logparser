export interface ParsedLog {
  ts: string;
  level: string;
  fields: Record<string, string>;
}

export function parseLogLine(line: string): ParsedLog {
  const parts = line.trim().split(" ");
  const fields: Record<string, string> = {};

  for (const part of parts) {
    const [key, value] = part.split("=");
    if (key && value) {
      fields[key] = value.replace(/^"|"$/g, "");
    }
  }

  return {
    ts: fields.ts ?? "",
    level: fields.level ?? "info",
    fields,
  };
}