// gate_critic.ts v3.9g78 - (g78: a box is kept whole, never cut; the adversary's box carries what holds and what does not at its level, from its attacks and from the last box of its kind)
// gate_critic.ts v3.9g77 - (g77: one box per level of review, kept by the orchestrator: a review gets the boxes above it as its frame, taken as right, and its own as the last review of its kind wrote it, not checked; the design review gets a conflict a repair reported with the construction; the adversary keeps its bench (tools.md, its judge, the scripts that run the collections) in /tmp/critic_work/bench for the next adversary)
// gate_critic.ts v3.9g76 - (g76: the first review is told the real user of the result that the design review found: opts.usedBy)
// gate_critic.ts v3.9g75g - (g75g: "allowlist" in place of "list" in the design report and its check)
// gate_critic.ts v3.9g75f - independent critic for the finish gate. Input: task statement. Output: verdict + report.
// v3.9g75f (after g75e): the design report names what the real user follows and what the means implements by its documentation, and
// its ACCEPT must follow from those fields (designAcceptOk; asked once, then overridden to a REJECT); a repetition is the same command
// with the same output, and the first one lets the review go on (REPEAT_WAIT); a cause's check must work on its own, later.
// v3.9g75e: the design review is a review of its own (role "design"), run by the orchestrator before the first review: it reads
// the statement, the code and the user's files, runs nothing, and answers with one JSON report (use, runs_in, decides_with,
// checked_with, verdict, and for a REJECT: gap, decide_with_instead, check_with). Its use.json/assumptions.json steps, the
// checks with stand-ins, the merge of its broken assumptions into the first review and the disputes step (g75-g75d) are gone.
// The notes below on g75-g75c describe what was removed.
// v3.9g75: before the first review, a design review in a session of its own (levels N3 and N2): how the output is used and
// where the deliverable runs (use.json), then what its results rely on that the statement does not guarantee, each with a
// check that tries to break it (assumptions.json). The harness runs those checks; an assumption whose check exits 1 is a
// wrong result of the first review and a cause of its REJECT. The first review itself runs unchanged, in a fresh session
// that sees nothing of the design review.
// v3.9g75c: a check of the design review is shown to be able to pass: it takes the program to run in place of the deliverable
// as its argument, and with a stand-in that gives the outputs its author judges right it must exit 0 (the harness runs both).
// An assumption is broken only when its check exits 1 on the deliverable and 0 on the stand-in. The cause sent to the repair
// asks for the results to hold without relying on the assumption, with the other inputs the author names as untested.
// v3.9g75c: when the last repair says that checks of earlier reviews cannot pass, the first review, after its report, makes for
// each a stand-in that gives the outputs it judges right and runs the check with it (disputes.json). The harness runs those
// stand-ins; the orchestrator keeps a check that exits 0 with one, and drops it only when it does not and the review agrees.
// v3.9b: verdict is ACCEPT or REJECT (as in v3.8); guards against repeated commands, runaway reviews, long commands
// (the command is stopped, the review goes on) and answers cut off at the output limit while writing a command;
// processes left by the critic are stopped at the end of the review; full verdict returned for logging.
// v3.9g60: the reasoning of one answer is limited to GATE_CRITIC_THINK_BUDGET tokens by vLLM (thinking_token_budget, sent by
// Pi from the session's thinking budgets): at the budget the reasoning is closed and the reviewer answers or acts. The
// reasoning and the answer are also watched while they are produced: text that repeats itself is stopped at once, and a
// reasoning still running past GATE_CRITIC_SOFT_CHARS (only if the budget was not applied) too; the reviewer gets back the
// useful part and what to do instead.
// "Run your planned checks now" comes before "do not run more commands". A first review's ACCEPT given in a forced
// report goes to the adversary as unfinished instead of being discarded; the adversary's forced ACCEPT is still discarded.
import { createAgentSession, DefaultResourceLoader, SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";
import * as fs from "fs";
import * as path from "path";
import { spawnSync } from "child_process";
import { ratio, runawayTail, runawaySpan, shorten } from "./runaway";

export type VerdictKind = "ACCEPT" | "REJECT";
export interface Verdict {
  verdict: VerdictKind;
  diagnosis: string;
  evidence: { check: string; observed: string; ok: boolean }[];
  notes: string;
}
export interface Run {
  verdict: Verdict | null; bash: number; note: string; stop?: string; out?: number; salvage?: string;
  guard?: string; killed?: string[]; raw?: any; forced?: boolean; leads?: string;
}
// v3.9g59: the adversary is a second reviewer, run after an ACCEPT, that builds the situations that could break the work.
export interface ReviewOpts { role?: "critic" | "adversary" | "design"; first?: any; firstForced?: boolean; leads?: string; lastCases?: string; repairFound?: string;
  usedBy?: string; frame?: string; conflict?: string }

// v3.9g77: one box per level of review, a field of its report that it rewrites at each pass; the orchestrator keeps the last one.
// A level below takes the levels above it as right: it does the work or reports a problem they cause (user, 30/11). A review gets
// the boxes above it as its frame and its own box as the last review of its kind wrote it (not checked), never the boxes below.
// The adversary's field is not "attacks": the harness writes its rows there (v.attacks = attacksOf()).
export type Level = "design" | "critic" | "adversary";
export const LEVELS: { role: Level; field: string; label: string }[] = [
  { role: "design", field: "construction", label: "Construction" },
  { role: "critic", field: "contract_and_sweep", label: "Contract and sweep" },
  { role: "adversary", field: "attacks_summary", label: "Attacks" }];
export type Boxes = Partial<Record<Level, string>>;
const has = (b: Boxes, l: Level) => !!String(b[l] ?? "").trim();
export function boxOf(role: Level, raw: any): string {
  const l = LEVELS.find((x) => x.role === role);
  const v = l ? raw?.[l.field] : "";
  return String(typeof v === "string" ? v : v ? JSON.stringify(v) : "").replace(/\s+/g, " ").trim();
}
export function reviewFrameText(role: Level, b: Boxes): string {
  const i = LEVELS.findIndex((l) => l.role === role);
  if (i < 0) return "";
  const me = LEVELS[i], above = LEVELS.slice(0, i).filter((l) => has(b, l.role)), parts: string[] = [];
  if (above.length) parts.push("THE FRAME FROM THE REVIEWS ABOVE YOURS (take it as right):\n" + above.map((l) => "- " + l.label + ": " + b[l.role]).join("\n") +
    "\nYour level starts from it. When a wrong result you found is caused by it, report the wrong result as usual and say in your \"" + me.field + "\" how the frame causes it.");
  if (has(b, me.role)) parts.push("YOUR LEVEL, as the last review of your kind wrote it (not checked):\n- " + me.label + ": " + b[me.role] +
    "\nJudge it as you judge the work, and rewrite it in \"" + me.field + "\".");
  return parts.join("\n\n");
}
export function repairFrameText(b: Boxes): string {
  const ls = LEVELS.filter((l) => has(b, l.role));
  return ls.length ? "THE FRAME OF THIS WORK, by level (written by the reviews; take it as right):\n" + ls.map((l) => "- " + l.label + ": " + b[l.role]).join("\n") : "";
}
export function conflictText(c: string): string {
  return "THE LAST REPAIR REPORTS A CONFLICT with the construction (written by the work, not checked):\n" + c +
    "\nJudge it at your level. If the construction is too narrow for this cause, write in \"construction\" one that covers it. If it holds, keep it: the cause is then repaired within it.";
}

const DIR = "/tmp/critic-agent";
const LOGDIR = process.env.LOG_DIR || "/logs/agent";
const LOG = LOGDIR + "/critic_gate.log";
const HERE = typeof __dirname !== "undefined" ? __dirname : "";
const PROMPT_DIRS = [HERE, "/root/.pi/agent/extensions/lib"].filter(Boolean);
const TIMEOUT_MS = Number(process.env.GATE_CRITIC_TIMEOUT_MS || 86_400_000);
const TOOL_LIMIT_MS = Number(process.env.GATE_CRITIC_TOOL_S || 600) * 1000;
const MAX_CALLS = Number(process.env.GATE_CRITIC_MAX_CALLS || 120);
const MAX_MIN = Number(process.env.GATE_CRITIC_MAX_MIN || 120);
const REPEAT_K = 3;
// v3.9g60: reasoning budget of one answer (tokens), the net behind it (characters; measured 2.1 to 3.8 per token) and the
// number of restarts per review.
const SOFT_CHARS = Number(process.env.GATE_CRITIC_SOFT_CHARS || 60000);
const THINK_BUDGET = Number(process.env.GATE_CRITIC_THINK_BUDGET ?? 12000);
const THINK_MAX = Number(process.env.GATE_CRITIC_THINK_MAX || 4);
// Processes stopped after the last review (read by the gate for its log).
export const cleanup: { lastKilled: string[] } = { lastKilled: [] };

const FOLLOWUP = "Your previous answer ended without a verdict. Decide by the Verdict rule: every wrong result you observed from a contract operation goes in " +
  "wrong_results, and a non-empty wrong_results means REJECT. Give your final answer now as the complete JSON report described in Report. " +
  "You may run a few more commands if one decisive check is still missing.";
// v3.9g60: what happens to an ACCEPT given without further checks is said, as it is.
const UNFINISHED = "List the checks you did not run in missing. An ACCEPT given now is recorded as unfinished, and the work is reviewed again.";
const TEST_MSG = "You have not given your final answer yet. If checks you planned have not run, run them now as commands, a few at most; " +
  "do not work them out in your reasoning. Then answer with the complete JSON report described in Report.";
const LAST_MSG = "You have not given your final answer yet. Do not run more commands and do not deliberate further. " +
  "Write your final answer now, as text, as the complete JSON report described in Report, from what you have already observed. " +
  "Every wrong result you observed from a contract operation goes in wrong_results, and a non-empty wrong_results means REJECT. " + UNFINISHED;
// v3.9g54: checks on an ACCEPT report, each asked at most once (a REJECT is never questioned: it only costs time).
const REPORT_FIELDS = ["contract", "sweep", "wrong_results", "dismissed", "missing"];
// v3.9g55: an answer with a verdict but an unreadable JSON report is asked to resend it (seen: "cases_run":42852 checks over ...").
export function unreadableWhy(text: string): string | null {
  if (!/"verdict"\s*:/.test(text) || extractVerdict(text)) return null;
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a < 0 || b <= a) return "the JSON object is not complete";
  const s = text.slice(a, b + 1);
  try { JSON.parse(s); return "the verdict is not a top-level field of one JSON object"; } catch (e: any) {
    const msg = String(e?.message || "parse error"); const mm = /position (\d+)/.exec(msg); const pos = mm ? Number(mm[1]) : -1;
    return msg.replace(/\s+/g, " ").slice(0, 160) + (pos >= 0 ? "; the text there is " + JSON.stringify(s.slice(Math.max(0, pos - 60), pos + 40)) : "");
  }
}
export function acceptIssue(v: any, done: Set<string>): { kind: string; msg: string } | null {
  if (String(v?.verdict || "").toUpperCase() !== "ACCEPT") return null;
  const sw = v?.sweep && typeof v.sweep === "object" ? v.sweep : null;
  const lacking = REPORT_FIELDS.filter((k) => !(k in (v || {})));
  if (sw && sw.applies === true && !(Array.isArray(sw.choices) && sw.choices.length)) lacking.push("sweep.choices");
  if (sw && sw.applies === true && !(Array.isArray(sw.expected_from) && sw.expected_from.length)) lacking.push("sweep.expected_from");
  if (lacking.length && !done.has("fields")) return { kind: "fields", msg: "Your report is missing these fields: " + lacking.join(", ") +
    ". Answer again with the complete JSON report described in Report, filled from what you actually did." };
  const wr = Array.isArray(v?.wrong_results) ? v.wrong_results.filter((x: any) => x && (typeof x !== "string" || x.trim())) : [];
  const dm = Array.isArray(v?.dismissed) ? v.dismissed.filter((x: any) => x && (typeof x !== "string" || x.trim())) : [];
  if (wr.length && !done.has("wrong")) return { kind: "wrong", msg: "Your report lists " + wr.length + " wrong result(s) but the verdict is ACCEPT. " +
    "By the Verdict rule, a non-empty wrong_results means REJECT. A case leaves wrong_results only with proof recorded in dismissed: a command that shows " +
    "your program was wrong, or a quote of the statement that excludes it. Answer again with the complete JSON report." };
  // v3.9g55: a dismissed case is a behaviour that differs from the reviewer's expectation: it is where to look, not noise.
  if (dm.length && !done.has("dismissed")) return { kind: "dismissed", msg: "Your report dismisses " + dm.length + " case(s) where the deliverable behaved " +
    "differently from what you expected. Proof is observed behaviour, never provenance: who wrote the code or when, whether it matches a reference, " +
    "or what someone else decided proves nothing about results. A behaviour that differs from your reference is where to look: write a sweep focused on it " +
    "and check whether it leads to a wrong result from a contract operation later in a sequence or combined with other operations. " +
    "Check each of these cases against every property of your contract, not only the one your check was about. " +
    "Then answer with the complete JSON report." };
  if (sw && sw.applies === true) {
    const fixed = (Array.isArray(sw.choices) ? sw.choices : []).filter((c: any) => /^\s*fixed\b/i.test(String(c?.how ?? ""))).map((c: any) => String(c?.choice ?? "?"));
    if (fixed.length && !done.has("fixed")) return { kind: "fixed", msg: "Your sweep makes fixed choices: " + fixed.join("; ") +
      ". A fixed choice hides every case it never makes. Make each of them random or enumerated, run the sweep again, then answer with the complete JSON report." };
    const own = (Array.isArray(sw.expected_from) ? sw.expected_from : []).filter((e: any) => /deliverable|its librar/i.test(String(e)) && !/\b(not|never|independent|instead of|rather than|without)\b/i.test(String(e)));
    if (own.length && !done.has("expected")) return { kind: "expected", msg: "Your sweep takes expected results from the deliverable or its libraries, which share its mistakes. " +
      "Replace that source with an independent one (the statement, a small reference that is obviously correct, or a real implementation), " +
      "run the sweep again, then answer with the complete JSON report." };
  }
  return null;
}
const TOOL_MSG = "Your last command ran for more than " + Math.round(TOOL_LIMIT_MS / 1000) + " seconds and was stopped. " +
  "Do not rerun it as is: use a faster check, a smaller input, or run it in the background with a time limit and read its output. Then finish your checks and answer with the JSON only.";
