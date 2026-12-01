#!/usr/bin/env python3
"""tbdash - tableau de bord local d'un run Harbor / Pi / critic gate.

Usage :  python3 tbdash.py [--port 8765] [--bind 0.0.0.0] [--jobs ~/jobs] [--vllm http://localhost:8000]
Puis ouvrir http://<ip-de-la-machine>:8765 depuis le reseau local.

Lecture seule. Bibliotheque standard uniquement. Du dossier verifier/ il ne lit que reward.txt.
"""
import argparse, glob, json, os, re, subprocess, threading, time, urllib.request
from collections import deque
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

A = None
HIST = deque(maxlen=720)          # 1 point / 5 s = 60 min
LOCK = threading.Lock()
STATE = {"gpu": [], "vllm": {}, "sys": {}, "docker": [], "t": 0}


# ---------------------------------------------------------------- helpers
def iso(s):
    try:
        return datetime.fromisoformat(str(s).replace("Z", "+00:00")).timestamp()
    except Exception:
        return None


def read(p, n=None):
    try:
        with open(p, "r", errors="replace") as f:
            return f.read() if n is None else f.read(n)
    except Exception:
        return None


def tail_lines(p, maxbytes=400_000):
    try:
        with open(p, "rb") as f:
            f.seek(0, 2); size = f.tell(); f.seek(max(0, size - maxbytes))
            data = f.read().decode("utf-8", "replace")
        lines = data.splitlines()
        return lines[1:] if size > maxbytes else lines
    except Exception:
        return []


def jsonl(p, maxbytes=4_000_000):
    out = []
    for l in tail_lines(p, maxbytes):
        try: out.append(json.loads(l))
        except Exception: pass
    return out


def run(cmd, t=4):
    try:
        return subprocess.run(cmd, capture_output=True, text=True, timeout=t).stdout
    except Exception:
        return ""


def http(url, t=2):
    try:
        with urllib.request.urlopen(url, timeout=t) as r:
            return r.read().decode("utf-8", "replace")
    except Exception:
        return None


# ---------------------------------------------------------------- samplers
_cpu_prev = None


def sample_sys():
    global _cpu_prev
    s = {}
    st = read("/proc/stat") or ""
    m = re.match(r"cpu\s+(.*)", st)
    if m:
        v = [int(x) for x in m.group(1).split()]
        idle, tot = v[3] + (v[4] if len(v) > 4 else 0), sum(v[:8])
        if _cpu_prev:
            dt, di = tot - _cpu_prev[1], idle - _cpu_prev[0]
            s["cpu"] = round(100 * (1 - di / dt), 1) if dt > 0 else 0
        _cpu_prev = (idle, tot)
    s["ncpu"] = os.cpu_count()
    mi = {}
    for l in (read("/proc/meminfo") or "").splitlines():
        k, _, v = l.partition(":")
        try: mi[k] = int(v.split()[0]) * 1024
        except Exception: pass
    if mi:
        s["mem_total"] = mi.get("MemTotal", 0); s["mem_used"] = mi.get("MemTotal", 0) - mi.get("MemAvailable", 0)
        s["swap_total"] = mi.get("SwapTotal", 0); s["swap_used"] = mi.get("SwapTotal", 0) - mi.get("SwapFree", 0)
    try: s["load"] = os.getloadavg()
    except Exception: pass
    try:
        up = float((read("/proc/uptime") or "0").split()[0]); s["uptime"] = up
    except Exception: pass
    try:
        v = os.statvfs(os.path.expanduser(A.jobs)); s["disk_total"] = v.f_blocks * v.f_frsize; s["disk_free"] = v.f_bavail * v.f_frsize
    except Exception: pass
    return s


def sample_gpu():
    out = run(["nvidia-smi", "--query-gpu=index,name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw,power.limit",
               "--format=csv,noheader,nounits"])
    g = []
    for l in out.strip().splitlines():
        p = [x.strip() for x in l.split(",")]
        if len(p) < 8: continue
        f = lambda x: float(x) if re.match(r"^[\d.]+$", x) else None
        g.append({"i": p[0], "name": p[1], "util": f(p[2]), "mem": f(p[3]), "memt": f(p[4]), "temp": f(p[5]), "pw": f(p[6]), "pwl": f(p[7])})
    return g


_vprev = None
_maxlen = {"v": None, "t": 0}


