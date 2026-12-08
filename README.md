# Solana Long-Tail Sentinel

Deterministic, replay-verifiable risk checks for Solana long-tail tokens. One engine, two front doors: a Next.js dashboard and an MCP server for AI agents. Built for the Long Tail hackathon (AI Agents track) on CoinGecko's on-chain DEX data.

Read-only. It never asks for a private key and never sends a transaction.

## Setup (3 commands)

```
pnpm install
pnpm dev        # dashboard at http://localhost:3000
pnpm mcp        # MCP server on stdio
```

It works with no key. Without `COINGECKO_API_KEY` every result is built from illustrative fixtures and labelled `MODE: FIXTURE_FALLBACK`. To go live, set the key in your shell (see `.env.example`; do not commit real values):

```
export COINGECKO_API_KEY=...      # PowerShell: $env:COINGECKO_API_KEY="..."
export SOLANA_RPC_URL=...         # optional, defaults to public mainnet-beta
```

Checks: `pnpm typecheck`, `pnpm test`, `pnpm build`.

## Screenshots

Captured with no API key, so these are labelled `MODE: FIXTURE_FALLBACK`. With a key the BONK analysis and discovery run `MODE: LIVE`.

![Token analysis](docs/screenshots/1-token-analysis.png)
![Low-liquidity trap](docs/screenshots/2-trap-fixture.png)
![Wallet triage](docs/screenshots/3-wallet-triage.png)
![Pool discovery](docs/screenshots/4-discovery.png)

## How CoinGecko API is used

CoinGecko on-chain DEX data drives every verdict. Each risk flag cites the exact CoinGecko metric behind it.

- `GET /onchain/networks/solana/tokens/{mint}/pools`: all pools for a token (liquidity, 24h volume, price, FDV, pool age). Feeds token analysis.
- `GET /onchain/networks/solana/tokens/multi/{addresses}`: token-level price, liquidity and FDV in batches of 30. Feeds wallet triage.
- `GET /onchain/pools/megafilter?networks=solana`, then `/onchain/networks/solana/new_pools`: discovery of long-tail pools.

Data shown in the app is attributed to CoinGecko API in the page footer. The key is read only from `process.env.COINGECKO_API_KEY`.

## How Solana is used

- Read-only Solana RPC (`@solana/web3.js`): `getParsedAccountInfo` for mint supply, decimals, mint authority and freeze authority, which feed the MINT_AUTHORITY_ACTIVE and FREEZE_AUTHORITY_ACTIVE flags.
- `getParsedTokenAccountsByOwner` (Token and Token-2022 programs) to read a wallet's SPL holdings for triage.
- The agent never asks for a private key and never sends a transaction. It is a pre-trade check an agent runs before it signs a swap.

## Built during the hackathon

The whole repository is new work for the Long Tail hackathon. The first commit is dated 2026-12-08, inside the 1 to 15 December build window.

## Architecture

```
            +------------------+        +--------------------+
 browser -> | Next.js /api/*   |        | MCP server (stdio) | <- Claude / Cursor / any MCP client
            +---------+--------+        +----------+---------+
                      \                           /
                       v                         v
                    src/lib/service.ts  (orchestration)
                     |         |            |
         coingecko.ts      solana.ts     risk-engine.ts   <- pure: no I/O, no clock, no randomness
         (REST + retry     (read-only    (flags, score,
          + fixtures)       RPC)          guardrail, replay verify)
```

Every `RiskBrief` embeds the exact `TokenSnapshot` (pools, on-chain mint metadata, fetch time, mode) the engine consumed.

## Replay Verifier

`verify_risk_brief` (MCP) and the "Determinism verified" badge (UI, `/api/verify`) re-run `risk-engine.ts` offline on the embedded snapshot and compare the result to the claimed brief byte for byte (canonical JSON: sorted keys, no whitespace). A forged score, verdict, flag or snapshot fails. No network and no API key are needed, so a judge or another agent can check a verdict without trusting the sentinel or CoinGecko.

## Risk checks

All thresholds are constants at the top of `src/lib/risk-engine.ts`. Score is 0 to 100, higher is riskier. Under 25 is `LOW_RISK`, 25 to 49 is `CAUTION`, 50 and up is `HIGH_RISK`.

