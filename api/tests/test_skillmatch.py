"""SkillMatch v1.0 test cases (Section 11.2). They run the real FastAPI app on a real PostgreSQL database.
The AI service is replaced by a fixed fake answer where a test needs wrong AI input on purpose.
Run:  DATABASE_URL=postgresql://…/skillmatch_test  pytest -v tests/"""
import json, os, re, time
import psycopg, pytest
from fastapi.testclient import TestClient

os.environ.setdefault('JWT_SECRET', 'test-secret-for-the-automated-tests-only')
os.environ.pop('ANTHROPIC_API_KEY', None)
import store, ai, main  # noqa: E402

BERLIN = {'name': 'Test Project (copy of Berlin)', 'partner': 'Kranich Logistik GmbH', 'start': '2027-02-01', 'end': '2027-04-30', 'hours': 15,
          'priority': 'Customer', 'mode': 'Hybrid', 'description': 'The partner team speaks German.',
          'roles': [{'title': 'Senior Python developer', 'skills': [{'n': 'Python', 'l': 3}]},
                    {'title': 'Tester', 'skills': [{'n': 'Testing', 'l': 2}]},
                    {'title': 'Data engineer with German', 'skills': [{'n': 'Data engineering', 'l': 2}], 'lang': {'n': 'German', 'l': 'B2'}}]}


@pytest.fixture(scope='module')
def client():
    with store.connect() as c:
        c.execute('DROP SCHEMA public CASCADE; CREATE SCHEMA public;')
    with TestClient(main.app) as cl:
        yield cl


def tok(cl, u):
    return {'Authorization': 'Bearer ' + cl.post('/api/login', json={'username': u, 'password': 'Test-2026'}).json()['token']}


def emp_id(cl, h, name):
    S = cl.get('/api/state', headers=h).json()
    return next(int(k) for k, e in S['employees'].items() if e['name'] == name)


def fake_answer(prompt):
    """Wrong AI input on purpose: unknown code, a person who is not allowed, a duplicate, bad scores, empty reason, a code in the reason."""
    data = json.loads(prompt.split('DATA:\n')[1])
    roles = []
    for r in data['roles']:
        ok = r['allowedCandidates']
        bad = next((c['id'] for c in data['candidates'] if c['id'] not in ok), None)
        picks = [{'id': 'P99', 'score': 95, 'reason': 'Unknown code.'}]
        if bad:
            picks.append({'id': bad, 'score': 94, 'reason': 'Not allowed for this role.'})
        if ok:
            picks += [{'id': ok[0], 'score': 150, 'reason': f'{ok[0]} knows the skills well.'}, {'id': ok[0], 'score': 80, 'reason': 'Duplicate.'}]
        if len(ok) > 1:
            picks.append({'id': ok[1], 'score': -5, 'reason': ''})
        roles.append({'role': r['role'], 'picks': picks})
    fake_answer.last = prompt
    return {'roles': roles}, ''


@pytest.fixture(scope='module')
def proj(client):
    """A copy of the Berlin project with AI suggestions from the fake answer."""
    pm = tok(client, 'deniz.kaya')
    pid = client.post('/api/projects', headers=pm, json=BERLIN).json()['id']
    orig = ai.ask_claude
    ai.ask_claude = fake_answer
    try:
        res = client.post(f'/api/projects/{pid}/suggestions', headers=pm).json()
    finally:
        ai.ask_claude = orig
    S = client.get('/api/state', headers=pm).json()
    return {'pid': pid, 'pm': pm, 'res': res, 'S': S, 'sg': S['suggestions'][str(pid)]}


def test_tc01_invalid_project_not_saved(client):
    """TC-01 / FR-01"""
    pm = tok(client, 'deniz.kaya')
    r = client.post('/api/projects', headers=pm, json={**BERLIN, 'name': ' ', 'start': '2027-05-01', 'end': '2027-04-01'})
    assert r.status_code == 422
    assert 'Enter a project name.' in r.json()['detail'] and 'The end date is before the start date.' in r.json()['detail']