def sample_vllm():
    global _vprev
    base = A.vllm.rstrip("/")
    txt = http(base + "/metrics")
    v = {"up": txt is not None}
    if txt is None:
        _vprev = None; return v
    met, info = {}, {}
    for l in txt.splitlines():
        if not l or l[0] == "#": continue
        m = re.match(r"^([a-zA-Z_:][\w:]*)(\{[^}]*\})?\s+([-+eE\d.naNinf]+)", l)
        if not m: continue
        name, labels, val = m.group(1), m.group(2) or "", m.group(3)
        try: val = float(val)
        except Exception: continue
        met[name] = met.get(name, 0.0) + val if not name.endswith("_info") else val
        if name.endswith("cache_config_info"):
            for k, x in re.findall(r'(\w+)="([^"]*)"', labels): info[k] = x
    g = lambda *ns: next((met[n] for n in ns if n in met), None)
    gen = g("vllm:generation_tokens_total", "vllm:generation_tokens")
    prm = g("vllm:prompt_tokens_total", "vllm:prompt_tokens")
    now = time.time()
    if _vprev and gen is not None and now > _vprev[0]:
        v["gen_tps"] = max(0.0, (gen - _vprev[1]) / (now - _vprev[0]))
        v["prompt_tps"] = max(0.0, (prm - _vprev[2]) / (now - _vprev[0])) if prm is not None and _vprev[2] is not None else None
    _vprev = (now, gen, prm)
    v["gen_total"], v["prompt_total"] = gen, prm
    v["running"] = g("vllm:num_requests_running"); v["waiting"] = g("vllm:num_requests_waiting")
    kv = g("vllm:kv_cache_usage_perc", "vllm:gpu_cache_usage_perc")
    v["kv"] = kv
    try:
        blocks = int(info.get("num_gpu_blocks") or 0); bs = int(info.get("block_size") or 0)
        if blocks and bs:
            v["kv_tokens_cap"] = blocks * bs
            if kv is not None: v["kv_tokens"] = int(kv * blocks * bs)
    except Exception: pass
    hq, hh = g("vllm:prefix_cache_queries_total", "vllm:gpu_prefix_cache_queries_total"), g("vllm:prefix_cache_hits_total", "vllm:gpu_prefix_cache_hits_total")
    if hq: v["prefix_hit"] = hh / hq if hh is not None else None
    if now - _maxlen["t"] > 60:
        j = http(base + "/v1/models")
        try:
            d = json.loads(j)["data"][0]; _maxlen["v"] = d.get("max_model_len"); _maxlen["id"] = d.get("id")
        except Exception: pass
        _maxlen["t"] = now
    v["max_model_len"] = _maxlen.get("v"); v["model"] = _maxlen.get("id")
    return v


_dock = {"t": 0, "v": []}


def sample_docker():
    if time.time() - _dock["t"] < 15: return _dock["v"]
    out = run(["docker", "stats", "--no-stream", "--format", "{{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}"], t=10)
    rows = []
    for l in out.strip().splitlines():
        p = l.split("\t")
        if len(p) == 4: rows.append({"name": p[0], "cpu": p[1], "mem": p[2], "memp": p[3]})
    _dock.update(t=time.time(), v=rows)
    return rows


def sampler():
    while True:
        try:
            s, gp, vl = sample_sys(), sample_gpu(), sample_vllm()
            dk = sample_docker()
            with LOCK:
                STATE.update(sys=s, gpu=gp, vllm=vl, docker=dk, t=time.time())
                HIST.append({"t": time.time(), "cpu": s.get("cpu"), "mem": (s.get("mem_used", 0) / s["mem_total"] * 100) if s.get("mem_total") else None,
                             "gpu": [x["util"] for x in gp], "gmem": [(x["mem"] / x["memt"] * 100) if x.get("memt") else None for x in gp],
                             "tps": vl.get("gen_tps"), "ptps": vl.get("prompt_tps"), "kv": vl.get("kv")})
        except Exception as e:
            print("sampler:", e)
        time.sleep(5)


# ---------------------------------------------------------------- job reading
def jobs_list():
    d = os.path.expanduser(A.jobs)
    js = [p for p in glob.glob(os.path.join(d, "*")) if os.path.isdir(p)]
    js.sort(key=lambda p: os.path.getmtime(p), reverse=True)
    return [os.path.basename(p) for p in js[:25]]


def trial_of(job):
    d = os.path.join(os.path.expanduser(A.jobs), job)
    ts = [p for p in glob.glob(os.path.join(d, "*__*")) if os.path.isdir(p)]
    ts.sort(key=lambda p: os.path.getmtime(p), reverse=True)
    return ts[0] if ts else None


LOGRE = re.compile(r"^\[(\S+)\]\s(.*)$")


