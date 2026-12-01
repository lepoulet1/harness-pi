// critic_gate.ts v4.20 (g78: resume at a repair. With GATE_RESUME_STATE (a JSON file, read after GATE_BENCH_SEED installed the deliverable and
//   /tmp/critic_work), the orchestrator takes back the state of an earlier run at the moment its repair message was sent (boxes, known checks,
//   repairs, acceptedAt, the sieve to resume at, the causes of the repair, what the last repair found, the first review's report), sends that
//   repair at once, and the loop goes on as usual.)
// critic_gate.ts v4.19 (g77: the frame by level. Each review writes its box (construction, contract_and_sweep, attacks_summary); the last one of each
//   level is kept and given to the reviews below it as their frame (taken as right), to the review of its own level as its last box (not checked),
//   and to every repair as the frame of the work. The repair of causes keeps the construction and adapts it; a cause it cannot hold within it goes
//   to /tmp/repair_conflict.txt (the cause, its smallest case, how the construction causes it), and the next pass is the design review alone with
//   that conflict: a REJECT is the usual repair of the construction, an ACCEPT sends the causes still failing back to the repair (REPAIR, CONTINUED).
//   One arbitration per set of causes; a later conflict on the same causes goes to the first review, with what the repair found.)
// critic_gate.ts v4.18 (g76: the first review is told what uses the output, from the last design report.)
// critic_gate.ts v4.17 (g75g: the repair of the construction says "allowlist", and that a list of what to remove is not one.)
// critic_gate.ts v4.16 (g75f: the repair of the construction says, when no faithful means is installed, to write the result from a fixed list, escaping or dropping everything else.)
// critic_gate.ts v4.15 (g75e: the reviews are sieves run one after the other: design review (reads, runs nothing), first review, adversary; a pass starts at the sieve that rejected last, and after the adversary's ACCEPT the design review and the first review run again on the final state if a repair came after their last ACCEPT. A design REJECT gets a repair of the construction (one mandate); a REJECT with causes gets the causes, the statement, the earlier checks and how to finish, nothing else. The checks of earlier reviews are run again before each pass, without annotations; a first review can show one wrong (wrong_checks). Removed: stand-ins, disputes, "comes back", the ledger, the reviewer's notes and checks in the repair.) - "internal done" / loop / time slice -> independent critic -> ACCEPT (real done) or restart worker.
// v3.9b (plumbing only; the critic judges as in v3.8, ACCEPT or REJECT):
// - An interrupted worker turn (output limit, connection error, turn ending inside its reasoning with no command and
//   no answer) is not a finish: the same worker is told to continue, without review (at most GATE_RESUME_MAX in a row).
// - A critic that ends twice without a verdict ends the loop as "unverified" instead of a generic REJECT.
// - Task time budget (GATE_TASK_MAX_S): once it is spent, one last review runs; a REJECT then ends the task with
//   its diagnosis instead of starting a new worker.
// - Full verdicts (diagnosis, notes) are logged, for the first review and the retry.
// v3.9f: an interrupted worker is resumed only while it is not stuck. It is stuck when its reasoning repeats itself, or
//   when GATE_STUCK_MAX interruptions happened with no file changed in the working directory. A stuck worker is
//   reviewed (why="stuck") instead of being resumed again.
// v4.1: review-only bench. With GATE_BENCH_N>0 no worker runs: GATE_BENCH_SEED (a shell command) installs a deliverable,
//   then the reviewer runs GATE_BENCH_N times on it, each time from a clean /tmp/critic_work, and every verdict is logged
//   (ev "bench"). Without GATE_BENCH_N the behaviour is exactly v3.9f.
// v4.4 (g60): the reasoning of a worker turn is limited to GATE_WORKER_THINK_BUDGET tokens by vLLM (thinking_token_budget,
//   added to each request): at the budget vLLM closes the reasoning and the model writes its action in the same turn
//   (measured: 2 of 3 turns then call a tool, 1 of 3 goes on reasoning in its answer before calling one). A turn is capped at
//   GATE_WORKER_MAX_TOKENS output tokens, so that an answer that goes on reasoning stays bounded. A turn whose reasoning was
//   closed at the budget and that then ran no command is resumed ("act now") instead of reviewed. Before each model call, a
//   turn cut at the output limit is shortened to its beginning and end, and text that repeats itself (runs of zeros, the
//   same line again) loses its repeating part. The resume message says what happened and what to do instead. A repeating
//   reasoning is resumed like any other interruption instead of being treated as stuck at once.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import * as fs from "fs";
import { execSync } from "child_process";
import { runGateCritic, cleanup, runCheck, causesOf, noneLike, boxOf, reviewFrameText, repairFrameText } from "./lib/gate_critic";
import type { Boxes, Level } from "./lib/gate_critic";
import { shorten, runawayStart } from "./lib/runaway";

