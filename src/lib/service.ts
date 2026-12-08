import { createHash } from "node:crypto";
import {
  type CgDeps,
  type DiscoverFilters,
  SentinelError,
  discoverPools,
  fixtureWallet,
  getTokenSnapshot,
  getTokensMulti,
  resolveApiKey,
} from "./coingecko";
import { ENGINE_VERSION, analyze, canonicalJson, triageHolding, verifyBrief } from "./risk-engine";
import { type SolanaDeps, getMintInfo, getWalletTokenBalances } from "./solana";
import type { DiscoveryResult, Mode, RiskBrief, WalletReport } from "./types";
import { ADDRESS_RE } from "./types";

/** Orchestration shared by the MCP server and the Next.js API routes. */
export interface Deps {
  cg?: CgDeps;
  solana?: SolanaDeps;
}

function assertAddress(addr: string, what: string): void {
  if (!ADDRESS_RE.test(addr)) throw new SentinelError("BAD_INPUT", `${what} is not a valid base58 Solana address.`);
}

export async function analyzeToken(mint: string, deps: Deps = {}): Promise<RiskBrief> {
  assertAddress(mint, "mint");
  const snapshot = await getTokenSnapshot(mint, deps.cg);
  if (snapshot.mode === "LIVE") {
    // Live mode: authorities come from RPC. Fixture mode already embeds fixture authorities (fully offline).
    snapshot.onchain = await getMintInfo(mint, deps.solana);
  }
  return analyze(snapshot);
}

export async function scanWallet(address: string, deps: Deps = {}): Promise<WalletReport> {
  assertAddress(address, "wallet");
  const fx = fixtureWallet(address);
  const demo = fx?.demo === true;
  let holdingsSource: "RPC" | "FIXTURE" = "RPC";
  let balances: Array<{ mint: string; uiAmount: number }>;
  if (fx && (demo || !resolveApiKey(deps.cg))) {
    // Synthetic demo wallet: holdings and pricing both come from the fixture, even when a key is set.
    holdingsSource = "FIXTURE";
    balances = fx.holdings;
  } else {
    try {
      balances = await getWalletTokenBalances(address, deps.solana);
    } catch (e) {
      throw new SentinelError("UPSTREAM", `Solana RPC holdings lookup failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  const { mode, tokens } = await getTokensMulti(
    balances.map((b) => b.mint),
    demo ? { ...deps.cg, apiKey: "" } : deps.cg,
  );
  const info = new Map(tokens.map((t) => [t.mint, t]));
  const holdings = balances.map((b) => triageHolding(b.mint, b.uiAmount, info.get(b.mint)));
  holdings.sort((a, b) => (b.valueUsd ?? -1) - (a.valueUsd ?? -1));
  const total = holdings.reduce((s, h) => s + (h.valueUsd ?? 0), 0);
  return {
    engineVersion: ENGINE_VERSION,
    mode,
    holdingsSource,
    wallet: address,
    totalPricedValueUsd: Math.round(total * 100) / 100,
    holdings,
    note: "Triage uses CoinGecko token-level liquidity and FDV. Run analyze_solana_token on any CAUTION, HIGH_RISK or UNPRICED mint for the full brief.",
  };
}

export async function discover(filters: DiscoverFilters = {}, deps: Deps = {}): Promise<DiscoveryResult> {
  return discoverPools(filters, deps.cg);
}

export function verify(candidate: unknown) {
  const result = verifyBrief(candidate);
  const snap =
    candidate && typeof candidate === "object" && "snapshot" in candidate
      ? canonicalJson((candidate as { snapshot: unknown }).snapshot)
      : "";
  return {
    ...result,
    snapshotSha256: snap ? createHash("sha256").update(snap).digest("hex") : null,
  };
}

export type { Mode };
