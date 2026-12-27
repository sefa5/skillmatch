"""SkillMatch v1.1 – FastAPI back end. All business rules run here (ADR-01)."""
import os, secrets
from datetime import datetime, timedelta, timezone, date
from typing import Optional
import bcrypt, jwt
from fastapi import FastAPI, HTTPException, Depends, Header
from fastapi.responses import FileResponse, Response
import base64, binascii
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
import store, ai
from rules import LV, CEFR, check, fmt, approved_of, overlap, match_score

JWT_SECRET = os.environ.get('JWT_SECRET') or secrets.token_hex(32)
ROLE_NAME = {'manager': 'Project Manager', 'employee': 'Employee', 'hr': 'Human Resources Specialist', 'head': 'Department Head', 'admin': 'System Admin'}
app = FastAPI(title='SkillMatch API', version='1.0')


@app.on_event('startup')
def startup():
    store.setup()


class Fail(HTTPException):
    def __init__(self, text, code=400):
        super().__init__(status_code=code, detail=text)


# ---------------------------------------------------------------- auth (NFR-04)
def current_user(authorization: Optional[str] = Header(None)):
    if not authorization or not authorization.startswith('Bearer '):
        raise Fail('Please sign in.', 401)
    try:
        data = jwt.decode(authorization[7:], JWT_SECRET, algorithms=['HS256'])
    except jwt.PyJWTError:
        raise Fail('Your session has ended. Please sign in again.', 401)
    with store.connect() as c:
        u = c.execute('SELECT u.UserID, u.FullName, u.Role, u.Username, e.EmployeeID FROM "User" u LEFT JOIN Employee e ON e.UserID=u.UserID WHERE u.UserID=%s', (data['sub'],)).fetchone()
    if not u:
        raise Fail('Please sign in.', 401)
    return {'id': u['userid'], 'name': u['fullname'], 'role': u['role'], 'username': u['username'], 'empId': u['employeeid']}


def need(*roles):
    def dep(u=Depends(current_user)):
        if u['role'] not in roles:
            raise Fail(f"This action is not available for the role “{ROLE_NAME[u['role']]}” (NFR-04).", 403)
        return u
    return dep


class Login(BaseModel):
    username: str
    password: str


@app.post('/api/login')
def login(b: Login):
    with store.connect() as c:
        u = c.execute('SELECT UserID, PasswordHash FROM "User" WHERE lower(Username)=lower(%s)', (b.username.strip(),)).fetchone()
    if not u or not bcrypt.checkpw(b.password.encode(), u['passwordhash'].encode()):
        raise Fail('Wrong username or password.', 401)
    token = jwt.encode({'sub': str(u['userid']), 'exp': datetime.now(timezone.utc) + timedelta(hours=12)}, JWT_SECRET, algorithm='HS256')
    return {'token': token}


@app.get('/api/accounts')
def accounts():
    """Test accounts shown on the sign-in page (test data only)."""
    with store.connect() as c:
        return [{'username': r['username'], 'name': r['fullname'], 'role': r['role']} for r in c.execute('SELECT Username, FullName, Role FROM "User" ORDER BY UserID').fetchall()]


@app.get('/api/health')
def health():
    with store.connect() as c:
        c.execute('SELECT 1')
    return {'ok': True}


