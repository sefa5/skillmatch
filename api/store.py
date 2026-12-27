"""Database access: connection, schema setup, seed data, and the state read from the tables."""
import json, os
from datetime import datetime, timezone
import bcrypt, psycopg
from psycopg.rows import dict_row
from rules import LV, add_workdays, overlap

DATABASE_URL = os.environ.get('DATABASE_URL', 'postgresql://pgt@/skillmatch?host=/tmp&port=5544')
HERE = os.path.dirname(os.path.abspath(__file__))
TEST_PASSWORD = 'Test-2026'


def connect():
    return psycopg.connect(DATABASE_URL, row_factory=dict_row)


def iso(t):
    if t is None:
        return None
    if isinstance(t, datetime):
        return t.astimezone(timezone.utc).isoformat().replace('+00:00', 'Z')
    return str(t)


# ---------------------------------------------------------------- setup and seed
def setup():
    with connect() as c:
        c.execute(open(os.path.join(HERE, 'schema.sql')).read())
        c.execute("INSERT INTO Setting(Key, Value) VALUES ('weeklyLimit','40') ON CONFLICT (Key) DO NOTHING")
        if c.execute('SELECT count(*) AS n FROM "User"').fetchone()['n'] == 0:
            seed(c)


def skill_id(c, name, kind):
    r = c.execute('SELECT SkillID FROM Skill WHERE SkillName=%s AND SkillType=%s', (name, kind)).fetchone()
    if r:
        return r['skillid']
    return c.execute('INSERT INTO Skill(SkillName, SkillType) VALUES (%s,%s) RETURNING SkillID', (name, kind)).fetchone()['skillid']


def write_employee_skills(c, eid, skills, langs, certs):
    c.execute('DELETE FROM EmployeeSkill WHERE EmployeeID=%s', (eid,))
    for s in skills:
        c.execute('INSERT INTO EmployeeSkill VALUES (%s,%s,%s,%s) ON CONFLICT DO NOTHING', (eid, skill_id(c, s['n'], 'Technical'), LV[int(s['l'])], bool(s.get('c'))))
    for s in langs:
        c.execute('INSERT INTO EmployeeSkill VALUES (%s,%s,%s,TRUE) ON CONFLICT DO NOTHING', (eid, skill_id(c, s['n'], 'Language'), s['l']))
    for n in certs:
        c.execute("INSERT INTO EmployeeSkill VALUES (%s,%s,'Certified',TRUE) ON CONFLICT DO NOTHING", (eid, skill_id(c, n, 'Certificate')))


def write_roles(c, pid, roles):
    for r in roles:
        rid = c.execute('INSERT INTO ProjectRole(ProjectID, Title) VALUES (%s,%s) RETURNING RoleID', (pid, r['title'])).fetchone()['roleid']
        for s in r.get('skills', []):
            c.execute('INSERT INTO RoleRequirement VALUES (%s,%s,%s) ON CONFLICT DO NOTHING', (rid, skill_id(c, s['n'], 'Technical'), LV[int(s['l'])]))
        if r.get('lang') and r['lang'].get('n'):
            c.execute('INSERT INTO RoleRequirement VALUES (%s,%s,%s) ON CONFLICT DO NOTHING', (rid, skill_id(c, r['lang']['n'], 'Language'), r['lang']['l']))
        if r.get('cert'):
            c.execute("INSERT INTO RoleRequirement VALUES (%s,%s,'Certified') ON CONFLICT DO NOTHING", (rid, skill_id(c, r['cert'], 'Certificate')))