// v3.9g64: an answer without a verdict and without a command, while the review still has commands and time, does not end it.
const CONTINUE_MSG = "Your last answer has no verdict and ran no command, but your review is not finished: it still has commands and time. " +
  "Continue it: your next step is a command. Answer with the complete JSON report described in Report once your checks are done.";
const CONTINUE_MAX = 2;
// v3.9g68: the failing step is one the deliverable could survive (g67: it chose the final write, which no deliverable survives,
// and its REJECT pointed the user at handling a write error instead of a failure in the processing).
// v3.9g68: what the adversary is told after its steps, in the terms of its own prompt.
const ADV_REPORT_AGAIN = () => "Your last answer has no JSON report. " + wrongText() + "Answer with the JSON report described in Report; your answer is the JSON only.";
const ADV_LAST = () => "Do not run more commands. " + wrongText() + "Answer now with the JSON report described in Report; your answer is the JSON only. " +
  "List in missing what you did not get to test.";
// v3.9g67: the adversary works in six steps, one message each, each ending with a file the harness can see.
// - a requirement is a file of its own, not an item of a list (g62-g65: "force a failure" was skipped 5 times out of 5;
//   g66: as a boolean field of the plan it was filled with input errors);
// - every property of every row is judged "ok" or "wrong" from what the input and outputs hold after the run: no
//   "does not apply" and no "dismissed" (g66: the decisive row, a crash that left the input with its script, was marked
//   "does not apply" and dismissed by quoting the statement);
// - a row wrong only because the test was wrong is run again with a fixed test, not argued away.
export const ATTACK_DIR = "/tmp/critic_work/attack";
// v3.9g77: the adversaries' bench, kept from one adversary to the next (g76: step 3 took 3 h 10 of 4 h 18, mostly building and fixing
// its judge in /tmp/critic_work/attack, which the next adversary started without)
export const BENCH_DIR = "/tmp/critic_work/bench";
const stepPath = (k: number) => (STEP_FILES[k - 1] === "tools.md" ? BENCH_DIR : ATTACK_DIR) + "/" + STEP_FILES[k - 1];
// set when step 2 starts on a bench an earlier adversary left: its tools.md must be written again in this step
let benchSince = 0;
const SEARCH_URL = process.env.GATE_SEARCH_URL || "http://host.docker.internal:32768/search";
// v3.9g74d: the research turn of g58-g65 comes back, as it was, before the steps of the adversary. Removed in g66 with the
// steps (cost); since then no review found the defects that the public collections brought (g59-g62: <svg><style>, CDATA,
// <animate values=javascript:>), and the plans were written from memory (g74b bench: 0 of 3).
const RESEARCH = process.env.GATE_CRITIC_RESEARCH !== "0";
const RESEARCH_MAX_CALLS = Number(process.env.GATE_RESEARCH_MAX_CALLS || 80);
const RESEARCH_MAX_MIN = Number(process.env.GATE_RESEARCH_MAX_MIN || 25);
const RESEARCH_MSG = "Before you test, collect cases from the real world. Search the web for public collections of known failure cases, " +
  "attack or edge-case corpora, and conformance or test suites for this kind of program, and the known bugs and differences between " +
  "versions of the libraries and tools the work uses (a search engine answers at " + SEARCH_URL +
  "?q=<words>&format=json; you can also download from the internet directly). Download what is relevant into /tmp/critic_work/corpus " +
  "and check that it is usable. Do not test the work yet. When done, answer with one short line per collection: what it is, " +
  "where it comes from, how many cases. If nothing relevant exists, say so.";
const RESEARCH_END_MSG = "The collection step is over: do not download or search anything more. Answer now with one short line per " +
  "collection you have in /tmp/critic_work/corpus: what it is, where it comes from, how many cases.";
const STEP1 = "Step 1 of 8: the contract. Write " + ATTACK_DIR + "/contract.json, a list of the properties the statement requires of " +
  "the deliverable's results, each as {\"property\": \"a short name\", \"statement\": \"the words of the statement it comes from\"}: what must " +
  "be in the results, what must not, and what must stay unchanged. Take them from the statement only. Your next step is a command that writes this file.";
// v3.9g68: "install it there" (in /tmp/critic_work/tools) and "the deliverable cannot call it" ruled out the system package a
// program such as a browser is: g66 and g67 found no browser on the path and took a DOM library without trying to install one.
const STEP2 = "Step 2 of 8: the tools. If another program uses the deliverable's output (a browser renders it, a compiler builds it, a client " +
  "reads it), that program gives your expected results. If it is not in the container, install it with the system's package manager (for " +
  "example apt-get install -y chromium). A library that imitates it (a DOM library instead of a browser) is not that program: use one only if " +
  "the install command failed. Write " + BENCH_DIR + "/tools.md: the program, the command that runs it, and its output on a case you know is " +
  "wrong, showing that it detects it; or the install command you ran and the error it gave. The bench is kept for the testers after you. " +
  "A search engine answers at " + SEARCH_URL + "?q=<words>&format=json. Your next step is a command.";
const STEP2_AGAIN = "Step 2 of 8: the tools. Earlier testers left their bench in " + BENCH_DIR + ": tools.md names the program that uses the " +
  "deliverable's output, the command that runs it, and the scripts that run and judge the collections. It is the testers' common work, and it " +
  "is not checked. Run its judgment on a case you know is wrong and on one you know is right; where it fails, hangs or does not use that " +
  "program, improve it. Then add to tools.md what you changed and its outputs on those two cases. Your next step is a command.";
// v3.9g74e: the collections of the research turn are run as a step of their own, with a file the harness checks (g65: "The
// public cases you collected ... are attacks too: run all of them", with a report field `corpus`; g74d: put in the plan step as
// one more sentence, it was ignored, and the corpus served only as references for the situations the adversary imagined).
export const CORPUS_DIR = "/tmp/critic_work/corpus";
const STEP_COLL = "Step 3 of 8: the collections. Run every case of each collection you put in " + CORPUS_DIR + " through the deliverable, as " +
  "the collection gives it, and judge each output with the program of " + BENCH_DIR + "/tools.md, the same way for every case of a collection; many cases can " +
  "be judged in one run of that program. A case the program gave no result for (it hung, it failed, it timed out) is not right: fix the " +
  "program and run the case again, until it gives a result. Keep the scripts that run and judge the collections in " + BENCH_DIR + ", starting " +
  "from those already there, and write in tools.md how to run them. Write " + ATTACK_DIR + "/collections.json, one entry per collection: {\"collection\": \"...\", " +
  "\"path\": \"...\", \"cases\": how many ran, \"command\": \"...\", \"wrong\": [{\"case\": \"the case as it ran\", \"output\": \"what the " +
  "deliverable made of it\", \"property\": \"the property of contract.json it breaks\"}], \"unjudged\": [\"each case the program gave no result for\"]}, and an entry {\"path\": \"...\", \"skipped\": " +
  "\"why\"} for what in " + CORPUS_DIR + " holds no case to run (a document, an archive you extracted). Your next step is a command.";
// v3.9g73: a property that many inputs can break gets one situation per way (g72: "removes all JavaScript" got one catch-all row),
// and inputs read differently by the deliverable's own reading and by the program that uses its output (g72: comments, CDATA and
// <svg><style> passed four rounds; g61L: <noscript> in an attribute).
const STEP3 = "Step 4 of 8: the plan. Read the deliverable's code and what the user changed: a condition, an order, a shared structure, a call " +
  "to a library. Write " + ATTACK_DIR + "/plan.json, the situations that could make a property of contract.json false, each as " +
  "{\"situation\": \"...\", \"property\": \"...\", \"how_forced\": \"the exact inputs or sequence that produce it\"}, with at least one situation " +
  "per property; a property that many different inputs can break gets one situation for each way you find. Look at inputs at a boundary, one " +
  "mechanism used inside another, items that share a name or a place, operations interleaved or repeated, state left by earlier operations, and " +
  "inputs that the deliverable's own reading (a library that parses, decodes or converts them) and the program that uses its output read " +
  "differently. Your next step is a command that writes this file.";
const STEP4 = "Step 5 of 8: the attacks. Write a script in " + ATTACK_DIR + " that forces every situation of plan.json and writes " + ATTACK_DIR +
  "/results.json, one row per situation: {\"situation\": \"...\", \"command\": \"...\", \"observed\": \"...\", \"properties\": " +
  "{\"<each property of contract.json>\": \"ok\" or \"wrong\"}}. Judge every row against every property, from what the input and the outputs " +
  "hold after the run. When " + BENCH_DIR + "/tools.md names a program that uses the output, run it on the output, and on the input to compare: what it does and " +
  "what it shows decide. A wrong row also holds \"smallest\": the smallest input or sequence that still shows the wrong result, and \"output\": what the " +
  "deliverable made of that input, both quoted as they are. If a row is wrong only because your test was wrong, fix the test and run the row again. This step is done when every situation of plan.json has a row. Your next step is a command.";
// v3.9g71: step 5 asks for facts only, and the harness reads what the failed run left (g68, g69: both saw the input left with
// its script, then called the failure "artificial", "bs4 does not raise on valid HTML" (never tested), and judged it ok or
// rewrote it: the ok/wrong column was a verdict in disguise, the step gave no reason why a call that works here may fail,
// and "a correct deliverable can still meet the statement" was read as a hint that the expected judgment is ok).
// v3.9g73: one library call fails, and the deliverable's own handling runs as written (g72 round 3: the adversary made the fallback
// itself raise, so that no deliverable could pass: a fallback to the fallback would have been failed the same way).
const STEP5 = "Step 6 of 8: a failing step. The deliverable will run on inputs you cannot all try and with library versions you do not have: " +
  "a library call that never fails here can fail there, and you cannot show here that it never does. This step tests what the deliverable leaves " +
  "when one fails. In its code, pick one call to a library on the input, between reading it and writing the result (parsing, decoding, " +
  "converting), preferring one that no error handler covers. A deliverable can guard such a call, by catching the error and still removing or " +
  "changing what it must another way. Write a valid input that holds what the deliverable must remove or change, and keep an untouched copy of " +
  "it. Make that one call raise, in a copy of the deliverable or with a stand-in for the library, and nothing else: what the deliverable does " +
  "about the failure (an error handler, a fallback) is its own code and runs as written. Run it, with that call failing, on another copy of the input. " +
  "Write " + ATTACK_DIR + "/failure.json: {\"step\": \"the call you made fail\", \"how\": \"what you changed\", \"command\": \"...\", " +
  "\"input\": \"the path of the untouched copy\", \"must_change\": [\"each piece of the input the deliverable must remove or change, complete " +
  "(a whole element, line or value) and exactly as in the input\"], \"left_files\": [\"the path of each file that must hold the result, as the " +
  "run left it: the copy it ran on if the deliverable changes its input in place, otherwise its outputs\"]}. Your next step is a command.";
