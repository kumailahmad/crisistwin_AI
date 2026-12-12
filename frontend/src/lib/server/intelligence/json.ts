import type { z } from "zod";
import { InvalidModelOutputError } from "./errors";

/**
 * Extract the first JSON object from model text. Handles bare JSON, fenced ```json blocks and
 * short preambles. Returns null when nothing parses.
 */
export function extractJsonObject(raw: string): unknown | null {
  const text = raw.trim();
  const candidates: string[] = [text];
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  if (fenced) candidates.push(fenced[1].trim());
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) candidates.push(text.slice(start, end + 1));

  for (const candidate of candidates) {
    try {
      const value: unknown = JSON.parse(candidate);
      if (value && typeof value === "object" && !Array.isArray(value)) return value;
    } catch {
      /* try next candidate */
    }
  }
  return null;
}

/** Parse and validate model output against a zod schema, or throw InvalidModelOutputError. */
export function parseModelJson<S extends z.ZodType>(raw: string, schema: S): z.infer<S> {
  const value = extractJsonObject(raw);
  if (value === null) throw new InvalidModelOutputError("Model did not return a JSON object");
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path?.length ? issue.path.join(".") : "root";
    throw new InvalidModelOutputError(`Model JSON failed validation at ${where}: ${issue?.message ?? "invalid"}`);
  }
  return parsed.data;
}