def seed(c):
    """Load the synthetic test data (fictional people) from seed_data.json."""
    d = json.load(open(os.path.join(HERE, 'seed_data.json'), encoding='utf-8'))
    pw = bcrypt.hashpw(TEST_PASSWORD.encode(), bcrypt.gensalt()).decode()
    U, E, P, R = {}, {}, {}, {}
    for u in sorted(d['users'], key=lambda x: x.get('order', 99)):
        U[u['id']] = c.execute('INSERT INTO "User"(Username, FullName, PasswordHash, Role) VALUES (%s,%s,%s,%s) RETURNING UserID',
                               (u['username'], u['name'], pw, u['role'])).fetchone()['userid']
    links = {u['empId']: U[u['id']] for u in d['users'] if u.get('empId')}
    for e in sorted(d['employees'], key=lambda x: x['id']):
        eid = c.execute('''INSERT INTO Employee(UserID, Name, JobTitle, Seniority, BaseWeeklyHours, ContractEndDate, ContractRenewal, CareerGoal, UpdatedAt)
                           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING EmployeeID''',
                        (links.get(e['id']), e['name'], e['title'], e['seniority'], e.get('baseHours', 0), e.get('contractEnd') or None,
                         bool(e.get('renewal')), e.get('goals', ''), e.get('updated') or None)).fetchone()['employeeid']
        E[e['id']] = eid
        for l in e.get('leave', []):
            c.execute('INSERT INTO Leave(EmployeeID, StartDate, EndDate) VALUES (%s,%s,%s)', (eid, l['from'], l['to']))
        write_employee_skills(c, eid, e.get('skills', []), e.get('langs', []), e.get('certs', []))
    for p in sorted(d['projects'], key=lambda x: x['created']):
        pid = c.execute('''INSERT INTO Project(ManagerID, Name, Partner, StartDate, EndDate, WeeklyHours, Priority, WorkMode, Description, Status, CreatedAt)
                           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING ProjectID''',
                        (U[p['managerId']], p['name'], p.get('partner', ''), p['start'], p['end'], p['hours'], p['priority'], p.get('mode', 'Hybrid'),
                         p.get('description', ''), p['status'], p['created'])).fetchone()['projectid']
        P[p['id']] = pid
        write_roles(c, pid, p['roles'])
        rids = [r['roleid'] for r in c.execute('SELECT RoleID FROM ProjectRole WHERE ProjectID=%s ORDER BY RoleID', (pid,)).fetchall()]
        R[p['id']] = rids
    for sg in d['suggestions']:
        pid = P[sg['id']]
        c.execute('INSERT INTO AIRequest(ProjectID, UserID, Source, People, Removed, Text, Note, CreatedAt) VALUES (%s,%s,%s,%s,%s,%s,%s,%s)',
                  (pid, U[sg['by']], sg['source'], sg.get('people', 0), sg.get('removedCount', 0), sg.get('request') or None, sg.get('backupWhy', ''), sg['at']))
        for r in sg['roles']:
            for i, k in enumerate(r['picks']):
                c.execute('INSERT INTO Suggestion(RoleID, EmployeeID, Rank, Score, Reason, Source, CreatedAt) VALUES (%s,%s,%s,%s,%s,%s,%s)',
                          (R[sg['id']][r['ri']], E[k['eid']], i, k['score'], k['reason'], k.get('src', 'ai'), sg['at']))
    for a in sorted(d['assignments'], key=lambda x: x['at']):
        c.execute('INSERT INTO Assignment(RoleID, EmployeeID, ApprovedBy, WeeklyHours, Status, ChangeReason, ApprovedAt) VALUES (%s,%s,%s,%s,%s,%s,%s)',
                  (R[a['pid']][a['ri']], E[a['eid']], U[a['by']], a['hours'], a['status'], a.get('reason') or None, a['at']))


