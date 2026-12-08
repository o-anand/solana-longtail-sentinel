import { z } from "zod";

/** Solana base58 address (mint or wallet). Length 32..44, no 0 O I l. */
export const ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export const AddressSchema = z.string().regex(ADDRESS_RE, "not a valid base58 Solana address");

export const ModeSchema = z.enum(["LIVE", "FIXTURE_FALLBACK"]);
export type Mode = z.infer<typeof ModeSchema>;

export const PoolSchema = z.object({
  address: z.string(),
  dex: z.string(),
  name: z.string(),
  liquidityUsd: z.number().nonnegative(),
  volume24hUsd: z.number().nonnegative(),
  fdvUsd: z.number().nonnegative().nullable(),
  priceUsd: z.number().nonnegative().nullable(),
  createdAt: z.string().nullable(),
});
export type Pool = z.infer<typeof PoolSchema>;

export const OnchainSchema = z.object({
  mintAuthority: z.string().nullable(),
  freezeAuthority: z.string().nullable(),
  supply: z.string(),
  decimals: z.number().int().nonnegative(),
});
export type Onchain = z.infer<typeof OnchainSchema>;

/** Everything the risk engine reads. Embedded in every RiskBrief so verdicts are replayable offline. */
export const TokenSnapshotSchema = z.object({
  mint: AddressSchema,
  symbol: z.string(),
  name: z.string(),
  pools: z.array(PoolSchema),
  onchain: OnchainSchema.nullable(),
  /** ISO timestamp used as "now" for pool-age math. The engine never reads the clock. */
  fetchedAt: z.string(),
  mode: ModeSchema,
});
export type TokenSnapshot = z.infer<typeof TokenSnapshotSchema>;

export const SeveritySchema = z.enum(["LOW", "MEDIUM", "HIGH"]);
export const RiskFlagSchema = z.object({
  id: z.enum([
    "LIQUIDITY_DEPTH_TRAP",
    "FDV_LIQUIDITY_IMBALANCE",
    "SINGLE_POOL_CONCENTRATION",
    "DEX_PRICE_DIVERGENCE",
    "THIN_VOLUME",
    "WASH_VOLUME_PATTERN",
    "YOUNG_POOL",
    "MINT_AUTHORITY_ACTIVE",
    "FREEZE_AUTHORITY_ACTIVE",
  ]),
  severity: SeveritySchema,
  points: z.number(),
  /** Exact metric name, e.g. pool_liquidity_usd, fdv_to_liq_ratio, dex_spread_pct. */
  metric: z.string(),
  value: z.union([z.number(), z.string(), z.boolean()]),
  threshold: z.union([z.number(), z.string(), z.boolean()]),
  message: z.string(),
});
export type RiskFlag = z.infer<typeof RiskFlagSchema>;

export const VerdictSchema = z.enum(["LOW_RISK", "CAUTION", "HIGH_RISK"]);
export type Verdict = z.infer<typeof VerdictSchema>;

export const GuardrailSchema = z.object({
  maxSafeTradeUsd: z.number().nonnegative(),
  maxPriceImpactPct: z.number(),
  basis: z.string(),
  deepestPoolAddress: z.string().nullable(),
  deepestPoolLiquidityUsd: z.number().nonnegative(),
  riskHaircut: z.number(),
  onchainChecks: z.object({
    mintAuthorityRenounced: z.boolean().nullable(),
    freezeAuthorityRenounced: z.boolean().nullable(),
  }),
});
export type Guardrail = z.infer<typeof GuardrailSchema>;

export const RiskBriefSchema = z.object({
  engineVersion: z.string(),
  mode: ModeSchema,
  verdict: VerdictSchema,
  /** 0 (clean) .. 100 (worst). Higher is riskier. */
  score: z.number().min(0).max(100),
  flags: z.array(RiskFlagSchema),
  guardrail: GuardrailSchema,
  metrics: z.object({
    total_liquidity_usd: z.number(),
    total_volume_24h_usd: z.number(),
    fdv_usd: z.number().nullable(),
    fdv_to_liq_ratio: z.number().nullable(),
    pool_count: z.number(),
    top_pool_share: z.number().nullable(),
    dex_spread_pct: z.number().nullable(),
    oldest_pool_age_hours: z.number().nullable(),
  }),
  summary: z.string(),
  /** Replay Verifier input: the exact snapshot the engine consumed. */
  snapshot: TokenSnapshotSchema,
});
export type RiskBrief = z.infer<typeof RiskBriefSchema>;

export const HoldingSchema = z.object({
  mint: z.string(),
  symbol: z.string().nullable(),
  uiAmount: z.number(),
  priceUsd: z.number().nullable(),
  valueUsd: z.number().nullable(),
  liquidityUsd: z.number().nullable(),
  fdvUsd: z.number().nullable(),
  fdvToLiqRatio: z.number().nullable(),
  /** How many times the position exceeds the 1%-impact trade size. >1 means you cannot exit cleanly. */
  exitMultiple: z.number().nullable(),
  tier: z.enum(["UNPRICED", "LOW_RISK", "CAUTION", "HIGH_RISK"]),
  reasons: z.array(z.string()),
});
export type Holding = z.infer<typeof HoldingSchema>;

export const WalletReportSchema = z.object({
  engineVersion: z.string(),
  mode: ModeSchema,
  holdingsSource: z.enum(["RPC", "FIXTURE"]),
  wallet: z.string(),
  totalPricedValueUsd: z.number(),
  holdings: z.array(HoldingSchema),
  note: z.string(),
});
export type WalletReport = z.infer<typeof WalletReportSchema>;

export const DiscoveredPoolSchema = PoolSchema.extend({
  baseMint: z.string().nullable(),
  fdvToLiqRatio: z.number().nullable(),
});
export type DiscoveredPool = z.infer<typeof DiscoveredPoolSchema>;

export const DiscoveryResultSchema = z.object({
  mode: ModeSchema,
  pools: z.array(DiscoveredPoolSchema),
});
export type DiscoveryResult = z.infer<typeof DiscoveryResultSchema>;

/** Compact per-mint view returned by CoinGecko's tokens/multi endpoint. */
export const TokenInfoSchema = z.object({
  mint: z.string(),
  symbol: z.string().nullable(),
  name: z.string().nullable(),
  priceUsd: z.number().nullable(),
  fdvUsd: z.number().nullable(),
  liquidityUsd: z.number().nullable(),
  volume24hUsd: z.number().nullable(),
});
export type TokenInfo = z.infer<typeof TokenInfoSchema>;