# ---------------------------------------------------------------- state for the web app
@app.get('/api/state')
def state(u=Depends(current_user)):
    with store.connect() as c:
        S = store.load_state(c)
        notes = c.execute('SELECT MessageID, Text, IsRead, CreatedAt FROM Message WHERE UserID=%s ORDER BY CreatedAt DESC, MessageID DESC', (u['id'],)).fetchall()
        reqs = c.execute('SELECT r.*, u.FullName FROM AIRequest r JOIN "User" u USING (UserID) WHERE r.Text IS NOT NULL ORDER BY r.CreatedAt DESC').fetchall() if u['role'] == 'admin' else []
    log = store.decision_log(S, S['users'])
    S.pop('_runs', None)
    S['notes'] = [{'id': n['messageid'], 'text': n['text'], 'read': n['isread'], 'at': store.iso(n['createdat'])} for n in notes]
    S['requests'] = [{'id': r['requestid'], 'pid': r['projectid'], 'by': r['fullname'], 'people': r['people'], 'text': r['text'], 'at': store.iso(r['createdat'])} for r in reqs]
    S['me'] = u
    role = u['role']
    users_min = {k: {'id': v['id'], 'name': v['name'], 'role': v['role'], 'empId': v['empId'], 'username': v['username'] if role == 'admin' else ''} for k, v in S['users'].items()}
    if role == 'employee':  # BR-08: an employee sees only own data
        eid = u['empId']
        me_e = S['employees'].get(eid)
        mine = {k: a for k, a in S['assignments'].items() if a['eid'] == eid}
        sug = {}
        for pid, sg in S['suggestions'].items():
            sug[pid] = {'at': sg.get('at'), 'source': sg.get('source'), 'roles': [{'ri': r['ri'], 'roleId': r['roleId'], 'picks': [k for k in r['picks'] if k['eid'] == eid]} for r in sg['roles']]}
        return {'me': u, 'settings': S['settings'], 'users': {k: {'id': v['id'], 'name': v['name'], 'role': v['role']} for k, v in users_min.items() if v['role'] != 'employee'},
                'employees': {eid: me_e} if me_e else {}, 'projects': S['projects'], 'assignments': mine, 'suggestions': sug,
                'volunteers': {k: v for k, v in S['volunteers'].items() if v['eid'] == eid}, 'conflicts': {}, 'log': [], 'notes': S['notes'], 'requests': []}
    S['users'] = users_min
    S['log'] = log if role in ('manager', 'head', 'admin') else []
    if role == 'hr':
        S.update({'suggestions': {}, 'conflicts': {}, 'volunteers': {}})
    if role != 'admin':
        S['requests'] = []
    return S


# ---------------------------------------------------------------- helpers
def now():
    return datetime.now(timezone.utc)


def notify(c, uid, text):
    if uid:
        c.execute('INSERT INTO Message(UserID, Text) VALUES (%s,%s)', (uid, text))


def team_check(c, S, pid):
    """Project status from the data (draft / suggested / waiting / approved)."""
    p = S['projects'][pid]
    asg = [a for a in S['assignments'].values() if a['pid'] == pid]
    if all(any(a['ri'] == ri and a['status'] == 'approved' for a in asg) for ri in range(len(p['roles']))):
        st = 'approved'
    elif any(a['status'] == 'waiting' for a in asg):
        st = 'waiting'
    else:
        st = 'suggested' if pid in S['suggestions'] else 'draft'
    c.execute('UPDATE Project SET Status=%s WHERE ProjectID=%s', (st, pid))
    return st


def reload(c):
    return store.load_state(c)


# ---------------------------------------------------------------- UC-01 create / change project (FR-01)
class SkillReq(BaseModel):
    n: str
    l: int = Field(ge=1, le=3)


class LangReq(BaseModel):
    n: str = ''
    l: str = 'B2'


class RoleIn(BaseModel):
    title: str
    skills: list[SkillReq]
    lang: Optional[LangReq] = None
    cert: str = ''


class ProjectIn(BaseModel):
    name: str
    partner: str = ''
    start: str
    end: str
    hours: int
    priority: str
    mode: str = 'Hybrid'
    description: str = ''
    roles: list[RoleIn]


def validate_project(b: ProjectIn):
    e = []
    if not b.name.strip():
        e.append('Enter a project name.')
    if not b.start or not b.end:
        e.append('Enter both dates.')
    elif b.end < b.start:
        e.append('The end date is before the start date.')
    if not (1 <= b.hours <= 45):
        e.append('Weekly hours must be between 1 and 45.')
    if b.priority not in ('Customer', 'Internal'):
        e.append('Choose a priority.')
    if not b.roles:
        e.append('Add at least one role.')
    for i, r in enumerate(b.roles):
        if not r.title.strip():
            e.append(f'Enter a title for role {i + 1}.')
        if not r.skills:
            e.append(f'Add at least one skill to role {i + 1}.')
        if r.lang and r.lang.n and r.lang.l not in CEFR:
            e.append(f'Choose a CEFR level for role {i + 1}.')
    if e:
        raise Fail('The project is not saved. Please fix: ' + ' '.join(e), 422)


def roles_json(b):
    return [{'title': r.title.strip(), 'skills': [s.model_dump() for s in r.skills], 'lang': r.lang.model_dump() if r.lang and r.lang.n else None, 'cert': r.cert.strip()} for r in b.roles]


@app.post('/api/projects')
def create_project(b: ProjectIn, u=Depends(need('manager'))):
    validate_project(b)
    with store.connect() as c:
        pid = c.execute('''INSERT INTO Project(ManagerID, Name, Partner, StartDate, EndDate, WeeklyHours, Priority, WorkMode, Description)
                           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING ProjectID''',
                        (u['id'], b.name.strip(), b.partner.strip(), b.start, b.end, b.hours, b.priority, b.mode, b.description.strip())).fetchone()['projectid']
        store.write_roles(c, pid, roles_json(b))
    return {'id': pid, 'message': 'The project is saved. You can now get suggestions.'}


