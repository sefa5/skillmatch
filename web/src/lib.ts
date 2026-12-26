// Shared helpers and the rule checks used for display. The back end checks the same rules again before it saves (ADR-01).
export const LV = ['', 'Beginner', 'Intermediate', 'Advanced'];
export const CEFR = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
export const SKILLS = ['Python', 'Java', 'SQL', 'React', 'Data engineering', 'Cloud (AWS)', 'Testing', 'Business analysis', 'Project management', 'UI design', 'Machine learning', 'DevOps'];
export const LANGS = ['German', 'English', 'French', 'Arabic', 'Russian', 'Spanish'];
export const ROLE_NAME: Record<string, string> = { manager: 'Project Manager', employee: 'Employee', hr: 'Human Resources Specialist', head: 'Department Head', admin: 'System Admin' };
export const STATUS: Record<string, [string, string]> = { draft: ['Draft', ''], suggested: ['Suggestions ready', 'info'], waiting: ['Waiting for conflict', 'warn'], approved: ['Team approved', 'ok'] };

export type State = any; // eslint-disable-line
export const list = (o: Record<string, any> | undefined): any[] => Object.values(o || {});
export const todayISO = () => new Date().toISOString().slice(0, 10);
export const fmt = (d?: string | null) => d ? new Date(d.length === 10 ? d + 'T00:00:00' : d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '–';
export const fmtT = (t?: string | null) => t ? new Date(t).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
export const overlap = (a1: string, a2: string, b1: string, b2: string) => a1 <= b2 && b1 <= a2;
export const cefrN = (l?: string) => CEFR.indexOf(l || '');
export const limit = (S: State) => Math.min(45, Number(S.settings?.weeklyLimit) || 40);
export const uname = (S: State, id: any) => S.users?.[id]?.name || 'Unknown';   // a user (manager, head …)
export const ename = (S: State, id: any) => S.employees?.[id]?.name || 'Unknown'; // an employee
export const median = (a: number[]) => { if (!a.length) return null; a = [...a].sort((x, y) => x - y); const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };

export const approvedOf = (S: State, eid: any) => list(S.assignments).filter(a => a.eid === eid && a.status === 'approved');
export function activeAssign(S: State, eid: any, p: any, excludePid: any) {
  return approvedOf(S, eid).filter(a => a.pid !== excludePid && S.projects[a.pid] && overlap(S.projects[a.pid].start, S.projects[a.pid].end, p.start, p.end));
}
export const hoursWith = (S: State, e: any, p: any) => (Number(e.baseHours) || 0) + activeAssign(S, e.id, p, p.id).reduce((s, a) => s + (Number(a.hours) || 0), 0) + (Number(p.hours) || 0);

// UC-10 Check rules: FR-04, FR-05, BR-01..BR-03
export function check(S: State, e: any, p: any, r: any) {
  const out: any[] = []; const h = hoursWith(S, e, p); const lim = limit(S);
  if (h > lim) { const others = activeAssign(S, e.id, p, p.id); out.push({ code: others.length ? 'hours-other' : 'hours', text: `Would work ${h} h/week (limit ${lim})`, others }); }
  for (const l of e.leave || []) if (overlap(l.from, l.to, p.start, p.end)) out.push({ code: 'leave', text: `On leave ${fmt(l.from)} – ${fmt(l.to)}` });
  if (e.contractEnd && e.contractEnd < p.end && !e.renewal) out.push({ code: 'contract', text: `Contract ends ${fmt(e.contractEnd)}, before the project ends` });
  if (r.cert && !(e.certs || []).some((c: string) => c.toLowerCase() === r.cert.toLowerCase())) out.push({ code: 'cert', text: `Missing certificate: ${r.cert}` });
  return out;
}
export const skillOf = (e: any, n: string) => (e.skills || []).find((s: any) => s.n.toLowerCase() === n.toLowerCase());
export const langOf = (e: any, n: string) => (e.langs || []).find((s: any) => s.n.toLowerCase() === n.toLowerCase());
export function matchScore(e: any, r: any) {
  let tot = 0, got = 0; const why: string[] = [];
  for (const s of r.skills || []) { tot += 3; const h = skillOf(e, s.n); if (h) { got += Math.min(3, 3 * h.l / s.l); why.push(`${s.n} ${LV[h.l]}`); } }
  if (r.lang?.n) { tot += 3; const h = langOf(e, r.lang.n); if (h) { got += cefrN(h.l) >= cefrN(r.lang.l) ? 3 : 1.5; why.push(`${h.n} ${h.l}`); } }
  return { score: tot ? Math.round(100 * got / tot) : 50 };
}
// FR-13 "Why not me?": only the employee's own missing points
export function gaps(S: State, e: any, p: any, r: any) {
  const g: string[] = [], tips: string[] = [];
  for (const s of r.skills || []) {
    const h = skillOf(e, s.n);
    if (!h) { g.push(`${s.n} ${LV[s.l]} was needed; it is not in your profile.`); tips.push(`Add ${s.n} to your profile if you know it, or take a ${s.n} course.`); }
    else if (h.l < s.l) { g.push(`${s.n} ${LV[s.l]} was needed; your level is ${LV[h.l]}.`); tips.push(`Work on ${s.n} to reach ${LV[s.l]} level.`); }
  }
  if (r.lang?.n) { const h = langOf(e, r.lang.n); if (!h || cefrN(h.l) < cefrN(r.lang.l)) { g.push(`${r.lang.n} ${r.lang.l} was needed; your level is ${h ? h.l : 'not listed'}.`); tips.push(`A ${r.lang.n} course could help you reach ${r.lang.l}.`); } }
  for (const c of check(S, e, p, r)) g.push(c.text + '.');
  return { g, tips };
}
export const stale = (e: any) => !e.updated || (Date.now() - +new Date(e.updated)) / 864e5 > 182;
export const reqText = (r: any) => [...(r.skills || []).map((s: any) => `${s.n} · ${LV[s.l]}`), r.lang?.n ? `${r.lang.n} ${r.lang.l}` : '', r.cert ? `Certificate: ${r.cert}` : ''].filter(Boolean);
export function addWorkdays(d: Date, n: number) { const x = new Date(d); while (n > 0) { x.setDate(x.getDate() + 1); const w = x.getDay(); if (w !== 0 && w !== 6) n--; } return x.toISOString(); }
