import { z } from "zod";
import fixtureRaw from "../../fixtures/solana_longtail_sample.json";
import { redactSecrets, safeErrorMessage } from "./redact";
import type {
  DiscoveredPool,
  DiscoveryResult,
  Mode,
  Pool,
  TokenInfo,
  TokenSnapshot,
} from "./types";
import { OnchainSchema, PoolSchema } from "./types";

export const CG_PRO_BASE = "https://pro-api.coingecko.com/api/v3";
const KEY_HEADER = "x-cg-pro-api-key";
const MULTI_CHUNK = 30;

export class SentinelError extends Error {
  constructor(
    public code: "NO_DATA" | "BAD_INPUT" | "UPSTREAM",
    message: string,
  ) {
    super(message);
    this.name = "SentinelError";
  }
}

export class CoinGeckoError extends Error {
  constructor(
    message: string,
    public status?: number,
  ) {
    super(message);
    this.name = "CoinGeckoError";
  }
}

export interface CgDeps {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** Overrides process.env.COINGECKO_API_KEY. Pass "" to force fixture mode. */
  apiKey?: string;
  baseUrl?: string;
  maxRetries?: number;
  now?: () => Date;
}

// ---------- fixtures ----------

const FixtureSchema = z.object({
  generatedAt: z.string(),
  tokens: z.array(
    z.object({
      mint: z.string(),
      symbol: z.string(),
      name: z.string(),
      /** Demo-only synthetic token: never exists on-chain, so it is always served from the fixture. */
      demo: z.boolean().optional(),
      onchain: OnchainSchema.nullable(),
      pools: z.array(PoolSchema),
    }),
  ),
  wallets: z.array(
    z.object({
      address: z.string(),
      demo: z.boolean().optional(),
      holdings: z.array(z.object({ mint: z.string(), uiAmount: z.number() })),
    }),
  ),
});
export const FIXTURES = FixtureSchema.parse(fixtureRaw);

export function fixtureSnapshot(mint: string): TokenSnapshot | null {
  const t = FIXTURES.tokens.find((x) => x.mint === mint);
  if (!t) return null;
  return {
    mint: t.mint,
    symbol: t.symbol,
    name: t.name,
    pools: t.pools,
    onchain: t.onchain,
    fetchedAt: FIXTURES.generatedAt,
    mode: "FIXTURE_FALLBACK",
  };
}

export function isDemoMint(mint: string): boolean {
  return FIXTURES.tokens.some((t) => t.mint === mint && t.demo === true);
}

export function fixtureWallet(address: string) {
  return FIXTURES.wallets.find((w) => w.address === address) ?? null;
}

function fixtureTokenInfo(mint: string): TokenInfo | null {
  const t = FIXTURES.tokens.find((x) => x.mint === mint);
  if (!t) return null;
  const liq = t.pools.reduce((s, p) => s + p.liquidityUsd, 0);
  const vol = t.pools.reduce((s, p) => s + p.volume24hUsd, 0);
  const deepest = t.pools.reduce((a, p) => (p.liquidityUsd > a.liquidityUsd ? p : a), t.pools[0]);
  const fdvs = t.pools.map((p) => p.fdvUsd).filter((v): v is number => v !== null);
  return {
    mint,
    symbol: t.symbol,
    name: t.name,
    priceUsd: deepest?.priceUsd ?? null,
    fdvUsd: fdvs.length ? Math.max(...fdvs) : null,
    liquidityUsd: liq,
    volume24hUsd: vol,
  };
}

// ---------- HTTP ----------