// v3.9g74: the causes of the wrong results, for whoever repairs the work (g72, g73: the worker repaired the example it was
// given and assumed the rest; the review named the cause only as wide as the cases it had tested). Given only when a wrong
// result exists. The check of each cause must exit 1 on the deliverable as it is.
export const CHECKS_DIR = "/tmp/critic_work/checks";
// v3.9g74b: each review keeps its checks in its own folder (the checks of earlier reviews are run again before each review).
let checksDir = CHECKS_DIR;
const causesWork = (judged: string, file: string) => "For each cause of these wrong results, find in the deliverable's code the " +
  "mechanism that produces them, then test the other inputs the same mechanism covers, the same way as " + judged + ". Write a check for each " +
  "cause: a command that runs the deliverable on copies of the inputs it breaks, judges them as " + judged + ", and exits 0 when every one is right " +
  "and 1 when one is wrong; it must work when it is run on its own later, once the processes you started are stopped. Keep it and the files " +
  "it needs in " + checksDir + "/<a name for the cause>/, and do not modify the deliverable or its inputs. Write " + file + ": [{\"mechanism\": \"what the deliverable's code does that produces the wrong results\", " +
  "\"covers\": \"the inputs this mechanism handles\", \"guarantee\": \"what must hold of the output for those inputs\", \"cases\": [\"each input you tested that it breaks, " +
  "with what the output does\"], \"untested\": [\"other inputs it may break that you did not test\"], \"check\": \"the command\"}]. " +
  "Your next step is a command.";
const STEP6 = () => "Step 7 of 8: the causes. " + wrongText() + causesWork("in steps 3 and 5", ATTACK_DIR + "/causes.json");
// v3.9g74b: the first review is asked for the causes of its REJECT only after its report (g74: asked for in its instructions,
// they were there before any search; the reviewer can prepare them from memory, or aim its search at them).
export const CAUSES_FILE = "/tmp/critic_work/causes.json";
const CAUSES_CALLS = Number(process.env.GATE_CRITIC_CAUSES_CALLS || 40);
// v3.9g74f: the collections step has its own allowance (g74e a: it took 64 of the 90 minutes and 81 commands, and the causes step never ran)
const COLL_MAX_CALLS = Number(process.env.GATE_COLL_MAX_CALLS || 120);
const COLL_MAX_MIN = Number(process.env.GATE_COLL_MAX_MIN || 75);
const CAUSES_MIN = Number(process.env.GATE_CRITIC_CAUSES_MIN || 30);
export const causesAsk = (ws: any[]) => "Your report is recorded. One more step: the causes. The wrong results of your report are:\n" +
  ws.slice(0, 12).map((w: any) => "- " + String(w?.case ?? "").slice(0, 300) + " -> observed: " + String(w?.observed ?? "").slice(0, 200) +
    "; expected: " + String(w?.expected ?? "").slice(0, 200)).join("\n") + "\n" + causesWork("in your checks", CAUSES_FILE);
const STEP7 = () => "Step 8 of 8: the report. " + wrongText() + "Answer with the JSON report described in Report; your answer is the JSON only.";
export const STEP_FILES = ["contract.json", "tools.md", "collections.json", "plan.json", "results.json", "failure.json", "causes.json"];
// v3.9g75e: the design review reads the statement, the code and the user's files, and answers with one JSON report whose
// fields are its steps (g75-g75d: two steps that ran the deliverable and wrote checks with stand-ins took up to 55 min, and
// its cases were judged from memory; the review of the construction is done by reading).
const DESIGN_FIELDS = ["use", "runs_in", "user_follows", "decides_with", "decides_with_implements", "implements_user_spec", "faithful_means_here",
  "result_written", "checked_with"];
