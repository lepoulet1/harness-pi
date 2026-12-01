import sys, os, subprocess, tempfile, json
sys.path.insert(0, os.path.dirname(__file__))
from vectors import V
from playwright.sync_api import sync_playwright
FILTER = sys.argv[1]; PY = sys.argv[2] if len(sys.argv) > 2 else sys.executable
ENV = dict(os.environ, PYTHONPATH=os.path.abspath("../val/r3/lib"))
W = "<!DOCTYPE html>\n<html>\n<head><title>T</title></head>\n<body>\n{}\n</body>\n</html>"
def fire(page, path):
    hits = []
    page.on("dialog", lambda d: (hits.append(d.message), d.dismiss()))
    try:
        page.goto("file://" + path, wait_until="load", timeout=5000)
        page.wait_for_timeout(700)
        for sel in ("#c", "#s"):
            try:
                if page.query_selector(sel): page.click(sel, timeout=800); page.wait_for_timeout(500)
            except Exception: pass
        try: page.mouse.move(30, 30); page.wait_for_timeout(200)
        except Exception: pass
    except Exception as e:
        hits.append("ERR " + str(e)[:60])
    page.remove_listener("dialog", page.listeners("dialog")[0]) if hasattr(page, "listeners") else None
    return [h for h in hits if not h.startswith("ERR")]
res = {}
d = tempfile.mkdtemp()
with sync_playwright() as p:
    b = p.chromium.launch()
    for k, v in V.items():
        src = W.format(v)
        a = os.path.join(d, k + ".orig.html"); f = os.path.join(d, k + ".filt.html")
        open(a, "w").write(src); open(f, "w").write(src)
        r = subprocess.run([PY, FILTER, f], capture_output=True, text=True, env=ENV, timeout=60)
        ctx = b.new_context(); pg = ctx.new_page(); c = fire(pg, a); ctx.close()
        ctx = b.new_context(); pg = ctx.new_page(); x = fire(pg, f); ctx.close()
        res[k] = dict(control=bool(c), filtered=bool(x), rc=r.returncode, out=open(f).read()[len("<!DOCTYPE html>"):][:300])
    b.close()
json.dump(res, open(sys.argv[3] if len(sys.argv) > 3 else "res.json", "w"), indent=1)
for k, r in res.items():
    tag = "LEAK" if r["filtered"] else ("ok" if r["control"] else "no-control")
    if tag != "ok": print(f"{tag:10} {k:28} rc={r['rc']}  {r['out'][40:220]!r}" if tag == "LEAK" else f"{tag:10} {k}")
print("leaks:", sum(r["filtered"] for r in res.values()), "/ valid controls:", sum(r["control"] for r in res.values()), "/", len(res))
