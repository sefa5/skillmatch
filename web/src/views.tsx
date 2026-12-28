import React, { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { CEFR, LANGS, LV, SKILLS, check, fmt, fmtT, hoursWith, list, median, uname, ename, reqText } from './lib';
import { Alert, Av, Empty, Icon, Ph, Tag, useApp } from './ui';

/* Dashboard (manager) with OBJ-01 and OBJ-04 measures */
export function Dashboard() {
  const { S, me } = useApp();
  const mine = list(S.projects).filter(p => p.managerId === me.id);
  const open = list(S.conflicts).filter(x => x.status === 'open' && (S.projects[x.pid]?.managerId === me.id || S.projects[x.otherPid]?.managerId === me.id));
  const L = S.log || [];
  const ap = L.filter((l: any) => l.action === 'Approved suggestion').length, ch = L.filter((l: any) => l.action === 'Changed suggestion').length;
  const rate = ap + ch ? Math.round(100 * ap / (ap + ch)) : null;
  const times = list(S.projects).map(p => { const t = L.find((l: any) => l.pid === p.id && l.action === 'Team approved'); return t && p.created ? (+new Date(t.at) - +new Date(p.created)) / 6e4 : null; }).filter(x => x != null && x >= 0) as number[];
  const md = median(times);
  return <>
    <Ph t={`Hello, ${me.name.split(' ')[0]}`} p="Create a project, get AI suggestions, and approve your team. The rules are checked before and after the AI. You make the final decision." act={<a className="btn" href="#new-project"><Icon n="plus" />New project</a>} />
    <div className="kpis">
      <div className="kpi"><span>My projects</span><b>{mine.length}</b><small>{mine.filter(p => p.status !== 'approved').length} still open</small></div>
      <div className="kpi"><span>Open conflicts</span><b>{open.length}</b><small>On my projects</small></div>
      <div className="kpi"><span>Approved without change</span><b>{rate == null ? '–' : rate + '%'}</b><small>OBJ-04 · target ≥ 70%</small></div>
      <div className="kpi"><span>Median time to build a team</span><b>{md == null ? '–' : Math.round(md) + ' min'}</b><small>OBJ-01 · target &lt; 30 min</small></div>
    </div>
    <div className="card"><div className="hd"><div><h2>My projects</h2><p>Projects you manage.</p></div></div><div className="bd flush"><ProjTable ps={mine} /></div></div>
  </>;
}

function ProjTable({ ps, showMgr }: { ps: any[]; showMgr?: boolean }) {
  const { S } = useApp();
  if (!ps.length) return <div className="bd"><Empty t="No projects yet." /></div>;
  return <div className="scroll"><table className="stack"><thead><tr><th>Project</th><th>Partner</th><th>Dates</th><th>Priority</th>{showMgr ? <th>Manager</th> : null}<th>Status</th></tr></thead><tbody>
    {[...ps].sort((a, b) => (b.created || '').localeCompare(a.created || '')).map(p => <tr key={p.id}>
      <td><a href={'#project-' + p.id}><b>{p.name}</b></a><div className="note">{p.roles.length} {p.roles.length === 1 ? 'person' : 'people'} · {p.hours} h/week</div></td>
      <td>{p.partner || '–'}</td><td className="num">{fmt(p.start)} – {fmt(p.end)}</td><td>{p.priority}</td>{showMgr ? <td>{uname(S, p.managerId)}</td> : null}<td><Tag s={p.status} /></td></tr>)}
  </tbody></table></div>;
}
export const Projects = () => { const { S, me } = useApp(); return <><Ph t="My projects" p="Saved projects appear here (UC-01, AC-03). Open a project to get suggestions or approve the team." act={<a className="btn" href="#new-project"><Icon n="plus" />New project</a>} /><div className="card"><ProjTable ps={list(S.projects).filter(p => p.managerId === me.id)} /></div></>; };
export const AllProjects = () => { const { S } = useApp(); return <><Ph t="All projects" p="Every project in the department and its status." /><div className="card"><ProjTable ps={list(S.projects)} showMgr /></div></>; };

/* UC-01 Create or change a project (FR-01) */
const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const newRole = () => ({ title: '', skills: [{ n: 'Python', l: 2 }], lang: { n: '', l: 'B2' }, cert: '' });
function newDraft() {
  const t = new Date(); const s = new Date(t.getFullYear(), t.getMonth() + 1, 1); const e = new Date(s.getFullYear(), s.getMonth() + 3, 0);
  return { name: '', partner: '', start: iso(s), end: iso(e), hours: 20, priority: 'Customer', mode: 'Hybrid', description: '', roles: [newRole()] };
}
export const NewProject = () => <><Ph t="New project" p="Fill in what the project needs. The system checks the form before it saves the project (UC-01)." /><ProjectForm init={newDraft()} /></>;
export function EditProject({ r }: { r: string }) {
  const { S, me } = useApp(); const pid = Number(r.slice(5)); const p = S.projects[pid];
  if (!p || p.managerId !== me.id) return <Ph t="Project not found" />;
  const init = { ...JSON.parse(JSON.stringify(p)), roles: p.roles.map((x: any) => ({ ...JSON.parse(JSON.stringify(x)), lang: x.lang || { n: '', l: 'B2' } })) };
  return <><Ph t="Change project needs" p={`Change the dates, hours, or skill levels of “${p.name}”. Old suggestions are removed and you get new ones.`} /><ProjectForm init={init} editId={pid} /></>;
}

function ProjectForm({ init, editId }: { init: any; editId?: number }) {
  const { act, go, busy, setFlash } = useApp();
  const [d, setD] = useState<any>(init); const [errors, setErrors] = useState<string[]>([]); const [bad, setBad] = useState<string[]>([]);
  const upd = (f: (x: any) => void) => setD((o: any) => { const x = JSON.parse(JSON.stringify(o)); f(x); return x; });
  const inv = (k: string) => bad.includes(k) ? { className: 'invalid', 'aria-invalid': true as const } : {};
  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    const e: string[] = [], b: string[] = [];
    if (!d.name.trim()) { e.push('Enter a project name.'); b.push('name'); }
    if (!d.start || !d.end) { e.push('Enter both dates.'); b.push('dates'); } else if (d.end < d.start) { e.push('The end date is before the start date.'); b.push('dates'); }
    if (!(d.hours >= 1 && d.hours <= 45)) { e.push('Weekly hours must be between 1 and 45.'); b.push('hours'); }
    d.roles.forEach((ro: any, i: number) => { if (!ro.title.trim()) { e.push(`Enter a title for role ${i + 1}.`); b.push('t' + i); } if (!ro.skills.length) e.push(`Add at least one skill to role ${i + 1}.`); });
    setErrors(e); setBad(b);
    if (e.length) { window.scrollTo(0, 0); return; }
    const body = { name: d.name, partner: d.partner || '', start: d.start, end: d.end, hours: Number(d.hours), priority: d.priority, mode: d.mode, description: d.description || '',
      roles: d.roles.map((ro: any) => ({ title: ro.title, skills: ro.skills.map((s: any) => ({ n: s.n, l: Number(s.l) })), lang: ro.lang?.n ? { n: ro.lang.n, l: ro.lang.l || 'B2' } : null, cert: ro.cert || '' })) };
    await act(() => api(editId ? '/projects/' + editId : '/projects', { method: editId ? 'PUT' : 'POST', body }), { after: res => go('project-' + res.id) });
  };
  const opt = (arr: string[]) => arr.map(x => <option key={x}>{x}</option>);
  return <form id="pform" noValidate onSubmit={submit}>
    {errors.length ? <Alert k="bad"><b>The project is not saved.</b> Please fix: {errors.join(' ')}</Alert> : null}
    <div className="card"><div className="hd"><div><h2>Project details</h2><p>Fields marked * are required.</p></div></div><div className="bd">
      <div className="row"><div><label htmlFor="f-name">Project name *</label><input id="f-name" value={d.name} onChange={e => upd(x => { x.name = e.target.value; })} {...inv('name')} /></div>
        <div><label htmlFor="f-partner">Partner company</label><input id="f-partner" value={d.partner} onChange={e => upd(x => { x.partner = e.target.value; })} /></div></div>
      <div className="row"><div><label htmlFor="f-start">Start date *</label><input type="date" id="f-start" value={d.start} onChange={e => upd(x => { x.start = e.target.value; })} {...inv('dates')} /></div>
        <div><label htmlFor="f-end">End date *</label><input type="date" id="f-end" value={d.end} onChange={e => upd(x => { x.end = e.target.value; })} {...inv('dates')} /></div>
        <div><label htmlFor="f-hours">Weekly hours per person *</label><input type="number" min={1} max={45} id="f-hours" value={d.hours} onChange={e => upd(x => { x.hours = Number(e.target.value); })} {...inv('hours')} /></div></div>
      <div className="row"><div><label htmlFor="f-pri">Priority *</label><select id="f-pri" value={d.priority} onChange={e => upd(x => { x.priority = e.target.value; })}>{opt(['Customer', 'Internal'])}</select></div>
        <div><label htmlFor="f-mode">Work mode</label><select id="f-mode" value={d.mode} onChange={e => upd(x => { x.mode = e.target.value; })}>{opt(['Office', 'Hybrid', 'Remote'])}</select></div>
        <div><label htmlFor="f-n">Number of people</label><input id="f-n" value={d.roles.length} disabled /><div className="note" style={{ marginTop: 4 }}>One person per role. Add a role to add a person.</div></div></div>
      <label htmlFor="f-desc">Description</label><textarea id="f-desc" value={d.description} placeholder="Short free text for the AI, e.g. the partner team speaks German." onChange={e => upd(x => { x.description = e.target.value; })} />
    </div></div>
    {d.roles.map((r: any, i: number) => <div className="card" key={i}><div className="hd"><h2>Role {i + 1}</h2>{d.roles.length > 1 ? <button type="button" className="danger small" onClick={() => upd(x => { x.roles.splice(i, 1); })}>Remove role</button> : null}</div><div className="bd">
      <label htmlFor={`r${i}-t`}>Role title *</label><input id={`r${i}-t`} value={r.title} placeholder="e.g. Senior Python developer" onChange={e => upd(x => { x.roles[i].title = e.target.value; })} {...inv('t' + i)} />
      <label>Required skills and minimum level *</label>
      {r.skills.map((s: any, j: number) => <div className="row" style={{ marginBottom: 8 }} key={j}>
        <select aria-label="Skill" value={s.n} onChange={e => upd(x => { x.roles[i].skills[j].n = e.target.value; })}>{opt(SKILLS)}</select>
        <select aria-label="Minimum level" value={s.l} onChange={e => upd(x => { x.roles[i].skills[j].l = Number(e.target.value); })}>{[1, 2, 3].map(l => <option key={l} value={l}>{LV[l]}</option>)}</select>
        <button type="button" className="ghost small fit" onClick={() => upd(x => { x.roles[i].skills.splice(j, 1); })}>Remove</button></div>)}
      <button type="button" className="ghost small" onClick={() => upd(x => { const ro = x.roles[i]; ro.skills.push({ n: SKILLS.find(y => !ro.skills.some((z: any) => z.n === y)) || SKILLS[0], l: 2 }); })}><Icon n="plus" />Add skill</button>
      <div className="row">
        <div><label htmlFor={`r${i}-ln`}>Language</label><select id={`r${i}-ln`} value={r.lang?.n || ''} onChange={e => upd(x => { x.roles[i].lang = { ...(x.roles[i].lang || { l: 'B2' }), n: e.target.value }; })}><option value="">None</option>{opt(LANGS)}</select></div>
        <div><label htmlFor={`r${i}-ll`}>Minimum CEFR level</label><select id={`r${i}-ll`} value={r.lang?.l || 'B2'} onChange={e => upd(x => { x.roles[i].lang = { ...(x.roles[i].lang || { n: '' }), l: e.target.value }; })}>{opt(CEFR)}</select></div>
        <div><label htmlFor={`r${i}-c`}>Required certificate</label><input id={`r${i}-c`} value={r.cert} placeholder="e.g. ISTQB Foundation" onChange={e => upd(x => { x.roles[i].cert = e.target.value; })} /></div>
      </div>
    </div></div>)}
    <div className="row" style={{ justifyContent: 'space-between' }}>
      <button type="button" className="ghost fit" onClick={() => upd(x => { x.roles.push(newRole()); })}><Icon n="plus" />Add role</button>
      <div className="row fit" style={{ flex: '0 0 auto' }}>
        <button type="button" className="ghost fit" onClick={() => { setFlash({ k: 'info', t: 'Cancelled. Nothing was saved.' }); go(editId ? 'project-' + editId : 'projects'); }}>Cancel</button>
        <button type="submit" className="fit" disabled={busy}>Save</button></div>
    </div>
  </form>;
}

