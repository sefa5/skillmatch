import React, { useEffect, useState } from 'react';
import { api } from './api';
import { CEFR, LANGS, LV, ROLE_NAME, SKILLS, approvedOf, cefrN, check, fmt, fmtT, gaps, langOf, limit, list, matchScore, uname, ename, overlap, reqText, skillOf, stale, todayISO } from './lib';
import { Alert, Av, Empty, Icon, Ph, resizePhoto, useApp } from './ui';

/* Conflicts: managers (FR-12) and department head (UC-04, BR-07) */
function ConflictCard({ c, mode }: { c: any; mode: 'manager' | 'head' }) {
  const { S, me, act, busy } = useApp();
  const [keep, setKeep] = useState<number | ''>(''); const [note, setNote] = useState('');
  const a = S.projects[c.pid], b = S.projects[c.otherPid]; const e = S.employees[c.eid];
  if (!a || !e) return null;
  const hold = S.assignments[c.otherAid]; const role = a.roles[c.ri];
  const others = approvedOf(S, c.eid).filter(x => x.id !== c.otherAid && x.pid !== c.pid && S.projects[x.pid] && overlap(S.projects[x.pid].start, S.projects[x.pid].end, a.start, a.end)).reduce((s, x) => s + Number(x.hours || 0), 0);
  const free = limit(S) - Number(e.baseHours || 0) - others;
  const total = Number(e.baseHours || 0) + others + Number(hold?.hours || 0) + Number(a.hours);
  const rec = !b ? '' : a.priority === b.priority ? 'Both projects have the same priority. Decide by need.' : `Priority rule: “${(a.priority === 'Customer' ? a : b).name}” is a customer project, so it comes first.`;
  const isReq = mode === 'manager' && a.managerId === me.id, isHold = mode === 'manager' && b?.managerId === me.id;
  const alts = list(S.employees).filter(x => x.id !== c.eid && !check(S, x, a, role).length && !list(S.assignments).some(y => y.pid === c.pid && y.eid === x.id && y.status === 'approved'))
    .map(x => ({ x, ...matchScore(x, role) })).filter(m => m.score > 0).sort((m, n) => n.score - m.score).slice(0, 3);
  const late = c.escalated || new Date(c.deadline) < new Date();
  const stage = c.status !== 'open' ? <span className="pill ok">Solved</span> : late ? <span className="pill bad">With the department head</span> : <span className="pill warn">Managers until {fmt(c.deadline?.slice(0, 10))}</span>;
  const kv = keep === '' ? Math.floor(free / 2) : keep;
  return <div className="card"><div className="hd"><div className="who"><Av n={e.name} e={e} /><div className="t"><h2>{e.name}</h2><small>{e.title} · opened {fmtT(c.at)}</small></div></div>{stage}</div><div className="bd">
    <div className="grid2"><div><div className="note">Wants the person</div><b>{a.name}</b><div className="note">{a.priority} · {uname(S, a.managerId)} · role: {role?.title} · {a.hours} h/week</div></div>
      <div><div className="note">Has the person now</div><b>{b?.name || '–'}</b>{b ? <div className="note">{b.priority} · {uname(S, b.managerId)} · {hold?.hours || ''} h/week</div> : null}</div></div>
    {c.status !== 'open' ? <p style={{ marginTop: 10 }}><b>Result:</b> {c.outcome}</p> : <>
      <p className="note" style={{ marginTop: 12 }}>Together: {e.baseHours || 0} h other work{others ? ` + ${others} h other projects` : ''} + {hold?.hours || 0} h + {a.hours} h = <b>{total} h/week</b> (limit {limit(S)}).</p>
      {mode === 'manager' ? <>
        <h3 style={{ margin: '16px 0 10px' }}>Suggested solutions</h3>
        <div className="opt"><h3><Icon n="users" />Share the hours</h3><p className="note">The person has {Math.max(0, free)} h/week for both projects. The manager of “{b?.name}” keeps fewer hours, and “{a.name}” gets the rest.</p>
          {isHold && free >= 2 ? <div className="row" style={{ marginTop: 10 }}><div><label htmlFor={'keep-' + c.id}>Hours you keep in “{b.name}”</label><input type="number" id={'keep-' + c.id} min={1} max={free - 1} value={kv} onChange={ev => setKeep(Number(ev.target.value))} /></div>
            <button className="fit" disabled={busy} onClick={() => act(() => api(`/conflicts/${c.id}/share`, { body: { keep: Number(kv) } }))}>Share the hours</button></div>
            : isHold ? <p className="note">Not possible: there are not enough free hours.</p> : <p className="note">Only the other manager can offer this.</p>}</div>
        <div className="opt"><h3><Icon n="user" />Another person</h3>{alts.length ? alts.map(m => <div className="row" style={{ alignItems: 'center', marginTop: 8 }} key={m.x.id}>
          <div className="who"><Av n={m.x.name} e={m.x} /><div className="t">{m.x.name}<small>{m.x.title} · skill match {m.score}/100</small></div></div>
          {isReq ? <button className="ghost small fit" disabled={busy} onClick={() => act(() => api(`/conflicts/${c.id}/alternative`, { body: { eid: m.x.id } }))}>Take this person</button> : null}</div>) : <p className="note">Nobody else passes the rules for this role.</p>}</div>
        {isHold ? <div className="opt"><h3><Icon n="out" />Release the person</h3><p className="note">You give {e.name} to “{a.name}” and choose another person for your role.</p>
          <button className="ghost small" style={{ marginTop: 8 }} disabled={busy} onClick={() => act(() => api(`/conflicts/${c.id}/release`, { body: {} }))}>Release {e.name}</button></div> : null}
        <p className="note">If you do not agree by {fmt(c.deadline?.slice(0, 10))} (2 working days), the department head decides by project priority (BR-07).</p>
      </> : <>
        <Alert k="info" style={{ marginTop: 14 }}>{rec} {late ? 'The managers did not agree in 2 working days.' : 'The managers still have time, but you can decide earlier (BR-07).'}</Alert>
        <label htmlFor={'cn-' + c.id}>Note (optional)</label><input id={'cn-' + c.id} value={note} onChange={ev => setNote(ev.target.value)} />
        <div className="row" style={{ marginTop: 12 }}>
          <button className="fit" disabled={busy} onClick={() => act(() => api(`/conflicts/${c.id}/decide`, { body: { win: 'a', note } }))}>Give to “{a.name}”</button>
          <button className="ghost fit" disabled={busy || !b} onClick={() => act(() => api(`/conflicts/${c.id}/decide`, { body: { win: 'b', note } }))}>Keep in “{b?.name}”</button></div>
      </>}
    </>}
  </div></div>;
}
export function Conflicts() {
  const { S, me } = useApp(); const head = me.role === 'head';
  const cs = list(S.conflicts).filter(c => head || S.projects[c.pid]?.managerId === me.id || S.projects[c.otherPid]?.managerId === me.id)
    .sort((a, b) => (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1) || b.at.localeCompare(a.at));
  return <><Ph t="Conflicts" p={head ? 'Two managers want the same person, and together the projects break the weekly limit. Decide by project priority: customer projects come before internal projects (BR-07).' : 'Another manager also wants a person you chose. Agree on a solution within 2 working days, or the department head decides (FR-12).'} />
    {cs.length ? cs.map(c => <ConflictCard key={c.id} c={c} mode={head ? 'head' : 'manager'} />) : <div className="card"><div className="bd"><Empty t="No conflicts." /></div></div>}</>;
}