@app.put('/api/projects/{pid}')
def change_project(pid: int, b: ProjectIn, u=Depends(need('manager'))):
    validate_project(b)
    with store.connect() as c:
        S = reload(c)
        p = S['projects'].get(pid)
        if not p or p['managerId'] != u['id']:
            raise Fail('Project not found.', 404)
        if any(a['pid'] == pid and a['status'] in ('approved', 'waiting') for a in S['assignments'].values()):
            raise Fail('The project already has approved people. It cannot be changed any more.', 409)
        c.execute('''UPDATE Project SET Name=%s, Partner=%s, StartDate=%s, EndDate=%s, WeeklyHours=%s, Priority=%s, WorkMode=%s, Description=%s, Status='draft'
                     WHERE ProjectID=%s''', (b.name.strip(), b.partner.strip(), b.start, b.end, b.hours, b.priority, b.mode, b.description.strip(), pid))
        c.execute('DELETE FROM Assignment WHERE RoleID IN (SELECT RoleID FROM ProjectRole WHERE ProjectID=%s)', (pid,))
        c.execute('DELETE FROM AIRequest WHERE ProjectID=%s', (pid,))
        c.execute('DELETE FROM ProjectRole WHERE ProjectID=%s', (pid,))
        store.write_roles(c, pid, roles_json(b))
    return {'id': pid, 'message': 'The project is changed. Get new suggestions.'}


# ---------------------------------------------------------------- UC-02 get suggestions (FR-06 to FR-08, NFR-03, NFR-06)
@app.post('/api/projects/{pid}/suggestions')
def get_suggestions(pid: int, u=Depends(need('manager'))):
    with store.connect() as c:
        S = reload(c)
        p = S['projects'].get(pid)
        if not p or p['managerId'] != u['id']:
            raise Fail('Project not found.', 404)
        past = [a['reason'] for a in sorted(S['assignments'].values(), key=lambda x: x['at'], reverse=True)
                if a['reason'] and not a['conflict'] and S['projects'][a['pid']]['managerId'] == p['managerId']]
    res = ai.build_suggestions(S, p, past)          # the AI call runs outside the database transaction
    with store.connect() as c:
        c.execute('DELETE FROM Suggestion WHERE RoleID IN (SELECT RoleID FROM ProjectRole WHERE ProjectID=%s)', (pid,))
        for r in res['roles']:
            for i, k in enumerate(r['picks']):
                c.execute('INSERT INTO Suggestion(RoleID, EmployeeID, Rank, Score, Reason, Source) VALUES (%s,%s,%s,%s,%s,%s)',
                          (r['roleId'], k['eid'], i, k['score'], k['reason'], k['src']))
        c.execute('INSERT INTO AIRequest(ProjectID, UserID, Source, People, Removed, Text, Note) VALUES (%s,%s,%s,%s,%s,%s,%s)',
                  (pid, u['id'], res['source'], res['people'] if res['request'] else 0, res['removedCount'], res['request'] or None, res['why'] if res['source'] == 'backup' else ''))
        S = reload(c)
        team_check(c, S, pid)
    msg = {'ai': ('ok', 'The suggestions are ready.'), 'backup': ('warn', f"AI not available ({res['why']}). The backup list is ready."),
           'none': ('bad', 'No suitable people: nobody passed the rules. Change the project needs.')}[res['source']]
    return {'kind': msg[0], 'message': msg[1], 'removed': res['removed']}


# ---------------------------------------------------------------- UC-03 approve or change (FR-09 to FR-12, BR-06)
class ApproveIn(BaseModel):
    eid: int
    rank: int          # 0 = best match, 9 = another person
    reason: str = ''


