# Submission: Solana Long-Tail Sentinel (AI Agents track)

Repo: https://github.com/theRayDev/solana-longtail-sentinel
Demo video: demo/dashboard-demo.mp4 (dashboard). Upload this plus a short `pnpm mcp` segment to YouTube/Loom and paste that link.

## Short description
Deterministic, replay-verifiable risk checks for Solana long-tail tokens, as a dashboard and an MCP server, built on CoinGecko on-chain DEX data.

## What it does
Paste a mint or wallet. The engine pulls every pool for the token from CoinGecko, reads mint and freeze authority from Solana RPC, and scores risk 0 to 100 from nine cited flags (liquidity depth, FDV vs liquidity, pool concentration, DEX price divergence, thin or wash volume, pool age, active authorities). Each flag shows the exact metric and threshold. A pre-trade guardrail gives the largest trade that moves the deepest pool by 1%.

## Why it is different
Replay Verifier: every brief embeds the exact snapshot it was computed from. `verify_risk_brief` (MCP) and the "Determinism verified" badge (UI) recompute the brief offline and compare it byte for byte, so an agent or judge can check a verdict without trusting the sentinel, CoinGecko or an API key. Tampering with score, verdict, flags or snapshot fails.

## Two front doors, one engine
- Next.js dashboard: token analysis, wallet triage, long-tail pool discovery, JSON export.
- MCP server (stdio): analyze_solana_token, scan_solana_wallet, discover_longtail_pools, verify_risk_brief.

## CoinGecko endpoints
tokens/{mint}/pools, tokens/multi, pools/megafilter (networks=solana), new_pools. Retry with backoff on 429/5xx, zod validation, labelled FIXTURE_FALLBACK demo mode when no key or on failure.

## Safety
Read-only. No private keys, no transactions. API key read only from the environment and redacted from all errors. 35 tests including property tests (determinism, bounds, monotonic risk).

## Honest limits
Wallet enrichment (tokens/multi) is tested with mocks only. Demo token and demo wallet are synthetic fixtures, labelled as such. Risk scores are heuristics, not financial advice.
