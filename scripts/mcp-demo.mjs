// Drives the real MCP server over stdio so the agent path can be shown on camera. Usage: pnpm demo:mcp
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const transport = new StdioClientTransport({
  command: "pnpm",
  args: ["--silent", "mcp"],
  shell: true,
  env: { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT ?? "" },
});
const client = new Client({ name: "demo-agent", version: "1" });
await client.connect(transport);

const call = async (name, args) => JSON.parse((await client.callTool({ name, arguments: args })).content[0].text);
const mint = process.argv[2] ?? "TrapMintLowLiqDemo1111111111111111111111111";

console.log("MCP tools:", (await client.listTools()).tools.map((t) => t.name).join(", "));

const brief = await call("analyze_solana_token", { mint });
console.log(`\nanalyze_solana_token -> ${brief.mode} ${brief.verdict} ${brief.score}/100, max safe trade $${brief.guardrail.maxSafeTradeUsd}`);

const ok = await call("verify_risk_brief", { brief });
console.log(`verify_risk_brief (untouched)     -> ok=${ok.ok}: ${ok.reason}`);

brief.score = 1;
brief.verdict = "LOW_RISK";
const bad = await call("verify_risk_brief", { brief });
console.log(`verify_risk_brief (score forged)  -> ok=${bad.ok}: ${bad.reason}`);

await client.close();