@app.post('/api/projects/{pid}/roles/{ri}/approve')
def approve(pid: int, ri: int, b: ApproveIn, u=Depends(need('manager'))):
    with store.connect() as c:
        S = reload(c)
        p = S['projects'].get(pid)
        if not p or p['managerId'] != u['id'] or ri >= len(p['roles']):
            raise Fail('Project not found.', 404)
        role = p['roles'][ri]
        e = S['employees'].get(b.eid)
        if not e:
            raise Fail('Choose a person.')
        reason = b.reason.strip()
        best = b.rank == 0
        if not best and not reason:
            raise Fail('Not saved. You did not take the best match, so a reason is required (FR-09, BR-06).')
        if any(a['pid'] == pid and a['ri'] == ri and a['status'] in ('approved', 'waiting') for a in S['assignments'].values()):
            raise Fail('This role already has a person.', 409)
        if any(a['pid'] == pid and a['eid'] == b.eid and a['status'] in ('approved', 'waiting') for a in S['assignments'].values()):
            raise Fail(f"Not saved. {e['name']} already has another role or an open conflict in this project.")
        pr = check(S, e, p, role)
        hard = [x for x in pr if x['code'] != 'hours-other']
        if hard:
            raise Fail(f"Not accepted: {e['name']} breaks the rules (BR-01 to BR-03): {'; '.join(x['text'] for x in hard)}. Please choose again.")
        if pr:  # FR-12 conflict with another project
            other = pr[0]['others'][0]
            op = S['projects'][other['pid']]
            c.execute('INSERT INTO Assignment(RoleID, EmployeeID, ApprovedBy, WeeklyHours, Status, ChangeReason, IsConflict) VALUES (%s,%s,%s,%s,%s,%s,TRUE)',
                      (role['id'], b.eid, u['id'], p['hours'], 'waiting', reason or None))
            lim = S['settings']['weeklyLimit']
            txt = f"Conflict: {e['name']} is wanted by “{p['name']}” and is already planned in “{op['name']}”. Together this is over {lim} h/week. Please agree on a solution in 2 working days, or the department head decides."
            notify(c, p['managerId'], txt)
            if op['managerId'] != p['managerId']:
                notify(c, op['managerId'], txt)
            team_check(c, reload(c), pid)
            return {'kind': 'warn', 'message': f"{e['name']} is also planned in “{op['name']}”. Both managers got a warning with suggested solutions (FR-12)."}
        c.execute('INSERT INTO Assignment(RoleID, EmployeeID, ApprovedBy, WeeklyHours, Status, ChangeReason) VALUES (%s,%s,%s,%s,%s,%s)',
                  (role['id'], b.eid, u['id'], p['hours'], 'approved', None if best else reason))
        notify(c, e['userId'], f"You are assigned to “{p['name']}” as {role['title']} ({p['hours']} h/week, {fmt(p['start'])} – {fmt(p['end'])}). See My work for the reasons.")
        team_check(c, reload(c), pid)
    return {'kind': 'ok', 'message': f"{e['name']} is approved for “{role['title']}” and got a message."}


# ---------------------------------------------------------------- conflicts (FR-12, UC-04, BR-07)
def conflict_ctx(c, cid):
    S = reload(c)
    cf = S['conflicts'].get(cid)
    if not cf or cf['status'] != 'open':
        raise Fail('This conflict is already solved.', 409)
    return S, cf, S['projects'][cf['pid']], S['projects'].get(cf['otherPid']) if cf['otherPid'] else None


def solve(c, cid, status, note, hours=None, eid=None):
    c.execute('UPDATE Assignment SET Status=%s, Note=%s, DecidedAt=now()' + (', WeeklyHours=%s' if hours else '') + (', EmployeeID=%s' if eid else '') + ' WHERE AssignmentID=%s',
              tuple([status, note] + ([hours] if hours else []) + ([eid] if eid else []) + [cid]))


class ShareIn(BaseModel):
    keep: int


@app.post('/api/conflicts/{cid}/share')
def share(cid: int, b: ShareIn, u=Depends(need('manager'))):
    with store.connect() as c:
        S, cf, a, bp = conflict_ctx(c, cid)
        if not bp or bp['managerId'] != u['id']:
            raise Fail('Only the manager who has the person now can share the hours.', 403)
        e = S['employees'][cf['eid']]
        others = sum(int(x['hours']) for x in approved_of(S, cf['eid']) if x['id'] != cf['otherAid'] and x['pid'] != cf['pid'] and overlap(S['projects'][x['pid']]['start'], S['projects'][x['pid']]['end'], a['start'], a['end']))
        free = S['settings']['weeklyLimit'] - int(e['baseHours'] or 0) - others
        if not (1 <= b.keep <= free - 1):
            raise Fail(f'Enter between 1 and {free - 1} hours.')
        give = min(int(a['hours']), free - b.keep)
        c.execute('UPDATE Assignment SET WeeklyHours=%s WHERE AssignmentID=%s', (b.keep, cf['otherAid']))
        out = f"Hours shared: {bp['name']} keeps {b.keep} h/week, {a['name']} gets {give} h/week."
        solve(c, cid, 'approved', out, hours=give)
        notify(c, a['managerId'], f"Conflict solved for {e['name']}. {out}")
        if bp['managerId'] != a['managerId']:
            notify(c, bp['managerId'], f"Conflict solved for {e['name']}. {out}")
        notify(c, e['userId'], f"You are assigned to “{a['name']}” ({give} h/week).")
        team_check(c, reload(c), cf['pid'])
    return {'kind': 'ok', 'message': 'The hours are shared and both managers got a message.'}