# ---------------------------------------------------------------- state
def load_state(c):
    """All data in the shape the rules and the web app use."""
    S = {'users': {}, 'employees': {}, 'projects': {}, 'assignments': {}, 'suggestions': {}, 'volunteers': {}, 'settings': {}}
    for s in c.execute('SELECT Key, Value FROM Setting').fetchall():
        S['settings'][s['key']] = int(s['value']) if s['value'].isdigit() else s['value']
    S['settings'].setdefault('weeklyLimit', 40)
    for u in c.execute('SELECT u.UserID, u.Username, u.FullName, u.Role, e.EmployeeID FROM "User" u LEFT JOIN Employee e ON e.UserID=u.UserID ORDER BY u.UserID').fetchall():
        S['users'][u['userid']] = {'id': u['userid'], 'username': u['username'], 'name': u['fullname'], 'role': u['role'], 'empId': u['employeeid'], 'order': u['userid']}
    for e in c.execute('SELECT * FROM Employee').fetchall():
        S['employees'][e['employeeid']] = {'id': e['employeeid'], 'userId': e['userid'], 'name': e['name'], 'title': e['jobtitle'], 'seniority': e['seniority'],
            'baseHours': e['baseweeklyhours'], 'contractEnd': iso(e['contractenddate']), 'renewal': e['contractrenewal'], 'goals': e['careergoal'],
            'updated': iso(e['updatedat']), 'skills': [], 'langs': [], 'certs': [], 'leave': [], 'photo': None}
    for ph in c.execute('SELECT EmployeeID, UpdatedAt FROM EmployeePhoto').fetchall():   # only the version, not the image
        if ph['employeeid'] in S['employees']:
            S['employees'][ph['employeeid']]['photo'] = iso(ph['updatedat'])
    for r in c.execute('SELECT es.EmployeeID, s.SkillName, s.SkillType, es.Level, es.IsConfirmed FROM EmployeeSkill es JOIN Skill s USING (SkillID) ORDER BY s.SkillID').fetchall():
        e = S['employees'][r['employeeid']]
        if r['skilltype'] == 'Technical':
            e['skills'].append({'n': r['skillname'], 'l': LV.index(r['level']) if r['level'] in LV else 1, 'c': r['isconfirmed']})
        elif r['skilltype'] == 'Language':
            e['langs'].append({'n': r['skillname'], 'l': r['level']})
        else:
            e['certs'].append(r['skillname'])
    for l in c.execute('SELECT * FROM Leave ORDER BY StartDate').fetchall():
        S['employees'][l['employeeid']]['leave'].append({'id': l['leaveid'], 'from': iso(l['startdate']), 'to': iso(l['enddate'])})
    roles = {}
    for p in c.execute('SELECT * FROM Project').fetchall():
        S['projects'][p['projectid']] = {'id': p['projectid'], 'managerId': p['managerid'], 'name': p['name'], 'partner': p['partner'], 'start': iso(p['startdate']),
            'end': iso(p['enddate']), 'hours': p['weeklyhours'], 'priority': p['priority'], 'mode': p['workmode'], 'description': p['description'],
            'status': p['status'], 'created': iso(p['createdat']), 'roles': []}
    for r in c.execute('SELECT * FROM ProjectRole ORDER BY RoleID').fetchall():
        p = S['projects'][r['projectid']]
        role = {'id': r['roleid'], 'title': r['title'], 'skills': [], 'lang': None, 'cert': ''}
        p['roles'].append(role)
        roles[r['roleid']] = (p['id'], len(p['roles']) - 1, role)
    for q in c.execute('SELECT rr.RoleID, s.SkillName, s.SkillType, rr.MinLevel FROM RoleRequirement rr JOIN Skill s USING (SkillID) ORDER BY s.SkillID').fetchall():
        role = roles[q['roleid']][2]
        if q['skilltype'] == 'Technical':
            role['skills'].append({'n': q['skillname'], 'l': LV.index(q['minlevel']) if q['minlevel'] in LV else 1})
        elif q['skilltype'] == 'Language':
            role['lang'] = {'n': q['skillname'], 'l': q['minlevel']}
        else:
            role['cert'] = q['skillname']
    for a in c.execute('SELECT * FROM Assignment ORDER BY AssignmentID').fetchall():
        pid, ri, _ = roles[a['roleid']]
        S['assignments'][a['assignmentid']] = {'id': a['assignmentid'], 'pid': pid, 'ri': ri, 'roleId': a['roleid'], 'eid': a['employeeid'], 'hours': a['weeklyhours'],
            'status': a['status'], 'by': a['approvedby'], 'reason': a['changereason'] or '', 'at': iso(a['approvedat']), 'conflict': a['isconflict'],
            'note': a['note'] or '', 'decidedAt': iso(a['decidedat'])}
    runs = {}
    S['_runs'] = c.execute('SELECT * FROM AIRequest ORDER BY CreatedAt').fetchall()
    for r in S['_runs']:
        runs[r['projectid']] = r
    for s in c.execute('SELECT * FROM Suggestion ORDER BY Rank, SuggestionID').fetchall():
        pid, ri, _ = roles[s['roleid']]
        sg = S['suggestions'].setdefault(pid, {'roles': {}})
        sg['roles'].setdefault(ri, {'ri': ri, 'roleId': s['roleid'], 'picks': []})['picks'].append(
            {'eid': s['employeeid'], 'score': s['score'], 'reason': s['reason'], 'src': s['source']})
        sg['at'] = iso(s['createdat'])
    for pid, run in runs.items():
        sg = S['suggestions'].setdefault(pid, {'roles': {}})
        sg.update({'at': iso(run['createdat']), 'source': run['source'], 'backupWhy': run['note'], 'request': run['text'] or '', 'by': run['userid']})
    for pid, sg in S['suggestions'].items():
        sg['roles'] = [sg['roles'][k] for k in sorted(sg['roles'])]
        sg.setdefault('source', 'ai')
    for v in c.execute('SELECT * FROM Volunteer').fetchall():
        S['volunteers'][f"{v['projectid']}_{v['employeeid']}"] = {'pid': v['projectid'], 'eid': v['employeeid'], 'at': iso(v['createdat'])}
    S['conflicts'] = conflicts(S)
    return S