def job_info(job):
    tr = trial_of(job)
    J = {"job": job, "trial": os.path.basename(tr) if tr else None}
    if not tr: return J
    ag = os.path.join(tr, "agent")
    cfg = {}
    try: cfg = json.loads(read(os.path.join(tr, "config.json")) or "{}")
    except Exception: pass
    env = (cfg.get("agent") or {}).get("env") or {}
    J["task"] = (cfg.get("task") or {}).get("name")
    J["env"] = {k: v for k, v in env.items() if k.startswith(("GATE_", "PI_"))}
    crit_max_min = float(env.get("GATE_CRITIC_MAX_MIN") or 120)
    crit_max_calls = int(env.get("GATE_CRITIC_MAX_CALLS") or 120)
    lifted = crit_max_min >= 100000 or crit_max_calls >= 100000   # g75: limits on signals only
    ev = jsonl(os.path.join(ag, "critic_gate.jsonl"))
    logl = []
    for l in tail_lines(os.path.join(ag, "critic_gate.log"), 3_000_000):
        m = LOGRE.match(l)
        if m and iso(m.group(1)): logl.append((iso(m.group(1)), m.group(2)))
    starts = [(t, m.group(1)) for t, s in logl for m in [re.match(r"review start: role=(\w+)", s)] if m]
    t0 = next((iso(e["ts"]) for e in ev if e.get("ev") in ("task", "bench_start")), None)
    budget = next((e.get("budgetS") for e in ev if e.get("ev") == "task"), None) or env.get("GATE_TASK_MAX_S")
    J["t0"], J["budget"] = t0, float(budget) if budget else None
    # history
    H, prev_end = [], t0
    REV = {"critic": "critic", "critic_retry": "critic", "adversary": "adversary", "adversary_retry": "adversary", "bench": None,
           # g75e: the design review as a review of its own, and the final validation
           "design": "design", "design_retry": "design", "design_final": "design", "design_final_retry": "design",
           "critic_final": "critic", "critic_final_retry": "critic", "adversary_final": "adversary",
           # g77: the design review that arbitrates a conflict reported by the repair
           "design_conflict": "design", "design_conflict_retry": "design"}
    for e in ev:
        k, t = e.get("ev"), iso(e.get("ts"))
        if k == "before_settle":
            H.append({"kind": "worker", "round": e.get("round"), "start": prev_end, "end": t, "outcome": e.get("outcome"), "stop": e.get("stop")})
        elif k in REV:
            st = max([s for s, r in starts if (REV[k] is None or r == REV[k]) and s <= t] or [None], key=lambda x: x or 0)
            H.append({"kind": k, "round": e.get("round"), "start": st, "end": t, "verdict": e.get("verdict"),
                      "note": e.get("note"), "bash": e.get("bash"), "guard": e.get("guard"), "forced": e.get("forced"),
                      "diag": (e.get("diagnosis") or "")[:600] if not k.startswith("design") else ((e.get("report") or {}).get("gap") or e.get("diagnosis") or "")[:600]})
            prev_end = t
        elif k == "causes":
            H.append({"kind": "causes", "round": e.get("round"), "end": t, "n": e.get("n"), "codes": [c.get("code") for c in e.get("checks") or []]})
        elif k == "repair_found":
            H.append({"kind": "repair_found", "round": e.get("round"), "end": t, "outcome": (e.get("text") or "")[:300]})
        elif k == "final_validation":
            H.append({"kind": "final", "round": e.get("round"), "end": t, "outcome": "validation finale : " + str(e.get("stage"))})
        elif k == "repair_message":
            H.append({"kind": "repair_msg", "round": e.get("round"), "end": t, "outcome": {"design": "réparation de conception", "causes": "réparation des causes", "causes_continued": "réparation continuée (après arbitrage)", "causes_resumed": "réparation reprise (état d'une run précédente)"}.get(e.get("kind"), "réparation (diagnostic)") + " · %s car." % e.get("chars")})
        elif k == "repair_conflict":
            H.append({"kind": "conflict", "round": e.get("round"), "end": t, "outcome": ("conflit → conception" if e.get("arbitrate") else "conflit → critique 1") + " : " + (e.get("text") or "")[:240]})
        elif k == "resume_state":
            H.append({"kind": "resume", "round": e.get("round"), "end": t, "outcome": "reprise : tour %s, %s réparation(s), reprend à %s ; contrôles des causes %s" % (e.get("rounds"), e.get("repairs"), e.get("resumeAt"), [c.get("code") for c in e.get("causes") or []])})
        elif k == "conflict_answered":
            H.append({"kind": "conflict", "round": e.get("round"), "end": t, "outcome": "conception d'accord : %s cause(s) sur %s renvoyée(s)" % (e.get("causes"), e.get("of"))})
        elif k == "box":
            H.append({"kind": "box", "round": e.get("round"), "end": t, "outcome": "case " + {"design": "Construction", "critic": "Contrat et balayage", "adversary": "Attaques"}.get(e.get("level"), str(e.get("level"))) + " : " + ((e.get("text") or "(effacée)")[:240])})
        elif k == "design_no_verdict":
            H.append({"kind": "design_nv", "round": e.get("round"), "end": t, "outcome": "conception sans verdict : on passe au critique 1"})
        elif k == "wrong_checks":
            H.append({"kind": "wrong_checks", "round": e.get("round"), "end": t, "outcome": "contrôles retirés : %d" % len(e.get("dropped") or [])})
        elif k == "checks_observed":
            H.append({"kind": "checks", "round": e.get("round"), "end": t, "codes": [c.get("code") for c in e.get("results") or []]})
        elif k in ("end", "no_verdict_reject", "max_rounds"):
            H.append({"kind": k, "round": e.get("round"), "end": t, "outcome": e.get("outcome") or e.get("note")})
            if k == "end": J["outcome"] = e.get("outcome"); J["t_end"] = t
    # g75: the design review (N3/N2), from the log: its start and its result line
    for t, s in ([] if any(e.get("ev") in ("design", "design_retry", "design_final") for e in ev) else logl):
        if s.startswith("review start: role=design"): H.append({"kind": "design", "start": t, "end": None, "outcome": "en cours"})
        m = re.match(r"design review result: (\d+) assumption\(s\), (\d+) broken, (\d+) held, (\d+) without", s)
        if m:
            for x in reversed(H):
                if x["kind"] == "design" and x["end"] is None:
                    x["end"] = t; x["outcome"] = "%s supposition(s) : %s cassée(s), %s tiennent, %s sans réponse" % m.groups(); break
    H.sort(key=lambda x: x.get("end") or x.get("start") or 9e18)
    J["history"] = H
    J["trims"] = sum(1 for e in ev if e.get("ev") == "context_trim")
    # current phase
    last_rev_end = max([iso(e["ts"]) for e in ev if e.get("ev") in REV] or [0])
    last_start = starts[-1] if starts else None
    now = time.time()
    P = {}
    if J.get("outcome"):
        P = {"kind": "fini", "label": "terminé : " + str(J["outcome"])}
    elif last_start and last_start[0] > last_rev_end:
        role = last_start[1]; st = last_start[0]
        sub = [(t, s) for t, s in logl if t >= st]
        P = {"kind": role, "label": {"critic": "critique 1", "design": "revue de conception"}.get(role, "attaquant"), "start": st,
             "limit": None if lifted else crit_max_min * 60}
        step = None
        for t, s in sub:
            m = re.match(r"step (\d) ended", s)
            if m: step = int(m.group(1)) + 1
            m2 = re.match(r"step (\d) skipped", s)
            if m2: step = int(m2.group(1)) + 1
            if s.startswith("causes step:"):
                P["sub"] = "étape des causes"; P["causes_start"] = t; P["limit"] = None if lifted else (t - st) + 30 * 60
            m3 = re.match(r"design step (\d) ended", s)
            if m3: step = int(m3.group(1)) + 1
            if s.startswith("causes step ended"): P["sub"] = "causes terminées"
            m = re.match(r"review paused \((\w+)\)", s)
            if m and m.group(1) in ("time", "budget", "hard"): P["guard"] = m.group(1)
        res_start = any(s.startswith("research turn start") for t, s in sub)
        res_done = any(s.startswith("research turn done") for t, s in sub)
        if role == "design": P["sub"] = ("étape 1 : usage" if (step or 1) == 1 else "étape 2 : suppositions" if step == 2 else "contrôles par le harness") if any(s.startswith("design step") for t, s in sub) else "lecture"
        if role == "adversary": P["sub"] = P.get("sub") or ("recherche (corpus)" if res_start and not res_done else "étape %d" % (step or 1))
        live = jsonl(os.path.join(ag, "critic_live.jsonl"), 3_000_000)
        live = [d for d in live if (iso(d.get("ts")) or 0) >= st]
        P["cmds"] = sum(1 for d in live if d.get("role") == "toolResult"); P["cmds_max"] = None if lifted else crit_max_calls
        P["last_cmds"] = [{"t": iso(d["ts"]), "s": b.get("s", "")[:400]} for d in live for b in d.get("blocks", []) if b.get("t") == "toolCall"][-8:]
        outs = [d.get("out") or 0 for d in live if d.get("role") == "assistant"]
        P["out_tokens"] = sum(outs); P["answers"] = len(outs)
        P["cuts"] = sum(1 for t, s in sub if s.startswith("reasoning stopped") or "cut at the output limit" in s)
        P["last_activity"] = iso(live[-1]["ts"]) if live else None
    elif any(e.get("ev") == "bench_start" for e in ev):
        done = any(e.get("ev") == "bench_end" for e in ev)
        P = {"kind": "fini" if done else "worker", "label": "banc terminé" if done else "banc : entre deux passages", "start": last_rev_end or t0}
    else:
        st = last_rev_end or t0
        P = {"kind": "worker", "label": "worker" if not last_rev_end else "réparateur", "start": st}
    # worker session (Pi)
    ss = sorted(glob.glob(os.path.join(ag, "pi", "sessions", "*.jsonl")), key=os.path.getmtime)
    if ss:
        W = jsonl(ss[-1], 3_000_000)
        asst = [d for d in W if d.get("type") == "message" and (d.get("message") or {}).get("role") == "assistant"]
        if asst:
            u = asst[-1]["message"].get("usage") or {}
            J["worker_ctx"] = (u.get("input") or 0) + (u.get("cacheRead") or 0) + (u.get("output") or 0)
            J["worker_last"] = iso(asst[-1].get("timestamp"))
        if P.get("kind") == "worker":
            cmds = []
            for d in asst:
                if (iso(d.get("timestamp")) or 0) < (P.get("start") or 0): continue
                for b in d["message"].get("content") or []:
                    if b.get("type") == "toolCall":
                        a = b.get("arguments") or {}
                        cmds.append({"t": iso(d.get("timestamp")), "s": (b.get("name", "") + ": " + str(a.get("command") or a.get("path") or json.dumps(a)))[:400]})
            P["last_cmds"] = cmds[-8:]; P["cmds"] = len(cmds)
            P["out_tokens"] = sum(((d["message"].get("usage") or {}).get("output") or 0) for d in asst if (iso(d.get("timestamp")) or 0) >= (P.get("start") or 0))
            P["last_activity"] = J.get("worker_last")
    J["phase"] = P
    # tokens from the logs (works without vLLM engine metrics): output tokens of each finished answer
    pts = []
    for d in jsonl(os.path.join(ag, "critic_live.jsonl"), 8_000_000):
        if d.get("role") == "assistant" and d.get("out"): pts.append((iso(d.get("ts")) or 0, int(d["out"])))
    for f in ss[-3:]:
        for d in jsonl(f, 8_000_000):
            m = d.get("message") or {}
            if d.get("type") == "message" and m.get("role") == "assistant":
                o = (m.get("usage") or {}).get("output")
                if o: pts.append((iso(d.get("timestamp")) or 0, int(o)))
    pts.sort()
    w = lambda sec: sum(o for t, o in pts if t >= now - sec)
    series = [sum(o for t, o in pts if now - 60 * (k + 1) <= t < now - 60 * k) for k in range(59, -1, -1)]
    J["tok"] = {"last1": w(60), "last5": w(300), "rate5": w(300) / 300, "rate15": w(900) / 900,
                "total": sum(o for t, o in pts if t >= (t0 or 0)), "per_min": series, "answers": len(pts)}
    # recent log events
    keep = re.compile(r"research turn|review start|paused|stopped|causes|step \d|skipped|after resend|accept check|left unfinished|no verdict|ACCEPT given|while \d+ rows")
    J["log"] = [{"t": t, "s": s[:240]} for t, s in logl if keep.search(s) and not s.startswith("bash=")][-14:]
    rw = read(os.path.join(tr, "verifier", "reward.txt"))
    J["reward"] = rw.strip() if rw else None
    J["now"] = now
    return J


