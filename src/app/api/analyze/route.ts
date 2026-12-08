import { NextResponse } from "next/server";
import { z } from "zod";
import { SentinelError } from "../../../lib/coingecko";
import { safeErrorMessage } from "../../../lib/redact";
import { analyzeToken, discover, scanWallet } from "../../../lib/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Body = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("token"), address: z.string() }),
  z.object({ kind: z.literal("wallet"), address: z.string() }),
  z.object({
    kind: z.literal("discover"),
    filters: z
      .object({
        minLiquidityUsd: z.number().nonnegative().optional(),
        maxLiquidityUsd: z.number().nonnegative().optional(),
        minVolume24hUsd: z.number().nonnegative().optional(),
        limit: z.number().int().min(1).max(50).optional(),
      })
      .optional(),
  }),
]);

export async function POST(req: Request) {
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }
  try {
    if (body.kind === "token") return NextResponse.json(await analyzeToken(body.address.trim()));
    if (body.kind === "wallet") return NextResponse.json(await scanWallet(body.address.trim()));
    return NextResponse.json(await discover(body.filters ?? {}));
  } catch (e) {
    const status = e instanceof SentinelError ? (e.code === "BAD_INPUT" ? 400 : e.code === "NO_DATA" ? 404 : 502) : 500;
    return NextResponse.json({ error: safeErrorMessage(e) }, { status });
  }
}
