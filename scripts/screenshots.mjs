// Captures README screenshots into docs/screenshots. Usage: pnpm dev (other terminal), then node scripts/screenshots.mjs
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";

const URL = process.env.DEMO_URL ?? "http://localhost:3000";
const OUT = "docs/screenshots";
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
await page.goto(URL);

const run = async (label, file) => {
  await page.getByRole("button", { name: label, exact: true }).click();
  const analyze = page.getByRole("button", { name: "Analyze", exact: true });
  if (await analyze.isEnabled().catch(() => false)) await analyze.click();
  await page.getByText(/MODE:/).first().waitFor({ timeout: 45000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${OUT}/${file}.png` });
  console.log("saved", `${OUT}/${file}.png`);
};

await run("BONK", "1-token-analysis");
await run("Low-liquidity trap", "2-trap-fixture");
await run("Demo wallet", "3-wallet-triage");
await page.getByRole("button", { name: "Discover long-tail pools" }).click();
await page.getByText(/MODE:/).first().waitFor({ timeout: 45000 });
await page.waitForTimeout(1500);
await page.screenshot({ path: `${OUT}/4-discovery.png` });
console.log("saved", `${OUT}/4-discovery.png`);

await browser.close();
