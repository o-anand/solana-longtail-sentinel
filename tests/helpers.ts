import fc from "fast-check";
import type { Pool, TokenSnapshot } from "../src/lib/types";

export const FETCHED_AT = "2026-12-08T00:00:00.000Z";
export const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

export const poolArb: fc.Arbitrary<Pool> = fc.record({
  address: fc.stringMatching(/^[A-Za-z0-9]{8,20}$/),
  dex: fc.constantFrom("raydium", "orca", "meteora"),
  name: fc.constant("TEST / SOL"),
  liquidityUsd: fc.double({ min: 0, max: 5e7, noNaN: true }),
  volume24hUsd: fc.double({ min: 0, max: 1e9, noNaN: true }),
  fdvUsd: fc.option(fc.double({ min: 0, max: 1e11, noNaN: true }), { nil: null }),
  priceUsd: fc.option(fc.double({ min: 1e-9, max: 1e4, noNaN: true }), { nil: null }),
  createdAt: fc.option(
    fc.integer({ min: 1_600_000_000_000, max: Date.parse(FETCHED_AT) }).map((t) => new Date(t).toISOString()),
    { nil: null },
  ),
});

export const onchainArb = fc.option(
  fc.record({
    mintAuthority: fc.option(fc.constant("AuthKey1111111111111111111111111111111111"), { nil: null }),
    freezeAuthority: fc.option(fc.constant("FreezeKey11111111111111111111111111111111"), { nil: null }),
    supply: fc.constant("1000000"),
    decimals: fc.integer({ min: 0, max: 9 }),
  }),
  { nil: null },
);

export const snapshotArb: fc.Arbitrary<TokenSnapshot> = fc.record({
  mint: fc.constant(MINT),
  symbol: fc.constant("TST"),
  name: fc.constant("Test"),
  pools: fc.array(poolArb, { minLength: 0, maxLength: 5 }),
  onchain: onchainArb,
  fetchedAt: fc.constant(FETCHED_AT),
  mode: fc.constantFrom("LIVE" as const, "FIXTURE_FALLBACK" as const),
});

/** JSON:API pool payload shaped like CoinGecko's on-chain endpoints. */
export function poolsPayload(mint: string) {
  return {
    data: [
      {
        id: "solana_PoolA",
        type: "pool",
        attributes: {
          address: "PoolA",
          name: "TST / SOL 0.25%",
          pool_created_at: "2026-11-01T00:00:00Z",
          reserve_in_usd: "120000.5",
          base_token_price_usd: "0.5",
          quote_token_price_usd: "150",
          fdv_usd: "5000000",
          volume_usd: { h24: "30000" },
        },
        relationships: {
          dex: { data: { id: "raydium" } },
          base_token: { data: { id: `solana_${mint}` } },
          quote_token: { data: { id: "solana_So11111111111111111111111111111111111111112" } },
        },
      },
    ],
    included: [{ id: `solana_${mint}`, type: "token", attributes: { address: mint, symbol: "TST", name: "Test Token" } }],
  };
}

export const jsonResponse = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
