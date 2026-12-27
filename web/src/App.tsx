import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, getToken, setToken } from './api';
import { ROLE_NAME, fmtT, list } from './lib';
import { Alert, AppCtx, Av, Flash, Icon } from './ui';
import * as V from './views';
import * as W from './views2';

// Side menu by role (NFR-04)
const NAV: Record<string, [string, [string, string, string][]][]> = {
  manager: [['Work', [['dashboard', 'Dashboard', 'home'], ['projects', 'My projects', 'folder'], ['new-project', 'New project', 'plus'], ['conflicts', 'Conflicts', 'alert']]], ['People', [['confirm-skills', 'Confirm skills', 'check'], ['skill-gap', 'Skill gap report', 'chart']]], ['Records', [['log', 'Decision log', 'list'], ['database', 'Database', 'db'], ['messages', 'Messages', 'mail']]]],
  employee: [['Me', [['my-work', 'My work', 'brief'], ['profile', 'My profile', 'user'], ['open-projects', 'Open projects', 'folder'], ['messages', 'Messages', 'mail']]]],
  hr: [['Human Resources', [['people', 'Employees', 'users']]]],
  head: [['Department', [['conflicts', 'Conflicts', 'alert'], ['all-projects', 'All projects', 'folder']]], ['Records', [['log', 'Decision log', 'list'], ['database', 'Database', 'db'], ['messages', 'Messages', 'mail']]]],
  admin: [['System', [['settings', 'Settings', 'settings'], ['users', 'Users and roles', 'shield'], ['requests', 'AI request log', 'cpu'], ['database', 'Database', 'db']]], ['Records', [['log', 'Decision log', 'list']]]],
};
const EXTRA: Record<string, string[]> = { manager: ['project', 'edit'], head: ['project'] };
const PAGE_TITLE: Record<string, string> = { dashboard: 'Dashboard', projects: 'My projects', 'new-project': 'New project', conflicts: 'Conflicts', 'confirm-skills': 'Confirm skills', 'skill-gap': 'Skill gap report', log: 'Decision log', messages: 'Messages', 'my-work': 'My work', profile: 'My profile', 'open-projects': 'Open projects', people: 'Employees', 'all-projects': 'All projects', settings: 'Settings', users: 'Users and roles', requests: 'AI request log', database: 'Database', project: 'Project', edit: 'Edit project' };
const VIEWS: Record<string, React.FC<{ r: string }>> = {
  dashboard: V.Dashboard, projects: V.Projects, 'all-projects': V.AllProjects, 'new-project': V.NewProject, edit: V.EditProject, project: V.ProjectPage,
  conflicts: W.Conflicts, 'my-work': W.MyWork, 'open-projects': W.OpenProjects, profile: W.Profile, messages: W.Messages, 'confirm-skills': W.ConfirmSkills,
  'skill-gap': W.SkillGap, log: W.Log, people: W.People, settings: W.Settings, users: W.Users, requests: W.Requests, database: W.Database,
};
const baseOf = (r: string) => r.startsWith('project-') ? 'project' : r.startsWith('edit-') ? 'edit' : r;
const readRoute = () => decodeURIComponent((location.hash || '').slice(1));