def test_tc02_list_for_every_role_and_no_names(client, proj):
    """TC-02 / FR-06, NFR-03"""
    assert len(proj['sg']['roles']) == 3 and all(r['picks'] for r in proj['sg']['roles'])
    names = [e['name'] for e in proj['S']['employees'].values()] + [u['name'] for u in proj['S']['users'].values()]
    assert not [n for n in names if n in fake_answer.last]
    with store.connect() as c:
        text = c.execute('SELECT Text FROM AIRequest WHERE ProjectID=%s', (proj['pid'],)).fetchone()['text']
    assert text and not [n for n in names if n in text]


def test_tc03_scores_and_reasons(proj):
    """TC-03 / FR-07, NFR-07"""
    picks = [k for r in proj['sg']['roles'] for k in r['picks']]
    assert all(0 <= k['score'] <= 100 for k in picks) and all(k['reason'] for k in picks)
    assert not any(re.search(r'\bP\d+\b', k['reason']) for k in picks)


def removed_why(proj, name, ri):
    eid = next(int(k) for k, e in proj['S']['employees'].items() if e['name'] == name)
    return [w for x in proj['res']['removed'] if x['eid'] == eid and x['ri'] == ri for w in x['why']], eid


def test_tc04_weekly_limit(proj):
    """TC-04 / FR-04, BR-01: Zeynep Arslan would work 50 h"""
    why, eid = removed_why(proj, 'Zeynep Arslan', 2)
    assert any('50 h' in w for w in why)
    assert not any(k['eid'] == eid for k in proj['sg']['roles'][2]['picks'])


def test_tc05_contract_end(proj):
    """TC-05 / FR-05, BR-03: Serkan Bulut's contract ends on 31.03.2027"""
    why, eid = removed_why(proj, 'Serkan Bulut', 2)
    assert any(w.startswith('Contract ends') for w in why)
    assert not any(k['eid'] == eid for r in proj['sg']['roles'] for k in r['picks'])


def test_tc06_leave(client):
    """TC-06 / FR-05, BR-02: a project from 01.01.2027 to 31.03.2027; two people are on leave"""
    pm = tok(client, 'deniz.kaya')
    pid = client.post('/api/projects', headers=pm, json={**BERLIN, 'name': 'Leave test', 'start': '2027-01-01', 'end': '2027-03-31'}).json()['id']
    res = client.post(f'/api/projects/{pid}/suggestions', headers=pm).json()
    S = client.get('/api/state', headers=pm).json()
    on_leave = [int(k) for k, e in S['employees'].items() if any(l['from'] <= '2027-03-31' and '2027-01-01' <= l['to'] for l in e['leave'])]
    assert len(on_leave) == 2
    for eid in on_leave:
        assert any(x['eid'] == eid and any(w.startswith('On leave') for w in x['why']) for x in res['removed'])
        assert not any(k['eid'] == eid for r in S['suggestions'][str(pid)]['roles'] for k in r['picks'])


def test_tc07_ai_answer_checked_again(proj):
    """TC-07 / FR-08: unknown, not allowed and duplicate people are dropped"""
    S, p = proj['S'], proj['S']['projects'][str(proj['pid'])]
    from rules import check
    S2 = {**S, 'employees': {int(k): v for k, v in S['employees'].items()}, 'projects': {int(k): v for k, v in S['projects'].items()},
          'assignments': {int(k): v for k, v in S['assignments'].items()}}
    for r in proj['sg']['roles']:
        eids = [k['eid'] for k in r['picks']]
        assert len(eids) == len(set(eids))
        assert all(not check(S2, S2['employees'][e], p, p['roles'][r['ri']]) for e in eids)


