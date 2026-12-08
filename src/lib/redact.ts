/** Secret redaction. Used on every error message and anything serialized for a client. */

const PATTERNS: RegExp[] = [
  /x-cg-(?:pro|demo)-api-key["']?\s*[:=]\s*["']?[^\s"',;}]+/gi,
  /\bCG-[A-Za-z0-9]{8,}\b/g,
];

export const REDACTED = "[REDACTED]";

export function redactSecrets(text: string, extraSecrets: Array<string | undefined> = []): string {
  let out = text;
  const secrets = [process.env.COINGECKO_API_KEY, ...extraSecrets].filter(
    (s): s is string => typeof s === "string" && s.length >= 4,
  );
  // Longest first so a secret that contains another is fully removed.
  for (const s of secrets.sort((a, b) => b.length - a.length)) out = out.split(s).join(REDACTED);
  for (const re of PATTERNS) out = out.replace(re, REDACTED);
  return out;
}

export function safeErrorMessage(err: unknown, extraSecrets: Array<string | undefined> = []): string {
  const msg = err instanceof Error ? err.message : String(err);
  return redactSecrets(msg, extraSecrets);
}
