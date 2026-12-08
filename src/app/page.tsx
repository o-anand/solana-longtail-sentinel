"use client";

import { useState } from "react";
import type { DiscoveryResult, RiskBrief, WalletReport } from "../lib/types";

type Kind = "token" | "wallet";
interface VerifyView {
  ok: boolean;
  reason: string;
  claimed: { verdict: string; score: number } | null;
  recomputed: { verdict: string; score: number } | null;
  snapshotSha256: string | null;
}

const PRESETS: Array<{ label: string; kind: Kind; address: string }> = [
  { label: "BONK", kind: "token", address: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263" },
  { label: "JUP", kind: "token", address: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN" },
  { label: "Mid-cap demo (NOVA)", kind: "token", address: "NovaMidCapDemoMint1111111111111111111111111" },
  { label: "Low-liquidity trap", kind: "token", address: "TrapMintLowLiqDemo1111111111111111111111111" },
  { label: "Demo wallet", kind: "wallet", address: "DemoPurseTraderFixture111111111111111111" },
];

const yn = (b: boolean | null) => (b === null ? "unknown (RPC unavailable)" : b ? "yes" : "NO");
const usd = (n: number | null | undefined) =>
  n === null || n === undefined ? "n/a" : n >= 1 ? `$${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}` : `$${n}`;

function ModeTag({ mode }: { mode: string }) {
  return <span className={`mode ${mode === "LIVE" ? "" : "fx"}`}>MODE: {mode}</span>;
}

async function post<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
  return json as T;
}

export default function Page() {
  const [kind, setKind] = useState<Kind>("token");
  const [address, setAddress] = useState(PRESETS[3].address);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [brief, setBrief] = useState<RiskBrief | null>(null);
  const [wallet, setWallet] = useState<WalletReport | null>(null);
  const [disc, setDisc] = useState<DiscoveryResult | null>(null);
  const [verifyView, setVerifyView] = useState<VerifyView | null>(null);

  async function run(k: Kind, addr: string) {
    setBusy(true);
    setError(null);
    setBrief(null);
    setWallet(null);
    setDisc(null);
    setVerifyView(null);
    try {
      if (k === "token") {
        const b = await post<RiskBrief>("/api/analyze", { kind: "token", address: addr });
        setBrief(b);
        setVerifyView(await post<VerifyView>("/api/verify", b));
      } else {
        setWallet(await post<WalletReport>("/api/analyze", { kind: "wallet", address: addr }));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function runDiscover() {
    setBusy(true);
    setError(null);
    setBrief(null);
    setWallet(null);
    setVerifyView(null);
    try {
      setDisc(await post<DiscoveryResult>("/api/analyze", { kind: "discover", filters: { maxLiquidityUsd: 250000, limit: 10 } }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  function exportJson(name: string, data: unknown) {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <main>
      <h1>Solana Long-Tail Sentinel</h1>
      <p className="sub">Paste an SPL mint or a wallet. Deterministic risk checks on CoinGecko on-chain DEX data. Read-only, no private keys.</p>

      <div className="panel">
        <div className="row" style={{ marginBottom: 10 }}>
          <button className={`ghost ${kind === "token" ? "active" : ""}`} onClick={() => setKind("token")}>Token mint</button>
          <button className={`ghost ${kind === "wallet" ? "active" : ""}`} onClick={() => setKind("wallet")}>Wallet</button>
          <button className="ghost" onClick={runDiscover} disabled={busy}>Discover long-tail pools</button>
        </div>
        <div className="row">
          <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Solana address (base58)" spellCheck={false} />
          <button disabled={busy || !address.trim()} onClick={() => run(kind, address.trim())}>{busy ? "Working..." : "Analyze"}</button>
        </div>
        <div className="row" style={{ marginTop: 10 }}>
          {PRESETS.map((p) => (
            <button
              key={p.label}
              className="ghost"
              disabled={busy}
              onClick={() => {
                setKind(p.kind);
                setAddress(p.address);
                void run(p.kind, p.address);
              }}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {error && <div className="panel err">{error}</div>}

      {brief && (
        <>
          <div className="panel">
            <div className="row" style={{ justifyContent: "space-between" }}>
              <div>
                <div className="k">{brief.snapshot.name} ({brief.snapshot.symbol})</div>
                <div className={`big ${brief.verdict}`}>{brief.verdict.replace("_", " ")} · {brief.score}/100</div>
              </div>
              <div className="row">
                <ModeTag mode={brief.mode} />
                {verifyView && (
                  <span className={`badge ${verifyView.ok ? "good" : "bad"}`} title={verifyView.reason}>
                    {verifyView.ok ? "Determinism verified: byte-identical replay" : "Determinism check FAILED"}
                  </span>
                )}
                <button className="ghost" onClick={() => exportJson(`${brief.snapshot.symbol}-risk-brief.json`, brief)}>Export JSON</button>
              </div>
            </div>
            <p>{brief.summary}</p>
            {verifyView?.snapshotSha256 && <div className="mono">snapshot sha256: {verifyView.snapshotSha256}</div>}
          </div>

          <div className="panel">
            <h2>Evidence</h2>
            {brief.flags.length === 0 && <div>No flags raised.</div>}
            {brief.flags.map((f, i) => (
              <div key={i} className={`flag ${f.severity}`}>
                <b className={f.severity}>{f.id}</b> <span className="mono">{f.metric} = {String(f.value)} (threshold {String(f.threshold)}) +{f.points}</span>
                <div>{f.message}</div>
              </div>
            ))}
          </div>

          <div className="panel">
            <h2>Pre-trade guardrail</h2>
            <div className="grid">
              <div><div className="k">Max safe single trade</div><div className="v">{usd(brief.guardrail.maxSafeTradeUsd)}</div></div>
              <div><div className="k">Total liquidity</div><div className="v">{usd(brief.metrics.total_liquidity_usd)}</div></div>
              <div><div className="k">FDV / liquidity</div><div className="v">{brief.metrics.fdv_to_liq_ratio ?? "n/a"}</div></div>
              <div><div className="k">DEX spread</div><div className="v">{brief.metrics.dex_spread_pct === null ? "n/a" : `${brief.metrics.dex_spread_pct}%`}</div></div>
              <div><div className="k">Mint authority renounced</div><div className="v">{yn(brief.guardrail.onchainChecks.mintAuthorityRenounced)}</div></div>
              <div><div className="k">Freeze authority renounced</div><div className="v">{yn(brief.guardrail.onchainChecks.freezeAuthorityRenounced)}</div></div>
            </div>
            <div className="mono" style={{ marginTop: 8 }}>{brief.guardrail.basis}</div>
          </div>

          <div className="panel">
            <h2>Pools</h2>
            <table>
              <thead><tr><th>DEX</th><th>Pair</th><th>Liquidity</th><th>24h volume</th><th>Price</th></tr></thead>
              <tbody>
                {brief.snapshot.pools.map((p) => (
                  <tr key={p.address}><td>{p.dex}</td><td>{p.name}</td><td>{usd(p.liquidityUsd)}</td><td>{usd(p.volume24hUsd)}</td><td>{usd(p.priceUsd)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {wallet && (
        <div className="panel">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <h2>Wallet holdings · priced total {usd(wallet.totalPricedValueUsd)}</h2>
            <div className="row">
              <ModeTag mode={wallet.mode} />
              <span className="mode">holdings: {wallet.holdingsSource}</span>
              <button className="ghost" onClick={() => exportJson("wallet-report.json", wallet)}>Export JSON</button>
            </div>
          </div>
          <table>
            <thead><tr><th>Token</th><th>Tier</th><th>Value</th><th>Liquidity</th><th>FDV/Liq</th><th>Exit x</th><th>Why</th></tr></thead>
            <tbody>
              {wallet.holdings.map((h) => (
                <tr key={h.mint}>
                  <td>{h.symbol ?? <span className="mono">{h.mint.slice(0, 8)}…</span>}</td>
                  <td className={h.tier}>{h.tier}</td>
                  <td>{usd(h.valueUsd)}</td><td>{usd(h.liquidityUsd)}</td><td>{h.fdvToLiqRatio ?? "n/a"}</td><td>{h.exitMultiple ?? "n/a"}</td>
                  <td>{h.reasons.join("; ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="sub">{wallet.note}</p>
        </div>
      )}

      {disc && (
        <div className="panel">
          <div className="row" style={{ justifyContent: "space-between" }}><h2>Long-tail pools (liquidity ≤ $250k)</h2><ModeTag mode={disc.mode} /></div>
          <table>
            <thead><tr><th>DEX</th><th>Pair</th><th>Liquidity</th><th>24h volume</th><th>FDV/Liq</th></tr></thead>
            <tbody>
              {disc.pools.map((p) => (
                <tr key={p.address}><td>{p.dex}</td><td>{p.name}</td><td>{usd(p.liquidityUsd)}</td><td>{usd(p.volume24hUsd)}</td><td>{p.fdvToLiqRatio ?? "n/a"}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="sub" style={{ marginTop: 24 }}>
        Market and DEX pool data powered by{" "}
        <a href="https://www.coingecko.com/en/api" target="_blank" rel="noopener noreferrer">CoinGecko API</a>. Mint
        authorities read from Solana RPC. Not financial advice.
      </p>
    </main>
  );
}