def test_tc08_backup_list_without_ai(client):
    """TC-08 / NFR-06: no AI key → backup list in 5 s or less, reason saved"""
    pm = tok(client, 'deniz.kaya')
    pid = client.post('/api/projects', headers=pm, json={**BERLIN, 'name': 'Backup test'}).json()['id']
    t = time.time()
    r = client.post(f'/api/projects/{pid}/suggestions', headers=pm).json()
    assert time.time() - t < 5 and r['kind'] == 'warn' and 'backup list' in r['message']
    S = client.get('/api/state', headers=pm).json()
    assert S['suggestions'][str(pid)]['source'] == 'backup'
    assert any(l['action'] == 'Backup list created' and l['pid'] == pid for l in S['log'])


def test_tc09_change_needs_reason(client, proj):
    """TC-09 / FR-09, FR-10, BR-06"""
    pid, pm = proj['pid'], proj['pm']
    second = proj['sg']['roles'][0]['picks'][1]['eid']
    r = client.post(f'/api/projects/{pid}/roles/0/approve', headers=pm, json={'eid': second, 'rank': 1, 'reason': ''})
    assert r.status_code == 400 and r.json()['detail'].startswith('Not saved')
    r = client.post(f'/api/projects/{pid}/roles/0/approve', headers=pm, json={'eid': second, 'rank': 1, 'reason': 'Knows the customer.'})
    assert r.status_code == 200
    S = client.get('/api/state', headers=pm).json()
    assert any(l['action'] == 'Changed suggestion' and l['reason'] == 'Knows the customer.' for l in S['log'])


def test_tc10_rule_breaker_not_accepted(client, proj):
    """TC-10 / BR-01–BR-03 at approval"""
    seda = emp_id(client, proj['pm'], 'Seda Çelik')   # contract ends 28.02.2027
    r = client.post(f"/api/projects/{proj['pid']}/roles/2/approve", headers=proj['pm'], json={'eid': seda, 'rank': 9, 'reason': 'Manager wants her.'})
    assert r.status_code == 400 and r.json()['detail'].startswith('Not accepted') and 'Contract ends' in r.json()['detail']


def test_tc11_employee_gets_message(client, proj):
    """TC-11 / FR-11"""
    derya = emp_id(client, proj['pm'], 'Derya Uçar')
    r = client.post(f"/api/projects/{proj['pid']}/roles/1/approve", headers=proj['pm'], json={'eid': derya, 'rank': 9, 'reason': 'Wants to learn testing.'})
    assert r.status_code == 200
    notes = client.get('/api/state', headers=tok(client, 'derya.ucar')).json()['notes']
    assert any(n['text'].startswith('You are assigned to “Test Project') for n in notes)


def test_tc12_conflict_and_head_decision(client, proj):
    """TC-12 / FR-12, UC-04: Mert Yıldız is already in ERP Data Migration (Ali Erdem)"""
    mert = emp_id(client, proj['pm'], 'Mert Yıldız')
    r = client.post(f"/api/projects/{proj['pid']}/roles/2/approve", headers=proj['pm'], json={'eid': mert, 'rank': 9, 'reason': 'Only person with this experience.'})
    assert r.status_code == 200 and r.json()['kind'] == 'warn'
    S = client.get('/api/state', headers=proj['pm']).json()
    cf = next(c for c in S['conflicts'].values() if c['eid'] == mert and c['status'] == 'open')
    assert S['projects'][str(cf['otherPid'])]['name'] == 'ERP Data Migration' and cf['deadline'] > cf['at']
    assert any(n['text'].startswith('Conflict:') for n in client.get('/api/state', headers=tok(client, 'ali.erdem')).json()['notes'])
    head = tok(client, 'selin.yilmaz')
    assert client.post(f"/api/conflicts/{cf['id']}/decide", headers=proj['pm'], json={'win': 'a'}).status_code == 403
    r = client.post(f"/api/conflicts/{cf['id']}/decide", headers=head, json={'win': 'a', 'note': 'Customer project first.'})
    assert r.status_code == 200
    S = client.get('/api/state', headers=head).json()
    assert S['conflicts'][str(cf['id'])]['status'] == 'solved'
    assert any(a['eid'] == mert and a['status'] == 'removed' and S['projects'][str(a['pid'])]['name'] == 'ERP Data Migration' for a in S['assignments'].values())
    assert S['projects'][str(proj['pid'])]['status'] == 'approved'


