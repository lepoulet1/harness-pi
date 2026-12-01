// observer.ts - journalise les evenements de Pi, sans aucun effet sur le comportement.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import * as fs from "fs";
const LOG = (process.env.LOG_DIR || "/logs/agent") + "/observer.jsonl";
const t0 = Date.now();
function log(ev: string, extra: any = {}) {
  try { fs.appendFileSync(LOG, JSON.stringify({ ms: Date.now() - t0, ev, ...extra }) + "\n"); } catch {}
}
function brief(e: any) {
  const m = e?.message;
  const ctx = e?.context?.contextMessages;
  return {
    keys: Object.keys(e || {}).join(","),
    role: m?.role, stop: m?.stopReason, out: m?.usage?.output,
    blocks: Array.isArray(m?.content) ? m.content.map((b: any) => b?.type).join(",") : typeof m?.content,
    outcome: e?.outcome, turnIndex: e?.turnIndex, nResults: e?.toolResults?.length,
    canContinue: e?.context?.canContinue, ctxRoles: Array.isArray(ctx) ? ctx.map((x: any) => x?.role).join(",") : undefined,
    tool: e?.toolName, isError: e?.isError,
  };
}
export default function (pi: ExtensionAPI) {
  const names = ["agent_start", "turn_start", "turn_end", "message_start", "message_end",
    "agent_before_settle", "agent_settled", "agent_end", "tool_execution_start", "tool_execution_end"];
  for (const n of names) (pi as any).on(n, async (e: any) => { log(n, brief(e)); });
  log("loaded");
}
