#!/usr/bin/env python3
"""BL-068 verify: runs app.js through node; T01-T06, edge cases, static checks."""
import json, os, re, subprocess, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
passed = failed = 0


def check(name, cond, detail=""):
    global passed, failed
    if cond:
        passed += 1
        print("PASS", name)
    else:
        failed += 1
        print("FAIL", name, detail)


def node(expr_js, arg):
    js = "const a=require(%s);const s=JSON.parse(process.argv[1]);console.log(JSON.stringify(%s));" % (
        json.dumps(os.path.join(ROOT, "app.js")), expr_js)
    out = subprocess.run(["node", "-e", js, json.dumps(arg)], capture_output=True, text=True)
    if out.returncode != 0:
        raise RuntimeError(out.stderr)
    return json.loads(out.stdout)


def calc(**kw):
    s = dict(salary=300000, takeRate=80, bonus=600000, bonusRate=15, days=28, spouse="ok", workWage=0,
             months=12, bonusMode="long", shortSalary=240000, shortTakeRate=80)
    s.update(kw)
    return node("a.calc(s)", s)


def sb(M0, W):
    return node("a.shortBenefit(s[0], s[1])", [M0, W])


def ids(r):
    return {x["id"] for x in r["alerts"]}


# T01
r = calc()
check("T01 67% = 187,600", r["phase1"]["base67"] == 187600, r["phase1"])
check("T01 13% = 36,400", r["phase1"]["support"] == 36400)
check("T01 total 224,000", r["phase1"]["total"] == 224000)
check("T01 no cap alert", "cap" not in ids(r))
check("T01 take-home ratio 100%", abs(r["phase1"]["takeRatio"] - 1.0) < 1e-9, r["phase1"]["takeRatio"])

# T02
r = calc(salary=600000)
check("T02 daily capped 16,540", r["daily"] == 16540)
check("T02 28d 67% = 310,290", r["phase1"]["base67"] == 310290, r["phase1"]["base67"])
check("T02 28d 13% = 60,205", r["phase1"]["support"] == 60205, r["phase1"]["support"])
check("T02 28d total 370,495", r["phase1"]["total"] == 370495)
check("T02 monthly 67% cap 332,454", r["phase2"]["monthly67"] == 332454)
check("T02 monthly 50% cap 248,100", r["phase2"]["monthly50"] == 248100)
check("T02 cap alert", "cap" in ids(r))
check("T02 181 alert (12 months)", "d181" in ids(r))

# T03
r = calc(spouse="short", workWage=56000)
check("T03 support 0", r["phase1"]["support"] == 0)
check("T03 adjusted benefit 168,000", r["phase1"]["base67"] == 168000, r["phase1"])
check("T03 support14 alert", "support14" in ids(r))
check("T03 work13 alert", "work13" in ids(r))

# T04
r = calc(bonusMode="short")
check("T04 bonus loss 90,000", r["bonus"]["loss"] == 90000)
check("T04 not exempt", r["bonus"]["exempt"] is False)
check("T04 bonus alert", "bonus" in ids(r))
r = calc(bonusMode="long")
check("T04b long -> exempt, saved 90,000", r["bonus"]["exempt"] and r["bonus"]["saved"] == 90000 and r["bonus"]["loss"] == 0)

# T05
check("T05 A 240,000 -> 24,000", sb(300000, 240000)["amount"] == 24000)
check("T05 B 288,000 -> 10,800", sb(300000, 288000)["amount"] == 10800)
check("T05 298,000 -> floor 0", sb(300000, 298000)["amount"] == 0 and sb(300000, 298000)["reason"] == "floor")
check("T05 exactly 90% boundary 10%", sb(300000, 270000)["amount"] == 27000)

# T06
check("T06 limit-capped 39,121", sb(496200, 445000)["amount"] == 39121, sb(496200, 445000))
r = calc(salary=600000, shortSalary=445000)
check("T06 via calc phase3 benefit 39,121", r["phase3"]["benefit"] == 39121 and r["phase3"]["reason"] == "capped")

# Edge cases
r = calc(workWage=224000)  # 80% of 280,000
check("E1 work >=80% -> both 0", r["phase1"]["total"] == 0 and "work80" in ids(r))
r = calc(workWage=36400)  # exactly 13%
check("E2 work exactly 13% -> no reduction", r["phase1"]["total"] == 224000)
r = calc(days=13)
check("E3 13 days -> support 0", r["phase1"]["support"] == 0)
r = calc(days=14)
check("E4 14 days -> support eligible", r["phase1"]["support"] == 18200, r["phase1"]["support"])
r = calc(spouse="exception")
check("E5 spouse exception -> support paid", r["phase1"]["support"] == 36400)
r = calc(salary=0, bonus=0, shortSalary=0, months=0, days=0)
check("E6 zeros -> no NaN", all(isinstance(r["phase1"][k], (int, float)) and r["phase1"][k] == r["phase1"][k] for k in ("total", "takeRatio"))
      and r["phase2"]["cumulative"] == 0 and r["phase3"]["maintain"] == 0)
r = calc(salary=50000)
check("E7 daily floor 3,203 applied", r["daily"] == 3203)
check("E8 rounding: 301,111 monthly 67%", calc(salary=301111)["phase2"]["monthly67"] == int(10037 * 30 * 0.67), calc(salary=301111)["phase2"]["monthly67"])
r = calc(months=6)
check("E9 6 months: no 181 alert", "d181" not in ids(r))
check("E10 short wage >= M0 -> 0", sb(300000, 300000)["amount"] == 0 and sb(300000, 310000)["amount"] == 0)
r = calc(months=12)
exp = 224000 + int(10000 * 0.67 * (180 - 28)) + int(10000 * 0.5 * 180)
check("E11 12-month cumulative", r["phase2"]["cumulative"] == exp, (r["phase2"]["cumulative"], exp))

# Static
html = open(os.path.join(ROOT, "index.html"), encoding="utf-8").read()
js = open(os.path.join(ROOT, "app.js"), encoding="utf-8").read()
check("S1 localStorage key", "childcare_leave_benefit_v1" in js)
check("S2 reset button", 'id="reset"' in html)
check("S3 no external resources", not re.search(r'(src|href)="https?://', html) and "http://" not in js and "https://" not in js)
check("S4 disclaimer", "免責" in html)
check("S5 badge", "参考目安（2026年12月時点・令和8年8月改定基準）" in html)
check("S6 no ASP links", not re.search(r"a8\.net|amazon\.|px\.a8", html + js, re.I))
check("S7 viewport", "width=device-width" in html)
check("S8 copy button", 'id="copy"' in html)
check("S9 limits in code", all(str(v) in js for v in ("496200", "96090", "16540", "3203", "310290", "332454", "248100", "60205", "484121", "2562")))

print("\n%d passed / %d failed" % (passed, failed))
sys.exit(0 if failed == 0 else 1)