def test_tc14_access_by_role(client):
    """TC-14 / NFR-04, BR-08"""
    em = tok(client, 'elif.sahin')
    assert client.get('/api/database', headers=em).status_code == 403
    assert client.post('/api/projects', headers=tok(client, 'burak.demir'), json=BERLIN).status_code == 403
    S = client.get('/api/state', headers=em).json()
    assert list(S['employees'].keys()) == [str(S['me']['empId'])] and S['log'] == [] and S['conflicts'] == {}


def test_tc15_database_rules(client):
    """TC-15 / BR-01, integrity: the database itself rejects wrong rows"""
    wrong = ["INSERT INTO Assignment(RoleID,EmployeeID,ApprovedBy,WeeklyHours,Status) VALUES (1,1,1,46,'approved')",
             'UPDATE Employee SET BaseWeeklyHours=46 WHERE EmployeeID=1',
             "INSERT INTO Leave(EmployeeID,StartDate,EndDate) VALUES (1,'2027-02-10','2027-02-01')",
             "INSERT INTO Assignment(RoleID,EmployeeID,ApprovedBy,WeeklyHours,Status) VALUES (1,999,1,10,'approved')",
             "INSERT INTO Suggestion(RoleID,EmployeeID,Score,Reason) VALUES (1,1,120,'x')",
             """INSERT INTO "User"(Username,FullName,PasswordHash,Role) VALUES ('x','X','h','boss')""",
             "INSERT INTO Project(ManagerID,Name,StartDate,EndDate,WeeklyHours,Priority) VALUES (1,'x','2027-05-01','2027-04-01',10,'Customer')",
             "INSERT INTO EmployeeSkill(EmployeeID,SkillID,Level) SELECT EmployeeID,SkillID,'Advanced' FROM EmployeeSkill LIMIT 1"]
    for q in wrong:
        with pytest.raises(psycopg.errors.IntegrityError):
            with store.connect() as c:
                c.execute(q)
    with store.connect() as c:
        c.execute("INSERT INTO Assignment(RoleID,EmployeeID,ApprovedBy,WeeklyHours,Status) VALUES (1,1,1,15,'approved')")
        c.rollback()
    assert client.get('/api/database', headers=tok(client, 'okan.avci')).json()['broken'] == 0


def test_tc16_sample_queries(client):
    """TC-16 / FR-16, FR-10: the six sample queries run on the v1.0 database"""
    sql = open(os.path.join(os.path.dirname(__file__), '..', 'queries.sql')).read()
    parts = [p for p in sql.split(';') if 'SELECT' in p.upper()]
    with store.connect() as c:
        for p in parts:
            c.execute(p).fetchall()
    assert len(parts) == 6


def test_tc19_decisions_cannot_be_changed(client):
    """TC-19 / NFR-08: there is no way to edit or delete a decision"""
    pm = tok(client, 'deniz.kaya')
    for m in ('put', 'delete', 'patch'):
        assert getattr(client, m)('/api/assignments/1', headers=pm).status_code in (404, 405)
    with store.connect() as c:
        assert c.execute('SELECT count(*) AS n FROM Assignment').fetchone()['n'] >= 6


def test_tc20_profile_and_confirm(client):
    """TC-20 / FR-02, FR-14"""
    em = tok(client, 'derya.ucar')
    me = client.get('/api/state', headers=em).json()
    e = me['employees'][str(me['me']['empId'])]
    skills = e['skills'] + [{'n': 'DevOps', 'l': 2, 'c': True}]   # the client cannot confirm its own skill
    assert client.put('/api/me/profile', headers=em, json={'skills': skills, 'langs': e['langs'], 'certs': e['certs'], 'goals': e['goals']}).status_code == 200
    e2 = client.get('/api/state', headers=em).json()['employees'][str(me['me']['empId'])]
    assert next(s for s in e2['skills'] if s['n'] == 'DevOps')['c'] is False
    assert client.post('/api/skills/confirm', headers=tok(client, 'deniz.kaya'), json={'eid': me['me']['empId'], 'skill': 'DevOps'}).status_code == 200
    e3 = client.get('/api/state', headers=em).json()['employees'][str(me['me']['empId'])]
    assert next(s for s in e3['skills'] if s['n'] == 'DevOps')['c'] is True


