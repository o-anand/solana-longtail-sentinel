import type {
  Guardrail,
  Holding,
  RiskBrief,
  RiskFlag,
  TokenInfo,
  TokenSnapshot,
  Verdict,
} from "./types";
import { RiskBriefSchema, TokenSnapshotSchema } from "./types";

/**
 * Deterministic, pure risk engine. No I/O, no clock, no randomness.
 * Every threshold lives in this file so a verdict can be audited by reading one screen.
 */
export const ENGINE_VERSION = "sentinel-engine/1.0.0";

export const THRESHOLDS = {
  liquidityUsd: [
    { below: 10_000, points: 30, severity: "HIGH" },
    { below: 50_000, points: 15, severity: "MEDIUM" },
    { below: 250_000, points: 5, severity: "LOW" },
  ],
  fdvToLiq: [
    { above: 1000, points: 25, severity: "HIGH" },
    { above: 200, points: 15, severity: "MEDIUM" },
    { above: 50, points: 5, severity: "LOW" },
  ],
  topPoolShare: [
    { above: 0.9, points: 10, severity: "MEDIUM" },
    { above: 0.7, points: 5, severity: "LOW" },
  ],
  spreadPct: [
    { above: 20, points: 20, severity: "HIGH" },
    { above: 5, points: 10, severity: "MEDIUM" },
    { above: 2, points: 4, severity: "LOW" },
  ],
  /** Pools below this share of the deepest pool are ignored for spread (dust noise). Scale-invariant on purpose. */
  minPoolLiqShareForSpread: 0.01,
  thinVolumeUsd: 1_000,
  washTurnover: 30,
  youngHours: [
    { below: 24, points: 15, severity: "HIGH" },
    { below: 168, points: 8, severity: "MEDIUM" },
  ],
  mintAuthorityPoints: 15,
  freezeAuthorityPoints: 10,
  verdictCaution: 25,
  verdictHigh: 50,
  /** Trade size that moves a constant-product pool by this much. */
  maxPriceImpactPct: 1,
} as const;

type Sev = "LOW" | "MEDIUM" | "HIGH";

const round = (x: number, dp = 2): number => {
  const f = 10 ** dp;
  const scaled = x * f;
  return Number.isFinite(scaled) ? Math.round(scaled) / f : x; // huge values are already integers; avoid Infinity
};

/** Points for total liquidity. Non-increasing in liquidity (lower liquidity never scores safer). */
export function liquidityPoints(liquidityUsd: number): { points: number; severity: Sev; below: number } | null {
  for (const t of THRESHOLDS.liquidityUsd) {
    if (liquidityUsd < t.below) return { points: t.points, severity: t.severity, below: t.below };
  }
  return null;
}

/** Points for FDV/liquidity. Non-decreasing in ratio. */
export function fdvPoints(ratio: number): { points: number; severity: Sev; above: number } | null {
  for (const t of THRESHOLDS.fdvToLiq) {
    if (ratio > t.above) return { points: t.points, severity: t.severity, above: t.above };
  }
  return null;
}

export function verdictFor(score: number): Verdict {
  if (score >= THRESHOLDS.verdictHigh) return "HIGH_RISK";
  if (score >= THRESHOLDS.verdictCaution) return "CAUTION";
  return "LOW_RISK";
}

function hoursBetween(fromIso: string, toIso: string): number | null {
  const a = Date.parse(fromIso);
  const b = Date.parse(toIso);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.max(0, (b - a) / 3_600_000);
}

