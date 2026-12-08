import { NextResponse } from "next/server";
import { safeErrorMessage } from "../../../lib/redact";
import { verify } from "../../../lib/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Offline replay verification: no network, no API key. */
export async function POST(req: Request) {
  try {
    return NextResponse.json(verify(await req.json()));
  } catch (e) {
    return NextResponse.json({ error: safeErrorMessage(e) }, { status: 400 });
  }
}
