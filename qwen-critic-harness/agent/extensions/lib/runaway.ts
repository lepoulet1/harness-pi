// runaway.ts v2 (g63) - reasoning that has stopped producing anything new, and how much of a long reasoning to keep.
// Measured on 6 worker runs and 1286 critic reasonings (g54-g59): over 4000 characters, text that repeats itself
// (runs of zeros, the same line again and again) compresses to under 0.07 of its size; real reasoning never under 0.17.
import { deflateSync } from "zlib";

export const RUN_WINDOW = 4000;
export const RUN_RATIO = 0.1;
const STEP = 1000;
const STEP_RATIO = 0.15;

export function ratio(s: string): number {
  const b = Buffer.from(s, "utf8");
  return b.length ? deflateSync(b).length / b.length : 1;
}
// True when the last RUN_WINDOW characters repeat themselves.
export function runawayTail(s: string): boolean {
  return s.length >= RUN_WINDOW && ratio(s.slice(-RUN_WINDOW)) < RUN_RATIO;
}
// The repeating part near the end, as [start, end) (null when the text does not end in one). What follows it, if the
// reasoning recovered by itself, is kept. v2 (g63): the start is also the first copy of pieces of the tail that occur at
// least 3 times, so that a repetition with a long period (a block of several lines repeated; g62: about 550 characters)
// is cut where it starts, not one or two periods later.
export function runawaySpan(s: string): [number, number] | null {
  if (!runawayTail(s)) return null;
  // end: the text may have recovered after a short-period repetition (1000-character windows show it)
  let en = s.length;
  let k = s.length;
  while (k - STEP >= 0 && k > s.length - RUN_WINDOW && ratio(s.slice(k - STEP, k)) >= STEP_RATIO) k -= 100;
  if (k > s.length - RUN_WINDOW && k - STEP >= 0) {
    en = k;
    while (en + 100 <= s.length && ratio(s.slice(en + 100 - STEP, en + 100)) < STEP_RATIO) en += 100;
  }
  // start, short periods
  let i = en;
  while (i - STEP >= 0 && ratio(s.slice(i - STEP, i)) < STEP_RATIO) i -= STEP;
  while (i - 100 >= 0 && ratio(s.slice(i - 100, i - 100 + STEP)) < STEP_RATIO) i -= 100;
  // start, long periods: the first copy of pieces of the tail that occur at least 3 times
  let f = en;
  for (const off of [300, 600, 900, 1200, 1500]) {
    if (en - off < 0) break;
    const c = s.slice(en - off, en - off + 100);
    const first = s.indexOf(c);
    let n = 0, p = first;
    while (p >= 0 && n < 3) { n++; p = s.indexOf(c, p + 1); }
    if (n >= 3 && first < f) f = first;
  }
  if (f < en) i = Math.min(i, f);
  return i < en ? [i, en] : null;
}
export function runawayStart(s: string): number {
  const sp = runawaySpan(s);
  return sp ? sp[0] : -1;
}
export const HEAD = 2000;
export const TAIL = 8000;
function headTail(s: string, head: number, tail: number): string {
  if (s.length <= head + tail + 200) return s;
  return s.slice(0, head) + "\n[... " + (s.length - head - tail) + " characters of this reasoning removed ...]\n" + s.slice(-tail);
}
// What to keep of a reasoning: a repeating tail is reduced to a short sample, and a long reasoning to its beginning and end.
export function shorten(s: string, head = HEAD, tail = TAIL): { text: string; kind: "runaway" | "long" | "" } {
  const sp = runawaySpan(s);
  if (sp && sp[1] - sp[0] > 400) {
    const [st, en] = sp;
    const useful = headTail(s.slice(0, st), head, tail);
    return { kind: "runaway", text: useful + s.slice(st, st + 200) + "\n[... from here the reasoning repeated the same text for " + (en - st - 200) +
      " more characters; removed ...]" + (en < s.length ? "\n" + s.slice(en) : "") };
  }
  if (s.length > head + tail + 200) return { kind: "long", text: headTail(s, head, tail) };
  return { kind: "", text: s };
}