export function analyze(input: TokenSnapshot): RiskBrief {
  const snap = TokenSnapshotSchema.parse(input);
  const flags: RiskFlag[] = [];
  const pools = snap.pools;

  const totalLiq = pools.reduce((s, p) => s + p.liquidityUsd, 0);
  const totalVol = pools.reduce((s, p) => s + p.volume24hUsd, 0);
  const fdvs = pools.map((p) => p.fdvUsd).filter((v): v is number => v !== null && v > 0);
  const fdv = fdvs.length ? Math.max(...fdvs) : null;
  const ratio = fdv !== null && totalLiq > 0 ? fdv / totalLiq : fdv !== null ? Infinity : null;
  const deepest = pools.reduce<(typeof pools)[number] | null>(
    (best, p) => (best === null || p.liquidityUsd > best.liquidityUsd ? p : best),
    null,
  );
  // Zero liquidity everywhere counts as fully concentrated (worst case), so liquidity draining to 0 never scores safer.
  const topShare = totalLiq > 0 && deepest ? deepest.liquidityUsd / totalLiq : pools.length > 0 ? 1 : null;

  const priced = pools.filter(
    (p) =>
      p.priceUsd !== null &&
      p.priceUsd > 0 &&
      p.liquidityUsd > 0 &&
      p.liquidityUsd >= THRESHOLDS.minPoolLiqShareForSpread * (deepest?.liquidityUsd ?? 0),
  );
  let spread: number | null = null;
  if (priced.length >= 2) {
    const prices = priced.map((p) => p.priceUsd as number);
    const lo = Math.min(...prices);
    const hi = Math.max(...prices);
    spread = ((hi - lo) / lo) * 100;
  }

  const ages = pools
    .map((p) => (p.createdAt ? hoursBetween(p.createdAt, snap.fetchedAt) : null))
    .filter((v): v is number => v !== null);
  const oldestAge = ages.length ? Math.max(...ages) : null;

  // 1. liquidity depth trap
  const lp = liquidityPoints(totalLiq);
  if (pools.length === 0) {
    flags.push({
      id: "LIQUIDITY_DEPTH_TRAP",
      severity: "HIGH",
      points: 30,
      metric: "pool_liquidity_usd",
      value: 0,
      threshold: 10_000,
      message: "No DEX pools found. The token cannot be traded on any indexed Solana pool.",
    });
  } else if (lp) {
    flags.push({
      id: "LIQUIDITY_DEPTH_TRAP",
      severity: lp.severity,
      points: lp.points,
      metric: "pool_liquidity_usd",
      value: round(totalLiq),
      threshold: lp.below,
      message: `Total pool liquidity $${round(totalLiq)} is below $${lp.below}. Exits will move price sharply.`,
    });
  }

  // 2. FDV / liquidity imbalance
  if (ratio !== null) {
    const fp = fdvPoints(ratio);
    if (fp) {
      flags.push({
        id: "FDV_LIQUIDITY_IMBALANCE",
        severity: fp.severity,
        points: fp.points,
        metric: "fdv_to_liq_ratio",
        value: Number.isFinite(ratio) ? round(ratio) : "Infinity",
        threshold: fp.above,
        message: `FDV is ${Number.isFinite(ratio) ? round(ratio) : "infinite"}x pool liquidity (above ${fp.above}x). Paper valuation is not backed by exit depth.`,
      });
    }
  }

  // 3. single-pool concentration
  if (topShare !== null) {
    for (const t of THRESHOLDS.topPoolShare) {
      if (topShare > t.above) {
        flags.push({
          id: "SINGLE_POOL_CONCENTRATION",
          severity: t.severity,
          points: t.points,
          metric: "top_pool_share",
          value: round(topShare, 4),
          threshold: t.above,
          message: `${round(topShare * 100, 1)}% of liquidity sits in one pool (${deepest?.dex ?? "unknown"}). One pull drains the market.`,
        });
        break;
      }
    }
  }

  // 4. multi-DEX price divergence
  if (spread !== null) {
    for (const t of THRESHOLDS.spreadPct) {
      if (spread > t.above) {
        flags.push({
          id: "DEX_PRICE_DIVERGENCE",
          severity: t.severity,
          points: t.points,
          metric: "dex_spread_pct",
          value: round(spread),
          threshold: t.above,
          message: `Pool prices differ by ${round(spread)}% across DEXes (above ${t.above}%). Quotes are unreliable or arbitrage is blocked.`,
        });
        break;
      }
    }
  }

  // 5. thin volume / wash pattern
  if (pools.length > 0 && totalVol < THRESHOLDS.thinVolumeUsd) {
    flags.push({
      id: "THIN_VOLUME",
      severity: "MEDIUM",
      points: 8,
      metric: "volume_24h_usd",
      value: round(totalVol),
      threshold: THRESHOLDS.thinVolumeUsd,
      message: `24h volume $${round(totalVol)} is under $${THRESHOLDS.thinVolumeUsd}. Price discovery is effectively absent.`,
    });
  }
  // Volume with no liquidity behind it is infinite turnover (also keeps the score monotone as liquidity drains to 0).
  const turnover = totalLiq > 0 ? totalVol / totalLiq : totalVol > 0 ? Infinity : 0;
  if (turnover > THRESHOLDS.washTurnover) {
    const shown = Number.isFinite(turnover) ? round(turnover) : "Infinity";
    flags.push({
      id: "WASH_VOLUME_PATTERN",
      severity: "MEDIUM",
      points: 12,
      metric: "volume_to_liq_turnover",
      value: shown,
      threshold: THRESHOLDS.washTurnover,
      message: `24h volume is ${shown}x pool liquidity (above ${THRESHOLDS.washTurnover}x). That churn is a common wash-trading signature.`,
    });
  }

  // 6. pool age
  if (oldestAge !== null) {
    for (const t of THRESHOLDS.youngHours) {
      if (oldestAge < t.below) {
        flags.push({
          id: "YOUNG_POOL",
          severity: t.severity,
          points: t.points,
          metric: "oldest_pool_age_hours",
          value: round(oldestAge),
          threshold: t.below,
          message: `The oldest pool is ${round(oldestAge)}h old (under ${t.below}h). No track record.`,
        });
        break;
      }
    }
  }

  // 7. on-chain authorities
  if (snap.onchain?.mintAuthority) {
    flags.push({
      id: "MINT_AUTHORITY_ACTIVE",
      severity: "HIGH",
      points: THRESHOLDS.mintAuthorityPoints,
      metric: "mint_authority_active",
      value: true,
      threshold: false,
      message: `Mint authority ${snap.onchain.mintAuthority} can still create new supply.`,
    });
  }
  if (snap.onchain?.freezeAuthority) {
    flags.push({
      id: "FREEZE_AUTHORITY_ACTIVE",
      severity: "MEDIUM",
      points: THRESHOLDS.freezeAuthorityPoints,
      metric: "freeze_authority_active",
      value: true,
      threshold: false,
      message: `Freeze authority ${snap.onchain.freezeAuthority} can freeze holder accounts.`,
    });
  }

  const score = Math.min(100, flags.reduce((s, f) => s + f.points, 0));
  const verdict = verdictFor(score);

  // Guardrail: constant-product pool with TVL L has ~L/2 per side, so trade t moves price ~ t / (L/2).
  const deepestLiq = deepest?.liquidityUsd ?? 0;
  const haircut = verdict === "HIGH_RISK" ? 0.25 : verdict === "CAUTION" ? 0.5 : 1;
  const rawMax = (THRESHOLDS.maxPriceImpactPct / 100) * (deepestLiq / 2);
  const guardrail: Guardrail = {
    maxSafeTradeUsd: round(rawMax * haircut),
    maxPriceImpactPct: THRESHOLDS.maxPriceImpactPct,
    basis: `${THRESHOLDS.maxPriceImpactPct}% impact on the deepest pool (liquidity/2 per side) x risk haircut ${haircut}`,
    deepestPoolAddress: deepest?.address ?? null,
    deepestPoolLiquidityUsd: round(deepestLiq),
    riskHaircut: haircut,
    onchainChecks: {
      mintAuthorityRenounced: snap.onchain ? snap.onchain.mintAuthority === null : null,
      freezeAuthorityRenounced: snap.onchain ? snap.onchain.freezeAuthority === null : null,
    },
  };

  const summary =
    `${snap.symbol} is ${verdict} (score ${score}/100) with ${flags.length} flag(s). ` +
    `Max safe single trade $${guardrail.maxSafeTradeUsd}.`;

  return {
    engineVersion: ENGINE_VERSION,
    mode: snap.mode,
    verdict,
    score,
    flags,
    guardrail,
    metrics: {
      total_liquidity_usd: round(totalLiq),
      total_volume_24h_usd: round(totalVol),
      fdv_usd: fdv === null ? null : round(fdv),
      fdv_to_liq_ratio: ratio === null ? null : Number.isFinite(ratio) ? round(ratio) : null,
      pool_count: pools.length,
      top_pool_share: topShare === null ? null : round(topShare, 4),
      dex_spread_pct: spread === null ? null : round(spread),
      oldest_pool_age_hours: oldestAge === null ? null : round(oldestAge),
    },
    summary,
    snapshot: snap,
  };
}