/* Employee views (UC-05, UC-06, FR-13) */
export function MyWork() {
  const { S, me } = useApp(); const e = S.employees[me.empId]; const [why, setWhy] = useState<Record<number, any>>({});
  if (!e) return null;
  const mine = approvedOf(S, e.id);
  const notChosen = list(S.volunteers).filter(v => S.projects[v.pid]?.status === 'approved' && !mine.some(a => a.pid === v.pid));
  const ns = (S.notes || []).slice(0, 5);
  const whyNot = (pid: number) => { const p = S.projects[pid]; const all = p.roles.map((r: any) => ({ r, ...gaps(S, e, p, r) })).sort((x: any, y: any) => x.g.length - y.g.length); setWhy(o => ({ ...o, [pid]: all[0] })); };
  return <><Ph t="My work" p="Your projects, why you were chosen, and your messages. You see only your own data." />
    {stale(e) ? <Alert k="warn">Your profile was last updated on {fmt(e.updated)}. Please check it (reminder every 6 months, FR-14). <a href="#profile">Update my profile</a></Alert> : null}
    <div className="card"><div className="hd"><div><h2>My assignments</h2><p>Planned hours: {e.baseHours || 0} h/week other work{mine.length ? ' + ' + mine.reduce((s, a) => s + Number(a.hours), 0) + ' h/week projects' : ''}.</p></div></div><div className="bd">
      {mine.length ? mine.map(a => { const p = S.projects[a.pid]; const pk = S.suggestions[a.pid]?.roles?.find((x: any) => x.ri === a.ri)?.picks?.find((k: any) => k.eid === e.id);
        return <div key={a.id} style={{ padding: '12px 0', borderBottom: '1px solid var(--line)' }}><div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}><b className="fit">{p?.name}</b><span className="pill ok fit">Assigned</span></div>
          <div className="note">{p?.roles?.[a.ri]?.title || ''} · {a.hours} h/week · {fmt(p?.start)} – {fmt(p?.end)}</div><div style={{ marginTop: 6 }}><b>Why you:</b> {pk?.reason || 'Chosen by the manager.'}</div></div>; }) : <Empty t="No assignments yet." />}
    </div></div>
    {notChosen.length ? <div className="card"><div className="hd"><div><h2>Projects I volunteered for</h2><p>You were not chosen for these projects.</p></div></div><div className="bd">
      {notChosen.map(v => { const w = why[v.pid]; return <div key={v.pid} style={{ padding: '8px 0' }}><div className="row" style={{ alignItems: 'center' }}><b>{S.projects[v.pid].name}</b><button className="ghost small fit" onClick={() => whyNot(v.pid)}>Why was I not chosen?</button></div>
        {w ? <Alert k="info" style={{ marginTop: 10 }}><b>Closest role: {w.r.title}</b>{w.g.length ? <ul style={{ margin: '6px 0' }}>{w.g.map((x: string) => <li key={x}>{x}</li>)}</ul> : <p>You met the needs, but other people matched better or had fewer hours.</p>}
          {w.tips.length ? <><b>Tip</b><ul style={{ margin: '6px 0' }}>{w.tips.map((x: string) => <li key={x}>{x}</li>)}</ul></> : null}<p className="note">You see only your own points (FR-13). Other people's scores are private.</p></Alert> : null}</div>; })}
    </div></div> : null}
    <div className="card"><div className="hd"><h2>Latest messages</h2><a href="#messages" className="note">All messages</a></div><div className="bd">
      {ns.length ? ns.map((n: any) => <div key={n.id} style={{ padding: '8px 0', borderBottom: '1px solid var(--line)' }}><div className="note">{fmtT(n.at)} {n.read ? null : <span className="pill info">New</span>}</div>{n.text}</div>) : <Empty t="No messages." />}</div></div>
  </>;
}
export function OpenProjects() {
  const { S, me, act, busy } = useApp(); const eid = me.empId;
  const ps = list(S.projects).filter(p => p.status !== 'approved' && p.end >= todayISO());
  return <><Ph t="Open projects" p="Volunteer for a project you like. Volunteers get a small bonus in the AI ranking. If you are not chosen, you can see what was missing." />
    <div className="card"><div className="bd">{ps.length ? ps.map(p => { const v = S.volunteers[p.id + '_' + eid]; return <div key={p.id} style={{ padding: '14px 0', borderBottom: '1px solid var(--line)' }}>
      <div className="row" style={{ alignItems: 'center', justifyContent: 'space-between' }}><div><b>{p.name}</b> {v ? <span className="pill info">You volunteered</span> : null}<div className="note">{fmt(p.start)} – {fmt(p.end)} · {p.hours} h/week · {p.roles.map((r: any) => r.title).join(', ')}</div></div>
        <button className={(v ? 'ghost ' : '') + 'small fit'} disabled={busy} onClick={() => act(() => api(`/projects/${p.id}/volunteer`, { body: {} }))}>{v ? 'Withdraw' : 'Volunteer'}</button></div>
      <div style={{ marginTop: 6 }}>{p.roles.flatMap(reqText).map((t: string, i: number) => <span className="chip" key={i}>{t}</span>)}</div></div>; }) : <Empty t="No open projects right now." />}</div></div></>;
}
/* Optional profile photo: the employee changes the own photo, Human Resources any photo. Never sent to the AI. */
export function PhotoEdit({ e }: { e: any }) {
  const { act, busy } = useApp(); const [err, setErr] = useState(''); const inp = React.useRef<HTMLInputElement>(null);
  const pick = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const f = ev.target.files?.[0]; ev.target.value = ''; if (!f) return;
    try { setErr(''); const data = await resizePhoto(f); act(() => api(`/employees/${e.id}/photo`, { method: 'PUT', body: { data } }), { inline: setErr }); }
    catch (x: any) { setErr(x.message); }
  };
  return <div className="photoedit"><Av n={e.name} e={e} size={72} /><div>
    <div className="row" style={{ gap: 8 }}><button type="button" className="ghost small fit" disabled={busy} onClick={() => inp.current?.click()}><Icon n="camera" />{e.photo ? 'Change photo' : 'Add photo'}</button>
      {e.photo ? <button type="button" className="ghost small fit" disabled={busy} onClick={() => act(() => api(`/employees/${e.id}/photo`, { method: 'DELETE' }))}>Remove photo</button> : null}</div>
    <p className="note" style={{ marginTop: 6 }}>Optional. JPEG, PNG or WebP; it is cut to a square of 256 px. The photo is never sent to the AI.</p>
    {err ? <Alert k="bad" style={{ marginTop: 8, marginBottom: 0 }}>{err}</Alert> : null}
    <input ref={inp} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={pick} aria-label="Choose a photo" /></div></div>;
}
export function Profile() {
  const { S, me, act, busy } = useApp(); const e = S.employees[me.empId];
  const [d, setD] = useState<any>(() => e ? JSON.parse(JSON.stringify({ skills: e.skills || [], langs: e.langs || [], certs: (e.certs || []).join(', '), goals: e.goals || '' })) : null);
  if (!e || !d) return null;
  const upd = (f: (x: any) => void) => setD((o: any) => { const x = JSON.parse(JSON.stringify(o)); f(x); return x; });
  const save = (ev: React.FormEvent) => { ev.preventDefault(); act(() => api('/me/profile', { method: 'PUT', body: { skills: d.skills, langs: d.langs, certs: d.certs.split(',').map((x: string) => x.trim()).filter(Boolean), goals: d.goals } })); };
  return <><Ph t="My profile" p={`Keep your skills up to date. New or changed skills are “not confirmed” until your manager confirms them. Last update: ${fmt(e.updated)}.`} />
    {stale(e) ? <Alert k="warn">Your last update was more than 6 months ago. Please check your profile.</Alert> : null}
    <div className="card"><div className="hd"><h2>Profile photo</h2></div><div className="bd"><PhotoEdit e={e} /></div></div>
    <form id="prof" noValidate onSubmit={save}>
      <div className="card"><div className="hd"><h2>Skills</h2></div><div className="bd">
        {d.skills.map((s: any, j: number) => <div className="row" style={{ marginBottom: 8, alignItems: 'center' }} key={j}>
          <select aria-label="Skill" value={s.n} onChange={ev => upd(x => { x.skills[j].n = ev.target.value; x.skills[j].c = false; })}>{SKILLS.map(x => <option key={x}>{x}</option>)}</select>
          <select aria-label="Level" value={s.l} onChange={ev => upd(x => { x.skills[j].l = Number(ev.target.value); x.skills[j].c = false; })}>{[1, 2, 3].map(l => <option key={l} value={l}>{LV[l]}</option>)}</select>
          <span className={'fit pill ' + (s.c ? 'ok' : 'warn')} style={{ minWidth: 110, justifyContent: 'center' }}>{s.c ? 'Confirmed' : 'Not confirmed'}</span>
          <button type="button" className="ghost small fit" onClick={() => upd(x => { x.skills.splice(j, 1); })}>Remove</button></div>)}
        <button type="button" className="ghost small" onClick={() => upd(x => { x.skills.push({ n: SKILLS.find(y => !x.skills.some((z: any) => z.n === y)) || SKILLS[0], l: 1, c: false }); })}><Icon n="plus" />Add skill</button></div></div>
      <div className="card"><div className="hd"><h2>Languages</h2></div><div className="bd">
        {d.langs.map((s: any, j: number) => <div className="row" style={{ marginBottom: 8 }} key={j}>
          <select aria-label="Language" value={s.n} onChange={ev => upd(x => { x.langs[j].n = ev.target.value; })}>{LANGS.concat(['Turkish']).map(x => <option key={x}>{x}</option>)}</select>
          <select aria-label="CEFR level" value={s.l} onChange={ev => upd(x => { x.langs[j].l = ev.target.value; })}>{CEFR.map(x => <option key={x}>{x}</option>)}</select>
          <button type="button" className="ghost small fit" onClick={() => upd(x => { x.langs.splice(j, 1); })}>Remove</button></div>)}
        <button type="button" className="ghost small" onClick={() => upd(x => { x.langs.push({ n: 'English', l: 'B1' }); })}><Icon n="plus" />Add language</button></div></div>
      <div className="card"><div className="hd"><h2>Certificates and goals</h2></div><div className="bd">
        <label htmlFor="p-certs" style={{ marginTop: 0 }}>Certificates (separate with commas)</label><input id="p-certs" value={d.certs} onChange={ev => upd(x => { x.certs = ev.target.value; })} />
        <label htmlFor="p-goals">Career goals</label><input id="p-goals" value={d.goals} onChange={ev => upd(x => { x.goals = ev.target.value; })} /></div></div>
      <button type="submit" disabled={busy}>Save profile</button></form></>;
}
export function Messages() {
  const { S, act, busy } = useApp(); const ns = S.notes || []; const unread = ns.filter((n: any) => !n.read).length;
  return <><Ph t="Messages" p="Notifications about assignments, conflicts, and reminders (FR-11). New ones also appear at the bell at the top." act={unread ? <button className="ghost" disabled={busy} onClick={() => act(() => api('/messages/read', { body: {} }))}><Icon n="check" />Mark all as read</button> : null} /><div className="card"><div className="bd">
    {ns.length ? ns.map((n: any) => <div key={n.id} style={{ padding: '10px 0', borderBottom: '1px solid var(--line)' }}><div className="note">{fmtT(n.at)} {n.read ? null : <span className="pill info">New</span>}</div>{n.read ? n.text : <b>{n.text}</b>}</div>) : <Empty t="No messages." />}</div></div></>;
}

/* UC-11 Confirm employee skills (FR-14) */
export function ConfirmSkills() {
  const { S, act, busy } = useApp();
  const rows = list(S.employees).flatMap(e => (e.skills || []).filter((s: any) => !s.c).map((s: any) => ({ e, s })));
  return <><Ph t="Confirm skills" p="Employees added or changed these skills. Confirm the ones you know are correct (FR-14). Skills that are not confirmed count a little less in the AI ranking." />
    <div className="card">{rows.length ? <div className="scroll"><table className="stack"><thead><tr><th>Employee</th><th>Skill</th><th>Level</th><th></th></tr></thead><tbody>
      {rows.map(x => <tr key={x.e.id + x.s.n}><td><div className="who"><Av n={x.e.name} e={x.e} /><div className="t">{x.e.name}<small>{x.e.title}</small></div></div></td><td>{x.s.n}</td><td>{LV[x.s.l]}</td>
        <td style={{ textAlign: 'right' }}><button className="small" disabled={busy} onClick={() => act(() => api('/skills/confirm', { body: { eid: x.e.id, skill: x.s.n } }))}><Icon n="check" />Confirm</button></td></tr>)}
    </tbody></table></div> : <div className="bd"><Empty t="Nothing to confirm." /></div>}</div></>;
}

/* UC-08 Skill gap report (FR-16) */
export function SkillGap() {
  const { S } = useApp(); const E = list(S.employees);
  const need: Record<string, { k: string; n: number; have: number }> = {};
  const add = (k: string, have: number) => { need[k] = need[k] || { k, n: 0, have }; need[k].n++; };
  for (const p of list(S.projects)) for (const r of p.roles || []) {
    for (const s of r.skills || []) add(`${s.n} · ${LV[s.l]} or higher`, E.filter(e => (skillOf(e, s.n)?.l || 0) >= s.l).length);
    if (r.lang?.n) add(`${r.lang.n} ${r.lang.l} or higher`, E.filter(e => cefrN(langOf(e, r.lang.n)?.l) >= cefrN(r.lang.l)).length);
    if (r.cert) add(`Certificate: ${r.cert}`, E.filter(e => (e.certs || []).some((c: string) => c.toLowerCase() === r.cert.toLowerCase())).length);
  }
  const rows = Object.values(need).sort((a, b) => a.have - b.have || b.n - a.n);
  return <><Ph t="Skill gap report" p="Skills that projects need, how often they were needed, and how many employees have them. Plan training or hiring where the number is low." />
    <div className="kpis"><div className="kpi"><span>Skills needed</span><b>{rows.length}</b></div><div className="kpi"><span>Missing in the company</span><b style={{ color: 'var(--bad)' }}>{rows.filter(x => x.have === 0).length}</b></div>
      <div className="kpi"><span>Only one person</span><b>{rows.filter(x => x.have === 1).length}</b></div><div className="kpi"><span>Employees</span><b>{E.length}</b></div></div>
    <div className="card"><div className="scroll"><table className="stack"><thead><tr><th>Skill, language, or certificate</th><th style={{ textAlign: 'right' }}>Times needed</th><th style={{ textAlign: 'right' }}>Employees who have it</th><th>Status</th></tr></thead><tbody>
      {rows.map(x => <tr key={x.k}><td>{x.k}</td><td className="num" style={{ textAlign: 'right' }}>{x.n}</td><td className="num" style={{ textAlign: 'right' }}>{x.have}</td>
        <td>{x.have === 0 ? <span className="pill bad">Missing</span> : x.have === 1 ? <span className="pill warn">Only one person</span> : <span className="pill ok">Enough</span>}</td></tr>)}
    </tbody></table></div></div></>;
}

/* FR-10 Decision log, read from the tables (NFR-08: cannot be edited) */
export function Log() {
  const { S } = useApp(); const ls = S.log || [];
  return <><Ph t="Decision log" p={`Every suggestion and decision with date, user, and reason (FR-10). The log is read from the Project, AIRequest and Assignment tables and cannot be edited (NFR-08). ${ls.length} records.`} />
    <div className="card">{ls.length ? <div className="scroll"><table className="stack"><thead><tr><th>Date</th><th>User</th><th>Action</th><th>Project</th><th>Person</th><th>Reason</th></tr></thead><tbody>
      {ls.map((l: any, i: number) => <tr key={i}><td className="num" style={{ whiteSpace: 'nowrap' }}>{fmtT(l.at)}</td><td>{l.by}<div className="note">{ROLE_NAME[l.role] || 'System'}</div></td><td><b>{l.action}</b></td>
        <td>{S.projects[l.pid]?.name || ''}</td><td>{l.eid ? ename(S, l.eid) : ''}</td><td>{l.reason || ''}</td></tr>)}
    </tbody></table></div> : <div className="bd"><Empty t="No records yet." /></div>}</div></>;
}

/* UC-07 Human Resources (FR-03, BR-03) */
export function People() {
  const { S, act, busy, setFlash } = useApp();
  const [q, setQ] = useState(''); const [selId, setSelId] = useState<number | null>(null); const [f, setF] = useState<any>(null);
  const es = list(S.employees).filter(e => !q || e.name.toLowerCase().includes(q.toLowerCase()) || e.title.toLowerCase().includes(q.toLowerCase())).sort((a, b) => a.name.localeCompare(b.name));
  const sel = selId ? S.employees[selId] : null;
  const open = (id: number) => { const e = S.employees[id]; setSelId(id); setF({ baseHours: e.baseHours || 0, contractEnd: e.contractEnd || '', renewal: !!e.renewal, lf: '', lt: '' }); setFlash(null); window.scrollTo(0, 0); };
  const save = (ev: React.FormEvent) => {
    ev.preventDefault();
    act(() => api('/employees/' + selId, { method: 'PUT', body: { baseHours: Number(f.baseHours), contractEnd: f.contractEnd || null, renewal: f.renewal, leaveFrom: f.lf || null, leaveTo: f.lt || null } }), { after: () => setF((o: any) => ({ ...o, lf: '', lt: '' })) });
  };
  return <><Ph t="Employees" p="Keep leave dates, contract end dates, and planned weekly hours correct. The rules use this data (FR-03)." />
    {sel && f ? <form className="card" id="hrform" noValidate onSubmit={save}><div className="hd"><div className="who"><Av n={sel.name} e={sel} /><div className="t"><h2>{sel.name}</h2><small>{sel.title} · {sel.seniority}</small></div></div>
      <button type="button" className="ghost small" onClick={() => setSelId(null)}>Close</button></div><div className="bd">
      <label style={{ marginTop: 0 }}>Profile photo</label><PhotoEdit e={sel} />
      <div className="row"><div><label htmlFor="hb">Planned hours from other work (h/week)</label><input type="number" id="hb" min={0} max={45} value={f.baseHours} onChange={ev => setF({ ...f, baseHours: ev.target.value })} /></div>
        <div><label htmlFor="hc">Contract end date</label><input type="date" id="hc" value={f.contractEnd} onChange={ev => setF({ ...f, contractEnd: ev.target.value })} /></div>
        <div><label htmlFor="hr" style={{ marginBottom: 12 }}>Contract</label><label style={{ display: 'flex', gap: 8, alignItems: 'center', fontWeight: 500, margin: 0 }}><input type="checkbox" id="hr" checked={f.renewal} onChange={ev => setF({ ...f, renewal: ev.target.checked })} />Contract is being renewed (BR-03)</label></div></div>
      <label>Leave</label>{(sel.leave || []).length ? <div className="scroll"><table><tbody>{sel.leave.map((l: any) => <tr key={l.id}><td className="num">{fmt(l.from)} – {fmt(l.to)}</td>
        <td style={{ textAlign: 'right' }}><button type="button" className="ghost small" disabled={busy} onClick={() => act(() => api('/employees/' + selId, { method: 'PUT', body: { baseHours: Number(sel.baseHours), contractEnd: sel.contractEnd || null, renewal: !!sel.renewal, removeLeave: l.id } }))}>Remove</button></td></tr>)}</tbody></table></div> : <p className="note">No leave recorded.</p>}
      <div className="row" style={{ marginTop: 4 }}><div><label htmlFor="lf">New leave from</label><input type="date" id="lf" value={f.lf} onChange={ev => setF({ ...f, lf: ev.target.value })} /></div>
        <div><label htmlFor="lt">New leave to</label><input type="date" id="lt" value={f.lt} onChange={ev => setF({ ...f, lt: ev.target.value })} /></div></div>
      <div style={{ marginTop: 16 }}><button type="submit" disabled={busy}>Save</button></div></div></form> : null}
    <div className="card"><div className="hd"><h2>All employees</h2><input type="search" placeholder="Search by name or job" value={q} onChange={ev => setQ(ev.target.value)} style={{ maxWidth: 280 }} aria-label="Search employees" /></div>
      <div className="scroll"><table className="stack"><thead><tr><th>Employee</th><th style={{ textAlign: 'right' }}>Other work</th><th>Contract end</th><th>Leave</th><th></th></tr></thead><tbody>
        {es.map(e => <tr key={e.id}><td><div className="who"><Av n={e.name} e={e} /><div className="t">{e.name}<small>{e.title} · {e.seniority}</small></div></div></td><td className="num" style={{ textAlign: 'right' }}>{e.baseHours || 0} h</td>
          <td className="num">{fmt(e.contractEnd)}{e.renewal ? <> <span className="pill info">Renewal</span></> : null}</td>
          <td>{(e.leave || []).length ? e.leave.map((l: any) => <div className="note num" key={l.id}>{fmt(l.from)} – {fmt(l.to)}</div>) : <span className="note">–</span>}</td>
          <td style={{ textAlign: 'right' }}><button className="ghost small" onClick={() => open(e.id)}>Edit</button></td></tr>)}
      </tbody></table></div></div></>;
}

/* UC-09 Admin */
export function Settings() {
  const { S, act, busy } = useApp(); const [v, setV] = useState(limit(S));
  return <><Ph t="Settings" p="The weekly hour limit is used in every rule check. It can never be above 45 hours (Labour Law No. 4857, Art. 63; BR-01)." />
    <form className="card" noValidate onSubmit={ev => { ev.preventDefault(); act(() => api('/settings', { method: 'PUT', body: { weeklyLimit: Number(v) } })); }}><div className="bd">
      <label htmlFor="s-lim" style={{ marginTop: 0 }}>Weekly hour limit</label><div className="row"><input type="number" id="s-lim" min={1} max={45} value={v} onChange={ev => setV(Number(ev.target.value))} style={{ maxWidth: 160 }} /><span className="muted fit">hours per week</span></div>
      <div style={{ marginTop: 14 }}><button type="submit" disabled={busy}>Save</button></div></div></form></>;
}
export function Users() {
  const { S, me, act } = useApp();
  return <><Ph t="Users and roles" p="Each user signs in with their own account and sees only the pages and data of their role (NFR-04)." />
    <div className="card"><div className="scroll"><table className="stack"><thead><tr><th>User</th><th>Username</th><th>Role</th></tr></thead><tbody>
      {list(S.users).sort((a, b) => a.id - b.id).map(u => <tr key={u.id}><td><div className="who"><Av n={u.name} e={u.empId ? S.employees[u.empId] : null} /><div className="t">{u.name}{u.empId ? <small>Linked to an employee profile</small> : null}</div></div></td><td><code>{u.username}</code></td>
        <td>{u.empId || u.id === me.id ? ROLE_NAME[u.role] : <select aria-label={'Role of ' + u.name} value={u.role} onChange={ev => act(() => api(`/users/${u.id}/role`, { method: 'PUT', body: { role: ev.target.value } }))}>
          {['manager', 'hr', 'head', 'admin'].map(r => <option key={r} value={r}>{ROLE_NAME[r]}</option>)}</select>}</td></tr>)}
    </tbody></table></div></div></>;
}
export function Requests() {
  const { S } = useApp(); const rs = S.requests || []; const names = list(S.employees).map(e => e.name);
  return <><Ph t="AI request log" p="Every request sent to the AI service. The system checks each one for employee names (NFR-03)." />
    <div className="card">{rs.length ? rs.map((r: any) => { const found = names.filter(n => r.text.includes(n)); return <div className="bd" style={{ borderBottom: '1px solid var(--line)' }} key={r.id}>
      <div className="row" style={{ alignItems: 'center', justifyContent: 'space-between' }}><div><b>{S.projects[r.pid]?.name || 'Project'}</b><div className="note">{fmtT(r.at)} · {r.by} · {r.people} anonymous profiles</div></div>
        <span className={'fit pill ' + (found.length ? 'bad' : 'ok')}>{found.length ? 'Names found: ' + found.join(', ') : 'No names or protected data'}</span></div>
      <details><summary>Show the request</summary><pre>{r.text}</pre></details></div>; }) : <div className="bd"><Empty t="No requests yet." /></div>}</div></>;
}

/* Database page: the real PostgreSQL tables (Section 8) */
export function Database() {
  const [D, setD] = useState<any>(null); const [err, setErr] = useState(''); const [tab, setTab] = useState('Employee'); const [hi, setHi] = useState<any>(null);
  useEffect(() => { api('/database').then(setD).catch(e => setErr(e.message)); }, []);
  useEffect(() => { if (hi != null) document.getElementById('dbhi')?.scrollIntoView({ block: 'center' }); }, [hi, tab]);
  if (err) return <Alert k="bad">{err}</Alert>;
  if (!D) return <p className="muted">Loading the tables…</p>;
  const all = [...D.core, ...D.support]; const t = D.tables[tab]; const keys = D.keys[tab] || {};
  const total = D.core.reduce((s: number, x: string) => s + D.tables[x].rows.length, 0);
  const pkCol = t.columns.find((c: string) => (keys[c] || []).includes('PK'));
  const label = (c: string) => D.names?.[c] || c;
  return <><Ph t="Database" p={`SkillMatch keeps its data in PostgreSQL (${String(D.version).split(' ')[0]}). The 10 core tables follow the logical ER diagram (third normal form); 5 small support tables hold volunteers, messages, AI requests, settings and profile photos. This page reads the tables live. Click a foreign key to open the row it points to.`} />
    <div className="kpis"><div className="kpi"><span>Core tables</span><b>10</b><small>+ 5 support tables</small></div><div className="kpi"><span>Relationships</span><b>13</b></div><div className="kpi"><span>Rows in core tables</span><b>{total}</b></div>
      <div className="kpi"><span>Broken foreign keys</span><b style={{ color: `var(${D.broken ? '--bad' : '--ok'})` }}>{D.broken}</b></div></div>
    <div className="card"><div className="bd"><div className="dbtabs" role="tablist" aria-label="Tables">
      {all.map((x: string, i: number) => <React.Fragment key={x}>{i === D.core.length ? <span className="note" style={{ alignSelf: 'center', margin: '0 4px' }}>Support:</span> : null}
        <button type="button" role="tab" aria-selected={x === tab} className={x === tab ? 'on' : ''} onClick={() => { setTab(x); setHi(null); }}>{x} <span className="count">{D.tables[x].rows.length}</span></button></React.Fragment>)}
    </div></div></div>
    <div className="card"><div className="hd"><div><h2>{tab}</h2><p className="note" style={{ margin: '2px 0 0' }}>{t.rows.length} rows</p></div>
      <div className="dbkeys">{t.columns.filter((c: string) => keys[c]).map((c: string) => <span key={c} className={'pill ' + (keys[c].length > 1 ? 'ok' : keys[c][0] === 'PK' ? 'info' : 'warn')}>{keys[c].join(', ')}: {label(c)}{keys[c + '__ref'] ? ' → ' + keys[c + '__ref'] : ''}</span>)}</div></div>
      <div className="scroll" style={{ maxHeight: 560 }}><table className="dbt"><thead><tr>{t.columns.map((c: string) => <th key={c}>{label(c)}{keys[c] ? <small>{keys[c].join(', ')}</small> : null}</th>)}</tr></thead><tbody>
        {t.rows.length ? t.rows.map((r: any[], i: number) => { const isHi = hi != null && pkCol && r[t.columns.indexOf(pkCol)] === hi; return <tr key={i} className={isHi ? 'hi' : ''} id={isHi ? 'dbhi' : undefined}>
          {r.map((v, j) => { const c = t.columns[j]; const ref = keys[c + '__ref']; return <td key={j}>{v === null ? <span className="note">NULL</span> : ref ? <button type="button" className="dbfk" title={`Open row ${v} in ${ref}`} onClick={() => { setTab(ref); setHi(v); }}>{String(v)} →</button> : typeof v === 'boolean' ? String(v) : String(v).length > 160 ? String(v).slice(0, 160) + '…' : String(v)}</td>; })}</tr>; })
          : <tr><td colSpan={t.columns.length} className="empty">No rows yet.</td></tr>}
      </tbody></table></div>
      {tab === 'User' ? <div className="bd"><p className="note" style={{ margin: 0 }}>PasswordHash keeps a bcrypt hash, never the password. It is hidden on this page.</p></div> : null}</div>
    <div className="grid2"><div className="card"><div className="hd"><h2>Rules inside the database</h2></div><div className="bd"><ul className="dbrules">
      <li><b>Weekly hours</b> must be between 0 and 45 (Labour Law 4857, Art. 63): Employee, Project, Assignment.</li>
      <li><b>End date</b> can never be before the start date: Leave, Project.</li>
      <li><b>Role, seniority, priority and status</b> accept only the values on the list.</li>
      <li><b>AI score</b> must be between 0 and 100: Suggestion.</li>
      <li><b>{D.checks.length} CHECK rules</b> are active in PostgreSQL. See the SQL below.</li>
      <li><b>Foreign keys</b> must point to a row that exists. Now: {D.broken ? <span className="pill bad">{D.broken} broken</span> : <span className="pill ok">0 broken</span>}</li></ul></div></div>
      <div className="card"><div className="hd"><h2>Keys and relationships</h2></div><div className="bd"><ul className="dbrules">
        <li><b>Primary key (PK):</b> one unique number for each row, for example EmployeeID.</li>
        <li><b>Foreign key (FK):</b> a column that points to a row in another table, for example Assignment.EmployeeID → Employee.</li>
        <li><b>One-to-many:</b> one project has many roles (Project → ProjectRole).</li>
        <li><b>Many-to-many:</b> an employee has many skills and a skill belongs to many employees, so the EmployeeSkill table sits between them.</li></ul></div></div></div>
    <details className="card"><summary className="bd" style={{ cursor: 'pointer', fontWeight: 600 }}>Show the SQL that creates the tables</summary><pre className="dbsql">{D.schema.trim()}</pre></details></>;
}
