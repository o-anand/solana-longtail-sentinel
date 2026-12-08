import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildServer } from "../src/mcp/server";

const TRAP = "TrapMintLowLiqDemo1111111111111111111111111";

async function connect() {
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await buildServer().connect(st);
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(ct);
  return client;
}
const text = (r: unknown) => ((r as { content: Array<{ text: string }> }).content[0].text);

describe("mcp server", () => {
  beforeEach(() => vi.stubEnv("COINGECKO_API_KEY", ""));
  afterEach(() => vi.unstubAllEnvs());

  it("exposes the four tools", async () => {
    const client = await connect();
    const names = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual(["analyze_solana_token", "discover_longtail_pools", "scan_solana_wallet", "verify_risk_brief"]);
  });
  it("analyze then verify round-trips in fixture mode", async () => {
    const client = await connect();
    const analyzed = await client.callTool({ name: "analyze_solana_token", arguments: { mint: TRAP } });
    const brief = JSON.parse(text(analyzed));
    expect(brief.verdict).toBe("HIGH_RISK");
    expect(brief.mode).toBe("FIXTURE_FALLBACK");
    const verified = JSON.parse(text(await client.callTool({ name: "verify_risk_brief", arguments: { brief } })));
    expect(verified.ok).toBe(true);
    brief.score = 1;
    const forged = JSON.parse(text(await client.callTool({ name: "verify_risk_brief", arguments: { brief } })));
    expect(forged.ok).toBe(false);
  });
  it("scans the demo wallet and discovers pools", async () => {
    const client = await connect();
    const w = JSON.parse(text(await client.callTool({ name: "scan_solana_wallet", arguments: { wallet: "DemoPurseTraderFixture111111111111111111" } })));
    expect(w.holdings.length).toBe(5);
    const d = JSON.parse(text(await client.callTool({ name: "discover_longtail_pools", arguments: { maxLiquidityUsd: 100000, limit: 5 } })));
    expect(d.pools.every((p: { liquidityUsd: number }) => p.liquidityUsd <= 100000)).toBe(true);
  });
  it("returns a tool error for a bad mint", async () => {
    const client = await connect();
    const r = await client.callTool({ name: "analyze_solana_token", arguments: { mint: "nope" } });
    expect(r.isError).toBe(true);
  });
});
