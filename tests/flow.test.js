import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evaluate, matchStd, itemProblems, fiscalYear } from '../server/rules.js';

import { kindOf, groupKinds, matchRequest, MIXED } from '../client/src/kinds.js';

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
const body = (doc, items) => ({ has_letter: true, plan: 'out', phone: '34404', doc_no: doc, doc_date: '2026-12-01', title: 'ขออุปกรณ์', reason: 'จำเป็น', location: 'อาคาร 1', budget: 'เงินบำรุง', items });
async function submit(h, doc, items) {
  const { b } = await h('POST', '/requests', body(doc, items));
  await h('POST', `/requests/${b.id}/files?kind=letter&name=a.pdf`, null, Buffer.from('%PDF-1'));
  for (const k of ['photo', 'need']) await h('POST', `/requests/${b.id}/files?kind=${k}&name=p.jpg`, null, Buffer.from('x'));
  const r = await h('POST', `/requests/${b.id}/submit`); assert.equal(r.s, 200, r.b.error); return b.id;
}
const pick = async (id, to = 'committee', comment) => (await (await login(2001))('POST', `/requests/${id}/decide`, { to, comment })).b;

test('กฎ: เส้นทางและวงเงิน', () => {
  const std = new Map([[1, { price: 1000 }]]);
  const lv = (...i) => evaluate(i.map((x) => ({ category: 'hw', std_id: 1, spec_level: 'equal', qty: 1, price: 1000, ...x })), std, true).level;
  assert.equal(lv({ price: 700 }), 'hospital');
  assert.equal(lv({ qty: 5000 }), 'hospital'); assert.equal(lv({ qty: 5001 }), 'province');
  assert.equal(lv({ std_id: null, price: 1e6 }), 'hospital'); assert.equal(lv({ std_id: null, price: 1000001 }), 'province');
  assert.equal(lv({ std_id: null, price: 11e6 }), 'region'); assert.equal(lv({ std_id: null, price: 51e6 }), 'ministry'); assert.equal(lv({ std_id: null, price: 201e6 }), 'mdes');
  assert.equal(lv({ category: 'service', price: 20000 }), 'none'); assert.equal(lv({ category: 'service', price: 11000, qty: 2 }), 'hospital');
  assert.equal(lv({ category: 'install' }), 'none'); assert.equal(lv({ category: 'install', need_override: 1 }), 'hospital');
  assert.equal(matchStd({ category: 'hw', spec_level: 'lower', price: 1 }, { price: 9 }), 'nomatch');
  assert.equal(matchStd({ category: 'hw', spec_level: 'higher', price: 9 }, { price: 9 }), 'match');
  const rep = (y) => itemProblems({ category: 'hw', name: 'x', qty: 1, price: 1, spec_level: 'equal', acquire: 'replace', old_asset_no: '1', old_year: y }, { price: 9 }, 2569, true);
  assert.equal(rep(2562).length, 0); assert.equal(rep(2563).length, 1);
  assert.equal(fiscalYear('2026-09-30'), 2569); assert.equal(fiscalYear('2026-10-01'), 2570);
});

test('จัดประเภทและรวมจำนวน', () => {
  const k = (name, category = 'hw') => kindOf({ name, category });
  assert.deepEqual(['เครื่องคอมพิวเตอร์ สำหรับงานสำนักงาน (จอแสดงภาพ)', 'เครื่องคอมพิวเตอร์โน้ตบุ๊ก', 'เครื่องพิมพ์สำหรับคอมพิวเตอร์', 'เครื่องสำรองไฟฟ้า', 'เครื่องคอมพิวเตอร์แม่ข่าย', 'ตู้ kiosk', 'ตู้สำหรับจัดเก็บเครื่องคอมพิวเตอร์', 'ชุดโปรแกรมระบบปฏิบัติการสำหรับเครื่องคอมพิวเตอร์', 'จอแสดงภาพขนาด 23 นิ้ว'].map((x) => k(x)), ['คอมพิวเตอร์', 'โน้ตบุ๊ก', 'เครื่องพิมพ์', 'เครื่องสำรองไฟฟ้า', 'เครื่องแม่ข่าย', 'อื่นๆ', 'อื่นๆ', 'ซอฟต์แวร์ / ระบบงาน', 'จอภาพ']);
  assert.equal(k('คอมพิวเตอร์ + จอภาพ'), MIXED); assert.equal(k('หมึกเครื่องพิมพ์', 'material'), 'วัสดุ');
  const i = (o) => ({ name: 'คอมพิวเตอร์', category: 'hw', unit: 'เครื่อง', need: true, ...o });
  const [g] = groupKinds([{ id: 1, items: [i({ qty: 10, resolution: 'approve', approved_qty: 5 }), i({ qty: 1, need: false })] }, { id: 2, items: [i({ qty: 2, resolution: 'reject' }), i({ qty: 0 })] }]);
  assert.equal(g.requests, 2); assert.equal(g.asked, '12 เครื่อง, ไม่ระบุจำนวน 1 รายการ'); assert.equal(g.approved, '5 เครื่อง');
});