export function resolveApiKey(deps: CgDeps = {}): string | undefined {
  const k = deps.apiKey !== undefined ? deps.apiKey : process.env.COINGECKO_API_KEY;
  return k && k.trim().length > 0 ? k.trim() : undefined;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** GET with 429/5xx retry. Never includes request headers in errors. Returns null on 404. */
async function cgGet(path: string, deps: CgDeps): Promise<unknown | null> {
  const key = resolveApiKey(deps);
  if (!key) throw new CoinGeckoError("COINGECKO_API_KEY is not set");
  const f = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? defaultSleep;
  const max = deps.maxRetries ?? 3;
  const url = `${deps.baseUrl ?? CG_PRO_BASE}${path}`;
  let lastStatus: number | undefined;
  for (let attempt = 0; attempt <= max; attempt++) {
    let res: Response;
    try {
      res = await f(url, { headers: { accept: "application/json", [KEY_HEADER]: key } });
    } catch (e) {
      throw new CoinGeckoError(`CoinGecko request failed: ${safeErrorMessage(e, [key])}`);
    }
    lastStatus = res.status;
    if (res.status === 404) return null;
    if (res.status === 429 || res.status >= 500) {
      if (attempt === max) break;
      const ra = Number(res.headers.get("retry-after"));
      await sleep(Number.isFinite(ra) && ra > 0 ? Math.min(ra, 30) * 1000 : 500 * 2 ** attempt);
      continue;
    }
    if (!res.ok) throw new CoinGeckoError(`CoinGecko ${path.split("?")[0]} returned HTTP ${res.status}`, res.status);
    try {
      return await res.json();
    } catch (e) {
      throw new CoinGeckoError(`CoinGecko returned invalid JSON: ${safeErrorMessage(e, [key])}`, res.status);
    }
  }
  throw new CoinGeckoError(`CoinGecko ${path.split("?")[0]} still failing after ${max} retries (HTTP ${lastStatus})`, lastStatus);
}

// ---------- payload schemas (JSON:API) ----------

const NumLike = z
  .union([z.string(), z.number()])
  .nullish()
  .transform((v) => {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  });

const Rel = z.object({ data: z.object({ id: z.string() }).nullish() }).nullish();

const PoolResource = z.object({
  attributes: z.object({
    address: z.string(),
    name: z.string().nullish(),
    pool_created_at: z.string().nullish(),
    reserve_in_usd: NumLike,
    base_token_price_usd: NumLike,
    quote_token_price_usd: NumLike,
    fdv_usd: NumLike,
    volume_usd: z.object({ h24: NumLike }).partial().nullish(),
  }),
  relationships: z.object({ dex: Rel, base_token: Rel, quote_token: Rel }).partial().nullish(),
});

const IncludedToken = z.object({
  id: z.string(),
  attributes: z.object({ address: z.string().optional(), symbol: z.string().nullish(), name: z.string().nullish() }),
});

const PoolsPayload = z.object({
  data: z.array(PoolResource),
  included: z.array(IncludedToken).nullish(),
});

const TokenResource = z.object({
  attributes: z.object({
    address: z.string(),
    name: z.string().nullish(),
    symbol: z.string().nullish(),
    price_usd: NumLike,
    fdv_usd: NumLike,
    total_reserve_in_usd: NumLike,
    volume_usd: z.object({ h24: NumLike }).partial().nullish(),
  }),
});
const TokensPayload = z.object({ data: z.array(TokenResource) });

type ParsedPool = z.infer<typeof PoolResource>;

function tokenAddressFromId(id: string | undefined): string | null {
  if (!id) return null;
  return id.startsWith("solana_") ? id.slice("solana_".length) : id;
}

function mapPool(r: ParsedPool, focusMint: string | null): { pool: Pool; baseMint: string | null; quoteMint: string | null } {
  const a = r.attributes;
  const baseMint = tokenAddressFromId(r.relationships?.base_token?.data?.id);
  const quoteMint = tokenAddressFromId(r.relationships?.quote_token?.data?.id);
  const focusIsQuote = focusMint !== null && quoteMint === focusMint && baseMint !== focusMint;
  return {
    baseMint,
    quoteMint,
    pool: {
      address: a.address,
      dex: r.relationships?.dex?.data?.id ?? "unknown",
      name: a.name ?? a.address,
      liquidityUsd: Math.max(0, a.reserve_in_usd ?? 0),
      volume24hUsd: Math.max(0, a.volume_usd?.h24 ?? 0),
      fdvUsd: a.fdv_usd === null ? null : Math.max(0, a.fdv_usd),
      priceUsd:
        (focusIsQuote ? a.quote_token_price_usd : a.base_token_price_usd) === null
          ? null
          : Math.max(0, (focusIsQuote ? a.quote_token_price_usd : a.base_token_price_usd) as number),
      createdAt: a.pool_created_at ?? null,
    },
  };
}

// ---------- public API ----------

function now(deps: CgDeps): string {
  return (deps.now ? deps.now() : new Date()).toISOString();
}

/** Live pools for one mint, or the fixture snapshot. `onchain` is filled by the caller in live mode. */
export async function getTokenSnapshot(mint: string, deps: CgDeps = {}): Promise<TokenSnapshot> {
  if (isDemoMint(mint) || !resolveApiKey(deps)) return requireFixture(mint);
  try {
    const raw = await cgGet(
      `/onchain/networks/solana/tokens/${encodeURIComponent(mint)}/pools?include=base_token,quote_token&page=1`,
      deps,
    );
    if (raw === null) throw new SentinelError("NO_DATA", `CoinGecko has no pools for mint ${mint}.`);
    const parsed = PoolsPayload.parse(raw);
    const mapped = parsed.data.map((r) => mapPool(r, mint));
    const tok = parsed.included?.find((i) => tokenAddressFromId(i.id) === mint || i.attributes.address === mint);
    const first = mapped[0];
    const symbol = tok?.attributes.symbol ?? guessSymbol(first?.pool.name, first?.baseMint === mint) ?? `${mint.slice(0, 4)}…`;
    return {
      mint,
      symbol,
      name: tok?.attributes.name ?? symbol,
      pools: mapped.map((m) => m.pool),
      onchain: null,
      fetchedAt: now(deps),
      mode: "LIVE",
    };
  } catch (e) {
    if (e instanceof SentinelError) throw e;
    return requireFixture(mint, e);
  }
}

function requireFixture(mint: string, cause?: unknown): TokenSnapshot {
  const fx = fixtureSnapshot(mint);
  if (fx) return fx;
  const why = cause ? ` Live lookup failed: ${safeErrorMessage(cause)}.` : " COINGECKO_API_KEY is not set.";
  throw new SentinelError(
    "NO_DATA",
    `No data for mint ${mint}.${why} Fixture mode only knows: ${FIXTURES.tokens.map((t) => t.symbol).join(", ")}.`,
  );
}

function guessSymbol(poolName: string | undefined, focusIsBase: boolean): string | null {
  if (!poolName) return null;
  const parts = poolName.split(" / ");
  if (parts.length < 2) return null;
  const pick = focusIsBase ? parts[0] : parts[1].replace(/\s+\d.*%$/, "");
  return pick.trim() || null;
}

/** Batch token enrichment: /onchain/networks/solana/tokens/multi/{addresses}, 30 per call. */
export async function getTokensMulti(
  mints: string[],
  deps: CgDeps = {},
): Promise<{ mode: Mode; tokens: TokenInfo[] }> {
  const unique = [...new Set(mints)];
  const fromFixture = () => ({
    mode: "FIXTURE_FALLBACK" as Mode,
    tokens: unique.map(fixtureTokenInfo).filter((t): t is TokenInfo => t !== null),
  });
  if (!resolveApiKey(deps) || unique.length === 0) return fromFixture();
  try {
    const tokens: TokenInfo[] = [];
    for (let i = 0; i < unique.length; i += MULTI_CHUNK) {
      const chunk = unique.slice(i, i + MULTI_CHUNK);
      const raw = await cgGet(`/onchain/networks/solana/tokens/multi/${chunk.map(encodeURIComponent).join(",")}`, deps);
      if (raw === null) continue;
      for (const r of TokensPayload.parse(raw).data) {
        const a = r.attributes;
        tokens.push({
          mint: a.address,
          symbol: a.symbol ?? null,
          name: a.name ?? null,
          priceUsd: a.price_usd,
          fdvUsd: a.fdv_usd,
          liquidityUsd: a.total_reserve_in_usd,
          volume24hUsd: a.volume_usd?.h24 ?? null,
        });
      }
    }
    return { mode: "LIVE", tokens };
  } catch {
    return fromFixture();
  }
}

export interface DiscoverFilters {
  minLiquidityUsd?: number;
  maxLiquidityUsd?: number;
  minVolume24hUsd?: number;
  limit?: number;
}

function toDiscovered(pool: Pool, baseMint: string | null): DiscoveredPool {
  const ratio = pool.fdvUsd !== null && pool.liquidityUsd > 0 ? Math.round((pool.fdvUsd / pool.liquidityUsd) * 100) / 100 : null;
  return { ...pool, baseMint, fdvToLiqRatio: ratio };
}

function applyFilters(pools: DiscoveredPool[], f: DiscoverFilters): DiscoveredPool[] {
  return pools
    .filter(
      (p) =>
        (f.minLiquidityUsd === undefined || p.liquidityUsd >= f.minLiquidityUsd) &&
        (f.maxLiquidityUsd === undefined || p.liquidityUsd <= f.maxLiquidityUsd) &&
        (f.minVolume24hUsd === undefined || p.volume24hUsd >= f.minVolume24hUsd),
    )
    .sort((a, b) => b.volume24hUsd - a.volume24hUsd)
    .slice(0, f.limit ?? 10);
}

/**
 * Long-tail discovery. Tries /onchain/pools/megafilter?networks=solana, then new_pools, then fixtures.
 * Filters are applied client-side so the result does not depend on upstream query-parameter names.
 */
export async function discoverPools(filters: DiscoverFilters = {}, deps: CgDeps = {}): Promise<DiscoveryResult> {
  const fromFixture = (): DiscoveryResult => ({
    mode: "FIXTURE_FALLBACK",
    pools: applyFilters(
      FIXTURES.tokens.flatMap((t) => t.pools.map((p) => toDiscovered(p, t.mint))),
      filters,
    ),
  });
  if (!resolveApiKey(deps)) return fromFixture();
  for (const path of ["/onchain/pools/megafilter?page=1&networks=solana", "/onchain/networks/solana/new_pools?page=1"]) {
    try {
      const raw = await cgGet(path, deps);
      if (raw === null) continue;
      const parsed = PoolsPayload.parse(raw);
      const pools = parsed.data.map((r) => {
        const m = mapPool(r, null);
        return toDiscovered(m.pool, m.baseMint);
      });
      return { mode: "LIVE", pools: applyFilters(pools, filters) };
    } catch {
      // try the next source
    }
  }
  return fromFixture();
}

export { redactSecrets };