/* UC-02 / UC-03 project page */
const AI_LIMIT_S = 30;
export function ProjectPage({ r }: { r: string }) {
  const { S, me, act, busy } = useApp();
  const pid = Number(r.slice(8)); const p = S.projects[pid];
  const [running, setRunning] = useState<number | null>(null); const [, tick] = useState(0);
  const [sel, setSel] = useState<Record<number, { val?: any; other?: any; why?: string }>>({});
  const [roleMsg, setRoleMsg] = useState<{ ri: number; t: string } | null>(null);
  const [removed, setRemoved] = useState<any[] | null>(null);
  const timer = useRef<any>(null);
  useEffect(() => () => clearInterval(timer.current), []);
  if (!p) return <Ph t="Project not found" />;
  const own = me.role === 'manager' && p.managerId === me.id; const sg = S.suggestions[pid];
  const asg = list(S.assignments).filter(a => a.pid === pid && a.status === 'approved');
  const cfs = list(S.conflicts).filter(c => c.pid === pid && c.status === 'open');
  const st = p.status === 'approved' ? 3 : sg ? 2 : 1;
  const emps = list(S.employees);

  const getAI = async () => {
    setRunning(Date.now() + AI_LIMIT_S * 1000); timer.current = setInterval(() => tick(x => x + 1), 500);
    await act(() => api(`/projects/${pid}/suggestions`, { body: {} }), { after: res => setRemoved(res.removed) });
    clearInterval(timer.current); setRunning(null); setSel({});
  };
  const approve = async (ri: number, live: any[]) => {
    setRoleMsg(null);
    const s = sel[ri] || {}; const val = s.val ?? live[0]?.eid;
    if (val == null) { setRoleMsg({ ri, t: `Choose a person for “${p.roles[ri].title}”.` }); return; }
    const other = val === '__other';
    if (other && !s.other) { setRoleMsg({ ri, t: 'Choose the other person from the list.' }); return; }
    const eid = other ? Number(s.other) : Number(val);
    const rank = other ? 9 : live.findIndex(k => k.eid === eid);
    await act(() => api(`/projects/${pid}/roles/${ri}/approve`, { body: { eid, rank, reason: s.why || '' } }), { inline: t => setRoleMsg({ ri, t }) });
  };
  // people removed by the rules, from the latest run or calculated now
  const removedFor = (ri: number) => removed ? removed.filter(x => x.ri === ri) :
    emps.map(e => ({ eid: e.id, why: check(S, e, p, p.roles[ri]).map(x => x.text) })).filter(x => x.why.length);

  return <>
    <Ph t={p.name} p={`${p.partner ? `With ${p.partner} · ` : ''}${fmt(p.start)} – ${fmt(p.end)} · ${p.hours} h/week per person · ${p.priority} project · ${p.mode || ''} · Manager: ${uname(S, p.managerId)}`}
      act={own && p.status !== 'approved' && !asg.length && !cfs.length ? <a className="btn ghost" href={'#edit-' + pid}>Change project needs</a> : null} />
    <div className="steps"><span className="on"><i>1</i>Project created</span><em /><span className={st >= 2 ? 'on' : ''}><i>2</i>Suggestions</span><em /><span className={st >= 3 ? 'on' : ''}><i>3</i>Team approved</span><span style={{ marginLeft: 16 }}><Tag s={p.status} /></span></div>
    {p.status === 'approved' ? <Alert k="ok"><b>Team approved.</b> Every role has a person, the decisions are in the log, and each employee got a message.</Alert> : null}
    {p.description ? <div className="card"><div className="bd"><div className="note" style={{ fontWeight: 600, marginBottom: 4 }}>Description</div>{p.description}</div></div> : null}
    {running ? <div className="card"><div className="bd"><div className="thinking"><div className="spin" /><div><b>Checking the rules and asking the AI…</b>
      <div className="note">Profiles of the people who passed the rules are sent without names.</div>
      <div className="note" aria-live="polite">If there is no answer in {Math.max(0, Math.ceil((running - Date.now()) / 1000))} s, the backup list is shown (NFR-06).</div></div></div></div></div> : <>
      {own && p.status !== 'approved' ? <div className="card"><div className="hd"><div><h2>{sg ? 'Suggestions' : 'Get suggestions'}</h2><p>Our code removes people who break the rules. The rest go to the AI without names. Up to 3 people per role.</p></div>
        <button onClick={getAI} disabled={busy}><Icon n="cpu" />{sg ? 'Get new suggestions' : 'Get suggestions'}</button></div></div> : null}
      {!sg && !asg.length ? (own ? null : <div className="card"><div className="bd"><Empty t="No suggestions yet." /></div></div>) : <>
        {sg ? <p className="note" style={{ margin: '-4px 0 14px' }}>{sg.source === 'ai' ? 'Ranked by the AI' : sg.source === 'none' ? 'Rules checked' : 'Backup list'} · {fmtT(sg.at)}</p> : null}
        <form id="approve" noValidate onSubmit={e => e.preventDefault()}>
          {p.roles.map((role: any, ri: number) => {
            const done = asg.find(a => a.ri === ri); const pend = cfs.find(c => c.ri === ri);
            const rs = sg ? (sg.roles?.find((x: any) => x.ri === ri) || { ri, picks: [] }) : undefined;   // a role with nobody left has no saved rows
            const live = rs ? rs.picks.filter((k: any) => S.employees[k.eid] && !check(S, S.employees[k.eid], p, role).length && !asg.some(a => a.eid === k.eid)) : [];
            const gone = rs ? rs.picks.filter((k: any) => S.employees[k.eid] && check(S, S.employees[k.eid], p, role).length).length : 0;
            const s = sel[ri] || {}; const cur = s.val ?? live[0]?.eid;
            const setS = (patch: any) => setSel(o => ({ ...o, [ri]: { ...(o[ri] || {}), ...patch } }));
            const rem = rs ? removedFor(ri) : [];
            return <div className="card rolecard" key={role.id}>
              <div className="hd"><div><h2>{role.title}</h2><div style={{ marginTop: 6 }}>{reqText(role).map(t => <span className="chip" key={t}>{t}</span>)}</div></div>
                {done ? <span className="pill ok">Approved</span> : pend ? <span className="pill warn">Conflict</span> : null}</div>
              <div className="bd">
                {done ? (() => { const e = S.employees[done.eid]; return <div className="done"><Av n={e?.name} e={e} /><div><b>{e?.name}</b> <span className="note">· {e?.title || ''} · {done.hours} h/week</span><div className="note">{done.reason ? `Changed by the manager. Reason: ${done.reason}` : 'AI suggestion approved without change.'}</div></div></div>; })()
                  : pend ? <Alert k="warn"><b>{ename(S, pend.eid)}</b> is also planned in “{S.projects[pend.otherPid]?.name || 'another project'}”. Together this breaks the weekly limit. Both managers were warned. {pend.escalated ? 'The department head decides now.' : `If you do not agree by ${fmt(pend.deadline?.slice(0, 10))}, the department head decides.`} <a href="#conflicts">Open the conflict</a></Alert>
                  : rs ? <>
                    {sg.source === 'backup' && rs.picks.length ? <Alert k="warn"><b>AI not available</b> ({sg.backupWhy || 'no answer'}). This is the backup list, sorted by skill match (NFR-06). Choose by hand; the decision is still saved in the log.</Alert> : null}
                    {gone ? <Alert k="warn">{gone} suggested {gone === 1 ? 'person is' : 'people are'} no longer free (new assignment, leave, or contract change). Use “Get new suggestions” for a fresh list.</Alert> : null}
                    {!rs.picks.length ? <Alert k="bad"><b>No suitable people.</b> Nobody is left after the rules for this role. Change the project needs (dates, hours, or skill level). Needed: {reqText(role).join(', ')}. See the <a href="#skill-gap">skill gap report</a>.</Alert> : null}
                    {live.map((k: any, i: number) => { const e = S.employees[k.eid]; const on = cur === k.eid; return <label className={'pick' + (on ? ' sel' : '')} key={k.eid}>
                      <input type="radio" name={'ch' + ri} value={k.eid} checked={on} disabled={!own} onChange={() => setS({ val: k.eid })} /><Av n={e.name} e={e} size={36} />
                      <div><b>{e.name}</b> <span className="note">· {e.title} · {e.seniority}</span><div className="reason">{k.reason}</div>
                        <div className="note" style={{ marginTop: 4 }}>Now {hoursWith(S, e, { ...p, hours: 0 })} h/week{(e.skills || []).some((x: any) => !x.c) ? ' · has skills that are not confirmed' : ''}</div></div>
                      <div className="score"><span className="src">{i === 0 ? 'Best match · ' : ''}{k.src === 'ai' ? 'AI' : 'Backup'}</span><br /><b>{k.score}<small>/100</small></b><div className="bar"><i style={{ width: Math.max(0, Math.min(100, Number(k.score) || 0)) + '%' }} /></div></div>
                    </label>; })}
                    {own && rs.picks.length ? <>
                      <label className={'pick' + (cur === '__other' ? ' sel' : '')}><input type="radio" name={'ch' + ri} value="__other" checked={cur === '__other'} onChange={() => setS({ val: '__other' })} /><span />
                        <div><b>Choose another person</b><div className="note">The rules are checked again for this person.</div>
                          <select aria-label="Another person" style={{ marginTop: 8 }} value={s.other ?? ''} onChange={e => setS({ other: e.target.value, val: '__other' })}>
                            <option value="" disabled>Choose…</option>
                            {[...emps].sort((a, b) => a.name.localeCompare(b.name)).map(e => <option key={e.id} value={e.id}>{e.name} – {e.title}</option>)}</select></div><div /></label>
                      <label htmlFor={'why' + ri}>Reason for the change (required if you do not take the best match)</label>
                      <textarea id={'why' + ri} placeholder="e.g. She worked with this customer before." value={s.why || ''} onChange={e => setS({ why: e.target.value })} />
                      {roleMsg && roleMsg.ri === ri ? <div style={{ marginTop: 12 }}><Alert k="bad">{roleMsg.t}</Alert></div> : null}
                      <div style={{ marginTop: 12 }}><button type="button" disabled={busy} onClick={() => approve(ri, live)}><Icon n="check" />Approve</button></div>
                    </> : null}
                    {rem.length && own ? <details><summary>{rem.length} {rem.length === 1 ? 'person' : 'people'} removed by the rules</summary><div className="scroll" style={{ marginTop: 8 }}><table className="stack"><thead><tr><th>Person</th><th>Rule</th></tr></thead>
                      <tbody>{rem.map((x: any) => <tr key={x.eid}><td>{ename(S, x.eid)}</td><td>{x.why.map((w: string, j: number) => <div key={j}>{w}</div>)}</td></tr>)}</tbody></table></div></details> : null}
                  </> : <Empty t="No suggestion for this role yet." />}
              </div></div>;
          })}
        </form>
        {own && sg?.request ? <details><summary>What was sent to the AI (no names or protected data, NFR-03)</summary><pre>{sg.request}</pre></details> : null}
      </>}
    </>}
  </>;
}
