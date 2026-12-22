import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evaluate, matchStd, itemProblems, fiscalYear } from '../server/rules.js';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'asset-request-'));
delete process.env.OWNER_CID;
let srv, base;
before(async () => { const { app } = await import('../server/app.js'); srv = app.listen(0, '127.0.0.1'); await new Promise((r) => srv.once('listening', r)); base = `http://127.0.0.1:${srv.address().port}/api`; });
after(() => srv.close());
async function login(n) {
  const cid = String(n).padStart(13, '0');
  const r = await fetch(base + '/login', { method: 'POST', headers: { 'X-App': 'asset-request', 'Content-Type': 'application/json' }, body: JSON.stringify({ cid, pin: cid.slice(-4) }) });
  assert.equal(r.status, 200); const Cookie = r.headers.get('set-cookie').split(';')[0];
  return async (method, url, body, raw) => { const x = await fetch(base + url, { method, headers: { Cookie, 'X-App': 'asset-request', 'Content-Type': raw ? 'application/octet-stream' : 'application/json' }, body: raw || (body && JSON.stringify(body)) }); return { s: x.status, b: await x.json() }; };
}
const item = (o = {}) => ({ category: 'net', std_id: 35, name: 'Access Point', spec_level: 'equal', qty: 2, unit: 'เครื่อง', price: 4500, ...o });
const body = (doc, items) => ({ doc_no: doc, doc_date: '2026-12-01', title: 'ขออุปกรณ์', reason: 'จำเป็น', location: 'อาคาร 1', budget: 'เงินบำรุง', items });
async function submit(h, doc, items, quote) {
  const { b } = await h('POST', '/requests', body(doc, items));
  await h('POST', `/requests/${b.id}/files?kind=letter&name=a.pdf`, null, Buffer.from('%PDF-1'));
  if (quote) await h('POST', `/requests/${b.id}/files?kind=quote&name=q.pdf`, null, Buffer.from('%PDF-1'));
  const r = await h('POST', `/requests/${b.id}/submit`); assert.equal(r.s, 200, r.b.error); return b.id;
}
const approve = async (id) => { let r; for (const n of [2001, 2002, 2003]) r = await (await login(n))('POST', `/requests/${id}/review`, {}); return r.b; };

test('กฎ: เส้นทางและวงเงิน', () => {
  const std = new Map([[1, { price: 1000 }]]);
  const lv = (...i) => evaluate(i.map((x) => ({ category: 'hw', std_id: 1, spec_level: 'equal', qty: 1, price: 1000, ...x })), std).level;
  assert.equal(lv({ price: 700 }), 'hospital');
  assert.equal(lv({ qty: 5000 }), 'hospital'); assert.equal(lv({ qty: 5001 }), 'province');
  assert.equal(lv({ std_id: null, price: 1e6 }), 'hospital'); assert.equal(lv({ std_id: null, price: 1000001 }), 'province');
  assert.equal(lv({ std_id: null, price: 11e6 }), 'region'); assert.equal(lv({ std_id: null, price: 51e6 }), 'ministry'); assert.equal(lv({ std_id: null, price: 201e6 }), 'mdes');
  assert.equal(lv({ category: 'service', price: 20000 }), 'none'); assert.equal(lv({ category: 'service', price: 11000, qty: 2 }), 'hospital');
  assert.equal(lv({ category: 'install' }), 'none'); assert.equal(lv({ category: 'install', need_override: 1 }), 'hospital');
  assert.equal(matchStd({ category: 'hw', spec_level: 'lower', price: 1 }, { price: 9 }), 'nomatch');
  assert.equal(matchStd({ category: 'hw', spec_level: 'higher', price: 9 }, { price: 9 }), 'match');
  const rep = (y) => itemProblems({ category: 'hw', name: 'x', qty: 1, price: 1, spec_level: 'equal', acquire: 'replace', old_asset_no: '1', old_year: y }, { price: 9 }, 2569);
  assert.equal(rep(2562).length, 0); assert.equal(rep(2563).length, 1);
  assert.equal(fiscalYear('2026-09-30'), 2569); assert.equal(fiscalYear('2026-10-01'), 2570);
});