// v4.6 (g62): what the reviews established across rounds, given to the worker after each REJECT (never to a review: every
// review starts again from nothing, so a wrong entry here is checked again by the next review).
type Ledger = { validated: Map<string, string>; rejected: Map<string, { round: number; full: string; short: string }> };
const ledger: Ledger = { validated: new Map(), rejected: new Map() };
const LEDGER_MAX = 4500;
// v4.7 (g63): the cases of the last REJECT, given to the next first review as information (not as instructions).
let lastCases = "";
const REPAIR_FOUND = "/tmp/repair_found.txt";
// v4.19 (g77): a cause the repair cannot hold within the construction
const REPAIR_CONFLICT = "/tmp/repair_conflict.txt";
// v4.10 (g74): the checks of earlier causes (each exited 1 on the deliverable it was written against), run again before each review
// and only logged (observation: nobody is sent back on them).
// v4.12 (g75b): with what the start of the current review observed (now) and how many repairs in a row left it at 1 (stillOne)
let knownChecks: { cmd: string; round: number; now?: any; stillOne?: number }[] = [];
const clip = (x: any, n: number) => String(x ?? "").replace(/\s+/g, " ").trim().slice(0, n);
export function record(run: any, round: number): void {
  const v = run?.raw;
  if (!v || typeof v !== "object") return;
  const verdict = String(v.verdict || "").toUpperCase();
  if (verdict === "REJECT")
    for (const w of Array.isArray(v.wrong_results) ? v.wrong_results : []) {
      const c = clip(w?.case, 300);
      if (!c) continue;
      ledger.rejected.delete(c);
      ledger.rejected.set(c, { round, full: c + " -> observed: " + clip(w?.observed, 250) + "; expected: " + clip(w?.expected, 250),
        short: clip(w?.case, 140) });
    }
  // v4.9 (g73): only concrete cases are validated, the attacks that passed in a finished ACCEPT. A first review's contract lists
  // operations ("verify all JavaScript is removed"): given as validated, it told the g72 worker that its main path was proven.
  // Only a finished ACCEPT validates: a REJECT's passing attacks can sit next to the wrong result it found on the same point.
  if (verdict === "ACCEPT" && !run.forced) for (const a of Array.isArray(v.attacks) ? v.attacks : []) {
    if (a?.ok !== true) continue;
    const k = clip(a?.property, 120) + " - " + clip(a?.situation, 160);
    if (k.length > 3) { ledger.validated.delete(k); ledger.validated.set(k, k + (a?.command ? " (checked by: " + clip(a.command, 120) + ")" : "")); }
  }
}
export function ledgerText(): string {
  const rej = [...ledger.rejected.values()], val = [...ledger.validated.values()].reverse();
  if (!rej.length && !val.length) return "";
  // v4.7: each part has its own room, so that none of them pushes the others out (g62: the cases filled everything and
  // the validated part was left empty): the last round's cases (in full while they fit, then short), the earlier ones
  // (one short line each), and what is validated.
  const last = rej.length ? Math.max(...rej.map((r) => r.round)) : 0;
  const now = rej.filter((r) => r.round === last), before = rej.filter((r) => r.round !== last).reverse();
  const fit = (items: string[], room: number) => {
    const out: string[] = [];
    let len = 0;
    for (const x of items) { if (len + x.length + 1 > room) break; out.push(x); len += x.length + 1; }
    return out.length < items.length ? [...out, "- ... and " + (items.length - out.length) + " more"] : out;
  };
  let used = 0;
  const nowLines = now.map((r) => { const full = "- " + r.full; const l = used + full.length < 2400 ? full : "- " + r.short; used += l.length + 1; return l; });
  const parts = ["WHAT EARLIER REVIEWS ESTABLISHED (all rounds; a review can be wrong, and the next review checks everything again):"];
  if (nowLines.length) parts.push("Found wrong by the last review (round " + last + "):\n" + fit(nowLines, 2800).join("\n"));
  const b = fit(before.map((r) => "- [round " + r.round + "] " + r.short), 1000);
  if (b.length) parts.push("Found wrong earlier (each must still be correct):\n" + b.join("\n"));
  if (rej.length) parts.push("When several of these cases share one cause, fix the cause, not the cases.");
  const v = fit(val.map((x) => "- " + x), 1000);
  // v4.8 (g64): g63 showed a first review's contract as "validated" next to the case the adversary had just found against it.
  if (v.length) parts.push("Checked by earlier reviews without finding a failure (where a case above is found wrong, the case wins): keep these working; " +
    "if a fix changes the code behind them, check them again:\n" + v.join("\n"));
  return parts.join("\n");
}



const LOG = (process.env.LOG_DIR || "/logs/agent") + "/critic_gate.jsonl";
const MAX_ROUNDS = Number(process.env.GATE_MAX_ROUNDS || 3);
const MODE = process.env.GATE_MODE === "continue" ? "continue" : "fresh";
const LOOP_K = Number(process.env.GATE_LOOP_K || 10);
const SLICE_S = Number(process.env.GATE_SLICE_S || 0);
const SELFTEST = process.env.GATE_SELFTEST === "1";
const RESUME_MAX = Number(process.env.GATE_RESUME_MAX ?? 3);
const TASK_MAX_S = Number(process.env.GATE_TASK_MAX_S ?? 28800);
const STUCK_MAX = Number(process.env.GATE_STUCK_MAX ?? 3);
const BENCH_N = Number(process.env.GATE_BENCH_N || 0);
const BENCH_SEED = process.env.GATE_BENCH_SEED || "";
// v4.8 (g64): adversary-only bench. With GATE_BENCH_ROLE=adversary each run is an adversary given the first review read
// from GATE_BENCH_FIRST (a JSON report, the same for every run), so that runs differ only by the model's variance.
const BENCH_ROLE = process.env.GATE_BENCH_ROLE || "";
const BENCH_FIRST = process.env.GATE_BENCH_FIRST || "";
// v4.5 (g61): resume a task at its review. GATE_BENCH_SEED installs a deliverable produced earlier, the review runs at once,
// and the loop then goes on as usual (ACCEPT ends the task; REJECT starts the worker on the review's diagnosis).
const START_REVIEW = process.env.GATE_START_REVIEW === "1";
// v4.20 (g78): resume at a repair, from the state an earlier run had when it sent it
const RESUME_STATE = process.env.GATE_RESUME_STATE || "";
// v4.3: after an ACCEPT, an adversary reviewer builds the situations that could break the work; its REJECT goes to the worker.
const ADVERSARY = process.env.GATE_ADVERSARY !== "0";
const WORKER_THINK_BUDGET = Number(process.env.GATE_WORKER_THINK_BUDGET ?? 12000);
const WORKER_MAX_TOKENS = Number(process.env.GATE_WORKER_MAX_TOKENS ?? 20000);
const LONG_CHARS = 20000; // a cut turn with more reasoning (or answer text) than this was still working the problem out

let task = "";
let rounds = 0;
let finished = false; // ACCEPT, review impossible, or time budget spent: no more reviews
let taskT0 = 0; // when the task statement was first seen
let t0 = Date.now();
let calls: string[] = [];
let results: string[] = [];
let resumes = 0;
let stuck = 0; // interruptions since a file last changed in the working directory
let lastSig = "";
const overBudget = () => TASK_MAX_S > 0 && taskT0 > 0 && (Date.now() - taskT0) / 1000 > TASK_MAX_S;

function log(o: any) {
  try { fs.appendFileSync(LOG, JSON.stringify({ ts: new Date().toISOString(), round: rounds, ...o }) + "\n"); } catch {}
}
function textOf(m: any): string {
  const c = m?.content;
  if (typeof c === "string") return c;
  if (Array.isArray(c)) return c.map((x: any) => x?.text || "").filter(Boolean).join("\n");
  return "";
}
const norm = (s: string) => s.replace(/\d+/g, "#").replace(/\s+/g, " ").trim();
function jaccard(a: string, b: string): number {
  const A = new Set(a.split(" ")), B = new Set(b.split(" "));
  let i = 0;
  for (const x of A) if (B.has(x)) i++;
  const u = A.size + B.size - i;
  return u ? i / u : 1;
}
function loopKind(): string {
  if (results.length >= LOOP_K && results.every((r) => r.length >= 40 && r === results[0])) return "R";
  if (calls.length >= LOOP_K) {
    let ok = true;
    for (let i = 1; i < calls.length; i++) if (jaccard(calls[i - 1], calls[i]) < 0.8) { ok = false; break; }
    if (ok) return "J";
  }
  return "";
}
function reset() { calls = []; results = []; t0 = Date.now(); }
function commandsOf(msgs: any[]): string[] {
  const out: string[] = [];
  for (const m of msgs) {
    if (m?.role !== "assistant" || !Array.isArray(m.content)) continue;
    for (const b of m.content) {
      if (b?.type !== "toolCall") continue;
      const a = b.arguments || {};
      const s = b.name + ": " + String(a.command ?? a.path ?? JSON.stringify(a)).replace(/\s+/g, " ").slice(0, 160);
      if (out[out.length - 1] !== s) out.push(s);
    }
  }
  return out.slice(-20);
}
function workFiles(): string {
  try {
    const d = "/tmp/critic_work";
    return fs.readdirSync(d).slice(0, 40).map((n) => { try { return n + " (" + fs.statSync(d + "/" + n).size + " B)"; } catch { return n; } }).join(", ");
  } catch { return ""; }
}
function msg(content: string) {
  return { type: "custom_message", customType: "critic_gate", content, display: true };
}