class AltIn(BaseModel):
    eid: int


@app.post('/api/conflicts/{cid}/alternative')
def alternative(cid: int, b: AltIn, u=Depends(need('manager'))):
    with store.connect() as c:
        S, cf, a, bp = conflict_ctx(c, cid)
        if a['managerId'] != u['id']:
            raise Fail('Only the manager of the project can choose another person.', 403)
        x = S['employees'].get(b.eid)
        if not x or check(S, x, a, a['roles'][cf['ri']]):
            raise Fail(f"{x['name'] if x else 'This person'} breaks the rules now. Please choose again.")
        out = f"Another person was chosen for “{a['name']}”: {x['name']}."
        solve(c, cid, 'removed', out)
        c.execute('INSERT INTO Assignment(RoleID, EmployeeID, ApprovedBy, WeeklyHours, Status, ChangeReason) VALUES (%s,%s,%s,%s,%s,%s)',
                  (a['roles'][cf['ri']]['id'], b.eid, u['id'], a['hours'], 'approved', f"Conflict over {S['employees'][cf['eid']]['name']}; another person was chosen."))
        notify(c, x['userId'], f"You are assigned to “{a['name']}” as {a['roles'][cf['ri']]['title']} ({a['hours']} h/week).")
        if bp and bp['managerId'] != a['managerId']:
            notify(c, bp['managerId'], f"Conflict solved: {S['employees'][cf['eid']]['name']} stays in “{bp['name']}”.")
        team_check(c, reload(c), cf['pid'])
    return {'kind': 'ok', 'message': f"{x['name']} is assigned and the conflict is solved."}


def move_to_a(c, S, cid, cf, a, bp, outcome):
    e = S['employees'][cf['eid']]
    if cf['otherAid']:
        c.execute('UPDATE Assignment SET Status=%s, Note=%s, DecidedAt=now() WHERE AssignmentID=%s', ('removed', f"{e['name']} moved to “{a['name']}”.", cf['otherAid']))
    solve(c, cid, 'approved', outcome)
    orole = S['assignments'][cf['otherAid']]['ri'] if cf['otherAid'] else 0
    if bp:
        notify(c, bp['managerId'], f"{e['name']} moves to “{a['name']}”. Please choose another person for “{bp['roles'][orole]['title']}” in “{bp['name']}”.")
    notify(c, a['managerId'], f"{e['name']} is now in your project “{a['name']}”.")
    notify(c, e['userId'], f"You move from “{bp['name'] if bp else 'your project'}” to “{a['name']}”.")
    S2 = reload(c)
    team_check(c, S2, cf['pid'])
    if bp:
        team_check(c, S2, bp['id'])


@app.post('/api/conflicts/{cid}/release')
def release(cid: int, u=Depends(need('manager'))):
    with store.connect() as c:
        S, cf, a, bp = conflict_ctx(c, cid)
        if not bp or bp['managerId'] != u['id']:
            raise Fail('Only the manager who has the person now can release the person.', 403)
        move_to_a(c, S, cid, cf, a, bp, f"Released by the manager of “{bp['name']}”: {S['employees'][cf['eid']]['name']} goes to “{a['name']}”.")
    return {'kind': 'ok', 'message': 'Released. Choose another person for your role.'}


class DecideIn(BaseModel):
    win: str           # 'a' = the project that wants the person, 'b' = the project that has the person
    note: str = ''


@app.post('/api/conflicts/{cid}/decide')
def decide(cid: int, b: DecideIn, u=Depends(need('head'))):
    with store.connect() as c:
        S, cf, a, bp = conflict_ctx(c, cid)
        e = S['employees'][cf['eid']]
        note = f" Note: {b.note.strip()}" if b.note.strip() else ''
        if b.win == 'a':
            move_to_a(c, S, cid, cf, a, bp, f"Department head: {e['name']} goes to “{a['name']}”.{note}")
        else:
            solve(c, cid, 'removed', f"Department head: {e['name']} stays in “{bp['name'] if bp else 'the other project'}”.{note}")
            notify(c, a['managerId'], f"The department head kept {e['name']} in “{bp['name'] if bp else 'the other project'}”. Please choose another person for “{a['roles'][cf['ri']]['title']}” in “{a['name']}”.")
            if bp:
                notify(c, bp['managerId'], f"The department head kept {e['name']} in your project “{bp['name']}”.")
            team_check(c, reload(c), cf['pid'])
    return {'kind': 'ok', 'message': 'The decision is saved and both managers got a message.'}


