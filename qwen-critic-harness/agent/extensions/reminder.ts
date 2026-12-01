// reminder.ts - appends a short working reminder to every tool result the worker sees.
// Text: extensions/lib/reminder.txt if present, otherwise the default below. Disable with GATE_REMINDER=0.
// The critic runs with noExtensions, so it never gets this.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import * as fs from "fs";
import * as path from "path";

const DEFAULT = "[Reminder: next, one small step that ends in a tool call. Settle questions with a command or a quick test, not by reasoning. As soon as you know what to write, write it into a file and run it.]";

function loadText(): string {
  const dirs = [typeof __dirname !== "undefined" ? __dirname : "", "/root/.pi/agent/extensions"].filter(Boolean);
  for (const d of dirs) {
    try { const t = fs.readFileSync(path.join(d, "lib", "reminder.txt"), "utf8").trim(); if (t) return t; } catch {}
  }
  return DEFAULT;
}

export default function (pi: ExtensionAPI) {
  if (process.env.GATE_REMINDER === "0") return;
  const REMINDER = "\n\n" + loadText();
  pi.on("tool_result", async (event: any) => {
    try {
      const c = Array.isArray(event?.content) ? event.content : [];
      const out: any = { content: [...c, { type: "text", text: REMINDER }] };
      if (event?.structuredContent !== undefined) out.structuredContent = event.structuredContent;
      return out;
    } catch { return; }
  });
}
