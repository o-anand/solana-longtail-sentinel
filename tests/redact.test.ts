import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { redactSecrets, safeErrorMessage } from "../src/lib/redact";

const keyArb = fc.stringMatching(/^[A-Za-z0-9_-]{8,40}$/).filter((k) => !"[REDACTED]".includes(k));

describe("redaction", () => {
  it("removes any key string from any message", () => {
    fc.assert(
      fc.property(keyArb, fc.string(), fc.string(), (key, pre, post) => {
        const out = redactSecrets(`${pre} ${key} ${post}`, [key]);
        expect(out.includes(key)).toBe(false);
      }),
      { numRuns: 300 },
    );
  });
  it("removes the env key and header-shaped leaks", () => {
    process.env.COINGECKO_API_KEY = "CG-envKeyValue123456";
    expect(redactSecrets("failed with CG-envKeyValue123456")).not.toContain("envKeyValue");
    expect(redactSecrets("x-cg-pro-api-key: abcdef123456")).not.toContain("abcdef123456");
    expect(redactSecrets('{"x-cg-demo-api-key":"zzz999zzz"}')).not.toContain("zzz999zzz");
    expect(redactSecrets("token CG-SomethingElse12345 leaked")).not.toContain("SomethingElse");
    delete process.env.COINGECKO_API_KEY;
  });
  it("safeErrorMessage redacts Error objects", () => {
    expect(safeErrorMessage(new Error("bad key CG-abcdefgh12345"))).not.toContain("abcdefgh12345");
  });
});
