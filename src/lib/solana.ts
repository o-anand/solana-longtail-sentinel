import { setDefaultResultOrder } from "node:dns";
import { setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";
import { Connection, PublicKey } from "@solana/web3.js";
import { z } from "zod";
import type { Onchain } from "./types";

/** Read-only Solana RPC helpers. No signing, no private keys, no transactions. */

// Some networks black-hole IPv6 to public RPCs, which makes Node fetch time out while curl works.
// Prefer IPv4 and give happy-eyeballs a longer per-address window. Best effort, never fatal.
try {
  setDefaultResultOrder("ipv4first");
  setDefaultAutoSelectFamilyAttemptTimeout(1000);
} catch {
  /* unsupported runtime */
}

const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
export const DEFAULT_RPC = "https://api.mainnet-beta.solana.com";

/** Minimal surface of Connection we use, so tests can inject a stub. */
export interface RpcLike {
  getParsedAccountInfo(pk: PublicKey): Promise<{ value: unknown }>;
  getParsedTokenAccountsByOwner(
    owner: PublicKey,
    filter: { programId: PublicKey },
  ): Promise<{ value: Array<{ account: { data: unknown } }> }>;
}

export interface SolanaDeps {
  connection?: RpcLike;
  rpcUrl?: string;
}

export function getConnection(deps: SolanaDeps = {}): RpcLike {
  if (deps.connection) return deps.connection;
  const url = deps.rpcUrl ?? process.env.SOLANA_RPC_URL ?? DEFAULT_RPC;
  return new Connection(url, "confirmed") as unknown as RpcLike;
}

const MintAccount = z.object({
  value: z.object({
    data: z.object({
      parsed: z.object({
        type: z.literal("mint"),
        info: z.object({
          mintAuthority: z.string().nullable(),
          freezeAuthority: z.string().nullable(),
          supply: z.string(),
          decimals: z.number().int(),
        }),
      }),
    }),
  }),
});

/** Mint supply and authorities. Returns null if the account is missing, not a mint, or RPC fails. */
export async function getMintInfo(mint: string, deps: SolanaDeps = {}): Promise<Onchain | null> {
  try {
    const res = await getConnection(deps).getParsedAccountInfo(new PublicKey(mint));
    const info = MintAccount.parse(res).value.data.parsed.info;
    return {
      mintAuthority: info.mintAuthority,
      freezeAuthority: info.freezeAuthority,
      supply: info.supply,
      decimals: info.decimals,
    };
  } catch {
    return null;
  }
}

const TokenAccount = z.object({
  account: z.object({
    data: z.object({
      parsed: z.object({
        info: z.object({
          mint: z.string(),
          tokenAmount: z.object({
            uiAmount: z.number().nullish(),
            uiAmountString: z.string().nullish(),
          }),
        }),
      }),
    }),
  }),
});

export interface WalletBalance {
  mint: string;
  uiAmount: number;
}

/** SPL token balances (classic Token program and Token-2022), aggregated per mint, zero balances dropped. */
export async function getWalletTokenBalances(owner: string, deps: SolanaDeps = {}): Promise<WalletBalance[]> {
  const conn = getConnection(deps);
  const ownerKey = new PublicKey(owner);
  const totals = new Map<string, number>();
  for (const program of [TOKEN_PROGRAM, TOKEN_2022_PROGRAM]) {
    const res = await conn.getParsedTokenAccountsByOwner(ownerKey, { programId: new PublicKey(program) });
    for (const acct of res.value) {
      const parsed = TokenAccount.safeParse(acct);
      if (!parsed.success) continue;
      const { mint, tokenAmount } = parsed.data.account.data.parsed.info;
      const amt = tokenAmount.uiAmountString !== null && tokenAmount.uiAmountString !== undefined
        ? Number(tokenAmount.uiAmountString)
        : (tokenAmount.uiAmount ?? 0);
      if (Number.isFinite(amt) && amt > 0) totals.set(mint, (totals.get(mint) ?? 0) + amt);
    }
  }
  return [...totals.entries()].map(([mint, uiAmount]) => ({ mint, uiAmount }));
}
