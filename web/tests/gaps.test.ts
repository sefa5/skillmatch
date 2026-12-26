// TC-13 / FR-13, BR-08: "Why not me?" shows only the employee's own missing points.
// Run: node --experimental-strip-types --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gaps } from '../src/lib.ts';

const S = { settings: { weeklyLimit: 40 }, projects: {}, assignments: {} };
const role = { title: 'Data engineer with German', skills: [{ n: 'Data engineering', l: 2 }], lang: { n: 'German', l: 'B2' }, cert: '' };
const project = { id: 1, start: '2027-02-01', end: '2027-04-30', hours: 15, roles: [role] };
const zeynep = { id: 3, name: 'Zeynep Arslan', baseHours: 35, skills: [{ n: 'Data engineering', l: 3, c: true }], langs: [{ n: 'German', l: 'B1' }], certs: [], leave: [] };

test('TC-13 Why not me? lists only own missing points', () => {
  const r = gaps(S, zeynep, project, role);
  assert.ok(r.g.some(x => x.startsWith('German B2 was needed; your level is B1')));
  assert.ok(r.g.some(x => x.startsWith('Would work 50 h/week')));
  assert.ok(r.tips.some(x => x.includes('German course')));
  assert.ok(!r.g.join(' ').match(/Elif|Can Öztürk|Serkan|score/i));
});