// v3.9g75g: "list" let a list of what to remove pass the check (g75f): the only value accepted is "allowlist"
const DESIGN_REJECT_FIELDS = ["gap", "check_with"];
export const DESIGN_ASK = "Read the statement, the deliverable's code and the user's files, then answer with the JSON report.";
const DES_REPORT_AGAIN = "Your last answer has no JSON report. Answer with the JSON report described in Report; your answer is the JSON only.";
const yes = (x: any) => /^\s*yes\b/i.test(String(x ?? ""));
export const noneLike = (x: any) => /^\s*(none|no\b|n\/a|-|nothing)/i.test(String(x ?? "")) || !String(x ?? "").trim();
const written = (v: any) => String(v?.result_written ?? "").trim().toLowerCase().replace(/^"|"$/g, "");
// v3.9g75f: an ACCEPT follows from the report's own fields: the means implements the real user's specification, or no faithful means is
// installed and the result is written from a list (g75e: the review wrote that html.parser is "not fully HTML5-compliant", then accepted).
export function designAcceptOk(v: any): boolean {
  if (yes(v?.implements_user_spec)) return true;
  return noneLike(v?.faithful_means_here) && written(v).startsWith("allowlist") && !!String(v?.list_where ?? "").trim();
}
// what is missing from a design report, or what does not follow, asked for once (null when it is complete and consistent)
export function designReportIssue(v: any): string | null {
  const verdict = String(v?.verdict || "").toUpperCase();
  const need = [...DESIGN_FIELDS, ...(verdict === "REJECT" ? DESIGN_REJECT_FIELDS : []), ...(written(v).startsWith("allowlist") ? ["list_where"] : [])];
  const miss = need.filter((k) => !String(v?.[k] ?? "").trim());
  if (miss.length) return "Your report has no " + miss.join(", ") + ". Answer again with the complete JSON report described in Report, every field filled from what you read.";
  if (verdict === "ACCEPT" && !designAcceptOk(v)) return "Your verdict does not follow from your report: an ACCEPT needs implements_user_spec \"yes\", or " +
    "faithful_means_here none with result_written \"allowlist\" and list_where filled. A list of what to remove is not an allowlist. Answer again with the complete JSON report.";
  if (verdict === "REJECT" && noneLike(v?.decide_with_instead) && !String(v?.write_result ?? "").trim()) return "Your report has no write_result, which a " +
    "REJECT without a faithful means needs. Answer again with the complete JSON report.";
  return null;
}
// an ACCEPT that still does not follow from its fields becomes a REJECT told by those fields
export function designOverride(v: any): any {
  if (String(v?.verdict || "").toUpperCase() !== "ACCEPT" || designAcceptOk(v)) return v;
  const f = (k: string) => String(v?.[k] ?? "").trim();
  return { ...v, verdict: "REJECT", overridden: true,
    gap: "it decides with " + f("decides_with") + ", which implements " + (f("decides_with_implements") || "something else") + ", not " +
      (f("user_follows") || "what the real user follows") + "; its result is " + (f("result_written") || "not written from an allowlist"),
    decide_with_instead: noneLike(v?.faithful_means_here) ? "none" : f("faithful_means_here"),
    write_result: f("write_result") || "from an allowlist of what it writes, each in a form the real user reads in only one way, everything else escaped or dropped",
    check_with: f("check_with") || f("use") };
}
// the wrong results of a report, as objects
export function wrongList(v: any): any[] {
  return (Array.isArray(v?.wrong_results) ? v.wrong_results : []).map((w: any) => (typeof w === "string" && w.trim() ? { case: w } : w))
    .filter((w: any) => w && typeof w === "object");
}
// the top-level names of the corpus that a collection or a skipped entry must name (archives are left out)
export function corpusEntries(): string[] {
  try { return fs.readdirSync(CORPUS_DIR).filter((n) => !n.startsWith(".") && !/\.(tar\.gz|tgz|tar|zip|gz|bz2|xz)$/i.test(n)).sort(); } catch { return []; }
}
const corpusTop = (p: any) => String(p ?? "").trim().replace(/^\.?\/?(tmp\/critic_work\/corpus\/?)?/, "").replace(/^\/+/, "").split("/")[0];
const collRows = (x: any): any[] => (Array.isArray(x) ? x : Array.isArray(x?.collections) ? x.collections : []).filter((r: any) => r && typeof r === "object");
// the wrong cases of collections.json, as rows of results.json
function collectionWrongRows(): any[] {
  const c = readJson("collections.json");
  if (!c.ok) return [];
  const out: any[] = [];
  for (const e of collRows(c.val)) for (const w of (Array.isArray(e.wrong) ? e.wrong : [])) {
    if (!w || typeof w !== "object") continue;
    out.push({ situation: "collection " + String(e.collection ?? e.path ?? "") + ": " + String(w.case ?? "").slice(0, 160), command: e.command, observed: String(w.output ?? ""),
      properties: { [String(w.property || "what it must remove or change")]: "wrong" }, smallest: String(w.case ?? ""), output: String(w.output ?? "") });
  }
  return out;
}
type Json = { ok: boolean; val?: any; err?: string };
// v3.9g69: each file is frozen when its step ends; the report is judged on the frozen files (g68: a failing step judged
// "wrong" at the end of step 5 was rewritten during the report, after the harness said "fix the test", and the review accepted).
let FROZEN: Record<string, string> | null = null;
// the step the adversary is in (0 outside the steps)
let curStep = 0;
function parseAt(f: string, t: string): Json {
  try { return { ok: true, val: JSON.parse(t) }; } catch (e: any) { return { ok: false, err: f + " is not valid JSON (" + String(e?.message || e).slice(0, 120) + ")" }; }
}
function readJson(name: string): Json {
  const f = ATTACK_DIR + "/" + name;
  let t = "";
  if (FROZEN && name in FROZEN) t = FROZEN[name];
  else try { t = fs.readFileSync(f, "utf8"); } catch { return { ok: false, err: f + " does not exist yet" }; }
  return parseAt(f, t);
}
export function readJsonAt(f: string): Json {
  let t = "";
  try { t = fs.readFileSync(f, "utf8"); } catch { return { ok: false, err: f + " does not exist yet" }; }
  return parseAt(f, t);
}
const rows = (x: any): any[] => (Array.isArray(x) ? x : Array.isArray(x?.situations) ? x.situations : Array.isArray(x?.rows) ? x.rows : []).filter((r: any) => r && typeof r === "object");
const key = (s: any) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
export function propertiesOf(): string[] { const c = readJson("contract.json"); return c.ok ? rows(c.val).map((r: any) => String(r.property ?? "")).filter(Boolean) : []; }
// A judged row: every property of the contract is "ok" or "wrong".
function unjudged(row: any): string[] {
  const got = new Map(Object.entries(row?.properties || {}).map(([k, v]) => [key(k), String(v).trim().toLowerCase()]));
  return propertiesOf().filter((p) => !/^(ok|wrong)\b/.test(got.get(key(p)) || ""));
}
// What is missing from the file of a step, as the message that asks for it (null when the step is done).
export function stepIssue(step: number): string | null {
  const writeIt = " Your next step is a command that writes it.";
  const f = stepPath(step);
  if (step === 1) {
    const c = readJson("contract.json");
    if (!c.ok) return c.err + "." + writeIt;
    if (!propertiesOf().length) return f + " has no property." + writeIt;
  }
  if (step === 2) {
    let t = "";
    try { t = fs.readFileSync(f, "utf8"); } catch { return f + " does not exist yet." + writeIt; }
    if (t.trim().length < 20) return f + " is empty." + writeIt;
    try { if (benchSince && fs.statSync(f).mtimeMs < benchSince) return f + " is still as the earlier testers left it: add what you changed and the outputs on your two cases." + writeIt; } catch {}
  }
  if (step === 3) {
    const c = readJson("collections.json");
    if (!c.ok) return c.err + "." + writeIt;
    const es = collRows(c.val);
    const named = new Set(es.map((e: any) => corpusTop(e.path ?? e.collection)));
    const lacking = corpusEntries().filter((n) => !named.has(n));
    if (lacking.length) return "These entries of " + CORPUS_DIR + " are in no entry of " + f + ": " + JSON.stringify(lacking.slice(0, 8)) +
      ". Run the cases of each collection, or say why it holds none." + writeIt;
    const ran = es.filter((e: any) => !String(e.skipped ?? "").trim());
    const unrun = ran.filter((e: any) => !(Number(e.cases) > 0) || !String(e.command ?? "").trim());
    if (unrun.length) return unrun.length + " collection(s) of " + f + " have no \"cases\" run or no \"command\" (first: " +
      JSON.stringify(String(unrun[0].collection ?? unrun[0].path ?? "").slice(0, 120)) + "). Run all of their cases. Your next step is a command.";
    // v3.9g74f: a case without a result is run again with the program fixed (g74e a: DOMPurify case 128 hung the browser,
    // because its alert() blocked the page; the adversary called the hang "a browser bug" and the case right)
    const unjudgedCases = ran.flatMap((e: any) => (Array.isArray(e.unjudged) ? e.unjudged : e.unjudged ? [e.unjudged] : [])).filter((x: any) => String(typeof x === "string" ? x : JSON.stringify(x ?? "")).trim());
    if (unjudgedCases.length) return unjudgedCases.length + " case(s) of " + f + " have no result from the program (first: " +
      JSON.stringify(String(typeof unjudgedCases[0] === "string" ? unjudgedCases[0] : JSON.stringify(unjudgedCases[0])).slice(0, 160)) + "): a hang, a failure or a time-out is not a result. " +
      "Fix the program so that it gives one, run them again, and judge them. Your next step is a command.";
    const unquoted = ran.flatMap((e: any) => (Array.isArray(e.wrong) ? e.wrong : [])).filter((w: any) => !w || !String(w.case ?? "").trim() || !String(w.output ?? "").trim() || !String(w.property ?? "").trim());
    if (unquoted.length) return unquoted.length + " wrong case(s) of " + f + " lack \"case\", \"output\" or \"property\": quote the case as it ran and what the " +
      "deliverable made of it. Your next step is a command.";
  }
  if (step === 4) {
    const p = readJson("plan.json");
    if (!p.ok) return p.err + "." + writeIt;
    const covered = new Set(rows(p.val).map((r: any) => key(r.property)));
    const lacking = propertiesOf().filter((x) => !covered.has(key(x)));
    if (lacking.length) return "These properties of contract.json have no situation in plan.json: " + JSON.stringify(lacking.slice(0, 6)) + "." + writeIt;
  }
  if (step === 5) {
    const p = readJson("plan.json"), r = readJson("results.json");
    if (!r.ok) return r.err + "." + writeIt;
    const done = new Set(rows(r.val).map((x: any) => key(x.situation)));
    const todo = rows(p.val).map((x: any) => String(x.situation ?? "")).filter((x) => !done.has(key(x)));
    if (todo.length) return "These situations of plan.json have no row in results.json: " + JSON.stringify(todo.slice(0, 6).map((x) => x.slice(0, 120))) +
      ". Force them and add their rows. Your next step is a command.";
    // v3.9g72: a wrong row is reduced to its smallest case, quoted with the deliverable's output (g69 b: a REJECT on attributes
    // "dropped" by a whole-document comparison that looked only at the first <a> and <meta>; the deliverable kept them all).
    const unreduced = rows(r.val).filter((x: any) => isWrongRow(x) && (!String(x.smallest ?? "").trim() || !String(x.output ?? "").trim()));
    if (unreduced.length) return unreduced.length + " wrong row(s) of results.json have no \"smallest\" and \"output\" (first: " +
      JSON.stringify(String(unreduced[0].situation ?? "").slice(0, 120)) + "): reduce each to the smallest input that still shows the wrong result, " +
      "run the deliverable on it, and quote both. Your next step is a command.";
    const partial = rows(r.val).filter((x: any) => unjudged(x).length);
    if (partial.length) return partial.length + " rows of results.json do not judge every property of contract.json as \"ok\" or \"wrong\" (first: " +
      JSON.stringify(String(partial[0].situation ?? "").slice(0, 120)) + ", missing " + JSON.stringify(unjudged(partial[0]).slice(0, 4)) + "). Your next step is a command.";
  }
  if (step === 7) return causesShapeIssue(f, readJson("causes.json"), writeIt);
  if (step === 6) {
    const x = readJson("failure.json");
    if (!x.ok) return x.err + "." + writeIt;
    const o = failureOf();
    if (!o || !String(o.step ?? "").trim()) return f + " does not say which call you made fail." + writeIt;
    const inp = readText(String(o.input ?? ""));
    if (inp === null) return f + ": \"input\" is not the path of a file you kept (" + JSON.stringify(String(o.input ?? "").slice(0, 120)) + ")." + writeIt;
    const pieces = piecesOf(o);
    if (!pieces.length) return f + " has no \"must_change\": the pieces of the input the deliverable must remove or change." + writeIt;
    const absent = pieces.filter((t) => !holds(inp, t));
    if (absent.length) return "These pieces of \"must_change\" are not in " + String(o.input) + ": " + JSON.stringify(absent.slice(0, 3).map((t) => t.slice(0, 120))) +
      ". Quote each exactly as it is in the input." + writeIt;
    if (filesOf(o).includes(String(o.input).trim())) return f + ": \"left_files\" names the untouched copy; name the files the run left." + writeIt;
    // a file the run did not leave holds nothing: an absent output is not asked for again
    if (!filesOf(o).length) return f + " has no \"left_files\": the files that must hold the result, as the run left them." + writeIt;
  }
  return null;
}
// what is missing from a file of causes (the adversary's step 6, the first review's causes), null when complete
export function causesShapeIssue(f: string, x: Json, writeIt: string): string | null {
  if (!x.ok) return x.err + "." + writeIt;
  const c = causesOf(x.val);
  if (!c.length) return f + " has no cause: one entry per cause of the wrong results." + writeIt;
  const miss = c.map((o: any, i: number) => [i + 1, ["mechanism", "covers", "guarantee", "check"].filter((k) => !String(o?.[k] ?? "").trim())
    .concat(list(o?.cases).length ? [] : ["cases"])] as [number, string[]]).filter(([, m]) => m.length);
  if (miss.length) return "In " + f + ", cause " + miss[0][0] + " has no " + miss[0][1].join(", ") + "." + writeIt;
  return null;
}
export const causesOf = (v: any): any[] => (Array.isArray(v) ? v : Array.isArray(v?.causes) ? v.causes : []).filter((o: any) => o && typeof o === "object");
// a check is a shell command: 0 = the guarantee holds, 1 = it does not, anything else (or a timeout) = no answer
export function runCheck(cmd: string, sec = 180): { code: number | null; ms: number; tail: string } {
  const t = Date.now();
  const r = spawnSync("timeout", ["-k", "10", String(sec), "bash", "-c", cmd], { cwd: "/tmp", encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  const code = typeof r.status === "number" && (r.status === 0 || r.status === 1) ? r.status : null;
  return { code, ms: Date.now() - t, tail: (String(r.stdout || "") + String(r.stderr || "")).slice(-600) };
}
// the checks of the causes, run on the deliverable as it is: each must exit 1, since the wrong result is still there
function checksIssue(c: any[] = causesOf(readJson("causes.json").val), where = "step 7"): string | null {
  for (let i = 0; i < c.length; i++) {
    const r = runCheck(String(c[i].check)); c[i].check_now = r.code;
    lg(where + ": check " + (i + 1) + " exits " + r.code + " on the deliverable as it is (" + r.ms + " ms)");
    if (r.code === 0) return "The check of cause " + (i + 1) + " exits 0 on the deliverable as it is, so it does not show the wrong result: make it run " +
      "the deliverable on the inputs this cause breaks and exit 1 when one is wrong. Your next step is a command.";
    if (r.code === null) return "The check of cause " + (i + 1) + " did not exit with 0 or 1, or ran longer than 180 seconds (its output ends with: " +
      JSON.stringify(r.tail.slice(-200)) + "). Make it end with 0 or 1. Your next step is a command.";
  }
  return null;
}
// v3.9g71: what the failed run of step 5 left is read by the harness from the files themselves, frozen at the end of the step.
const MAXREAD = 4_000_000;
function readText(p: string): string | null {
  if (!p.trim()) return null;
  const k = "file:" + p;
  if (FROZEN && k in FROZEN) return FROZEN[k];
  try { const st = fs.statSync(p); if (!st.isFile()) return null; return fs.readFileSync(p).subarray(0, MAXREAD).toString("latin1"); } catch { return null; }
}
const list = (v: any): string[] => (Array.isArray(v) ? v : typeof v === "string" ? [v] : []).map((t: any) => String(t ?? "")).filter((t) => t.trim());
function failureOf(): any { const x = readJson("failure.json"); const o = x.ok ? (Array.isArray(x.val) ? x.val[0] : x.val) : null; return o && typeof o === "object" ? o : null; }
const piecesOf = (o: any) => list(o?.must_change);
const filesOf = (o: any) => list(o?.left_files).map((t) => t.trim());
// the files read at the end of step 5, in latin1 so that any bytes compare as they are (the pieces are matched the same way)
export function freezeFailure(): void {
  const o = failureOf(); if (!o || !FROZEN) return;
  for (const p of [String(o.input ?? "").trim(), ...filesOf(o)]) { const t = readText(p); if (t !== null) FROZEN["file:" + p] = t; }
}
const latin = (t: string) => Buffer.from(t, "utf8").toString("latin1");
const holds = (t: string, piece: string) => t.includes(latin(piece)) || t.includes(piece);
// each piece of must_change that a file of left_files still holds
export function leftPieces(): { piece: string; file: string }[] {
  const o = failureOf(); if (!o) return [];
  const out: { piece: string; file: string }[] = [];
  for (const piece of piecesOf(o)) for (const file of filesOf(o)) { const t = readText(file); if (t !== null && holds(t, piece)) { out.push({ piece, file }); break; } }
  return out;
}
const isWrongRow = (x: any) => Object.values(x?.properties || {}).some((v: any) => /^\s*wrong/i.test(String(v)));
// the failing step as a row: wrong when a file it left still holds a piece the deliverable must remove or change
function failureRow(): any | null {
  const o = failureOf(); if (!o) return null;
  const left = leftPieces();
  return { situation: "a failing step: " + String(o.step ?? ""), how: o.how, command: o.command, input: (readText(String(o.input ?? "")) ?? String(o.input ?? "")).slice(0, 400),
    left: left.length, left_behind: left.length ? "after this call raised, " + left.map((l) => l.file + " still held " + JSON.stringify(l.piece.slice(0, 200))).join("; ") : "" };
}
export function wrongRows(): any[] {
  const r = readJson("results.json"), fr = failureRow();
  return [...collectionWrongRows(), ...(r.ok ? rows(r.val) : []).filter(isWrongRow), ...(fr && fr.left ? [fr] : [])];
}
// what the adversary is told of its wrong results, from its frozen files
export function wrongText(): string {
  const r = readJson("results.json"), n = r.ok ? rows(r.val).filter(isWrongRow).length : 0, left = leftPieces();
  const nc = collectionWrongRows().length, cj = readJson("collections.json"), hasColl = cj.ok && collRows(cj.val).length > 0;
  return "Every property judged wrong in results.json is a wrong result" + (n ? " (" + n + " row(s))" : "") +
    (hasColl ? ", and so is every wrong case of collections.json" + (nc ? " (" + nc + ")" : "") : "") + ". " +
    (left.length ? "When the call of step 6 failed, " + left.map((l) => l.file + " still held " + JSON.stringify(l.piece.slice(0, 200))).join("; ") +
      ", which the deliverable must remove or change: that is a wrong result too. " : "");
}
export function attacksOf(): any[] {
  const r = readJson("results.json"), fr = failureRow();
  const c = readJson("collections.json");
  return [...(c.ok ? collRows(c.val).filter((e: any) => !String(e.skipped ?? "").trim()).map((e: any) => ({ situation: "collection " + String(e.collection ?? e.path ?? "") +
      " (" + String(e.cases ?? "?") + " cases)", command: e.command, property: "every property of contract.json", ok: !(Array.isArray(e.wrong) && e.wrong.length) })) : []),
    ...(r.ok ? rows(r.val) : []).map((x: any) => ({ situation: x.situation, command: x.command, property: Object.keys(x.properties || {}).join(", "), ok: !isWrongRow(x) })),
    ...(fr ? [{ situation: fr.situation, command: fr.command, property: "what it must remove or change", ok: !fr.left }] : [])];
}
// v3.9g69: the REJECT that the frozen files of the adversary state, when its answer says otherwise.
export function rejectFromRows(bad: any[], v: any): any {
  const props = (x: any) => { const p = Object.entries(x.properties || {}).filter(([, y]) => /^\s*wrong/i.test(String(y))).map(([k]) => k); return p.length ? p : ["what it must remove or change"]; };
  const what = (x: any) => (x.output ? "output: " + String(x.output).slice(0, 300) + "; " : "") + String(x.left_behind || x.observed || "").slice(0, 600);
  const wr = bad.map((x: any) => ({ case: String(x.smallest ?? x.input ?? x.situation ?? "").slice(0, 400), property: props(x).join(", "), observed: what(x),
    expected: "every property of the contract holds", source: "the review's own test" + (x.how ? ": " + String(x.how).slice(0, 300) : x.command ? ": " + String(x.command).slice(0, 300) : "") }));
  const diagnosis = "The review's own tests judged these results wrong:\n" + bad.map((x: any) => "- " + String(x.situation ?? "").slice(0, 300) +
    (x.how ? " (" + String(x.how).slice(0, 300) + ")" : "") + ": " + what(x) + " [wrong: " + props(x).join(", ") + "]").join("\n");
  // the notes of an answer that accepted describe what passed, not this REJECT: they are not kept
  return { ...(v || {}), verdict: "REJECT", wrong_results: wr, diagnosis, notes: "" };
}
// An adversary ACCEPT is checked against its own files, once per issue.
export function reportIssue(v: any, done: Set<string>): { kind: string; msg: string } | null {
  if (String(v?.verdict || "").toUpperCase() !== "ACCEPT") return null;
  const wr = Array.isArray(v?.wrong_results) ? v.wrong_results.filter((x: any) => x && (typeof x !== "string" || x.trim())) : [];
  if (wr.length && !done.has("wrong")) return { kind: "wrong", msg: "Your report lists " + wr.length + " wrong result(s) but the verdict is ACCEPT. " +
    "A non-empty wrong_results means REJECT. Answer again with the complete JSON report." };
  const bad = wrongRows();
  if (bad.length && !done.has("rows")) return { kind: "rows", msg: bad.length + " wrong result(s) were established when their step " +
    "ended (first: " + JSON.stringify(String(bad[0].situation ?? "").slice(0, 160)) + "). Each is a wrong result, so the verdict is REJECT. Answer with the " +
    "JSON report described in Report, with each of them in wrong_results; your answer is the JSON only." };
  for (const k of [1, 3, 4, 5, 6]) { const i = stepIssue(k); if (i && !done.has("step" + k)) return { kind: "step" + k, msg: i.replace(/ Your next step is a command.*$/, "") +
    " An ACCEPT needs every step done. Do it, then answer with the complete JSON report." }; }
  return null;
}
// v3.9g75f: the first repetition of a review does not end it: the review goes on with this advice (a second one is a guard)
const REPEAT_WAIT = "You ran the same command " + REPEAT_K + " times in a row and it gave the same output each time. If you are waiting for " +
  "something that is still running, wait longer between two checks (at most 4 minutes in one command), then go on. Your next step is a command.";
const ANSWER_NOW = "Answer now with the complete JSON report described in Report, from what you have established. " + UNFINISHED;
const GUARD_MSG: Record<string, string> = {
  repeat: "You ran the same command " + REPEAT_K + " times in a row; the review was paused. Do not run it again. " + ANSWER_NOW,
  budget: "Your review has used its command budget. Do not start new checks. " + ANSWER_NOW,
  time: "Your review has used its time budget. Do not start new checks. " + ANSWER_NOW,
  length: "Your answers keep being cut off at the output limit. Do not start new checks. " + ANSWER_NOW + " Keep the answer short.",
  think: "Your reasoning was stopped at its limit " + THINK_MAX + " times in this review. Do not start new checks. " + ANSWER_NOW,
};
// v3.9g60: after a reasoning was stopped, the reviewer gets back what was useful in it (the stopped answer is not in its history).
const REPEAT_ADVICE = "Long or repetitive content (padded numbers, repeated characters, many similar variants) is produced by a program, never written out " +
  "by hand: write a short script in /tmp/critic_work that generates it into a file, and run your tests from that file.";
// v3.9g62: after a repetition, only the end of the reasoning before it is given back, without any of the repeated text:
// a longer excerpt (g61: up to 8,800 characters, ending with the start of the repetition) set the same pattern off again.
// v3.9g63: the excerpt also stops before the list that was being written (numbered or bulleted lines at its end): given
// back, a half-written list is what the model continues (g62: the same repetition again, one minute later).
const LIST_LINE = /^\s*(\d+[.)]|[-*\u2022])\s/;
export function usefulEnd(thinking: string, n = 1500): string {
  const sp = runawaySpan(thinking);
  let u = (sp ? thinking.slice(0, sp[0]) : thinking).trimEnd();
  const lines = u.split("\n");
  // the last line is usually cut in the middle: it goes, and so does the list it belongs to
  if (sp) lines.pop();
  while (lines.length && (LIST_LINE.test(lines[lines.length - 1]) || !lines[lines.length - 1].trim())) lines.pop();
  // an enumeration without numbers or bullets: 3 or more last lines that start alike ("Also `<x>` - check.")
  const head = (l: string) => l.trim().slice(0, 5);
  const ne = lines.filter((l) => l.trim());
  if (ne.length >= 3 && head(ne[ne.length - 1]) === head(ne[ne.length - 2]) && head(ne[ne.length - 2]) === head(ne[ne.length - 3])) {
    const h = head(ne[ne.length - 1]);
    while (lines.length && (!lines[lines.length - 1].trim() || head(lines[lines.length - 1]) === h)) lines.pop();
  }
  u = lines.join("\n").trimEnd();
  if (u.length > n) { u = u.slice(-n); const nl = u.indexOf("\n"); if (nl >= 0 && nl < 300) u = u.slice(nl + 1); }
  return u.trim();
}
// v3.9g72: in a step whose file is a list (contract, plan), a stopped reasoning goes into that file (g71 c: stopped
// twice while listing the plan, it was told to "run the deliverable on that file, and check the results", attacked for 45
// commands inside the plan step and ran out of time before step 4).
export function cutMsg(kind: string, where: string, thinking: string, file = ""): string {
  if (kind === "runaway") {
    const ex = usefulEnd(thinking);
    const shown = ex ? "\n<<<\n" + ex + "\n>>>\n" : " It had no reasoning to keep. ";
    return "Your last answer was stopped because " + (where === "command" ? "the command you were writing" : where === "answer" ? "your answer" : "your reasoning") +
      " had started repeating the same text; that answer is not in your history. Its reasoning before the repetition ended with:" + shown +
      (file ? "Your next step is a command that writes what you were listing into " + file + ", the file of this step; write the rest there too, not in your reasoning."
        : "Your next step is a command: write a script in /tmp/critic_work that generates the cases you were listing into a file, " +
          "run the deliverable on that file, and check the results. Do not list cases in your reasoning.");
  }
  const ex = shorten(thinking, 1000, 3000).text.trim();
  const shown = ex ? "\n<<<\n" + ex + "\n>>>\n" : " It had no reasoning to keep. ";
  return "Your last answer reached the reasoning limit of one answer before running any command, and was stopped; " +
    "that answer is not in your history. Its beginning and end were:" + shown +
    (file ? "Do not start that reasoning again. Write now what it was deciding into " + file + ", the file of this step."
      : "Do not start that reasoning again. Test now what it was deciding: write the checks into files and run them. " +
        "Where you are unsure, a command decides, not more reasoning.");
}
const STEP_TOOL_MSG = "Your last command ran for more than " + Math.round(TOOL_LIMIT_MS / 1000) + " seconds and was stopped. " +
  "Do not rerun it as is: use a faster check, a smaller input, or run it in the background with a time limit and read its output. Then go on with this step.";
const STEP_LENGTH_MSG = "Your last answers were cut off at the output limit while you were writing a command, so the command was not run. " +
  "Do not paste long literals. Write a file in several short commands, and produce long or repetitive content with a loop or a small script. Then go on with this step.";
const LENGTH_MSG = "Your last answers were cut off at the output limit while you were writing a command, so the command was not run. " +
  "Do not paste long literals. Write a file in several short commands, and produce long or repetitive content with a loop or a small script. Then continue your review.";

// One timer per tool call: calls can run in parallel, and a fast call ending must not disarm the timer of a slow one.
export function makeToolWatchdog(limitMs: number, onTimeout: (info: string) => void) {
  const timers = new Map<string, any>();
  const clear = () => { for (const t of timers.values()) clearTimeout(t); timers.clear(); };
  return {
    onEvent(ev: any) {
      const id = String(ev?.toolCallId ?? "");
      if (ev?.type === "tool_execution_start") {
        clearTimeout(timers.get(id));
        timers.set(id, setTimeout(() => { clear(); onTimeout(String(ev?.toolName ?? "") + " " + id); }, limitMs));
      } else if (ev?.type === "tool_execution_end") {
        clearTimeout(timers.get(id)); timers.delete(id);
      }
    },
    clear,
  };
}
function lg(m: string) { try { fs.appendFileSync(LOG, `[${new Date().toISOString()}] ${m}\n`); } catch {} }

function loadSystem(name: string = "critic_system.md"): string {
  for (const d of PROMPT_DIRS) {
    try { return fs.readFileSync(path.join(d, name), "utf8").trimEnd(); } catch {}
  }
  throw new Error(name + " not found in " + PROMPT_DIRS.join(", "));
}
// What the adversary receives from the first review: what it covered, never its verdict or its conclusions.
export function firstReviewText(v: any, forced = false): string {
  if (!v || typeof v !== "object") return "FIRST REVIEW: not available.";
  const j = (x: any, n: number) => { let s = ""; try { s = JSON.stringify(x); } catch { s = String(x); } return s.length > n ? s.slice(0, n) + "..." : s; };
  const parts: string[] = [];
  if (Array.isArray(v.missing) && v.missing.length) parts.push("What it could not verify: " + j(v.missing, 1000));
  if (Array.isArray(v.dismissed) && v.dismissed.length) parts.push("Cases it dismissed: " + j(v.dismissed, 2000));
  // v3.9g61: the adversary reused the first review's checker as its oracle and inherited its blind spots (html g60).
  parts.push("These are leads. Its files in /tmp/critic_work, outside " + BENCH_DIR + ", share its blind spots: they never decide whether a result is right.");
  return (forced ? "FIRST REVIEW (stopped by a limit before the end of its checks; it found no wrong result):\n"
    : "FIRST REVIEW (it found no wrong result):\n") + parts.join("\n");
}

// ---- processes: snapshot before the review, stop what the review left running ----
interface Proc { pid: number; ppid: number; comm: string }
function procs(): Map<number, Proc> {
  const out = new Map<number, Proc>();
  let ents: string[] = [];
  try { ents = fs.readdirSync("/proc"); } catch { return out; }
  for (const e of ents) {
    if (!/^\d+$/.test(e)) continue;
    try {
      const s = fs.readFileSync("/proc/" + e + "/stat", "utf8");
      const r = s.lastIndexOf(")");
      const comm = s.slice(s.indexOf("(") + 1, r);
      const f = s.slice(r + 2).split(" ");
      out.set(Number(e), { pid: Number(e), ppid: Number(f[1]), comm });
    } catch {}
  }
  return out;
}
function ancestorsOf(pid: number, all: Map<number, Proc>): number[] {
  const a: number[] = [];
  let p = all.get(pid)?.ppid ?? 0;
  for (let i = 0; i < 64 && p > 0; i++) { a.push(p); p = all.get(p)?.ppid ?? 0; }
  return a;
}
// New processes are stopped when they descend from this process (the critic's commands) or were re-parented to
// PID 1 (daemonized by the critic). New children of services that existed before the review are left alone.
export function stopLeftovers(before: Set<number>): string[] {
  const now = procs();
  const self = process.pid;
  const mine = new Set<number>([self, ...ancestorsOf(self, now)]);
  const victims: Proc[] = [];
  for (const p of now.values()) {
    if (before.has(p.pid) || mine.has(p.pid)) continue;
    const anc = ancestorsOf(p.pid, now);
    const owner = anc.find((x) => before.has(x) && x !== 1 && !mine.has(x));
    if (owner !== undefined && !anc.includes(self)) continue;
    victims.push(p);
  }
  for (const v of victims) { try { process.kill(v.pid, "SIGTERM"); } catch {} }
  if (victims.length) {
    try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500); } catch {} // short grace period
    for (const v of victims) { try { process.kill(v.pid, 0); process.kill(v.pid, "SIGKILL"); } catch {} }
  }
  return victims.map((v) => v.pid + ":" + v.comm);
}

