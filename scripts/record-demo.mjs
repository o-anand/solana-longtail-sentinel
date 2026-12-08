// Records the dashboard demo to demo/*.webm with no OBS/ffmpeg. Usage: pnpm dev (other terminal), then pnpm demo
import { chromium } from "playwright-core";
const URL = process.env.DEMO_URL ?? "http://localhost:3000";
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ channel: "chrome", headless: true });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, recordVideo: { dir: "demo", size: { width: 1280, height: 800 } } });
const page = await ctx.newPage();
await page.goto(URL);
await pause(1500);
const step = async (label) => {
  await page.getByRole("button", { name: label, exact: true }).click();
  const analyze = page.getByRole("button", { name: "Analyze", exact: true });
  if (await analyze.isEnabled().catch(() => false)) await analyze.click();
  await page.getByText(/MODE:/).first().waitFor({ timeout: 45000 });
  await pause(4000);
};
await step("BONK");                // LIVE
await step("JUP");                 // LIVE
await step("Low-liquidity trap");  // FIXTURE_FALLBACK by design
await step("Demo wallet");         // FIXTURE_FALLBACK by design
await page.getByRole("button", { name: "Discover long-tail pools" }).click(); // LIVE
await pause(8000);
const file = await page.video().path();
await ctx.close(); await browser.close();
console.log("Saved:", file);
