import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { FIXTURES, fixtureSnapshot } from "../src/lib/coingecko";
import { ENGINE_VERSION, analyze, canonicalJson, verifyBrief } from "../src/lib/risk-engine";
import { ADDRESS_RE } from "../src/lib/types";
import { snapshotArb } from "./helpers";

const bySymbol = (s: string) => {
  const t = FIXTURES.tokens.find((x) => x.symbol === s)!;
  return fixtureSnapshot(t.mint)!;
};

describe("fixtures", () => {
  it("all fixture addresses are valid base58", () => {
    for (const t of FIXTURES.tokens) expect(ADDRESS_RE.test(t.mint), t.symbol).toBe(true);
    for (const w of FIXTURES.wallets) expect(ADDRESS_RE.test(w.address)).toBe(true);
  });
  it("produce the intended verdicts", () => {
    expect(analyze(bySymbol("BONK")).verdict).toBe("LOW_RISK");
    expect(analyze(bySymbol("JUP")).verdict).toBe("LOW_RISK");
    expect(analyze(bySymbol("NOVA")).verdict).toBe("CAUTION");
    const trap = analyze(bySymbol("TRAP"));
    expect(trap.verdict).toBe("HIGH_RISK");
    expect(trap.score).toBe(100);
    expect(trap.guardrail.maxSafeTradeUsd).toBe(5.25);
    expect(trap.flags.map((f) => f.id)).toEqual(
      expect.arrayContaining(["LIQUIDITY_DEPTH_TRAP", "FDV_LIQUIDITY_IMBALANCE", "MINT_AUTHORITY_ACTIVE", "YOUNG_POOL"]),
    );
  });
  it("every flag cites a named metric", () => {
    for (const t of FIXTURES.tokens) {
      for (const f of analyze(fixtureSnapshot(t.mint)!).flags) {
        expect(f.metric.length).toBeGreaterThan(0);
        expect(f.value).not.toBeUndefined();
        expect(f.threshold).not.toBeUndefined();
      }
    }
  });
});

describe("engine properties", () => {
  it("is deterministic and bounded", () => {
    fc.assert(
      fc.property(snapshotArb, (snap) => {
        const a = analyze(snap);
        const b = analyze(structuredClone(snap));
        expect(canonicalJson(a)).toBe(canonicalJson(b));
        expect(a.score).toBeGreaterThanOrEqual(0);
        expect(a.score).toBeLessThanOrEqual(100);
        expect(a.guardrail.maxSafeTradeUsd).toBeGreaterThanOrEqual(0);
        expect(a.verdict).toBe(a.score >= 50 ? "HIGH_RISK" : a.score >= 25 ? "CAUTION" : "LOW_RISK");
        expect(a.engineVersion).toBe(ENGINE_VERSION);
      }),
      { numRuns: 300 },
    );
  });

  it("lower liquidity never produces a safer score or a larger safe trade", () => {
    fc.assert(
      fc.property(snapshotArb, fc.integer({ min: 1, max: 12 }), (snap, n) => {
        const k = 2 ** -n; // dyadic, so scaling is exact in floating point
        const scaled = { ...snap, pools: snap.pools.map((p) => ({ ...p, liquidityUsd: p.liquidityUsd * k })) };
        const base = analyze(snap);
        const low = analyze(scaled);
        expect(low.score).toBeGreaterThanOrEqual(base.score);
        expect(low.guardrail.maxSafeTradeUsd).toBeLessThanOrEqual(base.guardrail.maxSafeTradeUsd);
      }),
      { numRuns: 300 },
    );
  });

  it("higher FDV never produces a safer score", () => {
    fc.assert(
      fc.property(snapshotArb, fc.integer({ min: 1, max: 100 }), (snap, m) => {
        const bigger = {
          ...snap,
          pools: snap.pools.map((p) => ({ ...p, fdvUsd: p.fdvUsd === null ? null : p.fdvUsd * m })),
        };
        expect(analyze(bigger).score).toBeGreaterThanOrEqual(analyze(snap).score);
      }),
      { numRuns: 300 },
    );
  });

  it("an active mint or freeze authority never lowers the score", () => {
    fc.assert(
      fc.property(snapshotArb, (snap) => {
        const clean = { ...snap, onchain: { mintAuthority: null, freezeAuthority: null, supply: "1", decimals: 0 } };
        const dirty = { ...snap, onchain: { mintAuthority: "A", freezeAuthority: "B", supply: "1", decimals: 0 } };
        expect(analyze(dirty).score).toBeGreaterThanOrEqual(analyze(clean).score);
      }),
      { numRuns: 100 },
    );
  });
});

describe("replay verifier", () => {
  it("accepts any engine-produced brief as byte-identical", () => {
    fc.assert(
      fc.property(snapshotArb, (snap) => {
        const brief = JSON.parse(JSON.stringify(analyze(snap)));
        const r = verifyBrief(brief);
        expect(r.ok).toBe(true);
        expect(r.byteIdentical).toBe(true);
      }),
      { numRuns: 100 },
    );
  });
  it("rejects a tampered score or verdict", () => {
    const brief = JSON.parse(JSON.stringify(analyze(bySymbol("TRAP"))));
    const forged = { ...brief, verdict: "LOW_RISK", score: 3 };
    const r = verifyBrief(forged);
    expect(r.ok).toBe(false);
    expect(r.recomputed?.verdict).toBe("HIGH_RISK");
  });
  it("rejects a tampered embedded snapshot", () => {
    const brief = JSON.parse(JSON.stringify(analyze(bySymbol("TRAP"))));
    brief.snapshot.pools[0].liquidityUsd = 5_000_000;
    expect(verifyBrief(brief).ok).toBe(false);
  });
  it("rejects malformed input", () => {
    expect(verifyBrief({ nope: true }).ok).toBe(false);
  });
});