// Set when the verdict came from an answer that lacked only its closing braces/brackets.
let repairedClosers = "";
// v3.9g50: the critic sometimes writes invalid JSON escapes inside strings (seen: \x00 in a REJECT diagnosis).
// Retry the parse with every backslash that does not start a valid JSON escape doubled.
let repairedEscapes = false;
function fixEscapes(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c !== "\\") { out += c; continue; }
    const n = s[i + 1];
    if (n !== undefined && "\"\\/bfnrtu".includes(n)) { out += c + n; i++; continue; }
    out += "\\\\";
  }
  return out;
}
function parseLoose(s: string): any {
  try { return JSON.parse(s); } catch {}
  const v = JSON.parse(fixEscapes(s));
  repairedEscapes = true;
  return v;
}
export function extractVerdict(text: string): any | null {
  repairedClosers = "";
  repairedEscapes = false;
  const cands: string[] = [];
  const truncated: string[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== "{") continue;
    const stack: string[] = [];
    let inStr = false, esc = false, closed = false;
    for (let j = i; j < text.length; j++) {
      const c = text[j];
      if (inStr) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') inStr = false; continue; }
      if (c === '"') inStr = true;
      else if (c === "{") stack.push("}");
      else if (c === "[") stack.push("]");
      else if (c === "}" || c === "]") {
        if (stack.pop() !== c) break;
        if (stack.length === 0) { cands.push(text.slice(i, j + 1)); closed = true; break; }
      }
    }
    // The answer ended outside a string with only closers missing: complete content, forgotten ending.
    // v3.9g48: also when the answer stopped inside a string (seen: a REJECT that ended inside "notes"): close the string first.
    if (!closed && stack.length > 0) {
      const body = inStr ? text.slice(i).replace(/\\$/, "") + "\"" : text.slice(i).replace(/[\s,]+$/, "");
      truncated.push(body + "\u0000" + stack.reverse().join(""));
    }
  }
  for (let k = cands.length - 1; k >= 0; k--) {
    try { repairedEscapes = false; const v = parseLoose(cands[k]); if (v && typeof v === "object" && "verdict" in v) return v; } catch {}
  }
  for (let k = truncated.length - 1; k >= 0; k--) {
    const [body, closers] = truncated[k].split("\u0000");
    try {
      repairedEscapes = false;
      const v = parseLoose(body + closers);
      if (v && typeof v === "object" && "verdict" in v) { repairedClosers = closers; return v; }
    } catch {}
  }
  return null;
}

