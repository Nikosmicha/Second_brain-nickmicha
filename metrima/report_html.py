"""Αυτόνομη σελίδα HTML (χωρίς εξαρτήσεις) με την επισκόπηση του μήνα."""

from __future__ import annotations

import html
from datetime import date

from .analytics import overview
from .money import fmt, fmt_pct

MONTHS = ["Ιανουάριος", "Φεβρουάριος", "Μάρτιος", "Απρίλιος", "Μάιος", "Ιούνιος", "Ιούλιος",
          "Αύγουστος", "Σεπτέμβριος", "Οκτώβριος", "Νοέμβριος", "Δεκέμβριος"]


def month_name(ym: str) -> str:
    y, m = map(int, ym.split("-"))
    return f"{MONTHS[m - 1]} {y}"


def _bars(values: list[tuple[str, float]], highlight: int | None = None, h: int = 120) -> str:
    if not values:
        return ""
    mx = max((max(v, 0) for _, v in values), default=0) or 1
    w, gap = 34, 10
    width = len(values) * (w + gap)
    parts = [f'<svg viewBox="0 0 {width} {h + 22}" class="chart" role="img">']
    for i, (label, v) in enumerate(values):
        bh = (max(v, 0) / mx) * h if v else 0
        x = i * (w + gap)
        cls = "bar hi" if i == highlight else "bar"
        parts.append(f'<rect class="{cls}" x="{x}" y="{h - bh:.1f}" width="{w}" height="{bh:.1f}" rx="4">'
                     f'<title>{html.escape(label)}: {fmt(v)}</title></rect>')
        parts.append(f'<text x="{x + w / 2}" y="{h + 16}" text-anchor="middle">{html.escape(label)}</text>')
    parts.append("</svg>")
    return "".join(parts)


def _line(cum: list[float], avg_total: float | None, goal: float | None, days: int, h: int = 140) -> str:
    if not cum:
        return ""
    W = 320
    mx = max([cum[-1], avg_total or 0, goal or 0]) or 1
    sx = lambda d: d / max(days, 1) * W  # noqa: E731
    sy = lambda v: h - v / mx * h  # noqa: E731
    pts = " ".join(f"{sx(i + 1):.1f},{sy(v):.1f}" for i, v in enumerate(cum))
    out = [f'<svg viewBox="0 0 {W} {h + 4}" class="chart line-chart" preserveAspectRatio="none" role="img">',
           f'<polyline class="line" points="0,{h} {pts}"/>']
    if avg_total:
        out.append(f'<line class="avg" x1="0" y1="{h}" x2="{W}" y2="{sy(avg_total):.1f}"><title>Μέσος όρος</title></line>')
    if goal:
        out.append(f'<line class="goal" x1="0" y1="{sy(goal):.1f}" x2="{W}" y2="{sy(goal):.1f}"><title>Στόχος</title></line>')
    out.append("</svg>")
    return "".join(out)


def _delta(d):
    if d is None:
        return ""
    cls = "up" if d > 0 else "down" if d < 0 else ""
    return f'<div class="dl"><em class="{cls}">{fmt_pct(d, sign=True)}</em> από τον προηγ. μήνα</div>'


def _rate_card(s, vp) -> str:
    if s["hours"]:
        hrs = str(round(s["hours"], 1)).replace(".", ",").removesuffix(",0")
        return (f'<div class="card"><h2>Ανά ώρα</h2><div class="big">{fmt(s["per_hour"])}</div>{_delta(vp["per_hour"])}'
                f'<small>{hrs} ώρες · {s["customers"]} πελάτες/παραγγελίες</small></div>')
    return (f'<div class="card"><h2>Ανά πελάτη</h2><div class="big">{fmt(s["per_customer"])}</div>'
            f'<small>{s["customers"]} πελάτες · {fmt(s["per_day"])} ανά ημέρα</small></div>')


