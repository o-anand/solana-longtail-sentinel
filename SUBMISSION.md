# Superteam Earn submission sheet

Listing: https://superteam.fun/earn/listing/long-tail-ai-agents-with-coingecko-data
Track: Long Tail: AI Agents with Coingecko Data (one project, one track)
Deadline: 15 Dec 2026, 23:59 UTC

## Fill these in before submitting (only things I could not do for you)
- [ ] Demo video link (up to 3 minutes, YouTube / Loom / X, public): `PASTE_VIDEO_LINK`
- [ ] Public GitHub repo URL after you push: https://github.com/theRayDev/solana-longtail-sentinel
- [ ] Log in to Superteam Earn and confirm your profile and wallet details

## What the listing asks for, and where each item is
| Requirement | Status | Where |
| --- | --- | --- |
| Link to live app or demo (no UI: link the repo) | Use the repo link | GitHub repo |
| Public GitHub repo | After you push | `gh repo create theRayDev/solana-longtail-sentinel --public --source . --push` |
| Demo video up to 3 min | Recorded 34s dashboard walkthrough; add MCP segment | `demo/sentinel-dashboard-demo.webm`, `pnpm demo:mcp` |
| README: setup steps and `.env.example` | Done | README.md, .env.example |
| README: "How Coingecko API is used" | Done | README.md |
| README: "How Solana is used" | Done | README.md |
| README: 2 to 4 screenshots | Done (4, keyless, labelled FIXTURE_FALLBACK) | docs/screenshots/ |
| Coingecko attribution where data is shown | Footer link added | src/app/page.tsx, README.md |
| Built during the hackathon | Done, stated in README | first commit 2026-12-08 |
| No leaked API keys | Checked, none in repo | `git grep` clean except fake test keys |

## Title
Solana Long-Tail Sentinel

## Short description (one line)
Deterministic, replay-verifiable risk checks for Solana long-tail tokens, as a dashboard and an MCP server, built on Coingecko on-chain DEX data.

## Long description
Paste a mint or wallet. The engine pulls every pool for the token from Coingecko and reads mint and freeze authority from Solana RPC. It scores risk 0 to 100 from nine cited flags: liquidity depth, FDV vs liquidity, pool concentration, DEX price divergence, thin or wash volume, pool age, and active authorities. Each flag shows the exact metric and threshold. A pre-trade guardrail gives the largest trade that moves the deepest pool by 1%.

The Replay Verifier is the differentiator. Every brief embeds the exact snapshot it was computed from. `verify_risk_brief` (MCP) and the "Determinism verified" badge (UI) recompute the brief offline and compare it byte for byte, so an agent or judge can check a verdict without trusting the sentinel, Coingecko or an API key. Tampering with score, verdict, flags or snapshot fails.

Two front doors, one engine: a Next.js dashboard (token analysis, wallet triage, long-tail pool discovery, JSON export) and a stdio MCP server with analyze_solana_token, scan_solana_wallet, discover_longtail_pools and verify_risk_brief.

## How Coingecko API is used
tokens/{mint}/pools for token analysis, tokens/multi for wallet triage, pools/megafilter (networks=solana) then new_pools for discovery. Retry with backoff on 429 and 5xx, zod validation of every payload, labelled FIXTURE_FALLBACK demo mode when there is no key or a call fails.

## How Solana is used
Read-only RPC: mint authority, freeze authority, supply and decimals via getParsedAccountInfo, and wallet SPL holdings (Token and Token-2022) via getParsedTokenAccountsByOwner. No private keys, no transactions.

## Honest limits
Wallet enrichment (tokens/multi) is tested with mocks only. The demo token and demo wallet are synthetic fixtures, labelled as such. Risk scores are heuristics, not financial advice.

## Video script (about 2.5 minutes)
1. 0:00 Say what it is: a pre-trade risk check for agents on long-tail Solana tokens, powered by Coingecko on-chain data.
2. 0:15 Dashboard: BONK analysis, MODE LIVE, evidence cites exact metrics, guardrail max safe trade.
3. 0:45 Click the green "Determinism verified" badge and read the snapshot hash. Say anyone can replay it offline.
4. 1:00 Low-liquidity trap preset: HIGH RISK 100/100, $5.25 max safe trade. Say out loud this one is a fixture by design.
5. 1:20 Demo wallet: triage table, exit multiple, the UNPRICED dust mint. Say the wallet is a fixture.
6. 1:40 Discover long-tail pools (live).
7. 1:55 Terminal: run `pnpm demo:mcp`. Say an agent calls analyze, then verify, and a forged score fails verification.
8. 2:30 Close: read-only, no keys, deterministic.

## Before you press submit
- Run `Remove-Item Env:COINGECKO_API_KEY` after recording, and never show the terminal where the key is set.
- Optional: retake live screenshots. With your key set, run `pnpm dev`, then `node scripts/screenshots.mjs`, then commit docs/screenshots.
- The Coingecko Analyst API key claim form closed on 12 Dec 23:59 UTC. If you did not claim, keep your current key.