def conflicts(S):
    """FR-12: a conflict is an assignment that was opened as a conflict (IsConflict)."""
    out = {}
    now = datetime.now(timezone.utc)
    for a in S['assignments'].values():
        if not a['conflict']:
            continue
        p = S['projects'][a['pid']]
        at = datetime.fromisoformat(a['at'].replace('Z', '+00:00'))
        dl = add_workdays(at, 2)
        other = None
        for b in S['assignments'].values():
            q = S['projects'][b['pid']]
            if b['eid'] == a['eid'] and b['pid'] != a['pid'] and b['status'] in ('approved', 'removed') and b['at'] <= a['at'] and overlap(q['start'], q['end'], p['start'], p['end']):
                if other is None or b['status'] == 'approved':
                    other = b
        out[a['id']] = {'id': a['id'], 'pid': a['pid'], 'ri': a['ri'], 'eid': a['eid'], 'otherPid': other['pid'] if other else None,
                        'otherAid': other['id'] if other else None, 'status': 'open' if a['status'] == 'waiting' else 'solved', 'at': a['at'],
                        'deadline': iso(dl), 'escalated': now > dl, 'by': a['by'], 'reason': a['reason'], 'outcome': a['note']}
    return out


def decision_log(S, users):
    """FR-10: the decision log is read from the tables. It cannot be edited (NFR-08)."""
    L = []
    nm = lambda uid: users.get(uid, {}).get('name', 'SkillMatch system')
    rl = lambda uid: users.get(uid, {}).get('role', 'system')
    for p in S['projects'].values():
        L.append({'at': p['created'], 'by': nm(p['managerId']), 'role': 'manager', 'action': 'Project created', 'pid': p['id']})
    for r in S.get('_runs', []):
        act = {'ai': 'AI suggestion created', 'backup': 'Backup list created', 'none': 'No suitable people'}[r['source']]
        txt = f"{r['people']} people sent to the AI without names; {r['removed']} removed by the rules." if r['source'] == 'ai' else \
              (f"Nobody passed the rules ({r['removed']} removed)." if r['source'] == 'none' else f"AI not available: {r['note']}. {r['removed']} removed by the rules.")
        L.append({'at': iso(r['createdat']), 'by': nm(r['userid']), 'role': rl(r['userid']), 'action': act, 'pid': r['projectid'], 'reason': txt})
    for a in S['assignments'].values():
        if a['conflict']:
            L.append({'at': a['at'], 'by': nm(a['by']), 'role': 'manager', 'action': 'Conflict opened', 'pid': a['pid'], 'eid': a['eid'],
                      'reason': f"Also planned in another project; together over {S['settings']['weeklyLimit']} h/week."})
            if a['decidedAt']:
                head = a['note'].startswith('Department head')
                L.append({'at': a['decidedAt'], 'by': 'Department head' if head else 'Managers', 'role': 'head' if head else 'manager',
                          'action': 'Conflict decided by department head' if head else 'Conflict solved', 'pid': a['pid'], 'eid': a['eid'], 'reason': a['note']})
        else:
            L.append({'at': a['at'], 'by': nm(a['by']), 'role': rl(a['by']), 'action': 'Changed suggestion' if a['reason'] else 'Approved suggestion',
                      'pid': a['pid'], 'eid': a['eid'], 'reason': a['reason']})
            if a['status'] == 'removed' and a['decidedAt']:
                L.append({'at': a['decidedAt'], 'by': 'SkillMatch system', 'role': 'system', 'action': 'Person moved to another project', 'pid': a['pid'], 'eid': a['eid'], 'reason': a['note']})
    for p in S['projects'].values():
        if p['status'] == 'approved':
            ts = [x['decidedAt'] or x['at'] for x in S['assignments'].values() if x['pid'] == p['id'] and x['status'] == 'approved']
            if ts:
                L.append({'at': max(ts), 'by': 'SkillMatch system', 'role': 'system', 'action': 'Team approved', 'pid': p['id'], 'reason': 'All roles have an approved person.'})
    return sorted(L, key=lambda x: x['at'], reverse=True)