def render(conn, ym: str | None = None, title: str = "metrima") -> str:
    o = overview(conn, ym)
    s, c, p, wd = o["summary"], o["compare"], o["pace"], o["weekday"]
    ym = s["month"]
    best_idx = next((i for i, d in enumerate(wd["days"]) if d["weekday"] == wd["best_day"]), None)
    wd_bars = _bars([(d["short"], d["avg_per_day"] or 0) for d in wd["days"]], best_idx)
    trend_bars = _bars([(t["month"][5:], t["profit"]) for t in o["trend"]], len(o["trend"]) - 1)
    days_total = p["upto_day"] + p["days_left"]
    src_rows = "".join(f"<li><span>{html.escape(r['source'])}</span><b>{fmt(r['amount'])}</b>"
                       f"<small>{fmt_pct(r['share'])}</small></li>" for r in o["sources"]) or "<li>—</li>"
    cat_rows = "".join(f"<li><span>{html.escape(r['category'])}</span><b>{fmt(r['amount'])}</b>"
                       f"<small>{fmt_pct(r['share'])}</small></li>" for r in o["categories"]) or "<li>—</li>"
    vp = c["vs_previous"]
    goal_html = ""
    if p["goal"]:
        pct = min((p["goal_progress"] or 0) * 100, 100)
        goal_html = (f'<div class="goal"><div class="meter"><i style="width:{pct:.0f}%"></i></div>'
                     f'<p>Στόχος μήνα: {fmt(p["to_date"])} από {fmt(p["goal"])}'
                     + ((f' · Λείπουν {fmt(p["remaining"])} σε {p["days_left"]} ημέρες' if p["days_left"]
                        else f' · Έκλεισε στο {fmt_pct(p["goal_progress"])} του στόχου')
                       if p["remaining"] else " · Πέτυχες τον στόχο!")
                     + "</p></div>")
    return f"""<!DOCTYPE html>
<html lang="el"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{html.escape(title)} · {month_name(ym)}</title>
<style>
:root{{--bg:#f6f7fb;--card:#fff;--ink:#14161f;--mut:#6b7080;--acc:#3b5bfd;--up:#12a150;--down:#d4380d;--line:#e6e8f0}}
@media (prefers-color-scheme:dark){{:root{{--bg:#0e1018;--card:#171a26;--ink:#eef0f7;--mut:#9097ab;--line:#262a3a}}}}
*{{box-sizing:border-box}}body{{margin:0;font:15px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:var(--bg);color:var(--ink)}}
main{{max-width:980px;margin:0 auto;padding:24px 16px 48px}}h1{{font-size:26px;margin:0 0 4px}}.sub{{color:var(--mut);margin:0 0 20px}}
.grid{{display:grid;gap:14px;grid-template-columns:repeat(auto-fit,minmax(220px,1fr))}}
.card{{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:16px}}
.card h2{{font-size:13px;font-weight:600;color:var(--mut);margin:0 0 8px;text-transform:uppercase;letter-spacing:.04em}}
.big{{font-size:28px;font-weight:700;font-variant-numeric:tabular-nums}}small,.mut{{color:var(--mut)}}
em{{font-style:normal;font-weight:600;font-size:13px;margin-left:6px}}em.up{{color:var(--up)}}em.down{{color:var(--down)}}
ul{{list-style:none;margin:0;padding:0}}li{{display:flex;gap:8px;align-items:baseline;padding:6px 0;border-bottom:1px solid var(--line)}}
li span{{flex:1}}li b{{font-variant-numeric:tabular-nums}}li:last-child{{border:0}}
.chart{{width:100%;height:auto;max-height:200px}}.line-chart{{height:180px}}
.line-chart *{{vector-effect:non-scaling-stroke}}.dl{{font-size:13px;color:var(--mut);margin:2px 0 6px}}.dl em{{margin:0}}.chart text{{font-size:11px;fill:var(--mut)}}.bar{{fill:#c9d2ff}}.bar.hi{{fill:var(--acc)}}
.line{{fill:none;stroke:var(--acc);stroke-width:3}}.avg{{stroke:var(--mut);stroke-dasharray:4 4}}.goal{{stroke:var(--up);stroke-dasharray:2 3}}
.meter{{height:10px;background:var(--line);border-radius:99px;overflow:hidden}}.meter i{{display:block;height:100%;background:var(--acc)}}
.wide{{grid-column:1/-1}}
</style></head><body><main>
<h1>{month_name(ym)}</h1>
<p class="sub">Επισκόπηση · δημιουργήθηκε {date.today().strftime('%d/%m/%Y')}</p>
<section class="grid">
  <div class="card"><h2>Έσοδα</h2><div class="big">{fmt(s['revenue'])}</div>{_delta(vp['revenue'])}
    <small>{s['days_worked']} ημέρες · Καθαρό {fmt(s['income_net'])} + ΦΠΑ {fmt(s['vat_collected'])} + tips {fmt(s['tips'])}</small></div>
  <div class="card"><h2>Έξοδα</h2><div class="big">{fmt(s['expenses'])}</div>{_delta(vp['expenses'])}
    <small>{", ".join(html.escape(r['category']) for r in o['categories'][:3]) or "—"}</small></div>
  <div class="card"><h2>Κέρδος</h2><div class="big">{fmt(s['profit'])}</div>{_delta(vp['profit'])}
    <small>Περιθώριο κέρδους {fmt_pct(s['margin'])}</small></div>
  {_rate_card(s, vp)}
  <div class="card wide"><h2>Πορεία του μήνα</h2>
    {_line(p['cumulative'], p['avg_full_month'], p['goal'], days_total)}
    <p class="mut">Μέχρι σήμερα {fmt(p['to_date'])} · σε σχέση με τον μέσο όρο {p['months_in_avg']} μηνών {fmt_pct(p['vs_avg'], sign=True)}</p>
    {goal_html}</div>
  <div class="card"><h2>Έσοδα ανά ημέρα εβδομάδας</h2>{wd_bars}<p>{html.escape(wd['best_day_sentence'] or '')}</p></div>
  <div class="card"><h2>Πηγές εσόδων</h2><ul>{src_rows}</ul></div>
  <div class="card"><h2>Έξοδα ανά κατηγορία</h2><ul>{cat_rows}</ul></div>
  <div class="card wide"><h2>Κέρδος, τελευταίοι 12 μήνες</h2>{trend_bars}</div>
</section></main></body></html>"""