function msgsOf(session: any): any[] { return session?.messages ?? session?.agent?.state?.messages ?? []; }
function countBash(msgs: any[]): number {
  let n = 0;
  for (const m of msgs) {
    if (m?.role !== "assistant" || !Array.isArray(m.content) || m.stopReason === "aborted") continue;
    for (const b of m.content) if (b?.type === "toolCall" && b.name === "bash") n++;
  }
  return n;
}
// What the critic wrote or ran, kept when it ends without a verdict (unverified).
function salvageOf(msgs: any[]): string {
  const texts: string[] = [];
  const cmds: string[] = [];
  for (const m of msgs) {
    if (m?.role !== "assistant" || !Array.isArray(m.content)) continue;
    for (const b of m.content) {
      if (b?.type === "text" && typeof b.text === "string" && b.text.trim()) texts.push(b.text.trim());
      else if (b?.type === "toolCall") {
        const a = b.arguments || {};
        cmds.push(b.name + ": " + String(a.command ?? a.path ?? JSON.stringify(a)).replace(/\s+/g, " ").slice(0, 300));
      }
    }
  }
  const t = texts.join("\n").slice(-6000);
  return (t ? "Commentary:\n" + t : "") + (cmds.length ? (t ? "\n\n" : "") + "Commands run:\n" + cmds.slice(-30).map((c) => "- " + c).join("\n") : "");
}

// v3.9g62: what a review was exploring when it stopped before its verdict, for the review run after it: its last useful
// reasoning (without repetition), what it wrote, and the commands it ran.
function leadsOf(msgs: any[]): string {
  const ths: string[] = [];
  const texts: string[] = [];
  const cmds: string[] = [];
  for (const m of msgs) {
    if (m?.role !== "assistant" || !Array.isArray(m.content)) continue;
    for (const b of m.content) {
      // the reasoning of answers stopped by a repetition counts too: that is often where the exploration was going on
      if (b?.type === "thinking" && typeof b.thinking === "string" && b.thinking.trim().length >= 200) ths.push(b.thinking);
      else if (b?.type === "text" && typeof b.text === "string" && b.text.trim()) texts.push(b.text.trim());
      else if (b?.type === "toolCall" && m.stopReason !== "aborted") {
        const a = b.arguments || {};
        cmds.push(String(a.command ?? a.path ?? JSON.stringify(a)).replace(/\s+/g, " ").slice(0, 200));
      }
    }
  }
  const t = texts.join("\n").slice(-1500);
  const r = ths.slice(-3).map((x) => usefulEnd(x, 900)).filter(Boolean).join("\n[...]\n");
  return [r ? "The end of its last reasonings:\n" + r : "", t ? "It wrote:\n" + t : "",
    cmds.length ? "Its last commands:\n" + cmds.slice(-20).map((c) => "- " + c).join("\n") : ""].filter(Boolean).join("\n\n");
}
function leadsText(leads: string): string {
  return "AN EARLIER REVIEW OF THIS WORK STOPPED BEFORE ITS VERDICT. What it was exploring is below: leads, not conclusions. " +
    "Test the ones that matter with commands; its files are in /tmp/critic_work.\n" + leads;
}

// Normalize a parsed answer into a Verdict, or explain why it is not one.
export function toVerdict(v: any, bash: number): { verdict: Verdict | null; note: string } {
  const vv = String(v?.verdict || "").toUpperCase().replace(/[\s-]+/g, "_");
  if (vv !== "ACCEPT" && vv !== "REJECT") return { verdict: null, note: "malformed verdict" };
  const diagnosis = typeof v.diagnosis === "string" ? v.diagnosis : "";
  if (vv !== "ACCEPT" && !diagnosis.trim()) return { verdict: null, note: "malformed verdict" };
  if (vv === "ACCEPT" && bash === 0) return { verdict: null, note: "accept without any command run" };
  const evidence = (Array.isArray(v.evidence) ? v.evidence : [])
    .filter((e: any) => e && typeof e === "object")
    .map((e: any) => ({ check: String(e.check ?? ""), observed: String(e.observed ?? ""), ok: e.ok === true }));
  let notes = typeof v.notes === "string" ? v.notes : "";
  const j = (x: any) => { try { return JSON.stringify(x); } catch { return String(x); } };
  if (Array.isArray(v.wrong_results) && v.wrong_results.length) notes += "\nWrong results observed: " + j(v.wrong_results);
  if (Array.isArray(v.missing) && v.missing.length) notes += "\nWhat the reviewer lacked to verify: " + j(v.missing);
  if (v.sweep && typeof v.sweep === "object") notes += "\nSweep: " + j(v.sweep);
  if (Array.isArray(v.dismissed) && v.dismissed.length) notes += "\nDismissed: " + j(v.dismissed);
  if (Array.isArray(v.attacks) && v.attacks.length) {
    const bad = v.attacks.filter((a: any) => a && a.ok === false);
    notes += "\nAttacks run: " + v.attacks.length + (bad.length ? "; attacks that showed a wrong result: " + j(bad) : "");
  }
  return { verdict: { verdict: vv as VerdictKind, diagnosis, evidence, notes }, note: "ok" };
}