def test_tc21_notification_read(client, proj):
    """TC-21 / FR-11 (instructor's request): the selected employee gets an unread notification and can mark it as read"""
    derya = tok(client, 'derya.ucar')
    notes = client.get('/api/state', headers=derya).json()['notes']
    new = [n for n in notes if n['text'].startswith('You are assigned to') and not n['read']]
    assert new, 'the assignment message must be unread'
    elif_before = [n['read'] for n in client.get('/api/state', headers=tok(client, 'elif.sahin')).json()['notes']]
    assert client.post('/api/messages/read', headers=derya, json={}).json()['read'] >= 1
    assert all(n['read'] for n in client.get('/api/state', headers=derya).json()['notes'])
    assert [n['read'] for n in client.get('/api/state', headers=tok(client, 'elif.sahin')).json()['notes']] == elif_before  # only own messages


PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='


def test_tc22_profile_photo(client):
    """TC-22 / BR-08, NFR-03, NFR-04 (instructor's request): who may set and see a photo; the photo never goes to the AI"""
    em, pm, hr = tok(client, 'elif.sahin'), tok(client, 'deniz.kaya'), tok(client, 'burak.demir')
    me = client.get('/api/state', headers=em).json()['me']['empId']
    other = emp_id(client, pm, 'Mert Yıldız')
    assert client.put(f'/api/employees/{me}/photo', headers=em, json={'data': PNG}).status_code == 200          # own photo
    assert client.put(f'/api/employees/{other}/photo', headers=em, json={'data': PNG}).status_code == 403       # not another person's
    assert client.put(f'/api/employees/{other}/photo', headers=pm, json={'data': PNG}).status_code == 403       # managers cannot
    assert client.put(f'/api/employees/{other}/photo', headers=hr, json={'data': PNG}).status_code == 200       # HR can
    assert client.put(f'/api/employees/{other}/photo', headers=hr, json={'data': 'data:text/plain;base64,aGk='}).status_code == 400
    big = 'data:image/jpeg;base64,' + __import__('base64').b64encode(b'x' * 300_001).decode()
    assert client.put(f'/api/employees/{other}/photo', headers=hr, json={'data': big}).status_code == 400
    r = client.get(f'/api/employees/{me}/photo', headers=pm)
    assert r.status_code == 200 and r.headers['content-type'] == 'image/png'
    assert client.get(f'/api/employees/{other}/photo', headers=em).status_code == 404                          # BR-08
    assert client.get('/api/state', headers=pm).json()['employees'][str(me)]['photo']
    pid = client.post('/api/projects', headers=pm, json={**BERLIN, 'name': 'Photo test'}).json()['id']
    orig = ai.ask_claude
    ai.ask_claude = fake_answer
    try:
        client.post(f'/api/projects/{pid}/suggestions', headers=pm)
    finally:
        ai.ask_claude = orig
    data = json.loads(fake_answer.last.split('DATA:\n')[1])
    assert all('photo' not in c for c in data['candidates'])                                                 # NFR-03
    assert 'base64' not in fake_answer.last and 'iVBOR' not in fake_answer.last
    db = client.get('/api/database', headers=pm).json()['tables']['EmployeePhoto']['rows']
    assert all(str(v).startswith('[image,') for row in db for v in row[2:3])                                     # bytes are not shown
    assert client.delete(f'/api/employees/{me}/photo', headers=em).status_code == 200
    assert client.get(f'/api/employees/{me}/photo', headers=pm).status_code == 404