# ---------------------------------------------------------------- http
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass

    def send(self, code, body, ctype):
        b = body.encode() if isinstance(body, str) else body
        self.send_response(code); self.send_header("Content-Type", ctype); self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)

    def do_GET(self):
        u = urlparse(self.path); q = parse_qs(u.query)
        if u.path == "/api":
            js = jobs_list(); job = (q.get("job") or [None])[0]
            if job not in js: job = js[0] if js else None
            with LOCK:
                d = {"sys": STATE["sys"], "gpu": STATE["gpu"], "vllm": STATE["vllm"], "docker": STATE["docker"], "hist": list(HIST)[-360:]}
            try: d["job"] = job_info(job) if job else None
            except Exception as e: d["job"] = {"job": job, "error": str(e)}
            d["jobs"] = js; d["now"] = time.time()
            harbor = run(["pgrep", "-af", "harbor run"]).strip()
            d["harbor"] = bool(harbor)
            return self.send(200, json.dumps(d), "application/json")
        if u.path in ("/", "/index.html"):
            return self.send(200, PAGE, "text/html; charset=utf-8")
        self.send(404, "not found", "text/plain")


PAGE = r"""<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>TB run</title>
<style>
:root{--bg:#0f1115;--card:#171a21;--line:#262b36;--fg:#e6e8ee;--mute:#8a93a6;--acc:#6ea8ff;--ok:#3ecf8e;--bad:#ff6b6b;--warn:#f5b84b;--vio:#b38cff}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
header{display:flex;flex-wrap:wrap;gap:10px 18px;align-items:center;padding:12px 16px;border-bottom:1px solid var(--line);position:sticky;top:0;background:var(--bg);z-index:2}
h1{font-size:16px;margin:0;font-weight:600}select{background:var(--card);color:var(--fg);border:1px solid var(--line);border-radius:6px;padding:4px 6px;max-width:100%}
.mute{color:var(--mute)}.mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;overflow-wrap:anywhere}
main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(320px,100%),1fr));gap:12px;padding:12px 16px}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px;min-width:0}
.card h2{font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:var(--mute);margin:0 0 10px;font-weight:600}
.wide{grid-column:1/-1}.big{font-size:26px;font-weight:650;font-variant-numeric:tabular-nums}
.row{display:flex;justify-content:space-between;gap:10px;margin:3px 0;min-width:0}.row>*{min-width:0}.row b{font-weight:600;font-variant-numeric:tabular-nums}
.bar{height:8px;background:#0b0d11;border:1px solid var(--line);border-radius:5px;overflow:hidden;margin:4px 0 8px}.bar i{display:block;height:100%;background:var(--acc)}
.pill{display:inline-block;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:600;border:1px solid var(--line)}
.p-worker{background:#1d2b45;color:#9cc2ff}.p-critic{background:#3a2a12;color:#ffd08a}.p-adversary{background:#3b1d2c;color:#ff9ccc}.p-design{background:#16323a;color:#8fe3f0}.p-fini{background:#123326;color:#8ff0c4}
.ok{color:var(--ok)}.bad{color:var(--bad)}.warn{color:var(--warn)}
table{width:100%;border-collapse:collapse;font-size:13px}td,th{padding:5px 6px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}th{color:var(--mute);font-weight:500;font-size:12px}td{white-space:nowrap}td.diag{white-space:normal;min-width:260px}
.tl{overflow-x:auto}.diag{color:var(--mute);font-size:12px;max-width:560px}
svg.sp{width:100%;height:46px;display:block}
.cmd{white-space:pre-wrap;word-break:break-word;border-left:2px solid var(--line);padding:2px 8px;margin:4px 0}
.dot{width:8px;height:8px;border-radius:50%;display:inline-block;margin-right:6px;vertical-align:middle}
</style></head><body>
<header><h1>Run TB</h1><select id="job"></select><span id="phase"></span><span class="mute" id="clock"></span><span class="mute" id="status"></span></header>
<main>
 <section class="card wide" id="cur"></section>
 <section class="card" id="budgets"></section>
 <section class="card" id="tokens"></section>
 <section class="card" id="gpus"></section>
 <section class="card" id="system"></section>
 <section class="card wide tl" id="hist"></section>
 <section class="card wide" id="cmds"></section>
 <section class="card" id="log"></section>
 <section class="card" id="cfg"></section>
</main>
<script>
const $=id=>document.getElementById(id);let JOB=null;try{JOB=localStorage.getItem('job')}catch(e){}
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const hm=t=>t?new Date(t*1000).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'}):'—';
const hms=t=>t?new Date(t*1000).toLocaleTimeString('fr-FR'):'—';
const dur=s=>{if(s==null||isNaN(s))return'—';s=Math.max(0,Math.round(s));const h=Math.floor(s/3600),m=Math.floor(s%3600/60),x=s%60;return h?`${h} h ${String(m).padStart(2,'0')}`:m?`${m} min ${String(x).padStart(2,'0')}`:`${x} s`};
const gb=b=>b==null?'—':(b/2**30).toFixed(1)+' Go';
const pct=x=>x==null?'—':Math.round(x)+' %';
const num=x=>x==null?'—':Number(x).toLocaleString('fr-FR');
function bar(v,max,cls){const p=max?Math.min(100,100*v/max):0;const c=p>90?'var(--bad)':p>70?'var(--warn)':(cls||'var(--acc)');return `<div class="bar"><i style="width:${p}%;background:${c}"></i></div>`}
function spark(vals,max,color){const v=vals.map(x=>x==null?null:x);const n=v.length;if(n<2)return'<svg class="sp"></svg>';const M=max||Math.max(1,...v.filter(x=>x!=null));let d='',pen=false;
 v.forEach((y,i)=>{if(y==null){pen=false;return}const X=(i/(n-1)*100).toFixed(2),Y=(44-42*Math.min(1,y/M)).toFixed(2);d+=(pen?'L':'M')+X+' '+Y+' ';pen=true});
 return `<svg class="sp" viewBox="0 0 100 46" preserveAspectRatio="none"><path d="${d}" fill="none" stroke="${color||'#6ea8ff'}" stroke-width="1.5" vector-effect="non-scaling-stroke"/></svg>`}
const verdict=v=>v==='ACCEPT'?'<span class="ok">ACCEPT</span>':v==='REJECT'?'<span class="bad">REJECT</span>':esc(v||'—');
const kindName={design:'conception',design_retry:'conception (relance)',design_final:'conception (validation finale)',critic_final:'critique 1 (validation finale)',final:'validation finale',repair_msg:'message au réparateur',design_nv:'conception',wrong_checks:'contrôles faux',bench:'banc (attaquant)',repair_found:'trouvé par le réparateur',conflict:'conflit avec la construction',resume:'reprise',box:'case du niveau',design_conflict:'conception (arbitrage)',worker:'worker',critic:'critique 1',critic_retry:'critique 1 (relance)',adversary:'attaquant',adversary_retry:'attaquant (relance)',causes:'causes',checks:'contrôles observés',end:'fin',no_verdict_reject:'sans verdict',max_rounds:'max tours'};
function render(d){
 const now=d.now,J=d.job||{},P=J.phase||{},v=d.vllm||{},s=d.sys||{};
 $('clock').textContent=new Date(now*1000).toLocaleString('fr-FR');
 $('status').innerHTML=`<span class="dot" style="background:${v.up?'var(--ok)':'var(--bad)'}"></span>vLLM ${v.up?'actif':'arrêté'} · <span class="dot" style="background:${d.harbor?'var(--ok)':'var(--mute)'}"></span>harbor ${d.harbor?'en cours':'arrêté'}`;
 const sel=$('job');if(sel.options.length!==d.jobs.length||[...sel.options].some((o,i)=>o.value!==d.jobs[i])){sel.innerHTML=d.jobs.map(j=>`<option>${esc(j)}</option>`).join('')}sel.value=J.job||'';
 $('phase').innerHTML=P.kind?`<span class="pill p-${P.kind==='fini'?'fini':P.kind}">${esc(P.label)}${P.sub?' · '+esc(P.sub):''}</span>`:'';
 // current
 const el=P.start?now-P.start:null;let h=`<h2>En cours</h2>`;
 if(J.error)h+=`<div class="bad">${esc(J.error)}</div>`;
 h+=`<div style="display:flex;flex-wrap:wrap;gap:18px 34px;align-items:flex-end">
  <div><div class="mute">phase</div><div class="big">${esc(P.label||'—')}</div><div class="mute">${esc(P.sub||'')}${P.guard?' · <span class=warn>arrêt '+esc(P.guard)+'</span>':''}</div></div>
  <div><div class="mute">depuis</div><div class="big">${dur(el)}</div><div class="mute">début ${hm(P.start)}</div></div>
  <div><div class="mute">commandes</div><div class="big">${num(P.cmds)}${P.cmds_max?'<span class=mute style="font-size:15px"> / '+P.cmds_max+'</span>':''}</div><div class="mute">${P.answers!=null?num(P.answers)+' réponses':''}</div></div>
  <div><div class="mute">jetons générés</div><div class="big">${num(P.out_tokens)}</div><div class="mute">${P.cuts?'<span class=warn>'+P.cuts+' relance(s)</span>':'aucune relance'}</div></div>
  <div><div class="mute">dernière activité</div><div class="big">${P.last_activity?dur(now-P.last_activity):'—'}</div><div class="mute">${hms(P.last_activity)}</div></div>
  <div><div class="mute">reward</div><div class="big ${J.reward==='1'?'ok':J.reward!=null?'bad':''}">${esc(J.reward??'—')}</div><div class="mute">${esc(J.task||'')}</div></div></div>`;
 $('cur').innerHTML=h;
 // budgets
 let b=`<h2>Budgets de temps</h2>`;
 if(J.t0&&J.budget){const e=(J.t_end||now)-J.t0;b+=`<div class="row"><span>tâche (global)</span><b>${dur(e)} / ${dur(J.budget)}</b></div>${bar(e,J.budget)}<div class="row mute"><span>début ${hm(J.t0)}</span><span>fin prévue ${hm(J.t0+J.budget)}</span></div>`}
 if(P.limit&&P.start){b+=`<div class="row" style="margin-top:10px"><span>${esc(P.label)}${P.sub==='étape des causes'?' (+30 min causes)':''}</span><b>${dur(el)} / ${dur(P.limit)}</b></div>${bar(el,P.limit,'var(--warn)')}`}
 if(P.cmds_max){b+=`<div class="row"><span>commandes de la revue</span><b>${P.cmds} / ${P.cmds_max}</b></div>${bar(P.cmds,P.cmds_max,'var(--vio)')}`}
 if(P.kind==='worker')b+=`<div class="mute" style="margin-top:8px">Le worker n'a pas de limite propre (GATE_SLICE_S=${esc((J.env||{}).GATE_SLICE_S??'?')}) : seul le budget global compte.</div>`;
 const rounds=(J.history||[]).filter(x=>x.kind==='worker').length;b+=`<div class="row" style="margin-top:10px"><span>tours de worker terminés</span><b>${rounds}</b></div>`;
 $('budgets').innerHTML=b;
 // tokens / context
 const H=d.hist||[];const ml=v.max_model_len;
 const T=J.tok||{};let t=`<h2>Production et contexte</h2>`;
 if(v.gen_tps!=null){t+=`<div class="row"><span>génération (vLLM)</span><b>${v.gen_tps.toFixed(1)} jet/s</b></div>${spark(H.map(x=>x.tps),null,'#3ecf8e')}
 <div class="row"><span>lecture du prompt</span><b>${v.prompt_tps!=null?Math.round(v.prompt_tps)+' jet/s':'—'}</b></div>
 <div class="row"><span>requêtes en cours / en attente</span><b>${num(v.running)} / ${num(v.waiting)}</b></div>`}
 t+=`<div class="row"><span>génération (journaux, 5 min)</span><b>${T.rate5!=null?T.rate5.toFixed(1)+' jet/s':'—'}</b></div>${spark(T.per_min||[],null,'#3ecf8e')}
 <div class="row mute"><span>courbe : jetons par minute (1 h)</span><span>15 min : ${T.rate15!=null?T.rate15.toFixed(1)+' jet/s':'—'}</span></div>
 <div class="row"><span>générés depuis le début</span><b>${num(T.total)}</b></div>
 <div class="row mute"><span>réponses terminées</span><span>${num(T.answers)}</span></div>`;
 if(v.up&&v.gen_tps==null&&v.kv==null)t+=`<div class="mute" style="margin:6px 0">vLLM n'expose pas ses métriques de moteur (lancé avec --disable-log-stats ?) : débit compté sur les réponses terminées, sans cache KV ni contexte des critiques.</div>`;
 if(v.kv!=null)t+=`<div class="row"><span>cache KV</span><b>${pct(v.kv*100)}${v.kv_tokens!=null?' · ≈ '+num(v.kv_tokens)+' jet.':''}</b></div>${bar(v.kv,1,'var(--vio)')}`;
 if(ml){const cur=P.kind==='worker'?J.worker_ctx:v.kv_tokens;if(cur!=null)t+=`<div class="row"><span>contexte ${P.kind==='worker'?'du worker (Pi)':'en cours (estim. KV)'}</span><b>${num(cur)} / ${num(ml)}</b></div>${bar(cur,ml)}`;else t+=`<div class="row mute"><span>contexte du critique</span><span>indisponible</span></div>`}
 else if(J.worker_ctx)t+=`<div class="row"><span>contexte du worker</span><b>${num(J.worker_ctx)}</b></div>`;
 if(v.prefix_hit!=null)t+=`<div class="row mute"><span>cache de préfixe touché</span><span>${pct(v.prefix_hit*100)}</span></div>`;
 t+=`${v.gen_total!=null?`<div class="row mute"><span>total généré (vLLM)</span><span>${num(v.gen_total)}</span></div>`:''}<div class="row mute"><span>modèle</span><span class="mono">${esc(v.model||'—')}</span></div>`;
 $('tokens').innerHTML=t;
 // gpus
 let g=`<h2>GPU</h2>`;(d.gpu||[]).forEach((x,i)=>{g+=`<div class="row"><span>GPU ${esc(x.i)} <span class="mute">${esc(x.name)}</span></span><b>${pct(x.util)}</b></div>${spark(H.map(h=>(h.gpu||[])[i]),100,'#6ea8ff')}
  <div class="row mute"><span>mémoire ${num(x.mem)} / ${num(x.memt)} Mio</span><span>${x.temp??'—'} °C · ${x.pw!=null?Math.round(x.pw):'—'} / ${x.pwl!=null?Math.round(x.pwl):'—'} W</span></div>${bar(x.mem,x.memt,'var(--vio)')}`});
 if(!(d.gpu||[]).length)g+=`<div class="mute">nvidia-smi indisponible</div>`;$('gpus').innerHTML=g;
 // system
 let y=`<h2>Machine</h2><div class="row"><span>CPU (${s.ncpu||'?'} cœurs)</span><b>${pct(s.cpu)}</b></div>${spark(H.map(x=>x.cpu),100,'#f5b84b')}
 <div class="row"><span>charge 1 / 5 / 15 min</span><b>${(s.load||[]).map(x=>x.toFixed(1)).join(' / ')||'—'}</b></div>
 <div class="row"><span>RAM</span><b>${gb(s.mem_used)} / ${gb(s.mem_total)}</b></div>${bar(s.mem_used,s.mem_total)}
 <div class="row mute"><span>swap</span><span>${gb(s.swap_used)} / ${gb(s.swap_total)}</span></div>
 <div class="row mute"><span>disque (jobs) libre</span><span>${gb(s.disk_free)} / ${gb(s.disk_total)}</span></div>
 <div class="row mute"><span>machine allumée depuis</span><span>${dur(s.uptime)}</span></div>`;
 (d.docker||[]).forEach(c=>{y+=`<div class="row mono"><span>${esc(c.name.slice(0,34))}</span><span>${esc(c.cpu)} · ${esc(c.mem)}</span></div>`});
 $('system').innerHTML=y;
 // history
 let r=`<h2>Historique de la tâche</h2><table><tr><th>tour</th><th>phase</th><th>début</th><th>fin</th><th>durée</th><th>résultat</th><th>cmds</th><th>diagnostic</th></tr>`;
 (J.history||[]).forEach(x=>{let res='',det='';
  if(x.kind==='worker')res=esc(x.outcome||'');
  else if(x.kind.startsWith('critic')||x.kind.startsWith('adversary')||x.kind==='bench'||(x.kind.startsWith('design')&&x.kind!=='design_nv'&&x.verdict!==undefined)){res=verdict(x.verdict)+(x.guard?` <span class=warn>(${esc(x.guard)})</span>`:'')+(x.forced?' <span class=warn>forcé</span>':'');det=esc(x.diag)}
  else if(x.kind==='causes')res=`${x.n} cause(s) · contrôles ${(x.codes||[]).map(c=>c===1?'<span class=ok>1</span>':`<span class=bad>${c}</span>`).join(' ')}`;
  else if(x.kind==='checks')res='contrôles '+(x.codes||[]).map(c=>c===0?'<span class=ok>0</span>':`<span class=bad>${c}</span>`).join(' ');
  else res=esc(x.outcome||'');
  r+=`<tr><td>${esc(x.round)}</td><td>${esc(x.kind==='worker'&&+x.round>0?'réparateur':(kindName[x.kind]||x.kind))}</td><td>${hm(x.start)}</td><td>${hm(x.end)}</td><td>${x.start&&x.end?dur(x.end-x.start):''}</td><td>${res}</td><td>${x.bash??''}</td><td class="diag">${det}</td></tr>`});
 if(P.kind&&P.kind!=='fini')r+=`<tr style="background:#1b2030"><td></td><td><b>${esc(P.label)}</b></td><td>${hm(P.start)}</td><td>…</td><td>${dur(el)}</td><td class="mute">en cours${P.sub?' · '+esc(P.sub):''}</td><td>${P.cmds??''}</td><td></td></tr>`;
 $('hist').innerHTML=r+'</table>';
 // commands
 $('cmds').innerHTML=`<h2>Dernières commandes — ${esc(P.label||'')}</h2>`+((P.last_cmds||[]).slice().reverse().map(c=>`<div class="cmd mono"><span class="mute">${hms(c.t)}</span>  ${esc(c.s)}</div>`).join('')||'<div class="mute">—</div>');
 $('log').innerHTML=`<h2>Événements du harness</h2>`+(J.log||[]).slice().reverse().map(l=>`<div class="mono" style="margin:3px 0"><span class="mute">${hms(l.t)}</span> ${esc(l.s)}</div>`).join('');
 $('cfg').innerHTML=`<h2>Configuration</h2>`+Object.entries(J.env||{}).map(([k,v])=>`<div class="row mono"><span>${esc(k)}</span><span>${esc(v)}</span></div>`).join('')+`<div class="row mono mute"><span>essai</span><span>${esc(J.trial||'—')}</span></div><div class="row mono mute"><span>réductions de contexte</span><span>${J.trims??'—'}</span></div>`;
}
async function tick(){try{const r=await fetch('/api'+(JOB?'?job='+encodeURIComponent(JOB):''),{cache:'no-store'});render(await r.json())}catch(e){$('status').textContent='connexion perdue'}}
$('job').addEventListener('change',e=>{JOB=e.target.value;try{localStorage.setItem('job',JOB)}catch(x){}tick()});
tick();setInterval(tick,5000);
</script></body></html>"""


def main():
    global A
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--bind", default="0.0.0.0")
    ap.add_argument("--jobs", default="~/jobs")
    ap.add_argument("--vllm", default="http://localhost:8000")
    A = ap.parse_args()
    threading.Thread(target=sampler, daemon=True).start()
    srv = ThreadingHTTPServer((A.bind, A.port), H)
    print(f"tbdash: http://{A.bind}:{A.port}  (jobs={A.jobs}, vllm={A.vllm})")
    srv.serve_forever()


if __name__ == "__main__":
    main()
