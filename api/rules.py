"""Business rules of SkillMatch (UC-10): BR-01 to BR-03, FR-04, FR-05, NFR-06 backup ranking.
Works on the in-memory state built by store.load_state()."""
from datetime import date, datetime, timedelta

LV = ['', 'Beginner', 'Intermediate', 'Advanced']
CEFR = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2']


def cefr_n(level):
    return CEFR.index(level) if level in CEFR else -1


def fmt(d):
    if not d:
        return '–'
    return date.fromisoformat(str(d)[:10]).strftime('%d %b %Y')


def overlap(a1, a2, b1, b2):
    return a1 <= b2 and b1 <= a2


def add_workdays(t: datetime, n: int) -> datetime:
    x = t
    while n > 0:
        x += timedelta(days=1)
        if x.weekday() < 5:
            n -= 1
    return x


def approved_of(S, eid):
    return [a for a in S['assignments'].values() if a['eid'] == eid and a['status'] == 'approved']


def active_assign(S, eid, p, exclude_pid):
    out = []
    for a in approved_of(S, eid):
        q = S['projects'].get(a['pid'])
        if a['pid'] != exclude_pid and q and overlap(q['start'], q['end'], p['start'], p['end']):
            out.append(a)
    return out


def hours_with(S, e, p):
    return int(e['baseHours'] or 0) + sum(int(a['hours']) for a in active_assign(S, e['id'], p, p.get('id'))) + int(p.get('hours') or 0)


def check(S, e, p, r):
    """Hard rules. Returns a list of broken rules (empty = the person passes)."""
    lim = S['settings']['weeklyLimit']
    out = []
    h = hours_with(S, e, p)
    if h > lim:
        others = active_assign(S, e['id'], p, p.get('id'))
        out.append({'code': 'hours-other' if others else 'hours', 'text': f'Would work {h} h/week (limit {lim})', 'others': others})
    for l in e.get('leave', []):
        if overlap(l['from'], l['to'], p['start'], p['end']):
            out.append({'code': 'leave', 'text': f"On leave {fmt(l['from'])} – {fmt(l['to'])}"})
    if e.get('contractEnd') and e['contractEnd'] < p['end'] and not e.get('renewal'):
        out.append({'code': 'contract', 'text': f"Contract ends {fmt(e['contractEnd'])}, before the project ends"})
    if r.get('cert') and not any(c.lower() == r['cert'].lower() for c in e.get('certs', [])):
        out.append({'code': 'cert', 'text': f"Missing certificate: {r['cert']}"})
    return out


def skill_of(e, n):
    return next((s for s in e.get('skills', []) if s['n'].lower() == n.lower()), None)


def lang_of(e, n):
    return next((s for s in e.get('langs', []) if s['n'].lower() == n.lower()), None)


def match_score(e, r):
    """NFR-06 backup list: rank by skill match."""
    tot = got = 0.0
    why = []
    for s in r.get('skills', []):
        tot += 3
        h = skill_of(e, s['n'])
        if h:
            got += min(3, 3 * h['l'] / s['l'])
            why.append(f"{s['n']} {LV[h['l']]}")
    lang = r.get('lang')
    if lang and lang.get('n'):
        tot += 3
        h = lang_of(e, lang['n'])
        if h:
            got += 3 if cefr_n(h['l']) >= cefr_n(lang['l']) else 1.5
            why.append(f"{h['n']} {h['l']}")
    sc = round(100 * got / tot) if tot else 50
    reason = f"Skill match: {', '.join(why)}." if why else 'None of the required skills are in the profile.'
    return sc, reason