test('ค้นหาและกรองเรื่องในวาระ', () => {
  const r = { doc_no: '100/123', req_no: 'AR2570-0001', dept: 'กลุ่มงานอายุรกรรม', plan: 'out', doc_date: '2026-10-05' }, m = (f, x) => matchRequest({ ...r, ...x }, { q: '', plan: '', from: '', to: '', ...f });
  for (const f of [{}, { q: '100/1' }, { q: '๑๐๐/๑๒๓' }, { q: ' อายุรกรรม  100 ' }, { q: 'ar2570-0001' }, { plan: 'out' }, { from: '2026-10-05', to: '2026-10-05' }]) assert.ok(m(f), JSON.stringify(f));
  for (const f of [{ q: 'ศัลยกรรม' }, { plan: 'in' }, { plan: 'none' }, { from: '2026-10-06' }, { to: '2026-10-04' }]) assert.ok(!m(f), JSON.stringify(f));
  assert.ok(!m({ from: '2026-01-01' }, { doc_date: '' })); assert.ok(m({ q: '0001' }, { doc_no: '' })); assert.ok(m({ plan: 'none' }, { plan: '' }));
});

test('flow เต็ม: หนังสือ 1 เลข หลายรายการ ลงมติแยกรายการ', async () => {
  const h = await login(1001), sec = await login(3001);
  const id = await submit(h, 'พล 1/1', [item(), item({ name: 'Switch', std_id: 31, price: 2800 }), item({ category: 'install', std_id: null, name: 'เดินสาย', price: 0 })]);
  let r = await pick(id); assert.equal(r.status, 'queue');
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
  r = await h('GET', `/requests/${id}`); assert.equal(r.b.status, 'decided');
  assert.deepEqual((await sec('GET', '/requests?all=1')).b.find((x) => x.id === id).results, ['approve', 'reject']);
  const f = await fetch(base + '/files/' + r.b.files[0].id); assert.equal(f.status, 401);
});

test('เกินอำนาจ, แก้ไขตามมติ', async () => {
  const h = await login(1001), sec = await login(3001);
  const id = await submit(h, 'พล 1/3', [item({ std_id: null, price: 6e6, qty: 1, reason: 'ไม่มีในเกณฑ์' })]);
  assert.equal((await pick(id)).level, 'province');
  const m = (await sec('POST', '/meetings', { date: '2026-02-15' })).b, a = (await sec('POST', `/meetings/${m.id}/agenda`, { request_id: id })).b.agenda[0];
  await sec('PUT', `/meetings/${m.id}`, { date: m.date, attendees: m.members.map((u) => u.id), resolutions: [{ id: a.items[0].id, resolution: 'revise', note: 'แก้สเปก' }] }); await sec('POST', `/meetings/${m.id}/close`);
  assert.equal((await h('GET', `/requests/${id}`)).b.status, 'amend');
  await h('POST', `/requests/${id}/amend`, { comment: 'แก้แล้ว' }); assert.equal((await h('GET', `/requests/${id}`)).b.status, 'decided');
});