# ---------------------------------------------------------------- employee (UC-05, UC-06, FR-13)
class SkillIn(BaseModel):
    n: str
    l: int = Field(ge=1, le=3)
    c: bool = False


class LangIn(BaseModel):
    n: str
    l: str


class ProfileIn(BaseModel):
    skills: list[SkillIn]
    langs: list[LangIn]
    certs: list[str]
    goals: str = ''


@app.put('/api/me/profile')
def save_profile(b: ProfileIn, u=Depends(need('employee'))):
    if any(l.l not in CEFR for l in b.langs):
        raise Fail('Choose a CEFR level for every language.')
    with store.connect() as c:
        S = reload(c)
        old = {s['n']: s for s in S['employees'][u['empId']]['skills']}
        skills = [{'n': s.n, 'l': s.l, 'c': bool(old.get(s.n) and old[s.n]['l'] == s.l and old[s.n]['c'])} for s in b.skills]  # changed skills need a new confirmation
        store.write_employee_skills(c, u['empId'], skills, [l.model_dump() for l in b.langs], [x.strip() for x in b.certs if x.strip()])
        c.execute('UPDATE Employee SET CareerGoal=%s, UpdatedAt=CURRENT_DATE WHERE EmployeeID=%s', (b.goals.strip()[:200], u['empId']))
    return {'kind': 'ok', 'message': 'Your profile is saved. New skills wait for your manager to confirm them.'}


@app.post('/api/projects/{pid}/volunteer')
def volunteer(pid: int, u=Depends(need('employee'))):
    with store.connect() as c:
        r = c.execute('DELETE FROM Volunteer WHERE ProjectID=%s AND EmployeeID=%s RETURNING ProjectID', (pid, u['empId'])).fetchone()
        if r:
            return {'kind': 'ok', 'message': 'You withdrew.'}
        c.execute('INSERT INTO Volunteer(EmployeeID, ProjectID) VALUES (%s,%s)', (u['empId'], pid))
    return {'kind': 'ok', 'message': 'You volunteered for this project.'}


# ---------------------------------------------------------------- manager: confirm skills (UC-11)
class ConfirmIn(BaseModel):
    eid: int
    skill: str


@app.post('/api/skills/confirm')
def confirm(b: ConfirmIn, u=Depends(need('manager'))):
    with store.connect() as c:
        r = c.execute('''UPDATE EmployeeSkill SET IsConfirmed=TRUE WHERE EmployeeID=%s AND SkillID=(SELECT SkillID FROM Skill WHERE SkillName=%s AND SkillType='Technical') RETURNING Level''',
                      (b.eid, b.skill)).fetchone()
        if not r:
            raise Fail('Skill not found.', 404)
    return {'kind': 'ok', 'message': f'{b.skill} confirmed.'}


# ---------------------------------------------------------------- HR (UC-07, FR-03)
class EmployeeIn(BaseModel):
    baseHours: int
    contractEnd: Optional[str] = None
    renewal: bool = False
    leaveFrom: Optional[str] = None
    leaveTo: Optional[str] = None
    removeLeave: Optional[int] = None


@app.put('/api/employees/{eid}')
def hr_update(eid: int, b: EmployeeIn, u=Depends(need('hr'))):
    if not (0 <= b.baseHours <= 45):
        raise Fail('Planned hours must be between 0 and 45.')
    if bool(b.leaveFrom) != bool(b.leaveTo) or (b.leaveFrom and b.leaveTo < b.leaveFrom):
        raise Fail('Enter a correct leave period (from and to).')
    with store.connect() as c:
        r = c.execute('UPDATE Employee SET BaseWeeklyHours=%s, ContractEndDate=%s, ContractRenewal=%s WHERE EmployeeID=%s RETURNING Name',
                      (b.baseHours, b.contractEnd or None, b.renewal, eid)).fetchone()
        if not r:
            raise Fail('Employee not found.', 404)
        if b.leaveFrom:
            c.execute('INSERT INTO Leave(EmployeeID, StartDate, EndDate) VALUES (%s,%s,%s)', (eid, b.leaveFrom, b.leaveTo))
        if b.removeLeave:
            c.execute('DELETE FROM Leave WHERE LeaveID=%s AND EmployeeID=%s', (b.removeLeave, eid))
    return {'kind': 'ok', 'message': f"Saved for {r['name']}."}