// ---- work signature: files of the working directory (names, sizes, modification times) ----
const SIG_SKIP = new Set(["node_modules", ".git", "__pycache__", ".cache", ".venv"]);
export function workSig(root: string = process.cwd()): string {
  const parts: string[] = [];
  let n = 0;
  const walk = (d: string, depth: number) => {
    if (depth > 4 || n > 3000) return;
    let ents: fs.Dirent[] = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (++n > 3000) return;
      const p = d + "/" + e.name;
      if (e.isDirectory()) { if (!SIG_SKIP.has(e.name)) walk(p, depth + 1); }
      else if (e.isFile()) { try { const st = fs.statSync(p); parts.push(p + ":" + st.size + ":" + Math.round(st.mtimeMs)); } catch {} }
    }
  };
  walk(root, 0);
  return parts.sort().join("|");
}

// ---- interrupted turns ----
function blocksOf(m: any): any[] { return Array.isArray(m?.content) ? m.content : []; }
// "" when the turn ended normally (a command, or an answer), otherwise the kind of interruption.
export function interruption(m: any): string {
  if (!m) return "";
  const stop = String(m.stopReason || "");
  const bl = blocksOf(m);
  const hasCall = bl.some((b: any) => b?.type === "toolCall");
  const text = bl.filter((b: any) => b?.type === "text").map((b: any) => String(b.text || "")).join("").trim();
  if (stop === "length") return "length";
  if (stop === "error") return "error";
  if (stop === "stop" && !hasCall && !text) return "thinking-only";
  if (stop === "stop" && !hasCall && closedAtBudget(m)) return "closed";
  return "";
}
// v4.4: the reasoning reached the thinking budget (vLLM closed it): output tokens minus the answer text's are near the budget.
export function closedAtBudget(m: any): boolean {
  if (!(WORKER_THINK_BUDGET > 0)) return false;
  const out = Number(m?.usage?.output || 0);
  const text = blocksOf(m).filter((b: any) => b?.type === "text").map((b: any) => String(b.text || "")).join("");
  return out - text.length / 3 >= 0.9 * WORKER_THINK_BUDGET;
}
// True when the end of the reasoning repeats the same lines (a degenerate loop).
export function repetitive(m: any): boolean {
  const th = blocksOf(m).filter((b: any) => b?.type === "thinking").map((b: any) => String(b.thinking || "")).join("\n");
  const lines = th.split("\n").map((l) => l.trim()).filter((l) => l.length > 3).slice(-200);
  if (lines.length < 40) return false;
  return new Set(lines).size / lines.length < 0.35;
}
function thinkingOf(m: any): string {
  return blocksOf(m).filter((b: any) => b?.type === "thinking").map((b: any) => String(b.thinking || "")).join("\n");
}
function answerOf(m: any): string {
  return blocksOf(m).filter((b: any) => b?.type === "text").map((b: any) => String(b.text || "")).join("\n");
}
// Why a turn was cut at the output limit: it repeated itself, it was still working the problem out (in its reasoning or
// in its answer), or its answer was simply too long.
export function cutKind(m: any): "runaway" | "long" | "output" {
  const th = thinkingOf(m), tx = answerOf(m);
  if (runawayStart(th) >= 0 || runawayStart(tx) >= 0) return "runaway";
  return th.length + tx.length > LONG_CHARS ? "long" : "output";
}
function resumeText(kind: string, m: any): string {
  const keep = "Nothing else is lost: the container and your earlier steps are unchanged. ";
  if (kind === "length") {
    const cut = cutKind(m);
    if (cut === "runaway")
      return "Your last turn was stopped: it had started repeating the same text until it reached the output limit, so no command was run in it. " +
        "Its useful part is kept above; the repetition was removed. " + keep +
        "Your next step is a command: write a short script that generates the inputs you were writing out (for example \"0\" * 20, or a loop over the variants) " +
        "into a file, and run your tests from that file. Do not write such content out in your reasoning.";
    if (cut === "long")
      return "Your last turn reached the output limit of a turn while you were still working the problem out, so no command was run in it. " +
        "Its beginning and end are kept above. " + keep +
        "Do not start that reasoning again. Act now on what it already decided: write it into the files, even if it is incomplete, and run it; " +
        "the next turns can complete it. Where you are unsure between options, a command that tests them decides, not more reasoning. " +
        "End this turn with a tool call.";
    return "Your last turn was cut off: it reached the output limit before ending, so no command was run in it. " + keep +
      "Continue the task from where you were. Keep each step short and end it with a tool call. " +
      "Write long content into a file in several short commands, or generate it with a small script.";
  }
  if (kind === "closed")
    return "Your reasoning reached its limit for one turn and was closed, and your answer after it ran no command. " + keep +
      "If the task is finished, say so in one short final message. Otherwise act now on what your reasoning decided: write it into the files, " +
      "even if it is incomplete, and run it; the next turns can complete it. Where you are unsure between options, a command that tests them " +
      "decides, not more reasoning. End this turn with a tool call.";
  if (kind === "error")
    return "Your last turn ended on a connection error before it produced anything. " + keep +
      "Continue the task from where you were: take the next step with a tool call.";
  return "Your last turn ended inside your reasoning, before any command or answer. " + keep +
    "Continue from where your reasoning stopped: take the next step with a tool call. " +
    "If the task is finished, say so in a short final message.";
}

const LENGTH_ADVICE = "Your previous attempt used its whole output budget on reasoning (or was cut off). Break the task into small steps: " +
  "inspect the environment with a command first, write a short plan (3-5 lines), then execute step by step, testing in the environment " +
  "and writing a first version of the deliverable early. Keep each reasoning step short.\n\n";
const NOACTION_HEAD = "A previous attempt at this task made no progress: it spent its whole output budget on reasoning without running any command. The container is unchanged by it.";
const NOVERDICT_DIAG = "The independent review could not reach a verified verdict (it ran out of time or could not finish its checks). " +
  "Nothing specific was found wrong, but the work is not verified. Re-check it against the task statement by running it on many cases, " +
  "including combinations and unusual inputs, fix what fails, then finish.";
