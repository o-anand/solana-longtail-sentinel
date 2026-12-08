import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { analyzeToken, discover, scanWallet, verify } from "../lib/service";
import { safeErrorMessage } from "../lib/redact";
import { AddressSchema, RiskBriefSchema } from "../lib/types";

/**
 * Solana Long-Tail Sentinel MCP server (stdio).
 * stdout carries the protocol, so nothing in this file may write to stdout.
 */

type ToolResult = { content: Array<{ type: "text"; text: string }>; isError?: boolean };

const ok = (value: unknown): ToolResult => ({
  content: [{ type: "text", text: JSON.stringify(value, null, 2) }],
});
const fail = (e: unknown): ToolResult => ({
  isError: true,
  content: [{ type: "text", text: `Error: ${safeErrorMessage(e)}` }],
});

export function buildServer(): McpServer {
  const server = new McpServer({ name: "solana-longtail-sentinel", version: "0.1.0" });

  server.registerTool(
    "analyze_solana_token",
    {
      description:
        "Risk-check a Solana SPL token by mint address. Returns a deterministic RiskBrief (verdict LOW_RISK/CAUTION/HIGH_RISK, 0-100 score, flags with exact metrics, a max-safe-trade guardrail, and the embedded input snapshot for replay verification). Uses CoinGecko on-chain DEX data; falls back to labelled fixtures when no API key is set.",
      inputSchema: { mint: AddressSchema.describe("SPL token mint address (base58)") },
    },
    async ({ mint }) => {
      try {
        return ok(await analyzeToken(mint));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "scan_solana_wallet",
    {
      description:
        "Read-only scan of a public Solana wallet. Fetches SPL token balances over RPC (getParsedTokenAccountsByOwner), enriches the mints in batch via CoinGecko, and triages each holding (liquidity, FDV/liquidity, exit size vs the 1%-impact trade size). Never needs a private key.",
      inputSchema: { wallet: AddressSchema.describe("Public wallet address (base58)") },
    },
    async ({ wallet }) => {
      try {
        return ok(await scanWallet(wallet));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "discover_longtail_pools",
    {
      description:
        "Discover Solana long-tail DEX pools by liquidity and volume filters. Results are ranked by 24h volume and include FDV/liquidity ratio.",
      inputSchema: {
        minLiquidityUsd: z.number().nonnegative().optional(),
        maxLiquidityUsd: z.number().nonnegative().optional(),
        minVolume24hUsd: z.number().nonnegative().optional(),
        limit: z.number().int().min(1).max(50).optional(),
      },
    },
    async (filters) => {
      try {
        return ok(await discover(filters));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "verify_risk_brief",
    {
      description:
        "Replay Verifier. Takes a RiskBrief produced by analyze_solana_token, re-runs the risk engine offline on the embedded snapshot, and reports whether the recomputed brief is byte-identical to the claimed one. No network access, no API key needed.",
      inputSchema: { brief: RiskBriefSchema.describe("A RiskBrief object exactly as returned by analyze_solana_token") },
    },
    async ({ brief }) => {
      try {
        return ok(verify(brief));
      } catch (e) {
        return fail(e);
      }
    },
  );

  return server;
}

async function main(): Promise<void> {
  const server = buildServer();
  await server.connect(new StdioServerTransport());
}

// Run only when executed directly (pnpm mcp), not when imported by tests.
const entry = process.argv[1] ?? "";
if (/server\.(ts|js|mjs)$/.test(entry.replace(/\\/g, "/")) && entry.includes("mcp")) {
  main().catch((e) => {
    process.stderr.write(`sentinel mcp fatal: ${safeErrorMessage(e)}\n`);
    process.exit(1);
  });
}
