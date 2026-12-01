// watchdog.ts - caps every bash command of the worker at GATE_BASH_TIMEOUT_S seconds (default 300).
// Pi's bash tool takes "timeout" in seconds and has no default; a command that never ends would block the session.
// The critic runs with noExtensions and has its own watchdog.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const LIMIT = Number(process.env.GATE_BASH_TIMEOUT_S || 300);

export default function (pi: ExtensionAPI) {
  if (!(LIMIT > 0)) return;
  pi.on("tool_call", async (event: any) => {
    try {
      if (event?.toolName !== "bash" || !event.input) return;
      const t = Number(event.input.timeout);
      if (!(t > 0) || t > LIMIT) event.input.timeout = LIMIT;
    } catch {}
  });
}