export default function App() {
  const [S, setS] = useState<any>(null);
  const [route, setRoute] = useState(readRoute());
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<Flash>(null);
  const [loadMsg, setLoadMsg] = useState('Loading data…');
  const [signedIn, setSignedIn] = useState(!!getToken());

  const refresh = useCallback(async () => {
    try { setS(await api('/state')); }
    catch (e: any) { if (e.status === 401) { setToken(''); setSignedIn(false); setS(null); } else setLoadMsg('The data could not be loaded. Please check your connection.'); }
  }, []);
  useEffect(() => { if (signedIn) refresh(); }, [signedIn, refresh]);
  useEffect(() => { // live updates for other users' changes
    if (!signedIn) return;
    const t = setInterval(() => { if (!document.hidden && !busy) refresh(); }, 20000);
    return () => clearInterval(t);
  }, [signedIn, busy, refresh]);
  useEffect(() => {
    const on = () => { setRoute(readRoute()); setFlash(f => (f && (f as any).keep ? { ...f, keep: false } as any : null)); };
    window.addEventListener('hashchange', on); return () => window.removeEventListener('hashchange', on);
  }, []);

  const go = (h: string) => { if (readRoute() === h) setRoute(h); else { setFlash(f => f ? { ...f, keep: true } as any : f); location.hash = h; } };
  const act = async (fn: () => Promise<any>, opts: { after?: (res: any) => void; inline?: (msg: string) => void } = {}) => {
    setBusy(true);
    try {
      const res = await fn();
      if (res?.message) setFlash({ k: res.kind || 'ok', t: res.message });
      await refresh(); opts.after?.(res); return res;
    } catch (e: any) {
      if (e.status === 401) { setToken(''); setSignedIn(false); setS(null); return null; }
      if (opts.inline) opts.inline(e.message); else setFlash({ k: 'bad', t: e.message });
      return null;
    } finally { setBusy(false); }
  };

  if (!signedIn) return <Login onIn={() => { setSignedIn(true); setFlash(null); }} />;
  if (!S) return <p style={{ padding: 40 }} className="muted">{loadMsg}</p>;

  const me = S.me; const items = NAV[me.role].flatMap(g => g[1]);
  let r = route;
  if (!r) { r = items[0][0]; history.replaceState(null, '', '#' + r); }
  const base = baseOf(r);
  const allowed = items.map(x => x[0]).concat(EXTRA[me.role] || []);
  const denied = !allowed.includes(base);
  const c: Record<string, number> = {};
  const unread = (S.notes || []).filter((n: any) => !n.read);
  c.messages = unread.length;
  if (me.role === 'head') c.conflicts = list(S.conflicts).filter(x => x.status === 'open').length;
  if (me.role === 'manager') {
    c.conflicts = list(S.conflicts).filter(x => x.status === 'open' && (S.projects[x.pid]?.managerId === me.id || S.projects[x.otherPid]?.managerId === me.id)).length;
    c['confirm-skills'] = list(S.employees).reduce((s, e) => s + (e.skills || []).filter((x: any) => !x.c).length, 0);
  }
  const View = VIEWS[base];
  const logout = () => { setToken(''); setSignedIn(false); setS(null); setFlash(null); history.replaceState(null, '', ' '); setRoute(''); };
  const ctx = { S, me, busy, route: r, go, refresh, act, setFlash };

  return (
    <AppCtx.Provider value={ctx}>
      <div className="app">
        <nav className="rail" aria-label="Main">
          <div className="logo"><b>S</b><div>SkillMatch<small>AI-supported team building</small></div></div>
          {NAV[me.role].map(([sec, its]) => <React.Fragment key={sec}>
            <div className="sec">{sec}</div>
            {its.map(([k, t, i]) => <a key={k} href={'#' + k} className={(r === k || (base === 'project' && k === (me.role === 'head' ? 'all-projects' : 'projects')) || (base === 'edit' && k === 'projects')) ? 'on' : ''}>
              <Icon n={i} /><span>{t}</span>{c[k] ? <span className="count">{c[k]}</span> : null}</a>)}
          </React.Fragment>)}
          <div className="foot">SkillMatch v1.1 · test data only.<br />All people are fictional.</div>
        </nav>
        <div>
          <header className="top">
            <div className="crumb">{ROLE_NAME[me.role]} / <b>{denied ? 'Access denied' : PAGE_TITLE[base] || ''}</b></div>
            <div className="right">
              <span className="proto">v1.1 · test data</span>
              <Bell notes={S.notes || []} canOpen={allowed.includes('messages')} />
              <div className="me"><Av n={me.name} e={me.empId ? S.employees[me.empId] : null} /><div className="t"><div className="n">{me.name}</div><div className="r">{ROLE_NAME[me.role]}</div></div></div>
              <button className="ghost small" onClick={logout}><Icon n="out" />Sign out</button>
            </div>
          </header>
          <Popup notes={unread} canOpen={allowed.includes('messages')} />
          <main id="main">
            {denied ? <>
              <div className="ph"><div><h1>Access denied</h1><p>This page is not available for the role “{ROLE_NAME[me.role]}”. Each user sees only the pages and data of their own role (NFR-04).</p></div></div>
              <Alert k="bad">You are signed in as <b>{me.name}</b>. Requested page: <code>#{r}</code>. <a href={'#' + items[0][0]}>Go to your start page</a>.</Alert>
            </> : <>
              {flash ? <Alert k={flash.k}>{flash.t}</Alert> : null}
              {View ? <View key={base === 'project' || base === 'edit' ? r : base} r={r} /> : null}
            </>}
          </main>
        </div>
      </div>
    </AppCtx.Provider>
  );
}