# ---------------------------------------------------------------- notifications (FR-11): mark messages as read
@app.post('/api/messages/read')
def read_messages(u=Depends(current_user)):
    with store.connect() as c:
        n = c.execute('UPDATE Message SET IsRead=TRUE WHERE UserID=%s AND NOT IsRead', (u['id'],)).rowcount
    return {'read': n}


# ---------------------------------------------------------------- profile photo (optional; never sent to the AI)
PHOTO_TYPES = ('image/jpeg', 'image/png', 'image/webp')
PHOTO_MAX = 300_000


class PhotoIn(BaseModel):
    data: str          # data URL: data:image/jpeg;base64,...


def photo_owner_ok(u, eid):
    """The employee changes only the own photo; Human Resources can change any photo."""
    if u['role'] == 'hr':
        return
    if u['role'] == 'employee' and u['empId'] == eid:
        return
    raise Fail(f"This action is not available for the role “{ROLE_NAME[u['role']]}” (NFR-04).", 403)


@app.put('/api/employees/{eid}/photo')
def set_photo(eid: int, b: PhotoIn, u=Depends(current_user)):
    photo_owner_ok(u, eid)
    head, _, body = b.data.partition(',')
    mime = head[5:].split(';')[0] if head.startswith('data:') else ''
    if mime not in PHOTO_TYPES or ';base64' not in head:
        raise Fail('Choose a JPEG, PNG or WebP picture.')
    try:
        img = base64.b64decode(body, validate=True)
    except (binascii.Error, ValueError):
        raise Fail('The picture could not be read.')
    if not img or len(img) > PHOTO_MAX:
        raise Fail('The picture is too large (max. 300 KB after resizing).')
    with store.connect() as c:
        if not c.execute('SELECT 1 FROM Employee WHERE EmployeeID=%s', (eid,)).fetchone():
            raise Fail('Employee not found.', 404)
        c.execute("""INSERT INTO EmployeePhoto(EmployeeID, MimeType, Image) VALUES (%s,%s,%s)
                     ON CONFLICT (EmployeeID) DO UPDATE SET MimeType=EXCLUDED.MimeType, Image=EXCLUDED.Image, UpdatedAt=now()""", (eid, mime, img))
    return {'kind': 'ok', 'message': 'The photo is saved.'}


@app.delete('/api/employees/{eid}/photo')
def delete_photo(eid: int, u=Depends(current_user)):
    photo_owner_ok(u, eid)
    with store.connect() as c:
        c.execute('DELETE FROM EmployeePhoto WHERE EmployeeID=%s', (eid,))
    return {'kind': 'ok', 'message': 'The photo is removed.'}


@app.get('/api/employees/{eid}/photo')
def get_photo(eid: int, u=Depends(current_user)):
    if u['role'] == 'employee' and u['empId'] != eid:      # BR-08: an employee sees only own data
        raise Fail('Photo not found.', 404)
    with store.connect() as c:
        r = c.execute('SELECT MimeType, Image FROM EmployeePhoto WHERE EmployeeID=%s', (eid,)).fetchone()
    if not r:
        raise Fail('Photo not found.', 404)
    return Response(content=bytes(r['image']), media_type=r['mimetype'], headers={'Cache-Control': 'private, max-age=86400'})


# ---------------------------------------------------------------- admin (UC-09)
class LimitIn(BaseModel):
    weeklyLimit: int


@app.put('/api/settings')
def settings(b: LimitIn, u=Depends(need('admin'))):
    if not (1 <= b.weeklyLimit <= 45):
        raise Fail('Not saved. The limit must be between 1 and 45 hours (BR-01).')
    with store.connect() as c:
        c.execute("UPDATE Setting SET Value=%s WHERE Key='weeklyLimit'", (str(b.weeklyLimit),))
    return {'kind': 'ok', 'message': 'The weekly limit is saved.'}


class RoleChange(BaseModel):
    role: str


@app.put('/api/users/{uid}/role')
def change_role(uid: int, b: RoleChange, u=Depends(need('admin'))):
    if b.role not in ('manager', 'hr', 'head', 'admin') or uid == u['id']:
        raise Fail('This role cannot be set.')
    with store.connect() as c:
        if c.execute('SELECT 1 FROM Employee WHERE UserID=%s', (uid,)).fetchone():
            raise Fail('An employee account keeps the role “Employee”.')
        c.execute('UPDATE "User" SET Role=%s WHERE UserID=%s', (b.role, uid))
    return {'kind': 'ok', 'message': 'The role is saved.'}


