import { describe, expect, it, vi } from "vitest";
import { analyzeToken, scanWallet, verify } from "../src/lib/service";
import type { RpcLike } from "../src/lib/solana";
import { MINT, jsonResponse, poolsPayload } from "./helpers";

const KEY = "CG-testKeyForUnitTests0001";
const WALLET = "11111111111111111111111111111111";
const UNKNOWN_MINT = "So11111111111111111111111111111111111111112";

const tokenAcct = (mint: string, amt: string) => ({
  account: { data: { parsed: { info: { mint, tokenAmount: { uiAmount: Number(amt), uiAmountString: amt } } } } },
});

function stubRpc(): RpcLike {
  return {
    getParsedAccountInfo: async () => ({
      value: {
        data: { parsed: { type: "mint", info: { mintAuthority: "AuthX", freezeAuthority: null, supply: "100", decimals: 5 } } },
      },
    }),
    getParsedTokenAccountsByOwner: async (_o, f) =>
      f.programId.toBase58().startsWith("Tokenkeg")
        ? { value: [tokenAcct(MINT, "1000000"), tokenAcct(MINT, "500000"), tokenAcct(UNKNOWN_MINT, "3"), tokenAcct("ZeroMint", "0")] }
        : { value: [] },
  };
}

describe("service", () => {
  it("analyzeToken in fixture mode makes no network calls and verifies", async () => {
    const brief = await analyzeToken(MINT, { cg: { apiKey: "" } });
    expect(brief.mode).toBe("FIXTURE_FALLBACK");
    expect(verify(brief).ok).toBe(true);
    expect(verify(brief).snapshotSha256).toMatch(/^[0-9a-f]{64}$/);
  });
  it("analyzeToken live mode embeds RPC mint authorities in the snapshot", async () => {
    const fetchMock = vi.fn(async (_u: string) => jsonResponse(poolsPayload(MINT)));
    const brief = await analyzeToken(MINT, { cg: { apiKey: KEY, fetch: fetchMock as never }, solana: { connection: stubRpc() } });
    expect(brief.mode).toBe("LIVE");
    expect(brief.snapshot.onchain?.mintAuthority).toBe("AuthX");
    expect(brief.flags.some((f) => f.id === "MINT_AUTHORITY_ACTIVE")).toBe(true);
    expect(verify(JSON.parse(JSON.stringify(brief))).ok).toBe(true);
  });
  it("rejects invalid addresses", async () => {
    await expect(analyzeToken("not-an-address", { cg: { apiKey: "" } })).rejects.toThrow(/valid base58/);
    await expect(scanWallet("0xabc", { cg: { apiKey: "" } })).rejects.toThrow(/valid base58/);
  });
  it("scanWallet: RPC balances aggregate per mint and enrich via fixtures when no key", async () => {
    const r = await scanWallet(WALLET, { cg: { apiKey: "" }, solana: { connection: stubRpc() } });
    expect(r.holdingsSource).toBe("RPC");
    expect(r.mode).toBe("FIXTURE_FALLBACK");
    const bonk = r.holdings.find((h) => h.mint === MINT)!;
    expect(bonk.uiAmount).toBe(1_500_000);
    expect(bonk.tier).not.toBe("UNPRICED");
    expect(r.holdings.find((h) => h.mint === UNKNOWN_MINT)!.tier).toBe("UNPRICED");
    expect(r.holdings.find((h) => h.mint === "ZeroMint")).toBeUndefined();
  });
  it("scanWallet live: enriches through tokens/multi with the key header", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      expect((init?.headers as Record<string, string>)["x-cg-pro-api-key"]).toBe(KEY);
      return jsonResponse({
        data: [{ attributes: { address: MINT, symbol: "BONK", price_usd: "0.00002", fdv_usd: "1500000000", total_reserve_in_usd: "10000000", volume_usd: { h24: "5000000" } } }],
      });
    });
    const r = await scanWallet(WALLET, { cg: { apiKey: KEY, fetch: fetchMock as never }, solana: { connection: stubRpc() } });
    expect(r.mode).toBe("LIVE");
    expect(fetchMock.mock.calls[0][0]).toContain("/tokens/multi/");
    expect(r.holdings[0].symbol).toBe("BONK");
    expect(r.holdings[0].valueUsd).toBe(30);
  });
  it("demo wallet works fully offline and flags the trap holding", async () => {
    const r = await scanWallet("DemoPurseTraderFixture111111111111111111", { cg: { apiKey: "" } });
    expect(r.holdingsSource).toBe("FIXTURE");
    const trap = r.holdings.find((h) => h.symbol === "TRAP")!;
    expect(trap.tier).toBe("HIGH_RISK");
    expect(trap.exitMultiple).toBeGreaterThan(1);
    expect(r.holdings.some((h) => h.tier === "UNPRICED")).toBe(true);
  });
});

describe("demo fixtures with a key set", () => {
  it("serves the synthetic trap token and demo wallet from fixtures even when a key is present", async () => {
    const fetchMock = vi.fn(async (_u: string) => jsonResponse({}, 404));
    const cg = { apiKey: KEY, fetch: fetchMock as never };
    const brief = await analyzeToken("TrapMintLowLiqDemo1111111111111111111111111", { cg });
    expect(brief.mode).toBe("FIXTURE_FALLBACK");
    expect(brief.verdict).toBe("HIGH_RISK");
    const w = await scanWallet("DemoPurseTraderFixture111111111111111111", { cg });
    expect(w.holdingsSource).toBe("FIXTURE");
    expect(w.mode).toBe("FIXTURE_FALLBACK");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