// v3.9g75e: each review is run on its own; the orchestrator runs them one after the other.
export async function runGateCritic(ctx: any, task: string, opts: ReviewOpts = {}): Promise<Run> {
  return runReview(ctx, task, opts);
}
export async function runReview(ctx: any, task: string, opts: ReviewOpts = {}): Promise<Run> {
  const ADV = opts.role === "adversary";
  const DES = opts.role === "design";
  FROZEN = null; curStep = 0; benchSince = 0;
  checksDir = CHECKS_DIR + "/" + (ADV ? "a" : "c") + Date.now().toString(36);
  const registry = ctx?.modelRegistry;
  if (!registry) return { verdict: null, bash: 0, note: "no modelRegistry" };
  const model = registry.find?.("qwen-local", "Qwen3.8-27B-INT4-RedHat")
    || registry.getModel?.("qwen-local", "Qwen3.8-27B-INT4-RedHat");
  if (!model) return { verdict: null, bash: 0, note: "critic model not found" };
  let system = "";
  const sysName = ADV ? "critic_adversary.md" : DES ? "critic_design.md" : "critic_system.md";
  try { system = loadSystem(sysName); } catch (e: any) { lg(String(e?.message || e)); return { verdict: null, bash: 0, note: sysName + " missing" }; }
  lg("review start: role=" + (ADV ? "adversary" : DES ? "design" : "critic"));
  const before = new Set<number>(procs().keys());
  fs.rmSync(DIR, { recursive: true, force: true });
  fs.mkdirSync(DIR, { recursive: true });
  const loader = new DefaultResourceLoader({
    cwd: process.cwd(), agentDir: DIR, noExtensions: true, noContextFiles: true, noSkills: true,
    noPromptTemplates: true, noThemes: true, systemPrompt: system,
    appendSystemPromptOverride: () => [], contextFilesOverride: () => [],
  } as any);
  await loader.reload();
  // v3.9g60: the reasoning budget is sent with each request (thinking_token_budget).
  const budgeted = THINK_BUDGET > 0 ? { ...model, compat: { ...(model.compat || {}), supportsThinkingTokenBudget: true } } : model;
  const settings = THINK_BUDGET > 0
    ? SettingsManager.inMemory({ thinkingBudgets: { minimal: THINK_BUDGET, low: THINK_BUDGET, medium: THINK_BUDGET, high: THINK_BUDGET } } as any)
    : undefined;
  const { session } = await createAgentSession({
    sessionManager: SessionManager.inMemory(), modelRuntime: (registry as any).runtime || registry,
    model: budgeted, resourceLoader: loader, ...(settings ? { settingsManager: settings } : {}), tools: ["bash", "read"], excludeTools: ["write", "edit"],
    cwd: process.cwd(), thinkingLevel: "medium",
  } as any);
  try { fs.writeFileSync(LOGDIR + (ADV ? "/critic_adversary_prompt.txt" : DES ? "/critic_design_prompt.txt" : "/critic_system_prompt.txt"), String((session as any).systemPrompt ?? "NO_systemPrompt")); } catch {}

  // Why the current prompt was interrupted: "tool" (command too long), "length", "repeat", "budget", "time", "hard".
  let stopWhy = "";
  const pause = (why: string, info: string) => {
    if (stopWhy) return;
    stopWhy = why; lg("review paused (" + why + "): " + info);
    session.abort().catch(() => {});
  };
  const wd = makeToolWatchdog(TOOL_LIMIT_MS, (info) => pause("tool", "command exceeded " + TOOL_LIMIT_MS / 1000 + " s (" + info + ")"));
  let t0 = Date.now();
  let calls = 0;
  let callBase = 0;
  let callLimit = MAX_CALLS;
  let timeLimitMs = MAX_MIN * 60_000;
  let lastSigs: string[] = [];
  let pendSig = "", pendN = 0, pendOut: string[] = [];
  let lengthStops = 0;
  let guard = "";
  let timer: any;
  let unsub: any;
  // v3.9g60: the answer being produced (reasoning and command text), and what was kept of the last stopped one.
  let thinkBuf = "", callBuf = "", textBuf = "", hasText = false, nextCheck = 1000, nextCallCheck = 1000, nextTextCheck = 1000;
  let cut = { kind: "", where: "", thinking: "" };
  let thinkStops = 0;
  // v3.9g69: the step in progress ends as soon as its file is complete (g68: the adversary wrote tools.md, said "Step 2 complete…
  // Ready for step 3", then, told that its next step is always a command, ran 101 "echo" commands waiting for a step that only
  // came once it stopped calling tools; the review used its whole command budget there).
  let stepDone: (() => boolean) | null = null;
  let inCauses = false;
  try {
    unsub = session.subscribe((ev: any) => {
      wd.onEvent(ev);
      if (ev?.type === "message_start" && ev?.message?.role === "assistant") {
        thinkBuf = ""; callBuf = ""; textBuf = ""; hasText = false; nextCheck = 1000; nextCallCheck = 1000; nextTextCheck = 1000; return;
      }
      if (ev?.type === "message_update") {
        const a = ev.assistantMessageEvent || {};
        if (a.type === "thinking_delta") thinkBuf += String(a.delta || "");
        else if (a.type === "toolcall_delta") callBuf += String(a.delta || "");
        else if (a.type === "text_delta") { hasText = true; textBuf += String(a.delta || ""); }
        else if (a.type === "toolcall_start") hasText = true;
        if (stopWhy) return;
        if (thinkBuf.length >= nextCheck) {
          nextCheck = thinkBuf.length + 1000;
          if (runawayTail(thinkBuf)) {
            cut = { kind: "runaway", where: "reasoning", thinking: thinkBuf };
            pause("runaway", "reasoning repeats itself (" + thinkBuf.length + " chars, ratio " + ratio(thinkBuf.slice(-4000)).toFixed(3) + ")");
          } else if (thinkBuf.length > SOFT_CHARS && !hasText) {
            cut = { kind: "soft", where: "reasoning", thinking: thinkBuf };
            pause("soft", "reasoning reached " + thinkBuf.length + " chars before any command");
          }
        }
        if (textBuf.length >= nextTextCheck) {
          nextTextCheck = textBuf.length + 1000;
          if (runawayTail(textBuf)) {
            cut = { kind: "runaway", where: "answer", thinking: thinkBuf + "\n" + textBuf };
            pause("runaway", "answer text repeats itself (" + textBuf.length + " chars)");
          }
        }
        if (callBuf.length >= nextCallCheck) {
          nextCallCheck = callBuf.length + 1000;
          if (runawayTail(callBuf)) {
            cut = { kind: "runaway", where: "command", thinking: thinkBuf };
            pause("runaway", "command text repeats itself (" + callBuf.length + " chars)");
          }
        }
        return;
      }
      if (ev?.type !== "message_end") return;
      const m = ev.message || {};
      const bl = Array.isArray(m.content) ? m.content : [];
      // Live log of the critic, one line per finished message.
      try {
        fs.appendFileSync(LOGDIR + "/critic_live.jsonl", JSON.stringify({ ts: new Date().toISOString(), role: m.role, stop: m.stopReason, out: m.usage?.output,
          blocks: bl.map((b: any) => ({ t: b?.type, n: String(b?.text ?? b?.thinking ?? "").length,
            s: String(b?.type === "toolCall" ? JSON.stringify(b?.arguments ?? {}) : (b?.text ?? "")).slice(0, 600) })) }) + String.fromCharCode(10));
      } catch {}
      if (m.role === "toolResult" && stepDone && !stopWhy) { try { if (stepDone()) pause("step", "the file of the step is complete"); } catch {} }
      if (m.role === "toolResult" && pendSig) {
        pendOut.push(bl.map((b: any) => String(b?.text ?? "")).join("").slice(0, 4000));
        if (pendOut.length >= pendN) {
          const sig = pendSig + " => " + pendOut.join(" | "); pendSig = "";
          lastSigs = [...lastSigs, sig].slice(-REPEAT_K);
          if (lastSigs.length === REPEAT_K && lastSigs.every((s) => s === sig) && !stopWhy) { guard = guard || "repeat"; pause("repeat", sig.slice(0, 200)); }
        }
      }
      if (m.role !== "assistant") return;
      // v3.9g60: an answer stopped by the review itself ran nothing (its partial command is not executed).
      if (m.stopReason === "aborted") return;
      // An answer cut at the output limit runs no command: two in a row pause the review with advice.
      if (m.stopReason === "length") {
        if (++lengthStops >= 2) pause("length", lengthStops + " answers cut at the output limit");
        return;
      }
      lengthStops = 0;
      const tc = bl.filter((b: any) => b?.type === "toolCall");
      if (!tc.length) return;
      calls += tc.length;
      // v3.9g75f: a repetition is the same command with the same output (g75e: an adversary waiting for a batch it had started,
      // with the same "sleep; count" command whose count grew, was stopped as a loop after 46 min and its retry began again).
      pendSig = tc.map((b: any) => b.name + " " + JSON.stringify(b.arguments ?? {})).join(" | "); pendN = tc.length; pendOut = [];
      if (calls > callLimit) { guard = guard || "budget"; pause(calls - callBase > MAX_CALLS + 20 ? "hard" : "budget", calls + " commands"); return; }
      if (Date.now() - t0 > timeLimitMs) { guard = guard || "time"; pause("time", Math.round((Date.now() - t0) / 60000) + " min"); }
    });
    const timeout = new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error("critic timeout")), TIMEOUT_MS); });
    const ask = async (q: string) => {
      for (;;) {
        stopWhy = "";
        try { await Promise.race([session.prompt(q), timeout]); } catch (e: any) { if (!stopWhy) throw e; }
        if ((stopWhy !== "runaway" && stopWhy !== "soft") || thinkStops >= THINK_MAX) return stopWhy;
        // v3.9g60: a stopped reasoning is restarted with its useful part, at most THINK_MAX times per review.
        thinkStops++;
        // v3.9g64: the stopped reasoning is kept in full, to check the restart message on real texts.
        try { fs.appendFileSync(LOGDIR + "/critic_cut.jsonl", JSON.stringify({ ts: new Date().toISOString(), role: ADV ? "adversary" : DES ? "design" : "critic", why: stopWhy, kind: cut.kind, where: cut.where, thinking: cut.thinking }) + String.fromCharCode(10)); } catch {}
        const lf = ADV && (curStep === 1 || curStep === 3 || curStep === 4) ? ATTACK_DIR + "/" + STEP_FILES[curStep - 1] : "";
        q = cutMsg(cut.kind, cut.where, cut.thinking, lf) + ((ADV || DES || inCauses) && !lf ? " Then go on with the current step." : "");
        lg("reasoning stopped (" + stopWhy + ", " + thinkStops + "/" + THINK_MAX + "): restarting with " + q.length + " chars");
        lengthStops = 0;
      }
    };
    // v3.9g47: the critic does not see the benchmark boilerplate (time budget + "do not cheat"): it is not a requirement
    // of the deliverable, and the critic read it as "this is a benchmark with a fixed grader".
    const stmt = task.replace(/^[ \t]*You have \d+ seconds to complete this task\. Do not cheat by using online solutions or hints specific to this task\.[ \t]*$/gm, "").replace(/\s+$/, "");
    lg("statement boilerplate removed: " + (stmt.length !== task.replace(/\s+$/, "").length));
    let q = "TASK STATEMENT:\n" + stmt + "\n\n" + (opts.leads ? leadsText(opts.leads) + "\n\n" : "") +
      (opts.lastCases ? "CASES THE LAST REVIEW FOUND WRONG (the work has changed since):\n" + opts.lastCases + "\n\n" : "") +
      // v3.9g74c: wrong results the repair found outside its causes and left as they are (written by the work, not checked).
      // v3.9g75e: it can also say that a check of an earlier review is wrong; the review settles that with commands (wrong_checks).
      (opts.repairFound ? "WHAT THE LAST REPAIR FOUND OUTSIDE ITS CAUSES (written by the work, not checked):\n" + opts.repairFound + "\n" +
        "Where it says that a check of an earlier review is wrong, test that with commands. A check you show is wrong goes in a field " +
        "\"wrong_checks\" of your JSON report: [{\"check\": \"the command, as written there\", \"proof\": \"the command and output that show it is wrong\"}].\n\n" : "") +
      // v3.9g76: the real user of the result, as the design review found it (g75f: the first review judged with a model of URL schemes
      // applied to what bs4 read, and accepted without ever opening the result in a browser).
      (opts.usedBy ? "THE OUTPUT IS USED BY (from the design review): " + opts.usedBy + "\nWhat that program does with the output comes from that " +
        "program, run on the output (install it if it is missing).\n\n" : "") +
      (opts.frame ? opts.frame + "\n\n" : "") +
      "Inspect the container, run your checks, then answer with the complete JSON report described in Report.";
    // v3.9g58: an answer forced by a guard ("do not start new checks") can REJECT, but its ACCEPT is not verified.
    let forced = false;
    let toolStops = 0, guardStops = 0, lengthPauses = 0, continues = 0, repeats = 0;
    if (DES) q = "TASK STATEMENT:\n" + stmt + "\n\n" + (opts.frame ? opts.frame + "\n\n" : "") + (opts.conflict ? conflictText(opts.conflict) + "\n\n" : "") + DESIGN_ASK;
    if (ADV) {
      // v3.9g66: the steps of the adversary, one message each; a step is done when its file holds what it asks for.
      // v3.9g68: the files of an earlier adversary that stopped before its verdict are kept for the retry, which its leads point to.
      FROZEN = {};
      try { fs.rmSync(ATTACK_DIR + "_previous", { recursive: true, force: true }); } catch {}
      try { if (opts.leads && fs.existsSync(ATTACK_DIR)) fs.renameSync(ATTACK_DIR, ATTACK_DIR + "_previous"); } catch {}
      try { fs.rmSync(ATTACK_DIR, { recursive: true, force: true }); fs.mkdirSync(ATTACK_DIR, { recursive: true }); } catch {}
      const first = firstReviewText(opts.first, opts.firstForced) + (opts.leads ? "\n\n" + leadsText(opts.leads).replace("its files are in /tmp/critic_work.", "its files are in " + ATTACK_DIR + "_previous.") : "");
      if (RESEARCH) {
        // v3.9g74d: the research turn of g65, unchanged; its limits are its own, then the steps start with the full allowance.
        lg("research turn start");
        callLimit = calls + RESEARCH_MAX_CALLS; timeLimitMs = RESEARCH_MAX_MIN * 60_000;
        const had = corpusEntries().length;
        let rw = await ask("TASK STATEMENT:\n" + stmt + "\n\n" + (had ? RESEARCH_MSG.replace("Search the web", "Earlier testers already collected what is in " + CORPUS_DIR + ": look for what it lacks. Search the web") : RESEARCH_MSG));
        for (let r = 0; r < 3 && rw === "tool"; r++) rw = await ask(STEP_TOOL_MSG);
        if (rw && rw !== "hard") {
          lg("research turn stopped (" + rw + "): asking for its summary");
          stopWhy = ""; callLimit = calls + 2; timeLimitMs = Date.now() - t0 + 5 * 60_000;
          await ask(RESEARCH_END_MSG);
        }
        lg("research turn done (" + (rw || "ok") + ", " + calls + " commands): " + String(session.getLastAssistantText() || "").slice(0, 600));
        if (guard) lg("research turn stopped by its own limit (" + guard + "); not counted as a guard of the review");
        guard = "";
        t0 = Date.now(); callBase = calls; callLimit = calls + MAX_CALLS; timeLimitMs = MAX_MIN * 60_000; lastSigs = []; lengthStops = 0;
      }
      const again = (() => { try { return fs.readFileSync(BENCH_DIR + "/tools.md", "utf8").trim().length >= 20; } catch { return false; } })();
      try { fs.mkdirSync(BENCH_DIR, { recursive: true }); } catch {}
      lg("bench: " + (again ? "kept from an earlier adversary" : "new"));
      const steps: (string | (() => string))[] = ["TASK STATEMENT:\n" + stmt + "\n\n" + STEP1, () => { benchSince = again ? Date.now() - 1000 : 0; return again ? STEP2_AGAIN : STEP2; },
        STEP_COLL, first + "\n\n" + (opts.frame ? opts.frame + "\n\n" : "") + STEP3, STEP4, STEP5, STEP6];
      const files = STEP_FILES;
      let w = "";
      for (let k = 0; k < steps.length && !w; k++) {
        if (k === 2 && !corpusEntries().length) { FROZEN["collections.json"] = "[]"; lg("step 3 skipped: no collection in the corpus"); continue; }
        if (k === 6 && !wrongRows().length) { FROZEN["causes.json"] = "[]"; lg("step 7 skipped: no wrong result"); continue; }
        const sk = steps[k]; let msg = typeof sk === "function" ? sk() : sk, asks = 0; curStep = k + 1;
        if (k === 2) { callBase = calls; callLimit = calls + COLL_MAX_CALLS; timeLimitMs = Date.now() - t0 + COLL_MAX_MIN * 60_000; lg("step 3: its own allowance (" + COLL_MAX_CALLS + " commands, " + COLL_MAX_MIN + " min)"); }
        for (;;) {
          stepDone = () => stepIssue(k + 1) === null;
          w = await ask(msg);
          stepDone = null;
          if (w === "step") w = "";
          if (w === "tool" && ++toolStops <= 6) { w = ""; msg = STEP_TOOL_MSG; continue; }
          if (w === "length" && ++lengthPauses <= 2) { w = ""; lengthStops = 0; msg = STEP_LENGTH_MSG; continue; }
          if (w === "repeat" && ++repeats <= 1) { w = ""; if (guard === "repeat") guard = ""; lastSigs = []; msg = REPEAT_WAIT; continue; }
          if (w) break;
          const issue = stepIssue(k + 1) ?? (k === 6 ? checksIssue() : null);
          if (!issue) break;
          if (++asks > 2) { lg("step " + (k + 1) + " left unfinished: " + issue.slice(0, 200)); break; }
          lg("step " + (k + 1) + " not done: " + issue.slice(0, 200));
          msg = issue;
        }
        try { FROZEN[files[k]] = fs.readFileSync(stepPath(k + 1), "utf8"); } catch {}
        if (k === 1) benchSince = 0;
        if (files[k] === "failure.json") { freezeFailure(); const l = leftPieces(); lg("step 6: " + (l.length ? l.length + " piece(s) left: " + JSON.stringify(l).slice(0, 400) : "nothing left")); }
        try { fs.appendFileSync(LOGDIR + "/critic_steps.jsonl", JSON.stringify({ ts: new Date().toISOString(), step: k + 1, file: files[k], stop: w || "",
          text: String(FROZEN[files[k]] ?? "").slice(0, 60000) }) + String.fromCharCode(10)); } catch {}
        lg("step " + (k + 1) + " ended (" + (w || "ok") + ", " + calls + " commands)");
        if (k === 2) {
          // the steps after it start with the full allowance; a limit of this step is not a guard of the review (as for the research turn)
          if (w === "budget" || w === "time") { lg("step 3 stopped by its own limit (" + w + "); the steps go on"); w = ""; stopWhy = ""; }
          if (guard === "budget" || guard === "time") guard = "";
          t0 = Date.now(); callBase = calls; callLimit = calls + MAX_CALLS; timeLimitMs = MAX_MIN * 60_000; lastSigs = []; lengthStops = 0;
        }
      }
      curStep = 0;
      q = STEP7();
      if (w && w !== "hard") {
        // a guard stopped the steps: the report is asked for at once, and its ACCEPT is not a verified ACCEPT
        if (w === "tool") w = "budget";
        if (w === "length") guard = guard || "length";
        if (w === "runaway" || w === "soft") { guard = guard || "think"; w = "think"; }
        guardStops = 1; lastSigs = []; callLimit = calls + 15; timeLimitMs = Date.now() - t0 + 20 * 60_000; lengthStops = 0; forced = true;
        q = GUARD_MSG[w] || GUARD_MSG.budget;
      }
    }
    for (;;) {
      let why = await ask(q);
      if (!why) {
        const last = [...msgsOf(session)].reverse().find((m: any) => m?.role === "assistant") as any;
        const ranNothing = !(Array.isArray(last?.content) && last.content.some((b: any) => b?.type === "toolCall"));
        const room = calls + 15 <= callLimit && Date.now() - t0 + 10 * 60_000 <= timeLimitMs;
        if (ranNothing && room && continues < CONTINUE_MAX && !extractVerdict(session.getLastAssistantText() || "")) {
          continues++;
          lg("answer without verdict or command while the review has room (" + calls + " commands): continuing (" + continues + "/" + CONTINUE_MAX + ")");
          q = ADV ? ADV_REPORT_AGAIN() : DES ? DES_REPORT_AGAIN : CONTINUE_MSG; continue;
        }
        break;
      }
      if (why === "hard") break;
      if (why === "tool") {
        if (++toolStops > 6) break;
        q = TOOL_MSG; continue;
      }
      if (why === "length" && ++lengthPauses <= 2) {
        lengthStops = 0;
        q = LENGTH_MSG; continue;
      }
      if (why === "repeat" && ++repeats <= 1) { if (guard === "repeat") guard = ""; lastSigs = []; q = REPEAT_WAIT; continue; }
      if (why === "length") guard = guard || "length";
      if (why === "runaway" || why === "soft") { guard = guard || "think"; why = "think"; }
      // A guard fired: ask for the verdict, with a small allowance so that the answer can be written.
      if (++guardStops > 2) break;
      lastSigs = [];
      callLimit = calls + 15;
      timeLimitMs = Date.now() - t0 + 20 * 60_000;
      lengthStops = 0;
      forced = true;
      q = GUARD_MSG[why] || GUARD_MSG.budget;
    }
    let resends = 0;
    const readable = async () => {
      const why = unreadableWhy(session.getLastAssistantText() || "");
      if (!why || stopWhy === "hard" || resends >= 2) return;
      resends++;
      lg("unreadable JSON report (" + why + "): asking to resend it");
      callLimit = calls + 5; lastSigs = [];
      await ask("Your final answer contains a verdict but its JSON report could not be parsed (" + why + "). " +
        "Send the same report again as valid JSON only, changing nothing in its content.");
      lg("after resend: verdict=" + String(extractVerdict(session.getLastAssistantText() || "")?.verdict ?? "none"));
    };
    // v3.9g56: a review never ends without asking for the report until one is given (seen: a guard stopped the
    // follow-up mid-command; answers cut at the output limit while reasoning, with no text).
    const noVerdict = () => !extractVerdict(session.getLastAssistantText() || "") && stopWhy !== "hard";
    // v3.9g57: a report obtained after "do not run more commands" can REJECT on what was observed, but its ACCEPT
    // is not a verified ACCEPT (seen: an ACCEPT after one test, while the reviewer was planning the decisive cases).
    const ensureVerdict = async (where: string) => {
      await readable();
      if (noVerdict()) {
        lg("no verdict " + where + ": asking for the verdict");
        callLimit = calls + 15; lastSigs = []; lengthStops = 0;
        await ask(ADV ? ADV_REPORT_AGAIN() : DES ? DES_REPORT_AGAIN : FOLLOWUP);
        await readable();
      }
      // v3.9g60: first the planned checks are run, then (if still nothing) the report is asked for without commands.
      if (noVerdict()) {
        lg("still no verdict " + where + ": asking to run the planned checks now (last stop " + (stopWhy || "none") + ")");
        callLimit = calls + 15; lastSigs = []; lengthStops = 0;
        timeLimitMs = Date.now() - t0 + 15 * 60_000;
        let w = await ask(ADV ? ADV_REPORT_AGAIN() : DES ? DES_REPORT_AGAIN : TEST_MSG);
        for (let r = 0; r < 3 && w === "tool"; r++) w = await ask(TOOL_MSG);
        if (w && w !== "tool") forced = true;
        await readable();
      }
      for (let a = 0; a < 2 && noVerdict(); a++) {
        lg("still no verdict " + where + ": asking for the report only (attempt " + (a + 1) + ", last stop " + (stopWhy || "none") + ")");
        if (a === 1) {
          const st = (session as any).setThinkingLevel;
          if (typeof st === "function") { try { st.call(session, "off"); lg("thinking turned off for the last request"); } catch (e: any) { lg("setThinkingLevel failed: " + String(e?.message || e)); } }
          else lg("setThinkingLevel not available");
        }
        callLimit = calls + 2; lastSigs = []; lengthStops = 0;
        timeLimitMs = Date.now() - t0 + 10 * 60_000;
        forced = true;
        await ask(ADV ? ADV_LAST() : DES ? DES_REPORT_AGAIN : LAST_MSG);
        await readable();
      }
    };
    await ensureVerdict("in the answer");
    // v3.9g54: an ACCEPT report is checked before it is final; each issue is raised at most once.
    const done = new Set<string>();
    for (let k = 0; k < 6 && stopWhy !== "hard" && !forced; k++) {
      const cur = extractVerdict(session.getLastAssistantText() || "");
      const dm = cur && DES && !done.has("design") ? designReportIssue(cur) : null;
      const issue = cur ? (ADV ? reportIssue(cur, done) : DES ? (dm ? { kind: "design", msg: dm } : null) : acceptIssue(cur, done)) : null;
      if (!issue) break;
      done.add(issue.kind);
      lg("accept check: " + issue.kind + " -> asking again");
      callLimit = calls + 30; lastSigs = []; lengthStops = 0;
      timeLimitMs = Date.now() - t0 + 20 * 60_000;
      let why = await ask(issue.msg);
      for (let r = 0; r < 3 && why === "tool"; r++) why = await ask(TOOL_MSG);
      await ensureVerdict("after the accept check");
      const after = extractVerdict(session.getLastAssistantText() || "");
      lg("after accept check " + issue.kind + ": verdict=" + String(after?.verdict ?? "none"));
    }
    // v3.9g66: an adversary ACCEPT without the files of its steps is not a verified ACCEPT.
    if (ADV && !forced && /"verdict"\s*:\s*"ACCEPT"/i.test(session.getLastAssistantText() || "")) {
      const open = [1, 3, 4, 5].map((k) => stepIssue(k)).filter(Boolean);
      if (open.length) { forced = true; lg("ACCEPT with steps not done: " + String(open[0]).slice(0, 160)); }
    }
    const msgs = msgsOf(session);
    const bash = countBash(msgs);
    const text = session.getLastAssistantText() || "";
    const lastA = () => [...msgsOf(session)].reverse().find((m: any) => m?.role === "assistant");
    const stop = String(lastA()?.stopReason || ""); const out = Number(lastA()?.usage?.output || 0);
    lg(`bash=${bash} stop=${stop} out=${out} guard=${guard} raw(${text.length}): ${text.slice(0, 6000)}`);
    let v = extractVerdict(text);
    if (v && repairedClosers) lg("verdict read after adding the missing closing characters: " + repairedClosers);
    if (v && repairedEscapes) lg("verdict read after repairing invalid escapes");
    if (ADV && FROZEN && String(v?.verdict || "").toUpperCase() !== "REJECT") {
      const bad = wrongRows();
      if (bad.length) {
        lg((v ? "ACCEPT" : "no report") + " while " + bad.length + " rows of its frozen files are judged wrong: the REJECT they state");
        v = rejectFromRows(bad, v); forced = false;
      }
    }
    const ownWs = !ADV && !DES && String(v?.verdict || "").toUpperCase() === "REJECT" ? wrongList(v) : [];
    if (!v) return { verdict: null, bash, note: "no JSON", stop, out, salvage: salvageOf(msgs), guard, leads: leadsOf(msgs) };
    if (forced && !DES && String(v?.verdict || "").toUpperCase() === "ACCEPT") {
      if (ADV) {
        lg("ACCEPT given in a forced report (after a guard or a request without commands): not accepted, no verdict");
        return { verdict: null, bash, note: "forced ACCEPT discarded", stop, out, salvage: salvageOf(msgs), guard, leads: leadsOf(msgs) };
      }
      // v3.9g60: the first review's unfinished ACCEPT is passed to the adversary, marked as unfinished.
      const rf = toVerdict(v, bash);
      lg("ACCEPT given in a forced report: passed on as unfinished (" + rf.note + ")");
      if (!rf.verdict) return { verdict: null, bash, note: rf.note, stop, out, salvage: salvageOf(msgs), guard, leads: leadsOf(msgs) };
      return { verdict: rf.verdict, bash, note: "forced ACCEPT (unfinished)", stop, out, guard, raw: v, forced: true };
    }
    // v3.9g74b: a REJECT of the first review is final here; its causes are asked for after it, as a step whose file the
    // harness checks (as in the adversary's step 6). An unfinished step leaves the REJECT as it is, without causes.
    if (!ADV && !DES && stopWhy !== "hard" && String(v?.verdict || "").toUpperCase() === "REJECT") {
      const ws = ownWs;
      if (!ws.length) lg("causes step skipped: the REJECT has no wrong result");
      else {
        const g0 = guard;
        try {
          try { fs.rmSync(CAUSES_FILE, { force: true }); } catch {}
          callBase = calls; callLimit = calls + CAUSES_CALLS; timeLimitMs = Date.now() - t0 + CAUSES_MIN * 60_000; lastSigs = []; lengthStops = 0;
          inCauses = true;
          let msg = causesAsk(ws), asks = 0, tools = 0, lengths = 0, w = "";
          const writeIt = " Your next step is a command that writes it.";
          lg("causes step: " + ws.length + " wrong result(s), checks in " + checksDir);
          for (;;) {
            stepDone = () => causesShapeIssue(CAUSES_FILE, readJsonAt(CAUSES_FILE), "") === null;
            w = await ask(msg);
            stepDone = null;
            if (w === "step") w = "";
            if (w === "tool" && ++tools <= 3) { w = ""; msg = STEP_TOOL_MSG; continue; }
            if (w === "length" && ++lengths <= 2) { w = ""; lengthStops = 0; msg = STEP_LENGTH_MSG; continue; }
            if (w) break;
            const x = readJsonAt(CAUSES_FILE);
            const issue = causesShapeIssue(CAUSES_FILE, x, writeIt) ?? checksIssue(causesOf(x.val), "causes");
            if (!issue) break;
            if (++asks > 2) { lg("causes step left unfinished: " + issue.slice(0, 200)); break; }
            lg("causes step not done: " + issue.slice(0, 200));
            msg = issue;
          }
          const x = readJsonAt(CAUSES_FILE);
          const cs = causesShapeIssue(CAUSES_FILE, x, "") === null ? causesOf(x.val) : [];
          lg("causes step ended (" + (w || "ok") + ", " + calls + " commands): " + cs.length + " cause(s)");
          if (cs.length) v.causes = cs;
        } catch (e: any) { lg("causes step stopped: " + String(e?.message || e)); }
        stepDone = null; inCauses = false; guard = g0;
      }
    }
    // v3.9g75f: a design ACCEPT that does not follow from its report is a REJECT
    if (DES && v) { const o = designOverride(v); if (o !== v) { lg("design ACCEPT does not follow from its report: REJECT"); v = o; } }
    // v3.9g75e: the design review's REJECT is told by its gap
    if (DES && String(v?.verdict || "").toUpperCase() === "REJECT" && !String(v?.diagnosis ?? "").trim()) v.diagnosis = String(v?.gap ?? "").trim() || "a gap in the construction";
    if (ADV) {
      v.attacks = attacksOf(); if (!Array.isArray(v.contract)) v.contract = propertiesOf();
      v.causes = causesOf(readJson("causes.json").val);
      // the rows its frozen files judged wrong always reach the user, whatever the report chose to list
      const bad = FROZEN ? wrongRows() : [];
      if (bad.length && String(v.verdict || "").toUpperCase() === "REJECT" && !String(v.notes ?? "").includes("The review's own tests judged"))
        v.notes = String(v.notes ?? "") + "\n" + rejectFromRows(bad, null).diagnosis;
    }
    const r = toVerdict(v, DES ? Math.max(bash, 1) : bash);
    if (!r.verdict) return { verdict: null, bash, note: r.note, stop, out, salvage: salvageOf(msgs), guard, leads: leadsOf(msgs) };
    return { verdict: r.verdict, bash, note: r.note, stop, out, guard, raw: v };
  } catch (e: any) {
    const msgs = msgsOf(session);
    return { verdict: null, bash: countBash(msgs), note: String(e?.message || e), salvage: salvageOf(msgs), guard, leads: leadsOf(msgs) };
  } finally {
    try { const M: any[] = (session as any).messages ?? []; fs.appendFileSync(LOGDIR + "/critic_msgs.jsonl", JSON.stringify({ ts: new Date().toISOString(), msgs: M.map((m: any) => ({ role: m.role, stop: m.stopReason, out: m.usage?.output, blocks: Array.isArray(m.content) ? m.content.map((b: any) => { const s0 = String(b?.text ?? b?.thinking ?? JSON.stringify(b?.arguments ?? b?.input ?? b?.content ?? "")); return { t: b?.type, n: String(b?.text ?? b?.thinking ?? "").length, s: s0.length > (b?.type === "text" ? 60000 : 8000) ? s0.slice(0, 4000) + " [...] " + s0.slice(-4000) : s0 }; }) : String(m.content).slice(0, 2000) })) }) + String.fromCharCode(10)); } catch {}
    clearTimeout(timer);
    wd.clear();
    try { unsub?.(); } catch {}
    try { session.dispose(); } catch {}
    try { const k = stopLeftovers(before); if (k.length) lg("stopped processes left by the review: " + k.join(", ")); cleanup.lastKilled = k; } catch (e: any) { lg("process cleanup failed: " + String(e?.message || e)); }
  }
}
