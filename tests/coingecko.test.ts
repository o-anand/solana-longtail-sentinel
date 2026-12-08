import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { SentinelError, discoverPools, getTokenSnapshot, getTokensMulti } from "../src/lib/coingecko";
import { MINT, jsonResponse, poolsPayload } from "./helpers";

const KEY = "CG-testKeyForUnitTests0001";
const noSleep = async () => {};
const UNKNOWN = "UnknownMintNotInFixtures11111111111111111111";

describe("fixture fallback", () => {
  it("uses labelled fixtures when the key is absent", async () => {
    const fetchSpy = vi.fn();
    const snap = await getTokenSnapshot(MINT, { apiKey: "", fetch: fetchSpy as never });
    expect(snap.mode).toBe("FIXTURE_FALLBACK");
    expect(snap.symbol).toBe("BONK");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
  it("reports a clear error for an unknown mint without a key", async () => {
    await expect(getTokenSnapshot(UNKNOWN, { apiKey: "" })).rejects.toBeInstanceOf(SentinelError);
  });
  it("falls back after persistent 429 and labels it", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({}, 429));
    const snap = await getTokenSnapshot(MINT, { apiKey: KEY, fetch: fetchMock as never, sleep: noSleep, maxRetries: 2 });
    expect(snap.mode).toBe("FIXTURE_FALLBACK");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
  it("falls back when the payload fails validation", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ data: "garbage" }));
    const snap = await getTokenSnapshot(MINT, { apiKey: KEY, fetch: fetchMock as never, sleep: noSleep });
    expect(snap.mode).toBe("FIXTURE_FALLBACK");
  });
});

describe("live path (mocked fetch)", () => {
  it("retries 429 with backoff, sends the key header, parses pools", async () => {
    const sleeps: number[] = [];
    let calls = 0;
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      calls++;
      expect((init?.headers as Record<string, string>)["x-cg-pro-api-key"]).toBe(KEY);
      return calls < 3 ? jsonResponse({}, 429, { "retry-after": "2" }) : jsonResponse(poolsPayload(MINT));
    });
    const snap = await getTokenSnapshot(MINT, {
      apiKey: KEY,
      fetch: fetchMock as never,
      sleep: async (ms) => void sleeps.push(ms),
      now: () => new Date("2026-12-08T12:00:00Z"),
    });
    expect(snap.mode).toBe("LIVE");
    expect(snap.symbol).toBe("TST");
    expect(snap.pools[0]).toMatchObject({ dex: "raydium", liquidityUsd: 120000.5, volume24hUsd: 30000, priceUsd: 0.5, fdvUsd: 5000000 });
    expect(sleeps).toEqual([2000, 2000]);
    expect(fetchMock.mock.calls[0][0]).toContain(`/onchain/networks/solana/tokens/${MINT}/pools`);
    expect(fetchMock.mock.calls[0][0]).toContain("https://pro-api.coingecko.com/api/v3");
  });
  it("treats 404 as no data, not as a fixture hit", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({}, 404));
    await expect(getTokenSnapshot(MINT, { apiKey: KEY, fetch: fetchMock as never })).rejects.toBeInstanceOf(SentinelError);
  });
  it("batches tokens/multi in chunks of 30", async () => {
    const mints = Array.from({ length: 65 }, (_, i) => `Mint${String(i).padStart(2, "0")}${"1".repeat(36)}`);
    const fetchMock = vi.fn(async (_u: string) => jsonResponse({ data: [] }));
    const r = await getTokensMulti(mints, { apiKey: KEY, fetch: fetchMock as never });
    expect(r.mode).toBe("LIVE");
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[0][0]).toContain("/onchain/networks/solana/tokens/multi/");
  });
  it("discovery falls back through new_pools to fixtures", async () => {
    const urls: string[] = [];
    const fetchMock = vi.fn(async (url: string) => {
      urls.push(url);
      return jsonResponse({}, 400);
    });
    const r = await discoverPools({ maxLiquidityUsd: 250000 }, { apiKey: KEY, fetch: fetchMock as never, sleep: noSleep });
    expect(r.mode).toBe("FIXTURE_FALLBACK");
    expect(urls[0]).toContain("/onchain/pools/megafilter");
    expect(urls[0]).toContain("networks=solana");
    expect(urls[1]).toContain("/new_pools");
    expect(r.pools.every((p) => p.liquidityUsd <= 250000)).toBe(true);
  });
});

describe("no key leakage", () => {
  const keyArb = fc.stringMatching(/^CG-[A-Za-z0-9]{12,30}$/);
  it("thrown errors never contain the key, even if the transport echoes it", async () => {
    await fc.assert(
      fc.asyncProperty(keyArb, async (key) => {
        const fetchMock = vi.fn(async () => {
          throw new Error(`connect ECONNREFUSED headers={x-cg-pro-api-key: ${key}} key=${key}`);
        });
        try {
          await getTokenSnapshot(UNKNOWN, { apiKey: key, fetch: fetchMock as never, sleep: noSleep });
          expect.unreachable();
        } catch (e) {
          expect(String((e as Error).message).includes(key)).toBe(false);
          expect(JSON.stringify(e, Object.getOwnPropertyNames(e)).includes(key)).toBe(false);
        }
      }),
      { numRuns: 50 },
    );
  });
  it("serialized fixture output has no key material", async () => {
    const snap = await getTokenSnapshot(MINT, { apiKey: "" });
    expect(JSON.stringify(snap)).not.toMatch(/CG-[A-Za-z0-9]{8,}|x-cg-/i);
  });
});