function causesText(cs: any[]): string {
  const L = (v: any) => (Array.isArray(v) ? v : v ? [v] : []).map((x: any) => clip(typeof x === "string" ? x : JSON.stringify(x), 400)).filter(Boolean);
  return cs.map((c: any, i: number) => "CAUSE " + (i + 1) +
    "\n- Mechanism: " + clip(c.mechanism, 800) +
    (c.covers ? "\n- Inputs it covers: " + clip(c.covers, 600) : "") +
    "\n- Guarantee to restore: " + clip(c.guarantee, 800) +
    (L(c.cases).length ? "\n- Inputs it breaks (tested):\n" + L(c.cases).slice(0, 10).map((x) => "  - " + x).join("\n") : "") +
    (L(c.untested).length ? "\n- Other inputs it may break (not tested):\n" + L(c.untested).slice(0, 10).map((x) => "  - " + x).join("\n") : "") +
    (c.cmd ? "\n- Check: " + clip(c.cmd, 600) + (c.valid ? " (exits 1 now; it exits 0 when the guarantee holds)" :
      " (it did not exit 1 on the deliverable as it is, so it may not show the wrong result)") : "")).join("\n\n");
}
// v4.15 (g75e): the checks of earlier reviews, as a list (no annotation: the repair runs them itself)
function earlierText(skip: string[] = []): string {
  const ks = knownChecks.filter((k) => !skip.includes(k.cmd));
  return ks.length ? "\n\nCHECKS FROM EARLIER REVIEWS (each must exit 0):\n" + ks.map((k) => "- " + k.cmd).join("\n") : "";
}
// v4.15 (g75e): the repair of a gap in the construction, from the design review's report: one mandate, then the statement
export function designRepairText(d: any, statement: string): string {
  const f = (k: string) => clip(d?.[k], 1200).replace(/[.\s]+$/, "");
  // v4.16 (g75f): without a faithful means where the deliverable runs, it writes its result itself from a fixed list
  const none = noneLike(d?.decide_with_instead);
  const rebuild = !none ? "Rebuild the part that decides so that it decides with " + f("decide_with_instead") + "."
    : "No means installed here implements " + (f("user_follows") || "what the real user of its result follows") + ". Rebuild the deliverable so that it " +
      "writes its result itself from an allowlist: a fixed list of what it writes, each in a form the real user of its result reads in only one way, " +
      "with everything else escaped or dropped" + (f("write_result") ? " (" + f("write_result") + ")" : "") + ". A list of what to remove is not an " +
      "allowlist. Nothing of its input reaches the result unless the deliverable has written it from that allowlist.";
  return "REPAIR OF THE CONSTRUCTION. The deliverable of this task is built on " + f("decides_with") + (f("checked_with") ? " and was checked with " + f("checked_with") : "") +
    ". Its result is used by " + f("use") + "." + (f("gap") ? " " + f("gap") + "." : "") +
    "\n\n" + rebuild + (f("check_with") ? " Then check the result with " + f("check_with") + "." : "") + " This is a change to how the deliverable is built, not to a few cases." +
    frameBlock() + "\n\nTASK STATEMENT (must stay true):\n" + statement + earlierText() +
    "\n\nYour next step is a command that reads the part of the code that decides.";
}
// v4.15 (g75e): the repair of the causes of a first review or an adversary: the causes, the statement, the earlier checks, how to finish
// v4.19 (g77): with a construction in the frame, the repair keeps its idea and adapts it; a cause it cannot hold within it is a conflict
export function repairText(causes: any[], statement: string, continued = false): string {
  const keep = !!String(boxes.design ?? "").trim();
  return (continued ? "REPAIR, CONTINUED. The review of the construction answered the conflict you reported; its answer is in the frame below."
      : "REPAIR. An independent review found the causes below in the deliverable of this task.") + "\n\n" + causesText(causes) +
    frameBlock() + "\n\nTASK STATEMENT (must stay true):\n" + statement + earlierText(causes.map((c: any) => c.cmd)) +
    "\n\nThe review's files are in /tmp/critic_work." +
    (keep ? "\n\nHOW TO FINISH: the construction above is the idea of the deliverable. Keep that idea and adapt it, so that each cause's guarantee holds " +
      "for every input it covers, not only the inputs listed. If a cause cannot hold within that construction, write in " + REPAIR_CONFLICT + " the cause, " +
      "its smallest case, and how the construction causes it, and repair the other causes. Run each check "
      : "\n\nHOW TO FINISH: repair each cause so that its guarantee holds for every input it covers, not only the inputs listed. Run each check ") +
    "above, the earlier ones too, and try the untested inputs. A wrong result that no cause covers, or a check you find wrong, goes in " +
    REPAIR_FOUND + " (the input, what the output does, what it should do), and you leave it as it is: the next review receives it. Then finish.";
}
// v4.15 (g75e): a check a first review showed wrong (wrong_checks of its report, with a proof) leaves the earlier checks
export function dropWrongChecks(wc: any): { cmd: string; proof: string }[] {
  const n = (x: any) => String(x ?? "").replace(/\s+/g, " ").trim();
  const paths = (x: string) => x.split(" ").filter((t) => t.includes("/checks/")).map((t) => t.replace(/^['"]|['"]$/g, ""));
  const out: { cmd: string; proof: string }[] = [];
  for (const w of Array.isArray(wc) ? wc : []) {
    const c = n(w?.check), proof = n(w?.proof);
    if (!c || !proof) continue;
    const hit = knownChecks.find((k) => { const kc = n(k.cmd); return kc === c || (c.length >= 10 && (kc.includes(c) || c.includes(kc))) ||
      paths(kc).some((p) => paths(c).includes(p)); });
    if (hit) { knownChecks = knownChecks.filter((k) => k !== hit); out.push({ cmd: hit.cmd, proof: clip(proof, 400) }); }
  }
  return out;
}
const STOP_NOW = "The review of your work is over. Stop now: reply with a one-line final answer and no tool calls.";

// v4.15 (g75e): the reviews are sieves, from the coarsest to the finest, run one after the other: design, first review, adversary.
// A pass starts at the sieve that rejected last; the next sieve runs only when the one before accepts. When the adversary accepts,
// the design review and the first review run again on the final state, each only if a repair came after its last ACCEPT.
type Stage = "design" | "critic" | "adversary";
const DESIGN = process.env.GATE_DESIGN !== "0";
let resumeAt: Stage = "design";
let repairs = 0;
const acceptedAt: Record<string, number> = {};
let lastCriticRaw: any = null, lastCriticForced = false;
let pendingFound = "";
// v4.18 (g76): the real user of the result as the last design report gave it, told to the first review
let usedBy = "";
// v4.19 (g77): the last box of each level; the causes of the last repair of causes, the round of the REJECT they came from, and the round
// whose causes the design review already arbitrated
const boxes: Boxes = {};
const frameBlock = () => { const t = repairFrameText(boxes); return t ? "\n\n" + t : ""; };
let lastRepairCauses: any[] = [], lastRepairKind = "", causesRound = 0, arbitratedRound = -1;

async function review(why: string, event: any, ctx: any, stop: string): Promise<any> {
  try { fs.writeFileSync((process.env.LOG_DIR || "/logs/agent") + "/worker_system_prompt.txt", String(ctx?.getSystemPrompt?.() ?? "NO_getSystemPrompt")); } catch {}
  if (rounds >= MAX_ROUNDS) { log({ ev: "max_rounds", why }); reset(); return; }
  rounds++;
  resumes = 0;
  stuck = 0;
  lastSig = workSig();
  if (knownChecks.length) {
    const t = Date.now(), res: any[] = [];
    for (const c of knownChecks) {
      if (Date.now() - t > 15 * 60_000) { res.push({ round: c.round, code: "skipped" }); c.now = undefined; continue; }
      const r = runCheck(c.cmd); res.push({ round: c.round, code: r.code, ms: r.ms, cmd: c.cmd.slice(0, 160) });
      c.now = r.code; c.stillOne = r.code === 1 ? (c.stillOne || 0) + 1 : 0;
    }
    log({ ev: "checks_observed", why, round: rounds, results: res });
    const st = knownChecks.filter((c) => (c.stillOne || 0) >= 2);
    if (st.length) log({ ev: "stagnant", round: rounds, checks: st.map((c) => ({ round: c.round, repairs: c.stillOne, cmd: c.cmd.slice(0, 160) })) });
  }
  const noAction = stop === "length" && calls.length === 0;
  let diagnosis = "";
  let causes: any[] = [];
  let design: any = null;
  let continued = false; // v4.19: the repair goes on with the causes still failing, after the design review answered a conflict
  if (noAction) {
    log({ ev: "no_action", why });
    diagnosis = "No command was run by the previous attempt.";
  } else if (SELFTEST && rounds === 1) {
    diagnosis = "SELFTEST: synthetic review message. Re-check your work by running it once, then finish.";
  } else {
    const lj = (ev: string, r: any) => log({ ev, why, note: r.note, bash: r.bash, stop: r.stop, out: r.out, guard: r.guard,
      verdict: r.verdict?.verdict, forced: r.forced || undefined, diagnosis: r.verdict?.diagnosis?.slice(0, 4000),
      evidenceN: r.verdict?.evidence?.length, evidenceFailed: r.verdict?.evidence?.filter((e: any) => !e.ok).length,
      notes: r.verdict?.notes?.slice(0, 4000), killed: cleanup.lastKilled.length ? cleanup.lastKilled : undefined,
      report: r.raw && (r.raw.decides_with !== undefined || r.raw.gap !== undefined) ? r.raw : undefined });
    // v4.11 (g74c): what the last repair found outside its causes, kept for the next first review
    let rf = "";
    try { rf = fs.readFileSync(REPAIR_FOUND, "utf8").trim(); fs.rmSync(REPAIR_FOUND, { force: true }); } catch {}
    if (rf) { log({ ev: "repair_found", round: rounds, chars: rf.length, text: rf.slice(0, 1500) }); pendingFound = pendingFound ? pendingFound + "\n" + rf : rf; }
    // v4.19 (g77): a conflict with the construction, from a repair of causes: the design review arbitrates it once per set of causes
    let conflict = "";
    try { conflict = fs.readFileSync(REPAIR_CONFLICT, "utf8").trim(); fs.rmSync(REPAIR_CONFLICT, { force: true }); } catch {}
    const arbitrate = !!conflict && DESIGN && lastRepairKind === "causes" && causesRound !== arbitratedRound;
    if (conflict) {
      log({ ev: "repair_conflict", round: rounds, arbitrate, causesRound, chars: conflict.length, text: conflict.slice(0, 1500) });
      if (!arbitrate) { const c = "A conflict it reported between one of its causes and the construction: " + conflict; pendingFound = pendingFound ? pendingFound + "\n" + c : c; }
      conflict = clip(conflict, 3000);
    }
    const runOne = async (role: Stage, o: any, ev: string) => {
      const frame = reviewFrameText(role as Level, boxes);
      const oo = { ...o, ...(frame ? { frame } : {}) };
      let r = await runGateCritic(ctx, task, { ...oo, role });
      lj(ev, r); record(r, rounds);
      // v4.6: the retry gets the leads of the review that stopped before its verdict.
      if (!r.verdict) { r = await runGateCritic(ctx, task, { ...oo, role, leads: r.leads }); lj(ev + "_retry", r); record(r, rounds); }
      // v4.19: a review's box is kept when its report is its own and final (not an unfinished ACCEPT, not a design ACCEPT turned into a REJECT)
      const b = r.verdict && !r.forced && !r.raw?.overridden ? boxOf(role as Level, r.raw) : "";
      if (b) { boxes[role as Level] = b; log({ ev: "box", round: rounds, level: role, text: b }); }
      // a design ACCEPT turned into a REJECT found a gap in the construction its last box described: that box no longer holds
      else if (role === "design" && r.raw?.overridden && boxes.design) { delete boxes.design; log({ ev: "box", round: rounds, level: role, text: "", cleared: true }); }
      return r;
    };
    // one sieve: "pass", or the run that rejects (a run without a verdict rejects, except the design review's)
    const sieve = async (s: Stage, fin: boolean, conflict = ""): Promise<any> => {
      const ev = (s === "critic" ? "critic" : s) + (fin ? "_final" : "") + (conflict ? "_conflict" : "");
      if (s === "design") {
        const r = await runOne("design", conflict ? { conflict } : {}, ev);
        if (!r.verdict) { log({ ev: "design_no_verdict", round: rounds, note: r.note }); return "pass"; }
        if (String(r.raw?.use ?? "").trim()) usedBy = clip(r.raw.use, 600);
        if (r.verdict.verdict === "ACCEPT") { acceptedAt.design = repairs; return "pass"; }
        return r;
      }
      if (s === "critic") {
        const o = { ...(lastCases ? { lastCases } : {}), ...(pendingFound ? { repairFound: clip(pendingFound, 3000) } : {}), ...(usedBy ? { usedBy } : {}) };
        const r = await runOne("critic", o, ev);
        pendingFound = "";
        const dropped = dropWrongChecks(r.raw?.wrong_checks);
        if (dropped.length || (Array.isArray(r.raw?.wrong_checks) && r.raw.wrong_checks.length))
          log({ ev: "wrong_checks", round: rounds, given: r.raw?.wrong_checks, dropped });
        if (r.verdict && r.verdict.verdict === "ACCEPT" && !(fin && r.forced)) {
          lastCriticRaw = r.raw; lastCriticForced = !!r.forced;
          if (!r.forced) acceptedAt.critic = repairs;
          return "pass";
        }
        return r.forced ? { ...r, verdict: null, note: "forced ACCEPT discarded" } : r;
      }
      const r = await runOne("adversary", { first: lastCriticRaw, firstForced: lastCriticForced }, ev);
      return r.verdict && r.verdict.verdict === "ACCEPT" ? "pass" : r;
    };
    const order: Stage[] = (["design", "critic", "adversary"] as Stage[]).filter((s) => (s !== "design" || DESIGN) && (s !== "adversary" || ADVERSARY));
    // v4.19: a conflict not arbitrated is about a cause: the first review judges it (wrong_checks), so a pass that would start at the adversary
    // starts at the first review (otherwise it would see it only at the final validation, after the adversary found the same cause again)
    const from0 = order.includes(resumeAt) ? resumeAt : order[0];
    const from: Stage = conflict && !arbitrate && from0 === "adversary" && order.includes("critic") ? "critic" : from0;
    let r: any = "pass", by: Stage = from;
    if (arbitrate) {
      log({ ev: "pass", round: rounds, from: "design", conflict: true, repairs, acceptedAt: { ...acceptedAt } });
      by = "design"; r = await sieve("design", false, conflict);
      arbitratedRound = causesRound;
      if (r === "pass") {
        // the causes the repair has not made hold yet go back to it, with the frame as the design review left it
        const still = lastRepairCauses.map((c: any) => { const v = c.cmd ? runCheck(c.cmd) : { code: null }; return { ...c, valid: v.code === 1, code: v.code }; })
          .filter((c: any) => !c.cmd || c.code !== 0);
        log({ ev: "conflict_answered", round: rounds, causes: still.length, of: lastRepairCauses.length });
        if (still.length) { continued = true; causes = still; }
      }
    }
    if (!continued && r === "pass") {
      log({ ev: "pass", round: rounds, from, repairs, acceptedAt: { ...acceptedAt } });
      for (const s of order.slice(order.indexOf(from))) { if (arbitrate && s === "design") continue; by = s; r = await sieve(s, false); if (r !== "pass") break; }
    }
    if (!continued && r === "pass") {
      // the final validation: the sieves before the adversary, each only if a repair came after its last ACCEPT
      for (const s of order.filter((x) => x !== "adversary")) {
        if ((acceptedAt[s] ?? -1) >= repairs) continue;
        log({ ev: "final_validation", round: rounds, stage: s, repairs, acceptedAt: acceptedAt[s] ?? null });
        by = s; r = await sieve(s, true); if (r !== "pass") break;
      }
    }
    if (continued) {
      // resumeAt stays the sieve whose causes these are
      diagnosis = "";
    } else if (r === "pass") {
      finished = true;
      log({ ev: "end", why, outcome: "ACCEPT" });
      reset();
      if (why === "settle" || why === "stuck") return;
      return { entries: [...(event.entries || []), msg(STOP_NOW)], continue: true };
    } else {
    resumeAt = by;
    log({ ev: "rejected_by", round: rounds, stage: by, verdict: r.verdict?.verdict ?? null });
    if (!r.verdict) {
      // v4.2: no verdict twice = the work is not verified; it goes back to the worker instead of ending unverified.
      log({ ev: "no_verdict_reject", why, note: r.note });
      diagnosis = NOVERDICT_DIAG;
    } else if (by === "design") {
      // a report without what the construction is built on, what uses it or its gap goes the way of a diagnosis
      design = ["decides_with", "use", "gap"].every((k) => String(r.raw?.[k] ?? "").trim()) ? r.raw : null;
      diagnosis = r.verdict.diagnosis;
    } else {
      diagnosis = r.verdict.diagnosis;
      // v4.7: what this REJECT found wrong is shown to the next first review
      const ws = Array.isArray(r.raw?.wrong_results) ? r.raw.wrong_results : [];
      lastCases = ws.slice(0, 12).map((w: any) => "- " + clip(w?.case, 300) + " -> observed: " + clip(w?.observed, 200) + "; expected: " + clip(w?.expected, 200)).join("\n");
      causes = causesOf(r.raw?.causes).slice(0, 8).map((c: any) => {
        const cmd = String(c.check ?? "").trim();
        const v = cmd ? runCheck(cmd) : { code: null, ms: 0, tail: "" };
        return { ...c, cmd, valid: v.code === 1, code: v.code };
      });
      log({ ev: "causes", round: rounds, n: causes.length, checks: causes.map((c: any) => ({ code: c.code, cmd: c.cmd.slice(0, 160), mechanism: clip(c.mechanism, 600) })) });
      for (const c of causes) if (c.valid && !knownChecks.some((k) => k.cmd === c.cmd)) knownChecks.push({ cmd: c.cmd, round: rounds });
      if (causes.length) causesRound = rounds;
    }
    }
  }
  if (overBudget()) {
    // Time budget spent: the task ends on this diagnosis, no new worker.
    finished = true;
    log({ ev: "end", why, outcome: "BUDGET_REJECT", elapsedS: Math.round((Date.now() - taskT0) / 1000), diagnosis: diagnosis.slice(0, 4000) });
    reset();
    if (why === "settle" || why === "stuck") return;
    return { entries: [...(event.entries || []), msg(STOP_NOW)], continue: true };
  }
  const cut = stop === "length" ? LENGTH_ADVICE : "";
  reset();
  repairs++;
  if (MODE === "fresh") {
    const head = noAction ? NOACTION_HEAD : "A previous attempt at this task did not pass an independent review (" + why + "). The container keeps the files it produced.";
    const summary = design ? designRepairText(design, task)
      : causes.length ? repairText(causes, task, continued)
      : "TASK STATEMENT (you are working on this task):\n" + task + "\n\n" + head + "\n\n" + cut + "REVIEW DIAGNOSIS: " + diagnosis + frameBlock() +
        "\n\nThe review's files are in /tmp/critic_work.\n\nInspect the current state. Each wrong result is an example of a cause: fix the cause, " +
        "check the other inputs it covers the way the review did, then finish.";
    lastRepairKind = design ? "design" : causes.length ? "causes" : "diagnosis";
    if (causes.length) lastRepairCauses = causes;
    log({ ev: "repair_message", round: rounds, kind: continued ? "causes_continued" : lastRepairKind, chars: summary.length });
    return { entries: [...(event.entries || []), { type: "compaction", summary, firstKeptEntryId: null }], continue: true };
  }
  const text = cut + (noAction ? NOACTION_HEAD : "An independent review of your work against the task statement found a problem.") + "\n\nDIAGNOSIS: " + diagnosis +
    "\n\nThe task is not finished. Address this, verify your fix by running it, then finish.";
  return { entries: [...(event.entries || []), msg(text)], continue: true };
}

// ---- review-only bench ----
function seed(): number {
  if (!BENCH_SEED) return 0;
  let out = "", rc = 0;
  try { out = String(execSync(BENCH_SEED, { shell: "/bin/bash", timeout: 1_800_000, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 })); }
  catch (e: any) { rc = Number(e?.status ?? 1); out = String(e?.stdout || "") + String(e?.stderr || e?.message || ""); }
  log({ ev: "bench_seed", rc, tail: out.slice(-600) });
  return rc;
}
async function bench(text: string, ctx: any): Promise<void> {
  task = text; taskT0 = Date.now();
  log({ ev: "bench_start", n: BENCH_N, chars: task.length, seed: BENCH_SEED.slice(0, 200), cwd: process.cwd() });
  seed();
  let benchFirst: any = null;
  if (BENCH_ROLE === "adversary") {
    try { benchFirst = JSON.parse(fs.readFileSync(BENCH_FIRST, "utf8")); } catch (e: any) { log({ ev: "error", where: "bench_first", error: String(e?.message || e) }); return; }
  }
  const sig0 = workSig();
  const counts: Record<string, number> = {};
  for (let i = 1; i <= BENCH_N; i++) {
    try { fs.rmSync("/tmp/critic_work", { recursive: true, force: true }); } catch {}
    const t = Date.now();
    let r: any = { verdict: null, bash: 0, note: "" };
    try { r = benchFirst ? await runGateCritic(ctx, task, { role: "adversary", first: benchFirst, firstForced: false }) : await runGateCritic(ctx, task); }
    catch (e: any) { r = { verdict: null, bash: 0, note: "exception: " + String(e?.message || e) }; }
    const first = benchFirst ? "GIVEN" : (r.verdict?.verdict || "NONE") + (r.forced ? " (unfinished)" : "");
    let adv = "";
    if (ADVERSARY && !benchFirst && r.verdict?.verdict === "ACCEPT") {
      log({ ev: "bench_first", i, verdict: first, bash: r.bash, guard: r.guard || "", secs: Math.round((Date.now() - t) / 1000) });
      let a: any = { verdict: null, bash: 0, note: "" };
      try { a = await runGateCritic(ctx, task, { role: "adversary", first: r.raw, firstForced: !!r.forced }); } catch (e: any) { a = { verdict: null, bash: 0, note: "exception: " + String(e?.message || e) }; }
      adv = a.verdict?.verdict || "NONE";
      if (r.forced) adv += " (first unfinished)";
      r = a;
    }
    const rawReport = r.raw;
    if (r.forced) r = { ...r, verdict: null, note: "forced ACCEPT discarded" };
    const v = r.verdict?.verdict || "NONE";
    counts[v] = (counts[v] || 0) + 1;
    log({ ev: "bench", i, verdict: v, first, adversary: adv || undefined, note: r.note, bash: r.bash, stop: r.stop, out: r.out, guard: r.guard || "", secs: Math.round((Date.now() - t) / 1000),
      changed: workSig() !== sig0, evidenceN: r.verdict?.evidence?.length, evidenceFailed: r.verdict?.evidence?.filter((e: any) => !e.ok).length,
      diagnosis: r.verdict?.diagnosis?.slice(0, 4000), notes: r.verdict?.notes?.slice(0, 4000), report: rawReport });
  }
  log({ ev: "bench_end", counts, secs: Math.round((Date.now() - taskT0) / 1000) });
}

// v4.20 (g78): the state of an earlier run at its repair message; returns the repair message, or "" when the state cannot be used
export function resumeFromState(file: string): string {
  const st = JSON.parse(fs.readFileSync(file, "utf8"));
  rounds = Number(st.rounds || 0); repairs = Number(st.repairs || 0);
  if (["design", "critic", "adversary"].includes(st.resumeAt)) resumeAt = st.resumeAt;
  for (const k of Object.keys(st.acceptedAt || {})) acceptedAt[k] = Number(st.acceptedAt[k]);
  for (const k of ["design", "critic", "adversary"]) if (String(st.boxes?.[k] ?? "").trim()) boxes[k as Level] = String(st.boxes[k]);
  knownChecks = (Array.isArray(st.knownChecks) ? st.knownChecks : []).filter((k: any) => String(k?.cmd ?? "").trim())
    .map((k: any) => ({ cmd: String(k.cmd), round: Number(k.round || 0) }));
  usedBy = String(st.usedBy ?? ""); pendingFound = String(st.pendingFound ?? ""); lastCases = String(st.lastCases ?? "");
  lastCriticRaw = st.lastCriticRaw ?? null; lastCriticForced = !!st.lastCriticForced;
  causesRound = Number(st.causesRound || rounds); lastRepairKind = String(st.lastRepairKind || "causes");
  const causes = causesOf(st.causes).slice(0, 8).map((c: any) => {
    const cmd = String(c.check ?? "").trim();
    const v = cmd ? runCheck(cmd) : { code: null, ms: 0, tail: "" };
    return { ...c, cmd, valid: v.code === 1, code: v.code };
  });
  lastRepairCauses = causes;
  log({ ev: "resume_state", file, rounds, repairs, resumeAt, acceptedAt: { ...acceptedAt }, boxes: Object.keys(boxes), knownChecks: knownChecks.length,
    causes: causes.map((c: any) => ({ code: c.code, cmd: c.cmd.slice(0, 160) })), pendingFound: pendingFound.length });
  if (!causes.length) return "";
  const summary = repairText(causes, task);
  log({ ev: "repair_message", round: rounds, kind: "causes_resumed", chars: summary.length });
  return summary;
}

export default function (pi: ExtensionAPI) {
  if (BENCH_N > 0) {
    let done = false;
    pi.on("input", async (event: any, ctx: any) => {
      if (done) return { action: "handled" };
      done = true; finished = true;
      try { await bench(String(event?.text || ""), ctx); } catch (e: any) { log({ ev: "error", where: "bench", error: String(e?.message || e) }); }
      return { action: "handled" };
    });
    return;
  }
  // v4.4: reasoning budget and output cap of a worker turn, added to each request (vLLM's own limit stays as the last net).
  let capLogged = false;
  pi.on("before_provider_request", (event: any) => {
    const p = event?.payload;
    if (!p || typeof p !== "object") return;
    const q: any = { ...p };
    const field = "max_tokens" in p ? "max_tokens" : "max_completion_tokens" in p ? "max_completion_tokens" : "";
    const from = field ? Number(p[field]) : undefined;
    if (WORKER_MAX_TOKENS > 0 && field && from! > WORKER_MAX_TOKENS) q[field] = WORKER_MAX_TOKENS;
    if (WORKER_THINK_BUDGET > 0 && !("thinking_token_budget" in p)) q.thinking_token_budget = WORKER_THINK_BUDGET;
    if (!capLogged) {
      capLogged = true;
      log({ ev: "cap", field: field || "none", from, to: field ? q[field] : undefined, thinking_token_budget: q.thinking_token_budget,
        keys: field ? undefined : Object.keys(p).join(",") });
    }
    return q;
  });
  // v4.4: what the model sees of its earlier reasoning (the session itself is unchanged).
  const shortened = new Map<string, string>();
  pi.on("context", (event: any) => {
    const msgs: any[] = event?.messages || [];
    let changed = false;
    for (const m of msgs) {
      if (m?.role !== "assistant" || !Array.isArray(m.content)) continue;
      const cut = m.stopReason === "length";
      m.content.forEach((b: any, i: number) => {
        // the reasoning, and the answer text of a turn (a turn can go on reasoning in its answer after its reasoning is closed)
        const f = b?.type === "thinking" ? "thinking" : b?.type === "text" ? "text" : "";
        if (!f || typeof b[f] !== "string" || b[f].length < 4000) return;
        const key = String(m.timestamp ?? "") + ":" + i + ":" + b[f].length;
        let t: string = shortened.get(key) ?? "";
        if (!shortened.has(key)) {
          const r = shorten(b[f]);
          t = r.kind === "runaway" || (r.kind === "long" && cut) ? r.text : String(b[f]);
          shortened.set(key, t);
          if (t !== b[f]) log({ ev: "context_trim", block: f, kind: r.kind, cut, from: b[f].length, to: t.length });
        }
        if (t !== b[f]) { b[f] = t; changed = true; }
      });
    }
    return changed ? { messages: msgs } : undefined;
  });

  if (RESUME_STATE) {
    // The first input is the task statement: install the earlier state, then the worker starts on the repair it was sent.
    let started = false;
    pi.on("input", async (event: any) => {
      if (started) return { action: "continue" };
      started = true;
      task = String(event?.text || ""); taskT0 = Date.now();
      log({ ev: "task", chars: task.length, budgetS: TASK_MAX_S, start: "resume" });
      try {
        const rc = seed();
        if (rc !== 0) log({ ev: "error", where: "resume", error: "seed rc=" + rc + " (going on)" });
        const text = resumeFromState(RESUME_STATE);
        if (!text) { log({ ev: "error", where: "resume", error: "no cause in the state: the worker starts on the task" }); return { action: "continue" }; }
        return { action: "transform", text };
      } catch (err: any) { log({ ev: "error", where: "resume", error: String(err?.message || err) }); return { action: "continue" }; }
    });
  } else if (START_REVIEW) {
    // The first input is the task statement: install the earlier deliverable, review it, then let the worker go on if needed.
    let started = false;
    pi.on("input", async (event: any, ctx: any) => {
      if (started) return { action: "continue" };
      started = true;
      task = String(event?.text || ""); taskT0 = Date.now();
      log({ ev: "task", chars: task.length, budgetS: TASK_MAX_S, start: "review" });
      try {
        const rc = seed();
        if (rc !== 0) { log({ ev: "error", where: "start_review", error: "seed failed rc=" + rc }); return { action: "continue" }; }
        const r: any = await review("start", { entries: [], context: { contextMessages: [] } }, ctx, "");
        if (finished || !r) return { action: "handled" };
        const e = (r.entries || []).find((x: any) => x?.type === "compaction" || x?.type === "custom_message");
        const text = e?.type === "compaction" ? e.summary : e ? "TASK STATEMENT (you are working on this task):\n" + task + "\n\n" + e.content : "";
        return text ? { action: "transform", text } : { action: "continue" };
      } catch (err: any) { log({ ev: "error", where: "start_review", error: String(err?.message || err) }); return { action: "continue" }; }
    });
  }
  pi.on("message_start", async (event: any) => {
    const m = event?.message;
    if (!task && m?.role === "user") { task = textOf(m); taskT0 = Date.now(); log({ ev: "task", chars: task.length, budgetS: TASK_MAX_S }); }
  });

  pi.on("turn_end", async (event: any, ctx: any) => {
    try {
      if (finished) return;
      if (rounds >= MAX_ROUNDS) {
        // No review left: once the time budget is spent, the worker is told to stop.
        if (!overBudget()) return;
        finished = true;
        log({ ev: "end", why: "budget", outcome: "BUDGET_MAX_ROUNDS", elapsedS: Math.round((Date.now() - taskT0) / 1000) });
        return { entries: [...(event.entries || []), msg(STOP_NOW)], continue: true };
      }
      const m = event?.message;
      if (Array.isArray(m?.content)) {
        let progressed = false;
        for (const b of m.content) if (b?.type === "toolCall") { calls.push(norm(b.name + " " + JSON.stringify(b.arguments || {}))); progressed = true; }
        if (progressed) resumes = 0;
      }
      for (const r of event?.toolResults || []) results.push(norm(textOf(r).split("[Reminder:")[0]));
      calls = calls.slice(-LOOP_K);
      results = results.slice(-LOOP_K);
      let why = "";
      const lk = loopKind();
      if (lk) why = "loop-" + lk;
      else if (overBudget()) why = "budget";
      else if (SLICE_S > 0 && (Date.now() - t0) / 1000 > SLICE_S) why = "time";
      if (!why) return;
      log({ ev: "trigger", why, turn: event?.turnIndex });
      return await review(why, event, ctx, String(m?.stopReason || ""));
    } catch (e: any) { log({ ev: "error", where: "turn_end", error: String(e?.message || e) }); }
  });

  pi.on("agent_before_settle", async (event: any, ctx: any) => {
    try {
      const msgs: any[] = event?.context?.contextMessages || [];
      if (!task) { const u = msgs.find((m) => m?.role === "user"); if (u) { task = textOf(u); taskT0 = taskT0 || Date.now(); } }
      const last = [...msgs].reverse().find((m) => m?.role === "assistant");
      const stop = String(last?.stopReason || "");
      log({ ev: "before_settle", outcome: event?.outcome, stop, accepted: finished, taskChars: task.length });
      if (finished || event?.outcome === "aborted" || !task) return;
      const kind = interruption(last);
      if (kind) {
        const sig = workSig();
        if (sig !== lastSig) { stuck = 0; lastSig = sig; }
        stuck++;
        const rep = repetitive(last);
        const th = thinkingOf(last);
        const info = { kind: kind === "length" ? "length:" + cutKind(last) : kind, resumes: resumes + 1, stuck, out: last?.usage?.output,
          repetitive: rep, thinking: th.length, tail: th.slice(-300),
          error: kind === "error" ? String(last?.errorMessage || "").slice(0, 300) : undefined };
        // v4.4: a repeating reasoning is resumed with advice (its tail is removed from the context), not reviewed at once.
        const isStuck = kind !== "error" && stuck >= STUCK_MAX;
        if (isStuck && !overBudget()) {
          log({ ev: "stuck", ...info, cwd: process.cwd() });
          return await review("stuck", event, ctx, stop);
        }
        if (resumes < RESUME_MAX && !overBudget()) {
          resumes++;
          log({ ev: "resume", ...info });
          return { entries: [...(event.entries || []), msg(resumeText(kind, last))], continue: true };
        }
      }
      return await review("settle", event, ctx, stop);
    } catch (e: any) { log({ ev: "error", where: "settle", error: String(e?.message || e) }); }
  });
}