function Login({ onIn }: { onIn: () => void }) {
  const [u, setU] = useState(''); const [p, setP] = useState(''); const [err, setErr] = useState(''); const [accts, setAccts] = useState<any[]>([]); const [busy, setBusy] = useState(false);
  useEffect(() => { api('/accounts').then(setAccts).catch(() => setAccts([])); }, []);
  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault(); setBusy(true);
    try { const r = await api('/login', { body: { username: u, password: p } }); setToken(r.token); setErr(''); history.replaceState(null, '', ' '); onIn(); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="login">
      <section className="brand">
        <div className="logo" style={{ padding: 0 }}><b>S</b><div>SkillMatch<small>AI-supported team building</small></div></div>
        <h1>Build the right project team in minutes.</h1>
        <p>SkillMatch checks the hard rules, asks an AI to rank the people who are left, and leaves the final decision to the project manager.</p>
        <div className="lsteps">
          <div><b>1</b><span><strong>Rules first</strong>Weekly hour limit, leave, contract and certificates are checked by our own code.</span></div>
          <div><b>2</b><span><strong>AI ranks</strong>Profiles without names go to the AI. Each person gets a score and a reason.</span></div>
          <div><b>3</b><span><strong>The manager decides</strong>Approve or change with a reason. Every decision is saved in the log.</span></div>
        </div>
      </section>
      <section className="panel">
        <form id="login" noValidate onSubmit={submit}>
          <h1 style={{ fontSize: 22 }}>Sign in</h1>
          <p className="muted" style={{ marginTop: 6 }}>Use your SkillMatch account.</p>
          {err ? <div style={{ marginTop: 16 }}><Alert k="bad">{err}</Alert></div> : null}
          <label htmlFor="l-u">Username</label><input id="l-u" autoComplete="username" required value={u} onChange={e => setU(e.target.value)} />
          <label htmlFor="l-p">Password</label><input id="l-p" type="password" autoComplete="current-password" required value={p} onChange={e => setP(e.target.value)} />
          <button type="submit" style={{ width: '100%', marginTop: 18 }} disabled={busy}><Icon n="lock" />Sign in</button>
          <div className="accts">
            <p className="note"><b>Test accounts (test data).</b> Password for all: <code>Test-2026</code>. Click one to fill the form.</p>
            {accts.map(x => <button type="button" key={x.username} className="ghost" onClick={() => { setU(x.username); setP('Test-2026'); }}>{x.name}<span>{ROLE_NAME[x.role]}</span></button>)}
          </div>
        </form>
      </section>
    </div>
  );
}

/* FR-11 notifications: bell with the number of unread messages, and a pop-up for new ones. */
function Bell({ notes, canOpen }: { notes: any[]; canOpen: boolean }) {
  const { act } = React.useContext(AppCtx);
  const [open, setOpen] = useState(false); const box = useRef<HTMLDivElement>(null);
  const unread = notes.filter(n => !n.read).length;
  useEffect(() => {
    if (!open) return;
    const close = (ev: MouseEvent) => { if (box.current && !box.current.contains(ev.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close); return () => document.removeEventListener('mousedown', close);
  }, [open]);
  return <div className="bellbox" ref={box}>
    <button type="button" className="ghost small bell" aria-haspopup="true" aria-expanded={open} aria-label={`Notifications, ${unread} unread`} onClick={() => setOpen(o => !o)}>
      <Icon n="bell" />{unread ? <span className="badge">{unread}</span> : null}</button>
    {open ? <div className="dropdown" role="dialog" aria-label="Notifications">
      <div className="dh"><b>Notifications</b>{unread ? <button type="button" className="ghost small" onClick={() => act(() => api('/messages/read', { body: {} }))}>Mark all as read</button> : <span className="note">All read</span>}</div>
      {notes.length ? notes.slice(0, 6).map(n => <div key={n.id} className={'ni' + (n.read ? '' : ' new')}><div className="note">{fmtT(n.at)}{n.read ? '' : ' · new'}</div>{n.text}</div>) : <p className="empty">No notifications.</p>}
      {canOpen && notes.length ? <a className="dfoot" href="#messages" onClick={() => setOpen(false)}>All messages</a> : null}
    </div> : null}
  </div>;
}
function Popup({ notes, canOpen }: { notes: any[]; canOpen: boolean }) {
  const { act } = React.useContext(AppCtx);
  const [hidden, setHidden] = useState<number[]>([]);
  const show = notes.filter(n => !hidden.includes(n.id));
  if (!show.length) return null;
  const first = show[0];
  return <div className="toast" role="status" aria-live="polite">
    <div className="th"><Icon n="bell" /><b>{show.length === 1 ? 'New notification' : `${show.length} new notifications`}</b>
      <button type="button" className="ghost small x" aria-label="Close" onClick={() => setHidden(h => h.concat(show.map(n => n.id)))}><Icon n="x" /></button></div>
    <p>{first.text}</p>{show.length > 1 ? <p className="note">and {show.length - 1} more</p> : null}
    <div className="row" style={{ gap: 8, marginTop: 10 }}>
      <button type="button" className="small fit" onClick={() => act(() => api('/messages/read', { body: {} }))}>Mark as read</button>
      {canOpen ? <a className="btn ghost small fit" href="#messages">Open messages</a> : null}</div>
  </div>;
}