| Flag | Metric cited | Trigger |
| --- | --- | --- |
| LIQUIDITY_DEPTH_TRAP | `pool_liquidity_usd` | total under $250k (tiers at $50k, $10k) |
| FDV_LIQUIDITY_IMBALANCE | `fdv_to_liq_ratio` | over 50x (tiers at 200x, 1000x) |
| SINGLE_POOL_CONCENTRATION | `top_pool_share` | one pool holds over 70% (tier at 90%) |
| DEX_PRICE_DIVERGENCE | `dex_spread_pct` | over 2% across pools (tiers at 5%, 20%) |
| THIN_VOLUME | `volume_24h_usd` | under $1,000 |
| WASH_VOLUME_PATTERN | `volume_to_liq_turnover` | 24h volume over 30x liquidity |
| YOUNG_POOL | `oldest_pool_age_hours` | under 168h (tier at 24h) |
| MINT_AUTHORITY_ACTIVE | `mint_authority_active` | authority not renounced |
| FREEZE_AUTHORITY_ACTIVE | `freeze_authority_active` | authority not renounced |

Guardrail: `maxSafeTradeUsd` is the trade that moves the deepest pool by 1% (constant-product, liquidity/2 per side), times a haircut (1.0 low risk, 0.5 caution, 0.25 high risk).

Tested properties (fast-check): determinism, score bounds, lower liquidity never safer, higher FDV never safer, active authorities never safer.

## CoinGecko endpoints used

Base `https://pro-api.coingecko.com/api/v3`, header `x-cg-pro-api-key`, key read only from `process.env.COINGECKO_API_KEY`.

- `GET /onchain/networks/solana/tokens/{mint}/pools` for token analysis.
- `GET /onchain/networks/solana/tokens/multi/{addresses}` for wallet enrichment (batches of 30).
- `GET /onchain/pools/megafilter?page=1&networks=solana`, then `/onchain/networks/solana/new_pools` as secondary, for discovery. Filters are applied client side.

Retries on 429 and 5xx with backoff (honours `Retry-After`). Any persistent failure or invalid payload (checked with zod) falls back to fixtures and the result says so. Errors are redacted so the key never appears in messages or responses.

Verified live (Dec 2026): token pools for BONK and JUP, megafilter discovery (10 pools), and public Solana RPC mint authorities. Wallet enrichment via `tokens/multi` is covered by mocked tests only; synthetic demo tokens and the demo wallet are always served from fixtures and labelled `FIXTURE_FALLBACK`.

## Solana integration

`src/lib/solana.ts` uses `@solana/web3.js` read-only: `getParsedAccountInfo` for mint supply, decimals, mint and freeze authority, and `getParsedTokenAccountsByOwner` (Token and Token-2022 programs) for wallet balances.

## MCP usage

Add to your MCP client config:

```json
{
  "mcpServers": {
    "solana-longtail-sentinel": {
      "command": "pnpm",
      "args": ["--silent", "--dir", "/path/to/solana-longtail-sentinel", "mcp"]
    }
  }
}
```

Tools: `analyze_solana_token`, `scan_solana_wallet`, `discover_longtail_pools`, `verify_risk_brief`.

## Demo script (2 to 3 minutes)

1. Open the dashboard. Click the Low-liquidity trap preset. Show `HIGH RISK 100/100`, the evidence list citing exact metrics, and the $5.25 max safe trade. Point at `MODE: FIXTURE_FALLBACK` (or `LIVE` with a key).
2. Show the green "Determinism verified" badge and the snapshot hash. Export the JSON.
3. Click BONK for a `LOW RISK` contrast.
4. Click Demo wallet. Show the TRAP holding with an exit multiple far above 1 and the UNPRICED dust mint.
5. Click Discover long-tail pools.
6. In Claude or Cursor with the MCP server wired in: ask "Is TrapMintLowLiqDemo1111111111111111111111111 safe to buy?", let it call `analyze_solana_token`, then have it call `verify_risk_brief` on the result. Edit the score by hand and show verification fail.

No MCP client handy? `pnpm demo:mcp` drives the stdio server for you: lists the tools, analyzes the trap token, verifies the brief, then forges the score and shows verification fail. `pnpm demo` records the dashboard walkthrough to `demo/*.webm` (run `pnpm dev` in another terminal).

## Layout

```
src/lib/{types,redact,risk-engine,coingecko,solana,service}.ts
src/mcp/server.ts
src/app/{layout,page}.tsx, src/app/api/{analyze,verify}/route.ts
fixtures/solana_longtail_sample.json
tests/*.test.ts
```

Fixtures are illustrative, not market data.