test('รอข้อมูลเพิ่มเติม: แยกรายการ รายงานเดิมไม่เปลี่ยน และกลับเข้าประชุมได้', async () => {
  const h = await login(1001), h2 = await login(1002), sec = await login(3001), pdf = Buffer.from('%PDF');
  const id = await submit(h, 'พล 1/20', [item({ std_id: null, qty: 4, price: 1300000, reason: 'ก' }), item({ name: 'เครื่องพิมพ์', std_id: null, price: 300000, qty: 1, reason: 'ข' }), item({ name: 'เช่า', qty: 1 })]);
  assert.equal((await pick(id)).level, 'province');
  const m = (await sec('POST', '/meetings', { date: '2026-03-15' })).b, its = (await sec('POST', `/meetings/${m.id}/agenda`, { request_id: id })).b.agenda[0].items;
  const vote = (x) => sec('PUT', `/meetings/${m.id}`, { date: m.date, attendees: m.members.map((u) => u.id), resolutions: x });
  assert.match((await vote([{ id: its[0].id, resolution: 'approve', approved_qty: 5 }])).b.error, /จำนวนที่อนุมัติ/);
  assert.equal((await vote([{ id: its[0].id, resolution: 'toString' }])).s, 400);
  await vote([{ id: its[0].id, resolution: 'approve', approved_qty: 3 }, { id: its[1].id, resolution: 'info' }, { id: its[2].id, resolution: 'other_end', note: 'ใช้เครื่องเช่า' }]);
  assert.match((await sec('POST', `/meetings/${m.id}/close`)).b.error, /ข้อมูลที่ต้องการเพิ่ม/);
  await vote([{ id: its[1].id, resolution: 'info', note: 'ขอรูปหน้างาน' }]); assert.equal((await sec('POST', `/meetings/${m.id}/close`)).s, 200);
  const p = (await h('GET', `/requests/${id}`)).b; assert.equal(p.status, 'decided'); assert.equal(p.items.length, 2); assert.equal(p.items[0].approved_qty, 3); assert.equal(p.level, 'province');
  const c = (await h('GET', '/requests')).b.find((r) => r.root_id === id); assert.equal(c.req_no, p.req_no + '-2'); assert.equal(c.status, 'info'); assert.equal(c.level, 'province'); assert.equal(c.total, 300000);
  const up = (u, k) => u('POST', `/requests/${c.id}/files?kind=${k}&name=${k}.png`, null, pdf);
  assert.equal((await up(h2, 'photo')).s, 404); assert.equal((await up(sec, 'photo')).s, 403);
  const old = (await h('GET', `/requests/${c.id}`)).b.files[0]; assert.equal((await h('DELETE', `/requests/${c.id}/files/${old.id}`)).s, 409);
  const ph = (await up(h, 'photo')).b.files.at(-1); assert.equal((await h('DELETE', `/requests/${c.id}/files/${ph.id}`)).s, 200); assert.equal((await up(h, 'photo')).s, 200);
  assert.equal((await h('POST', `/requests/${c.id}/info`, {})).s, 400);
  const x = (await h('POST', `/requests/${c.id}/info`, { comment: 'แนบรูปแล้ว', staff_count: 12, workload: '30 เตียง' })).b; assert.equal(x.status, 'queue'); assert.equal(x.staff_count, 12); assert.match((await pick(c.id, 'direct')).error, /เข้าประชุมแล้ว/);
  const m2 = (await sec('POST', '/meetings', { date: '2026-04-15' })).b; assert.equal((await sec('POST', `/meetings/${m2.id}/agenda`, { request_id: c.id })).b.agenda[0].items.length, 1);
  const row = (await sec('GET', '/requests?all=1')).b.find((r) => r.id === c.id); assert.deepEqual(row.rounds.map((x) => x.id), [m.id, m2.id]);
  const was = (await sec('GET', `/meetings/${m.id}`)).b.agenda; assert.equal(was.length, 1); assert.equal(was[0].items[1].resolution, 'info');
});

