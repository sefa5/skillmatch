"""UC-02 Get AI suggestions: anonymize, ask Claude, check the answer again (FR-06 to FR-08, NFR-03, NFR-06)."""
import json, os, re
from rules import LV, check, hours_with, approved_of, match_score

MODEL = os.environ.get('CLAUDE_MODEL', 'claude-sonnet-5-5')
AI_LIMIT_S = 30

PROMPT = '''You are the AI engine of SkillMatch. It helps a project manager build a project team. The manager makes the final decision.
Choose the best people for each role of the project below.
- Our system already applied the hard rules (weekly hour limit, leave, contract end, required certificate). For each role, use ONLY the codes in "allowedCandidates".
- Rank by: how well the skills and levels match the required skills; the required language and CEFR level; experience shown by job title and seniority; a fair workload (when skills are similar, prefer fewer hours now and fewer projects now). Give a small bonus to volunteers and to career goals that fit the role. A junior can be a good choice when a senior is also in the team (mentoring). Unconfirmed skills count a little less.
- Candidates are anonymous codes. Never use or guess age, gender, marital status, health, or other personal data.
- Use the past manager feedback as hints.
- Give up to 3 candidates per role, best first. Try not to use the same person as the first choice for two roles.
- Score from 0 to 100. The reason is one or two short sentences in simple English that name the skills that fit. Say "this person", never the code.
Reply with only JSON in this shape: {"roles":[{"role":0,"picks":[{"id":"P1","score":87,"reason":"..."}]}]}

DATA:
'''


def ask_claude(prompt):
    """Returns (answer_json, why_not). The API key is read only on the server."""
    key = os.environ.get('ANTHROPIC_API_KEY', '').strip()
    if not key:
        return None, 'the AI service is not set up (no API key)'
    try:
        import anthropic
        client = anthropic.Anthropic(api_key=key, timeout=AI_LIMIT_S, max_retries=0)
        msg = client.messages.create(model=MODEL, max_tokens=2000, messages=[{'role': 'user', 'content': prompt}])
        text = ''.join(getattr(b, 'text', '') for b in msg.content)
        m = re.search(r'\{[\s\S]*\}', text)
        return json.loads(m.group(0) if m else text), ''
    except Exception as e:  # timeout, rate limit, bad key, unreadable answer
        name = type(e).__name__
        why = {'APITimeoutError': 'no answer in 30 seconds', 'RateLimitError': 'too many requests, try later',
               'AuthenticationError': 'the API key is not valid', 'JSONDecodeError': 'the AI answer could not be read'}.get(name, 'the AI service did not answer')
        return None, why


def build_suggestions(S, p, past_reasons, ask=None):
    ask = ask or ask_claude
    roles = []
    for ri, r in enumerate(p['roles']):
        el, rm = [], []
        for e in S['employees'].values():
            pr = check(S, e, p, r)
            (rm if pr else el).append(e if not pr else {'eid': e['id'], 'why': [x['text'] for x in pr], 'ri': ri})
        roles.append({'r': r, 'ri': ri, 'el': el, 'rm': rm})
    removed = [x for ro in roles for x in ro['rm']]
    codes = {}
    for ro in roles:
        for e in ro['el']:
            codes.setdefault(e['id'], f'P{len(codes) + 1}')
    back = {v: k for k, v in codes.items()}
    names = [e['name'] for e in S['employees'].values()] + [u['name'] for u in S['users'].values()]

    def anon(t):
        t = str(t or '')
        for nm in names:
            t = t.replace(nm, '[a person]')
        return t

    cand = []
    for eid, code in codes.items():
        e = S['employees'][eid]
        cand.append({'id': code, 'jobTitle': e['title'], 'seniority': e['seniority'],
                     'skills': [f"{s['n']} ({LV[s['l']]}{'' if s['c'] else ', not confirmed'})" for s in e['skills']],
                     'languages': [f"{l['n']} {l['l']}" for l in e['langs']], 'certificates': e['certs'],
                     'hoursPerWeekNow': hours_with(S, e, {**p, 'hours': 0}), 'projectsNow': len(approved_of(S, eid)),
                     'careerGoal': e['goals'] or '', 'volunteered': f"{p['id']}_{eid}" in S['volunteers']})
    payload = {'project': {'name': p['name'], 'partner': p['partner'] or '', 'dates': f"{p['start']} to {p['end']}", 'hoursPerWeek': p['hours'],
                           'priority': p['priority'], 'workMode': p['mode'], 'description': anon(p['description'])},
               'roles': [{'role': ro['ri'], 'title': ro['r']['title'],
                          'requiredSkills': [f"{s['n']} (at least {LV[s['l']]})" for s in ro['r']['skills']],
                          'language': f"{ro['r']['lang']['n']} {ro['r']['lang']['l']} or higher" if ro['r'].get('lang') else 'none',
                          'certificate': ro['r']['cert'] or 'none', 'allowedCandidates': [codes[e['id']] for e in ro['el']]} for ro in roles],
               'candidates': cand, 'pastManagerFeedback': [anon(x) for x in past_reasons[:5]]}
    request = json.dumps(payload, indent=2, ensure_ascii=False)
    nobody = not any(ro['el'] for ro in roles)
    res, why = (None, 'nobody passed the rules') if nobody else ask(PROMPT + request)
    # FR-08: check the AI answer against the rules again; fill with the next person
    out = []
    for ro in roles:
        allowed = {e['id'] for e in ro['el']}
        picks, seen = [], set()
        rr = None
        if isinstance(res, dict) and isinstance(res.get('roles'), list):
            rr = next((q for q in res['roles'] if str(q.get('role')) == str(ro['ri'])), None)
        for k in (rr or {}).get('picks', []) or []:
            eid = back.get(str(k.get('id')))
            if not eid or eid not in allowed or eid in seen:
                continue
            try:
                sc = max(0, min(100, round(float(k.get('score') or 0))))
            except (TypeError, ValueError):
                sc = 0
            rs = re.sub(r'\bP\d+\b', 'this person', str(k.get('reason') or ''))[:400]
            picks.append({'eid': eid, 'score': sc, 'reason': rs or 'Suggested by the AI.', 'src': 'ai'})
            seen.add(eid)
            if len(picks) == 3:
                break
        if len(picks) < min(3, len(ro['el'])):
            extra = sorted(((e, *match_score(e, ro['r'])) for e in ro['el'] if e['id'] not in seen), key=lambda x: -x[1])
            for e, sc, rs in extra:
                if len(picks) >= 3:
                    break
                picks.append({'eid': e['id'], 'score': sc, 'reason': rs, 'src': 'backup'})
        out.append({'ri': ro['ri'], 'roleId': ro['r']['id'], 'picks': picks})
    used = set()
    for r in out:
        i = next((j for j, k in enumerate(r['picks']) if k['eid'] not in used), -1)
        if i > 0:
            r['picks'].insert(0, r['picks'].pop(i))
        if r['picks']:
            used.add(r['picks'][0]['eid'])
    source = 'none' if nobody else ('ai' if res and any(k['src'] == 'ai' for r in out for k in r['picks']) else 'backup')
    if source == 'backup' and not why:
        why = 'the AI answer had no usable people'
    return {'roles': out, 'removed': removed, 'source': source, 'why': why, 'request': request if not nobody and why != 'the AI service is not set up (no API key)' else '',
            'people': len(codes), 'removedCount': len({x['eid'] for x in removed})}