test('flow เต็ม: หนังสือ 1 เลข หลายรายการ ลงมติแยกรายการ', async () => {
  const h = await login(1001), sec = await login(3001);
  const id = await submit(h, 'พล 1/1', [item(), item({ name: 'Switch', std_id: 31, price: 2800 }), item({ category: 'install', std_id: null, name: 'เดินสาย', price: 0 })]);
  let r = await approve(id); assert.equal(r.status, 'queue');
  const m = (await sec('POST', '/meetings', { date: '2026-01-15' })).b; assert.equal(m.fy, 2569);
  let a = (await sec('POST', `/meetings/${m.id}/agenda`, { request_id: id })).b.agenda[0];
  assert.equal((await sec('POST', `/meetings/${m.id}/close`)).s, 400);
  const need = a.items.filter((i) => i.need); assert.equal(need.length, 2);
  assert.equal((await sec('PUT', `/meetings/${m.id}`, { date: m.date, resolutions: [{ id: a.items[2].id, resolution: 'approve' }] })).s, 404);
  await sec('PUT', `/meetings/${m.id}`, { date: m.date, resolutions: [{ id: need[0].id, resolution: 'approve' }, { id: need[1].id, resolution: 'reject', note: 'ซ้ำซ้อน' }] });
  const ids = m.members.map((u) => u.id);
  await sec('PUT', `/meetings/${m.id}`, { date: m.date, attendees: ids.slice(0, 1) });
  assert.match((await sec('POST', `/meetings/${m.id}/close`)).b.error, /องค์ประชุม/);
  await sec('PUT', `/meetings/${m.id}`, { date: m.date, attendees: ids });
  assert.equal((await sec('POST', `/meetings/${m.id}/close`)).b.status, 'closed');
  assert.equal((await sec('PUT', `/meetings/${m.id}`, { date: m.date })).s, 409);
  assert.equal((await sec('POST', `/requests/${id}/advance`, {})).s, 400);
  assert.equal((await sec('POST', `/requests/${id}/files?kind=signed&name=s.pdf`, null, Buffer.from('%PDF'))).s, 200);
  for (const [st, b] of [['procure', {}], ['received', { date: '2026-02-01' }], ['installed', {}], ['done', {}]]) { r = await sec('POST', `/requests/${id}/advance`, b); assert.equal(r.b.status, st); }
  const f = await fetch(base + '/files/' + r.b.files[0].id); assert.equal(f.status, 401);
});

test('ไม่ต้องเข้ากรรมการ, เกินอำนาจ, แก้ไขตามมติ', async () => {
  const h = await login(1001), sec = await login(3001);
  assert.equal((await approve(await submit(h, 'พล 1/2', [item({ category: 'install', std_id: null, price: 0 })]))).status, 'procure');
  const id = await submit(h, 'พล 1/3', [item({ std_id: null, price: 2e6, qty: 1, reason: 'ไม่มีในเกณฑ์' })], true);
  assert.equal((await approve(id)).level, 'province');
  const m = (await sec('POST', '/meetings', { date: '2026-02-15' })).b, a = (await sec('POST', `/meetings/${m.id}/agenda`, { request_id: id })).b.agenda[0];
  await sec('PUT', `/meetings/${m.id}`, { date: m.date, attendees: m.members.map((u) => u.id), resolutions: [{ id: a.items[0].id, resolution: 'revise', note: 'แก้สเปก' }] }); await sec('POST', `/meetings/${m.id}/close`);
  assert.equal((await h('GET', `/requests/${id}`)).b.status, 'amend');
  await h('POST', `/requests/${id}/amend`, { comment: 'แก้แล้ว' }); await sec('POST', `/requests/${id}/files?kind=signed&name=s.pdf`, null, Buffer.from('%PDF'));
  assert.equal((await sec('POST', `/requests/${id}/advance`, {})).b.status, 'forward');
  assert.equal((await sec('POST', `/requests/${id}/advance`, {})).s, 400);
});

test('สิทธิ์และการตรวจข้อมูล', async () => {
  const h = await login(1001), h2 = await login(1002), wg = await login(2001);
  const { b } = await h('POST', '/requests', body('พล 1/1', [item({ price: 9999 })]));
  assert.equal((await h2('GET', `/requests/${b.id}`)).s, 404); assert.equal((await wg('GET', `/requests/${b.id}`)).s, 404);
  const e = (await h('POST', `/requests/${b.id}/submit`)).b.error; for (const x of [/แนบหนังสือ/, /ใบเสนอราคา/, /ใช้แล้ว/, /ไม่ตรงเกณฑ์/]) assert.match(e, x);
  assert.equal((await wg('POST', '/requests', body('x', []))).s, 403); assert.equal((await h('GET', '/meetings')).s, 403); assert.equal((await h('GET', '/users')).s, 403);
  const id = await submit(h, 'พล 1/9', [item()]);
  assert.equal((await h('PUT', `/requests/${id}`, body('x', []))).s, 409);
  await wg('POST', `/requests/${id}/review`, {}); assert.equal((await wg('POST', `/requests/${id}/review`, {})).s, 409);
  await wg('POST', `/requests/${id}/review`, { decision: 'return', comment: 'แก้' }); await h('POST', `/requests/${id}/submit`);
  assert.equal((await h('GET', `/requests/${id}`)).b.votes.length, 0);
  assert.equal((await fetch(base + '/logout', { method: 'POST' })).status, 403);
});