test('รอข้อมูลทั้งเรื่องไม่แยกคำขอ, ไม่มีหนังสือภายในก็ส่งได้', async () => {
  const h = await login(1001), sec = await login(3001), id = await submit(h, 'พล 1/21', [item()]); await pick(id);
  const m = (await sec('POST', '/meetings', { date: '2026-05-15' })).b, i = (await sec('POST', `/meetings/${m.id}/agenda`, { request_id: id })).b.agenda[0].items[0];
  await sec('PUT', `/meetings/${m.id}`, { date: m.date, attendees: m.members.map((u) => u.id), resolutions: [{ id: i.id, resolution: 'info', note: 'ก' }] }); await sec('POST', `/meetings/${m.id}/close`);
  assert.equal((await h('GET', `/requests/${id}`)).b.status, 'info');
  const r = (await h('POST', '/requests', body('พล 1/23', [item({ acquire: 'replace', old_asset_no: '1', old_year: 2560 })]))).b;
  const up = (k, n) => h('POST', `/requests/${r.id}/files?kind=${k}&name=${n}`, null, Buffer.from('x'));
  assert.equal((await up('photo', 'a.pdf')).s, 400); await up('photo', 'a.jpg'); await up('need', 'b.png');
  const none = { ...body('พล 1/23', [item({ acquire: 'replace', old_asset_no: '1', old_year: 2560 })]), has_letter: false, budget: '', phone: '' };
  await h('PUT', `/requests/${r.id}`, none); assert.equal((await h('POST', `/requests/${r.id}/submit`)).b.error, 'ยังไม่ได้ใส่เบอร์ติดต่อ\nมีรายการทดแทน ต้องแนบใบงานช่าง');
  await h('PUT', `/requests/${r.id}`, { ...none, phone: '1' }); assert.equal((await h('POST', `/requests/${r.id}/submit`)).b.error, 'มีรายการทดแทน ต้องแนบใบงานช่าง');
  await up('repair', 'j.pdf');
  for (const [plan, e] of [['', 'ยังไม่ได้เลือกในแผนหรือนอกแผน'], ['in', 'อยู่ในแผน ต้องแนบเอกสารอนุมัติแผน']]) { await h('PUT', `/requests/${r.id}`, { ...none, phone: '1', plan }); assert.equal((await h('POST', `/requests/${r.id}/submit`)).b.error, e); }
  assert.equal((await h('PUT', `/requests/${r.id}`, { ...none, plan: 'x' })).s, 400); await up('plan', 'plan.pdf');
  const db = await import('../server/db.js'), old = db.run("INSERT INTO meetings(no,fy,date,status,agenda) VALUES(90,2570,'','closed','[]')").lastInsertRowid, D = (date) => sec('PUT', `/meetings/${old}/date`, { date });
  assert.equal((await sec('GET', `/meetings/${old}`)).b.cutoff, ''); assert.equal((await D('2026-09-30')).s, 400); assert.equal((await D('2026-10-28')).b.date, '2026-10-28'); assert.equal((await D('2026-10-29')).s, 409);
  const ok = await h('POST', `/requests/${r.id}/submit`);
  assert.equal(ok.b.status, 'wg'); assert.equal(ok.b.plan, 'in'); assert.equal(ok.b.doc_no + ok.b.doc_date + ok.b.title, '');
});

