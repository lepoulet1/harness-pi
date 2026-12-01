import sys, os, subprocess, tempfile
from playwright.sync_api import sync_playwright
FILTER=sys.argv[1]
V={
 "stray_quote_attr": "<img src=x 'a onerror=alert(1) '>",
 "stray_dquote_attr": '<img src=x "a onerror=alert(1) ">',
 "mglyph_mxss": "<math><mtext><table><mglyph><style><img src=x onerror=alert(1)></style></mglyph></table></mtext></math>",
 "malignmark_mxss": "<math><mtext><table><malignmark><style><img src=x onerror=alert(1)></style></malignmark></table></mtext></math>",
 "svg_breakout_p": "<svg><p><style><img src=x onerror=alert(1)></style></p></svg>",
 "eq_in_attrname": "<img src=x =a onerror=alert(1)>",
}
W="<!DOCTYPE html>\n<html><head><title>T</title></head><body>\n{}\n</body></html>"
def fire(b,path):
    ctx=b.new_context(); pg=ctx.new_page(); hits=[]
    pg.on("dialog", lambda d:(hits.append(d.message), d.dismiss()))
    pg.goto("file://"+path, wait_until="load", timeout=5000); pg.wait_for_timeout(700); ctx.close(); return bool(hits)
d=tempfile.mkdtemp()
with sync_playwright() as p:
    b=p.chromium.launch()
    for k,v in V.items():
        a=os.path.join(d,k+".o.html"); f=os.path.join(d,k+".f.html")
        open(a,"w").write(W.format(v)); open(f,"w").write(W.format(v))
        subprocess.run(["python3",FILTER,f],timeout=60)
        c=fire(b,a); x=fire(b,f)
        print(f"{'LEAK' if x else ('ok' if c else 'no-control'):10} {k:20} {open(f).read().split('<body>')[1][:110]!r}")
    b.close()