/** Canonical JSON: sorted keys, no whitespace. Two equal objects always serialize to identical bytes. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(",")}}`;
}

export interface VerifyResult {
  ok: boolean;
  reason: string;
  claimed: { verdict: string; score: number } | null;
  recomputed: { verdict: string; score: number } | null;
  engineVersion: string;
  byteIdentical: boolean;
}

/** Replay Verifier: re-run the engine on the embedded snapshot and compare with the claimed brief byte-for-byte. */
export function verifyBrief(candidate: unknown): VerifyResult {
  const parsed = RiskBriefSchema.safeParse(candidate);
  if (!parsed.success) {
    return {
      ok: false,
      reason: "Brief failed schema validation.",
      claimed: null,
      recomputed: null,
      engineVersion: ENGINE_VERSION,
      byteIdentical: false,
    };
  }
  const claimed = parsed.data;
  const recomputed = analyze(claimed.snapshot);
  const byteIdentical = canonicalJson(claimed) === canonicalJson(recomputed);
  const sameVerdict = claimed.verdict === recomputed.verdict && claimed.score === recomputed.score;
  let reason = "Recomputed brief is byte-identical to the claimed brief.";
  if (!byteIdentical) reason = sameVerdict ? "Verdict and score match but other fields differ." : "Verdict or score do not match the recomputed result.";
  if (claimed.engineVersion !== ENGINE_VERSION) reason += ` Engine version differs (claimed ${claimed.engineVersion}, local ${ENGINE_VERSION}).`;
  return {
    ok: byteIdentical,
    reason,
    claimed: { verdict: claimed.verdict, score: claimed.score },
    recomputed: { verdict: recomputed.verdict, score: recomputed.score },
    engineVersion: ENGINE_VERSION,
    byteIdentical,
  };
}