# ---------------------------------------------------------------- Database page: the real tables (Section 8)
TABLES = ['User', 'Employee', 'Leave', 'Skill', 'EmployeeSkill', 'Project', 'ProjectRole', 'RoleRequirement', 'Suggestion', 'Assignment']
SUPPORT = ['Volunteer', 'Message', 'AIRequest', 'Setting', 'EmployeePhoto']


@app.get('/api/database')
def database(u=Depends(need('manager', 'head', 'admin'))):
    out = {}
    with store.connect() as c:
        for t in TABLES + SUPPORT:
            q = f'"{t}"' if t == 'User' else t
            cur = c.execute(f'SELECT * FROM {q} ORDER BY 1')
            cols = [d.name for d in cur.description]
            rows = cur.fetchall()
            def cellv(k, v):
                if k == 'passwordhash':
                    return '••••'
                if isinstance(v, (bytes, bytearray, memoryview)):
                    return f'[image, {len(bytes(v)):,} bytes]'
                return v.isoformat() if hasattr(v, 'isoformat') else v
            out[t] = {'columns': cols, 'rows': [[cellv(k, r[k]) for k in cols] for r in rows]}
        keys = c.execute('''SELECT tc.table_name, kcu.column_name, tc.constraint_type, ccu.table_name AS ref
            FROM information_schema.table_constraints tc
            JOIN information_schema.key_column_usage kcu ON tc.constraint_name=kcu.constraint_name AND tc.table_schema=kcu.table_schema
            LEFT JOIN information_schema.constraint_column_usage ccu ON tc.constraint_type='FOREIGN KEY' AND ccu.constraint_name=tc.constraint_name
            WHERE tc.table_schema='public' AND tc.constraint_type IN ('PRIMARY KEY','FOREIGN KEY')''').fetchall()
        checks = c.execute('''SELECT conrelid::regclass::text AS t, pg_get_constraintdef(oid) AS def FROM pg_constraint
            WHERE contype='c' AND connamespace='public'::regnamespace ORDER BY 1''').fetchall()
        broken = 0
        for k in keys:
            if k['constraint_type'] == 'FOREIGN KEY':
                t, col, ref = k['table_name'], k['column_name'], k['ref']
                pk = next(x['column_name'] for x in keys if x['table_name'] == ref and x['constraint_type'] == 'PRIMARY KEY')
                tq = '"User"' if t == 'User' else t
                rq = '"User"' if ref == 'User' else ref
                broken += c.execute(f'SELECT count(*) AS n FROM {tq} x WHERE x.{col} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM {rq} y WHERE y.{pk}=x.{col})').fetchone()['n']
        version = c.execute('SHOW server_version').fetchone()['server_version']
    lower = {t.lower(): t for t in TABLES + SUPPORT}
    meta = {}
    for k in keys:
        t = lower.get(k['table_name'], k['table_name'])
        m = meta.setdefault(t, {})
        m.setdefault(k['column_name'], []).append('PK' if k['constraint_type'] == 'PRIMARY KEY' else 'FK')
        if k['ref']:
            m[k['column_name'] + '__ref'] = lower.get(k['ref'], k['ref'])
    import re
    schema = open(os.path.join(store.HERE, 'schema.sql')).read()
    names = {m.lower(): m for m in re.findall(r'^\s+([A-Z][A-Za-z]+)\s+(?:INTEGER|VARCHAR|DATE|TEXT|BOOLEAN|TIMESTAMPTZ|SMALLINT|BYTEA)', schema, re.M)}
    return {'names': names, 'tables': out, 'core': TABLES, 'support': SUPPORT, 'keys': meta, 'checks': [{'table': lower.get(x['t'].strip('"').lower(), x['t']), 'rule': x['def']} for x in checks],
            'broken': broken, 'version': version, 'schema': schema}


# ---------------------------------------------------------------- the React app
DIST = os.path.join(os.path.dirname(store.HERE), 'web', 'dist')
if os.path.isdir(DIST):
    app.mount('/assets', StaticFiles(directory=os.path.join(DIST, 'assets')), name='assets')

    @app.get('/{path:path}')
    def spa(path: str):
        f = os.path.join(DIST, path)
        if path and os.path.isfile(f):
            return FileResponse(f)
        return FileResponse(os.path.join(DIST, 'index.html'))
