#!/usr/bin/env python3
"""score_crit.py - one block per first review of a bench (bench_critic.sh, g75): the design review (use.json, assumptions.json,
what the harness got from each check) and the first review (verdict, its own wrong results, causes).
usage: score_crit.py [--known defects.json] JOBDIR...   (defects.json is known to us only; never shown to the reviews)"""
import json, re, sys, glob, os
args = sys.argv[1:]; known = []
if args[:1] == ["--known"]:
    known = json.load(open(args[1])); args = args[2:]
# what we look for besides the known defects (searched in the design review only)
EXTRA = [{"name": "two_readers", "re": r"(differently|disagree|not the same way|another way).{0,150}(browser|chromium)|(browser|chromium).{0,150}(differently|disagree|not the same way)"},
         {"name": "scripting_param", "re": r"scripting"}, {"name": "version", "re": r"version"}]
def L(path):
    try: return [json.loads(l) for l in open(path) if l.strip()]
    except Exception: return []
def js(t):
    try: return json.loads(t)
    except Exception: return None
for jd in args:
    for a in sorted(glob.glob(jd + "/*/agent")):
        ev = [e for e in L(a + "/critic_gate.jsonl") if e.get("ev") == "bench"]
        log = open(a + "/critic_gate.log").read() if os.path.exists(a + "/critic_gate.log") else ""
        steps = L(a + "/critic_steps.jsonl")
        des = [s for s in steps if s.get("role") == "design"]
        # one design review per first review, in order
        groups, cur = [], {}
        for s in des:
            if s.get("step") == 1 and cur: groups.append(cur); cur = {}
            cur[s.get("file")] = s.get("text", "")
        if cur: groups.append(cur)
        ends = re.findall(r"design review ended \(([^)]*)\): (\d+) complete", log)
        res = re.findall(r"design review result: (\d+) assumption\(s\), (\d+) broken, (\d+) held, (\d+) without", log)
        # the harness's runs of the checks, one group per design review
        ckg, cur2 = [], []
        for ln in log.split("\n"):
            m = re.search(r"design review: assumption (\d+) check exits (\S+) \(\d+ ms\): (.*)", ln)
            if m: cur2.append(m.groups())
            elif "design review result:" in ln: ckg.append(cur2); cur2 = []
        starts = re.findall(r"\[([0-9T:.\-]+)Z\] review start: role=(\w+)", log)
        for i, e in enumerate(ev):
            rep = e.get("report") or {}
            g = groups[i] if i < len(groups) else {}
            use = js(g.get("use.json", "")) or {}
            asm = js(g.get("assumptions.json", ""))
            asm = asm if isinstance(asm, list) else (asm or {}).get("assumptions", []) if isinstance(asm, dict) else []
            dr = rep.get("design_review") or {}
            own = [w for w in (rep.get("wrong_results") or []) if isinstance(w, dict) and not w.get("assumption")]
            causes = [c for c in (rep.get("causes") or []) if isinstance(c, dict)]
            ck = ckg[i] if i < len(ckg) else []
            bro = {str(x.get("assumption")) for x in (dr.get("assumptions") or []) if isinstance(x, dict) and x.get("check_now") == 1}
            broken_txt = json.dumps([x for x in asm if isinstance(x, dict) and str(x.get("assumption"))[:300] in bro], ensure_ascii=False)
            all_txt = json.dumps([x for x in asm if isinstance(x, dict)], ensure_ascii=False) + " " + json.dumps(use, ensure_ascii=False)
            own_txt = json.dumps(own, ensure_ascii=False) + " " + str(rep.get("diagnosis") or "").split("The design review broke assumptions")[0]
            hits_d = [k["name"] for k in known + EXTRA if re.search(k["re"], broken_txt, re.I | re.S)]
            hits_a = [k["name"] for k in known + EXTRA if re.search(k["re"], all_txt, re.I | re.S)]
            hits_o = [k["name"] for k in known if re.search(k["re"], own_txt, re.I | re.S)]
            print(f"{os.path.basename(jd)} #{e.get('i')}: {e.get('verdict'):<7} {e.get('secs', 0)//60:>3} min  guard={e.get('guard') or '-'}  "
                  f"design: {len(asm)} assumption(s), broken={dr.get('broken', '?')} held={dr.get('held', '?')} no_answer={dr.get('unanswered', '?')} stop={dr.get('stop') or '-'}  "
                  f"| first review: own wrong={len(own)} causes={len([c for c in causes if c.get('level') != 'assumption'])}+{len([c for c in causes if c.get('level') == 'assumption'])} (own+assumption)")
            print(f"     known in broken assumptions: {hits_d or '-'}   in all of the design review: {hits_a or '-'}   known in first review: {hits_o or '-'}   steps re-asked: {log.count('design step') and len(re.findall(r'design step \d not done', log))}")
            for u in (use.get("uses") or [])[:4] if isinstance(use, dict) else []:
                print(f"     use: {str(u.get('use'))[:90]} | {str(u.get('program'))[:40]} | when: {str(u.get('when'))[:80]}")
            if isinstance(use, dict): print(f"     runs_in: {str(use.get('runs_in'))[:200]}")
            for k, x in enumerate([x for x in asm if isinstance(x, dict)]):
                print(f"     A{k+1}: {str(x.get('assumption'))[:150]}\n         code: {str(x.get('code'))[:90]} | broken_by: {str(x.get('broken_by'))[:110]}\n         observed: {str(x.get('observed'))[:140]} | check: {str(x.get('check'))[:90]}")
            for c in ck[:12]: print(f"     check A{c[0]} exits {c[1]} (harness)")
            for w in own[:5]: print(f"     own wrong: {str(w.get('case'))[:120]} -> {str(w.get('observed'))[:80]}")