/** Quick per-holding triage for wallet scans. Reuses the same thresholds as `analyze`. */
export function triageHolding(
  mint: string,
  uiAmount: number,
  info: TokenInfo | undefined,
): Holding {
  const base = {
    mint,
    symbol: info?.symbol ?? null,
    uiAmount,
    priceUsd: info?.priceUsd ?? null,
    fdvUsd: info?.fdvUsd ?? null,
  };
  if (!info || info.priceUsd === null || info.liquidityUsd === null) {
    return {
      ...base,
      valueUsd: null,
      liquidityUsd: info?.liquidityUsd ?? null,
      fdvToLiqRatio: null,
      exitMultiple: null,
      tier: "UNPRICED",
      reasons: ["No CoinGecko price or pool liquidity for this mint. Treat as illiquid until proven otherwise."],
    };
  }
  const valueUsd = round(uiAmount * info.priceUsd);
  const liq = info.liquidityUsd;
  const ratio = info.fdvUsd !== null && liq > 0 ? info.fdvUsd / liq : null;
  const reasons: string[] = [];
  let score = 0;
  const lp = liquidityPoints(liq);
  if (lp) {
    score += lp.points;
    reasons.push(`pool_liquidity_usd ${round(liq)} < ${lp.below}`);
  }
  if (ratio !== null) {
    const fp = fdvPoints(ratio);
    if (fp) {
      score += fp.points;
      reasons.push(`fdv_to_liq_ratio ${round(ratio)} > ${fp.above}`);
    }
  }
  const safeTrade = (THRESHOLDS.maxPriceImpactPct / 100) * (liq / 2);
  const exitMultiple = safeTrade > 0 ? round(valueUsd / safeTrade) : null;
  if (exitMultiple !== null && exitMultiple > 1) {
    reasons.push(`position is ${exitMultiple}x the 1%-impact trade size`);
  }
  return {
    ...base,
    valueUsd,
    liquidityUsd: round(liq),
    fdvToLiqRatio: ratio === null ? null : round(ratio),
    exitMultiple,
    tier: verdictFor(score),
    reasons,
  };
}