test('คณะทำงานเลือกผล 3 ทาง เปลี่ยนได้ก่อนลงมติ และคนเดียวหลายสิทธิ์', async () => {
  const { addUser } = await import('../server/db.js');
  addUser({ cid: '0000000009001', name: 'ผู้ดูแล', roles: ['admin'] }); const h = await login(1001), sec = await login(3001), adm = await login(9001);
  const lan = await submit(h, 'พล 1/30', [item({ category: 'install', std_id: null, price: 0 })]), hw = await submit(h, 'พล 1/31', [item()]);
  for (const u of [h, sec, adm]) assert.equal((await u('POST', `/requests/${lan}/decide`, { to: 'direct' })).s, 403);
  assert.equal((await pick(lan, 'x')).error, 'กรุณาเลือกผลการพิจารณา'); assert.equal((await pick(lan, 'direct')).status, 'direct');
  let r = await pick(lan, 'committee'); assert.equal(r.status, 'queue'); assert.equal(r.ruleLevel, 'none'); assert.equal(r.level, 'hospital');
  r = await pick(hw, 'direct'); assert.equal(r.status, 'direct'); assert.equal(r.level, 'none'); assert.match(r.logs[0].note, /ต้องเข้าคณะกรรมการ/);
  r = await pick(hw, 'committee'); assert.equal(r.status, 'queue'); assert.equal(r.level, 'hospital');
  assert.equal((await pick(hw, 'return')).error, 'ต้องระบุเรื่องที่ให้แก้ไข'); assert.equal((await pick(hw, 'return', 'แก้')).status, 'returned');
  assert.equal((await h('POST', `/requests/${hw}/submit`)).b.status, 'wg');
  const m = (await sec('POST', '/meetings', { date: '2026-06-15' })).b, a = (await sec('POST', `/meetings/${m.id}/agenda`, { request_id: lan })).b.agenda[0];
  assert.equal(a.items.filter((i) => i.need).length, 1); await sec('PUT', `/meetings/${m.id}`, { date: m.date, resolutions: [{ id: a.items[0].id, resolution: 'approve' }] });
  assert.match((await pick(lan, 'direct')).error, /เริ่มลงมติ/);
  const m2 = (await sec('POST', '/meetings', { date: '2026-07-15' })).b, wg = await login(2001), send = async (b) => (await wg('POST', `/requests/${hw}/decide`, { to: 'committee', ...b })).b, ag = async (x) => (await sec('GET', `/meetings/${x.id}`)).b.agenda.map((y) => y.id);
  assert.equal((await sec('POST', `/meetings/${m.id}/agenda`, { request_id: lan, move_to: m.id })).s, 400);
  await sec('POST', `/meetings/${m.id}/agenda`, { request_id: lan, move_to: m2.id }); assert.deepEqual([await ag(m), await ag(m2)], [[], [lan]]);
  r = (await sec('GET', `/requests/${lan}`)).b; assert.equal(r.items[0].resolution, null); assert.match(r.logs[0].note, /ไปครั้งที่/);
  r = await send({ meeting_id: m.id }); assert.equal(r.status, 'agenda'); assert.equal(r.meeting.id, m.id); assert.equal((await send({ meeting_id: 999 })).error, 'ไม่พบการประชุม');
  assert.equal((await send({ meeting_id: m2.id })).meeting.id, m2.id); r = await pick(hw, 'direct'); assert.equal(r.status, 'direct'); assert.equal(r.meeting, null);
  await send({ meeting_id: m.id }); assert.equal((await send({})).status, 'queue'); await pick(hw, 'return', 'แก้'); await h('POST', `/requests/${hw}/submit`);
  const add = (u, q, b = Buffer.from('x')) => u('POST', '/refs?' + new URLSearchParams(q), null, b);
  assert.equal((await add(h, { kind: 'notice', title: 'ก', name: 'a.pdf' })).s, 403); assert.equal((await add(adm, { kind: 'notice', title: '', name: 'a.pdf' })).b.error, 'ยังไม่ได้ตั้งชื่อ');
  assert.equal((await add(adm, { kind: 'doc', title: 'ก', name: 'a.html' })).s, 400); assert.equal((await add(adm, { kind: 'image', title: 'ก', name: 'a.pdf' })).s, 400);
  const [rf] = (await add(adm, { kind: 'notice', title: 'ประกาศ', name: 'a.pdf' })).b; assert.equal((await h('GET', '/refs')).b[0].title, 'ประกาศ'); assert.equal((await fetch(base + `/refs/${rf.id}/file`)).status, 401);
  assert.equal((await h('DELETE', '/refs/' + rf.id)).s, 403); assert.equal((await adm('DELETE', '/refs/' + rf.id)).b.length, 0);
  const u = (await adm('GET', '/users')).b.find((x) => x.name === 'ผู้ดูแล');
  assert.deepEqual((await adm('PUT', `/users/${u.id}`, { ...u, roles: ['admin', 'wg'] })).b.find((x) => x.id === u.id).roles, ['admin', 'wg']);
  assert.equal((await adm('POST', `/requests/${hw}/decide`, { to: 'direct' })).s, 200);
  assert.equal((await h('GET', '/requests?all=1')).s, 403); assert.equal((await sec('GET', '/requests')).b.length, 0); assert.ok((await sec('GET', '/requests?all=1')).b.some((x) => x.id === hw));
});

test('สิทธิ์และการตรวจข้อมูล', async () => {
  const h = await login(1001), h2 = await login(1002), wg = await login(2001);
  const { b } = await h('POST', '/requests', body('พล 1/1', [item({ price: 9999 })]));
  assert.equal((await h2('GET', `/requests/${b.id}`)).s, 404); assert.equal((await wg('GET', `/requests/${b.id}`)).s, 404);
  const e = (await h('POST', `/requests/${b.id}/submit`)).b.error; for (const x of [/แนบหนังสือ/, /รูปถ่ายสถานที่ติดตั้ง/, /รูปถ่ายหน้างาน/, /ใช้แล้ว/]) assert.match(e, x);
  assert.equal((await wg('POST', '/requests', body('x', []))).s, 403); assert.equal((await h('GET', '/meetings')).s, 403); assert.equal((await h('GET', '/users')).s, 403);
  const id = await submit(h, 'พล 1/9', [item()]);
  assert.equal((await h('PUT', `/requests/${id}`, body('x', []))).s, 409);
  await pick(id, 'return', 'แก้'); assert.equal((await h('POST', `/requests/${id}/submit`)).b.status, 'wg');
  assert.equal((await fetch(base + '/logout', { method: 'POST' })).status, 403);
});
