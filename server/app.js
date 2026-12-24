import express from 'express';
import { readFileSync, writeFileSync, existsSync, unlinkSync } from 'node:fs';
import { join, extname } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { all, get, run, tx, addUser, checkPin, FILES_DIR } from './db.js';
import { LIMITS, CATEGORIES, evaluate, itemProblems, fiscalYear } from './rules.js';

const standards = JSON.parse(readFileSync(join(import.meta.dirname, 'standards-2569-10.json'), 'utf8'));
const stdById = new Map(standards.map((s) => [s.id, s]));
const ROLES = ['admin', 'head', 'wg', 'secretary', 'committee'];
// go = จัดหาต่อ, end = จบเรื่อง, info = รอผู้ขอส่งข้อมูลแล้วกลับเข้าวาระ
const RES = { approve: ['เห็นชอบ', 'go'], revise: ['เห็นชอบและขอให้แก้ไข', 'go'], reject: ['ไม่เห็นชอบ', 'end'], info: ['รอข้อมูลเพิ่มเติม', 'info'], other_go: ['อื่นๆ (ดำเนินการต่อ)', 'go'], other_end: ['อื่นๆ (จบเรื่อง)', 'end'] };
const outcome = (i) => RES[i.resolution]?.[1];
const REQ_FILES = ['letter', 'plan', 'quote', 'repair', 'photo', 'need', 'other'], PICS = { photo: 'รูปถ่ายสถานที่ติดตั้ง', need: 'รูปถ่ายหน้างานขณะปฏิบัติงาน' };
const now = () => new Date().toISOString();
const today = () => new Date().toLocaleDateString('sv-SE');
const isDate = (s) => /^\d{4}-\d\d-\d\d$/.test(s || '') && !isNaN(new Date(s)) && new Date(s).toISOString().startsWith(s);
const str = (v, n = 4000) => String(v ?? '').trim().slice(0, n);
class Bad extends Error { constructor(m, code = 400) { super(m); this.code = code; } }
const need = (ok, m, code) => { if (!ok) throw new Bad(m, code); };
const log = (rid, u, action, note = '') => run('INSERT INTO logs(request_id,user_id,action,note,at) VALUES(?,?,?,?,?)', rid, u.id, action, note, now());
const pub = (u) => ({ id: u.id, name: u.name, position: u.position, dept: u.dept, roles: JSON.parse(u.roles), active: !!u.active });
const has = (u, ...r) => r.some((x) => u.roles.includes(x));

export const app = express();
app.disable('x-powered-by');
app.use((q, s, n) => { s.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'same-origin' }); n(); });
app.use('/api', (q, s, n) => {
  s.set('Cache-Control', 'no-store');
  // กัน CSRF: คำขอที่เปลี่ยนข้อมูลต้องมี header ที่ฟอร์มข้ามเว็บส่งไม่ได้
  if (q.method !== 'GET' && q.get('X-App') !== 'asset-request') return s.status(403).json({ error: 'คำขอไม่ถูกต้อง' });
  n();
});
app.use(express.json({ limit: '500kb' }));
const cookie = (q) => /(?:^|;\s*)ar_sid=([a-f0-9]{64})/.exec(q.headers.cookie || '')?.[1];

const fails = new Map();
app.post('/api/login', (q, s) => {
  const cid = str(q.body?.cid).replace(/\D/g, ''), pin = str(q.body?.pin), key = q.socket.remoteAddress + '|' + cid;
  const f = fails.get(key);
  need(!(f?.n >= 5 && f.until > Date.now()), 'ใส่รหัสผิดเกิน 5 ครั้ง ลองใหม่ใน 15 นาที', 429);
  const u = get('SELECT * FROM users WHERE cid=? AND active=1', cid);
  if (!u || !checkPin(pin, u.pin)) {
    if (fails.size > 5000) fails.clear();
    fails.set(key, { n: (f?.until > Date.now() ? f.n : 0) + 1, until: Date.now() + 9e5 });
    throw new Bad('เลข 13 หลักหรือรหัส 4 ตัวท้ายไม่ถูกต้อง', 401);
  }
  fails.delete(key);
  const token = randomBytes(32).toString('hex');
  run('DELETE FROM sessions WHERE expires<?', Date.now());
  run('INSERT INTO sessions VALUES(?,?,?)', token, u.id, Date.now() + 288e5);
  s.cookie('ar_sid', token, { httpOnly: true, sameSite: 'strict', maxAge: 288e5 });
  s.json(pub(u));
});
app.post('/api/logout', (q, s) => { run('DELETE FROM sessions WHERE token=?', cookie(q) || ''); s.clearCookie('ar_sid'); s.json({}); });
app.use('/api', (q, s, n) => {
  const u = get('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>? AND u.active=1', cookie(q) || '', Date.now());
  need(u, 'กรุณาเข้าสู่ระบบ', 401); q.user = pub(u); n();
});
const only = (...r) => (q, s, n) => { need(has(q.user, ...r), 'บัญชีนี้ไม่มีสิทธิ์ทำรายการนี้', 403); n(); };

app.get('/api/me', (q, s) => s.json(q.user));
app.get('/api/ref', (q, s) => s.json({ standards, categories: CATEGORIES, limits: LIMITS }));

// รายการที่แยกไปรอข้อมูลยังนับวงเงินรวมกับคำขอเดิม เส้นทางอำนาจอนุมัติจึงไม่เปลี่ยน
function itemsOf(id) {
  const e = evaluate(all('SELECT * FROM items WHERE request_id IN (SELECT b.id FROM requests a JOIN requests b ON COALESCE(b.root_id,b.id)=COALESCE(a.root_id,a.id) WHERE a.id=?) ORDER BY id', id), stdById);
  const items = e.items.filter((i) => i.request_id === Number(id)); if (items.length === e.items.length) return e;
  const sum = (f) => items.filter(f).reduce((s, i) => s + i.amount, 0);
  return { items, level: e.level, total: sum(() => true), systemTotal: sum((i) => i.need), nonStdTotal: LIMITS.useStandard ? sum((i) => i.need && i.match !== 'match') : 0 };
}
function load(id, u) {
  const r = get(`SELECT r.*, u.name requester, u.position requester_position FROM requests r JOIN users u ON u.id=r.requester_id WHERE r.id=?`, id);
  need(r && (r.requester_id === u.id || (r.status !== 'draft' && has(u, 'admin', 'wg', 'secretary', 'committee'))), 'ไม่พบคำขอนี้', 404);
  return r;
}
// คำขอเคยเข้าประชุมรอบไหนบ้าง ดูจากรายงานที่ปิดแล้ว (เทียบด้วยรายการ เพราะคำขออาจถูกแยก)
function roundMap() {
  const byItem = new Map();
  for (const m of all("SELECT id,no,fy,date,agenda FROM meetings WHERE status='closed' AND agenda IS NOT NULL ORDER BY date,id"))
    for (const r of JSON.parse(m.agenda)) for (const i of r.items) byItem.set(i.id, [...(byItem.get(i.id) || []), { id: m.id, no: m.no, fy: m.fy, date: m.date }]);
  return byItem;
}
function roundsOf(id, map = roundMap(), closedOnly = false) {
  const seen = new Map(all('SELECT id FROM items WHERE request_id=?', id).flatMap((i) => map.get(i.id) || []).map((m) => [m.id, m]));
  const cur = !closedOnly && get('SELECT m.id,m.no,m.fy,m.date FROM requests r JOIN meetings m ON m.id=r.meeting_id WHERE r.id=?', id); if (cur) seen.set(cur.id, cur);
  return [...seen.values()];
}
const due = (r) => r.submitted_at && ['wg', 'queue', 'agenda'].includes(r.status)
  ? LIMITS.considerDays - Math.floor((Date.now() - new Date(r.submitted_at)) / 864e5) : null;
const full = (r, u) => ({
  ...r, ...itemsOf(r.id), daysLeft: due(r), rounds: roundsOf(r.id), met: roundsOf(r.id, undefined, true).length > 0,
  ruleLevel: evaluate(all('SELECT * FROM items WHERE request_id=?', r.id).map((i) => ({ ...i, need_override: null })), stdById).level, // ตามระเบียบล้วน ไม่นับผลที่คณะทำงานเลือก
  meeting: r.meeting_id ? get('SELECT id,no,fy,date,time,place,status,closed_at FROM meetings WHERE id=?', r.meeting_id) : null,
  files: all('SELECT f.id,f.kind,f.name,f.size,f.at,u.name by_name FROM files f JOIN users u ON u.id=f.user_id WHERE request_id=? ORDER BY f.id', r.id),
  logs: all('SELECT l.*,u.name FROM logs l LEFT JOIN users u ON u.id=l.user_id WHERE request_id=? ORDER BY l.id DESC', r.id),
  canEdit: r.requester_id === u.id && ['draft', 'returned'].includes(r.status),
});

app.get('/api/requests', (q, s) => {
  // ปกติเห็นเฉพาะคำขอของตัวเอง ?all=1 คือหน้าคณะทำงาน เห็นทุกเรื่องที่ส่งแล้ว
  const wide = q.query.all === '1'; need(!wide || has(q.user, 'admin', 'wg', 'secretary', 'committee'), 'บัญชีนี้ไม่มีสิทธิ์ดูคำขอทั้งหมด', 403);
  const rows = all(`SELECT r.*,u.name requester,m.no m_no,m.fy m_fy,m.date m_date,(SELECT MAX(at) FROM logs l WHERE l.request_id=r.id) last_at
    FROM requests r JOIN users u ON u.id=r.requester_id LEFT JOIN meetings m ON m.id=r.meeting_id
    WHERE CASE WHEN ? THEN r.status<>'draft' ELSE r.requester_id=? END ORDER BY r.id DESC`, wide ? 1 : 0, q.user.id);
  const map = roundMap();
  s.json(rows.map((r) => { const e = itemsOf(r.id); return { ...r, total: e.total, level: e.level, itemNames: e.items.map((i) => i.name), daysLeft: due(r), results: r.status === 'decided' ? [...new Set(e.items.map((i) => i.resolution).filter(Boolean))] : [], rounds: roundsOf(r.id, map) }; }));
});
app.get('/api/requests/:id', (q, s) => s.json(full(load(q.params.id, q.user), q.user)));

function cleanItem(b) {
  need(CATEGORIES[b.category], 'ประเภทรายการไม่ถูกต้อง');
  const std = CATEGORIES[b.category].std ? stdById.get(Number(b.std_id)) : null;
  const i = { category: b.category, std_id: std?.id ?? null, name: str(b.name, 400), spec: str(b.spec), spec_level: ['higher', 'lower'].includes(b.spec_level) ? b.spec_level : 'equal',
    qty: Number(b.qty), unit: str(b.unit, 40) || 'หน่วย', price: Number(b.price), acquire: ['expand', 'replace'].includes(b.acquire) ? b.acquire : 'new',
    old_asset_no: str(b.old_asset_no, 100), old_year: Number(b.old_year) || null, reason: str(b.reason) };
  need(Number.isInteger(i.qty) && i.qty >= 0 && i.qty < 1e6 && Number.isFinite(i.price) && i.price >= 0 && i.price < 1e12, `จำนวนหรือราคาไม่ถูกต้อง: ${i.name}`);
  return i;
}
function saveNeed(id, b) {
  const n = ['staff_count', 'pc_count', 'printer_count'].map((k) => { if (b[k] === '' || b[k] == null) return null; const v = Number(b[k]); need(Number.isInteger(v) && v >= 0 && v < 1e5, 'จำนวนเจ้าหน้าที่ คอมพิวเตอร์ และเครื่องพิมพ์ ต้องเป็นจำนวนเต็ม'); return v; });
  run('UPDATE requests SET staff_count=?,pc_count=?,printer_count=?,workload=? WHERE id=?', ...n, str(b.workload), id);
}
function saveBody(id, b) {
  need(Array.isArray(b.items) && b.items.length <= 100, 'รายการไม่ถูกต้อง');
  const items = b.items.map(cleanItem);
  const L = (v) => b.has_letter ? v : ''; // ไม่มีหนังสือภายใน ไม่เก็บเลขที่ วันที่ และเรื่อง
  need(!L(b.doc_date) || isDate(b.doc_date), 'วันที่หนังสือไม่ถูกต้อง');
  need(['', 'in', 'out'].includes(b.plan || ''), 'กรุณาเลือกในแผนหรือนอกแผน');
  run('UPDATE requests SET plan=? WHERE id=?', b.plan || '', id);
  run('UPDATE requests SET has_letter=?,doc_no=?,doc_date=?,title=?,reason=?,budget=?,location=?,phone=? WHERE id=?', b.has_letter ? 1 : 0, str(L(b.doc_no), 100), str(L(b.doc_date)), str(L(b.title), 300), str(b.reason), str(b.budget, 100), str(b.location, 500), str(b.phone, 50), id);
  saveNeed(id, b);
  run('DELETE FROM items WHERE request_id=?', id);
  for (const i of items) run('INSERT INTO items(request_id,category,std_id,name,spec,spec_level,qty,unit,price,acquire,old_asset_no,old_year,reason) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)', id, ...Object.values(i));
}
app.post('/api/requests', only('head'), (q, s) => {
  const id = tx(() => {
    const fy = fiscalYear(today());
    const last = get('SELECT req_no FROM requests WHERE req_no LIKE ? ORDER BY req_no DESC LIMIT 1', `AR${fy}-%`);
    const no = `AR${fy}-${String((last ? Number(last.req_no.split('-')[1]) : 0) + 1).padStart(4, '0')}`;
    const rid = run('INSERT INTO requests(req_no,requester_id,dept,created_at) VALUES(?,?,?,?)', no, q.user.id, q.user.dept || '-', now()).lastInsertRowid;
    saveBody(rid, q.body); log(rid, q.user, 'สร้างคำขอ'); return rid;
  });
  s.json(full(load(id, q.user), q.user));
});
const mine = (q) => { const r = load(q.params.id, q.user); need(r.requester_id === q.user.id && ['draft', 'returned'].includes(r.status), 'คำขอนี้แก้ไขไม่ได้ในสถานะปัจจุบัน', 409); return r; };
app.put('/api/requests/:id', only('head'), (q, s) => { const r = mine(q); tx(() => saveBody(r.id, q.body)); s.json(full(load(r.id, q.user), q.user)); });
app.delete('/api/requests/:id', only('head'), (q, s) => {
  const r = mine(q); need(r.status === 'draft', 'ลบได้เฉพาะฉบับร่าง', 409);
  const fs = all('SELECT stored FROM files WHERE request_id=?', r.id); run('DELETE FROM requests WHERE id=?', r.id);
  for (const f of fs) if (existsSync(join(FILES_DIR, f.stored))) unlinkSync(join(FILES_DIR, f.stored));
  s.json({});
});
app.post('/api/requests/:id/submit', only('head'), (q, s) => {
  const r = mine(q), e = itemsOf(r.id), p = [];
  for (const [k, l] of [...(r.has_letter ? [['doc_no', 'เลขที่หนังสือภายใน'], ['doc_date', 'วันที่หนังสือ'], ['title', 'เรื่อง']] : []), ['location', 'สถานที่ติดตั้ง'], ['phone', 'เบอร์ติดต่อ'], ['reason', 'เหตุผลความจำเป็น']]) if (!r[k]) p.push(`ยังไม่ได้ใส่${l}`);
  const has1 = (k) => get('SELECT id FROM files WHERE request_id=? AND kind=?', r.id, k);
  if (r.has_letter && !has1('letter')) p.push('ยังไม่ได้แนบหนังสือภายใน');
  if (!r.has_letter && has1('letter')) p.push('แนบหนังสือภายในไว้ แต่ไม่ได้ติ๊กว่ามีหนังสือ ให้ติ๊กหรือลบไฟล์');
  for (const [k, l] of Object.entries(PICS)) if (!has1(k)) p.push(`ยังไม่ได้แนบ${l}`);
  if (e.items.some((i) => i.acquire === 'replace') && !has1('repair')) p.push('มีรายการทดแทน ต้องแนบใบงานช่าง');
  if (!r.plan) p.push('ยังไม่ได้เลือกในแผนหรือนอกแผน');
  if (r.plan === 'in' && !has1('plan')) p.push('อยู่ในแผน ต้องแนบเอกสารอนุมัติแผน');
  if (!e.items.length) p.push('ยังไม่มีรายการที่ขอ');
  e.items.forEach((i, n) => itemProblems(i, stdById.get(i.std_id)).forEach((x) => p.push(`รายการที่ ${n + 1}: ${x}`)));
  const dup = r.doc_no && get("SELECT req_no FROM requests WHERE doc_no=? AND id<>? AND status<>'draft'", r.doc_no, r.id);
  if (dup) p.push(`เลขที่หนังสือนี้ใช้แล้วในคำขอ ${dup.req_no}`);
  need(!p.length, p.join('\n'));
  tx(() => { run("UPDATE requests SET status='wg',submitted_at=?,round=round+? WHERE id=?", now(), r.status === 'returned' ? 1 : 0, r.id); log(r.id, q.user, r.status === 'returned' ? 'แก้ไขและส่งใหม่' : 'ส่งคำขอให้คณะทำงาน'); });
  s.json(full(load(r.id, q.user), q.user));
});

const EXT = { '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.docx': 'application/octet-stream', '.xlsx': 'application/octet-stream' };
app.post('/api/requests/:id/files', express.raw({ type: () => true, limit: '20mb' }), (q, s) => {
  const r = load(q.params.id, q.user), kind = str(q.query.kind), name = str(q.query.name, 200).replace(/[\\/\r\n]/g, '_'), ext = extname(name).toLowerCase();
  need(REQ_FILES.includes(kind), 'ชนิดเอกสารไม่ถูกต้อง'); if (r.status === 'info') need(r.requester_id === q.user.id, 'เฉพาะผู้ขอ', 403); else mine(q);
  need(!PICS[kind] || ['.jpg', '.jpeg', '.png'].includes(ext), `${PICS[kind]} ต้องเป็นไฟล์ JPG หรือ PNG`);
  need(EXT[ext], 'รองรับไฟล์ PDF, JPG, PNG, DOCX, XLSX'); need(Buffer.isBuffer(q.body) && q.body.length, 'ไฟล์ว่าง');
  const stored = randomUUID() + ext; writeFileSync(join(FILES_DIR, stored), q.body);
  run('INSERT INTO files(request_id,kind,name,stored,size,user_id,at) VALUES(?,?,?,?,?,?,?)', r.id, kind, name, stored, q.body.length, q.user.id, now());
  log(r.id, q.user, 'แนบไฟล์', name); s.json(full(load(r.id, q.user), q.user));
});
app.get('/api/files/:id', (q, s) => {
  const f = get('SELECT * FROM files WHERE id=?', q.params.id); need(f, 'ไม่พบไฟล์', 404); load(f.request_id, q.user);
  sendStored(s, f);
});
function sendStored(s, f) {
  const t = EXT[extname(f.stored)];
  s.set({ 'Content-Type': t, 'Content-Disposition': `${t.startsWith('application/octet') ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(f.name)}` });
  s.sendFile(f.stored, { root: FILES_DIR });
}
app.delete('/api/requests/:id/files/:fid', only('head'), (q, s) => {
  const o = load(q.params.id, q.user), r = o.status === 'info' && o.requester_id === q.user.id ? o : mine(q);
  const f = get('SELECT * FROM files WHERE id=? AND request_id=?', q.params.fid, r.id); need(f, 'ไม่พบไฟล์', 404);
  if (r.status === 'info') need(f.at > get('SELECT closed_at c FROM meetings WHERE id=?', r.meeting_id).c, 'ลบเอกสารที่ที่ประชุมพิจารณาไปแล้วไม่ได้', 409);
  run('DELETE FROM files WHERE id=?', f.id); if (!get('SELECT 1 x FROM files WHERE stored=?', f.stored) && existsSync(join(FILES_DIR, f.stored))) unlinkSync(join(FILES_DIR, f.stored));
  log(r.id, q.user, 'ลบไฟล์แนบ', f.name); s.json(full(load(r.id, q.user), q.user));
});

// ---- คณะทำงาน ----
const inState = (q, ...st) => { const r = load(q.params.id, q.user); need(st.includes(r.status), 'สถานะคำขอเปลี่ยนไปแล้ว กรุณาเปิดหน้านี้ใหม่', 409); return r; };
// บรรจุเข้าวาระ หรือย้ายรอบ / นำออก (m = null) มติที่กรอกค้างไว้ถูกล้าง
function setAgenda(r, m, u) {
  const from = r.meeting_id && r.status === 'agenda' ? get('SELECT no,fy FROM meetings WHERE id=?', r.meeting_id) : null, name = (x) => `ครั้งที่ ${x.no}/${x.fy}`;
  run('UPDATE requests SET meeting_id=?,status=? WHERE id=?', m?.id ?? null, m ? 'agenda' : 'queue', r.id);
  run("UPDATE items SET resolution=NULL,resolution_note='',approved_qty=NULL WHERE request_id=?", r.id);
  if (from && m) log(r.id, u, 'เลื่อนวาระประชุม', `จาก${name(from)} ไป${name(m)}`); else if (m) log(r.id, u, 'บรรจุเข้าวาระประชุม', name(m)); else if (from) log(r.id, u, 'นำออกจากวาระ', name(from));
}
// เลือกผล: direct ไม่ต้องผ่านคณะกรรมการ, committee ส่งเข้าคณะกรรมการ (ระบุ meeting_id แล้วบรรจุวาระทันที), return ส่งกลับผู้ขอ
// เปลี่ยนผลหรือรอบได้จนกว่าเลขานุการเริ่มลงมติ เรื่องที่เคยเข้าประชุมแล้วเลือกได้แค่รอบประชุม
app.post('/api/requests/:id/decide', only('wg'), (q, s) => {
  const r = inState(q, 'wg', 'direct', 'queue', 'agenda'), c = str(q.body?.comment), to = q.body?.to;
  need(['direct', 'committee', 'return'].includes(to), 'กรุณาเลือกผลการพิจารณา'); const met = roundsOf(r.id, undefined, true).length > 0;
  need(!met || to === 'committee', 'เรื่องนี้เข้าประชุมแล้ว เลือกได้เฉพาะรอบประชุม', 409);
  need(r.status !== 'agenda' || !get('SELECT 1 x FROM items WHERE request_id=? AND resolution IS NOT NULL', r.id), 'เลขานุการเริ่มลงมติเรื่องนี้แล้ว ให้เลื่อนวาระจากหน้าการประชุม', 409);
  const m = to === 'committee' && q.body.meeting_id ? openMeeting(q.body.meeting_id) : null; need(!m || r.status !== 'agenda' || m.id !== r.meeting_id, 'เรื่องนี้อยู่ในรอบประชุมนี้แล้ว', 409);
  need(to !== 'return' || c, 'ต้องระบุเรื่องที่ให้แก้ไข');
  tx(() => {
    const set = (v) => run('UPDATE items SET need_override=? WHERE request_id=?', v, r.id), again = to === 'committee' && ['queue', 'agenda'].includes(r.status);
    let rule; if (!met) { set(null); rule = itemsOf(r.id).level !== 'none'; if (to === 'direct') set(0); else if (to === 'committee' && !rule) set(1); }
    if (to !== 'committee') run('UPDATE requests SET status=?,meeting_id=NULL WHERE id=?', to === 'direct' ? 'direct' : 'returned', r.id);
    if (!again || c) log(r.id, q.user, { direct: 'คณะทำงาน: ไม่ต้องผ่านคณะกรรมการ', committee: 'คณะทำงาน: ส่งเข้าคณะกรรมการ', return: 'คณะทำงานส่งกลับแก้ไข' }[to], [c, to === 'direct' && rule && 'ตามระเบียบเรื่องนี้ต้องเข้าคณะกรรมการ'].filter(Boolean).join('\n'));
    if (to === 'committee') setAgenda(r, m, q.user);
  });
  s.json(full(load(r.id, q.user), q.user));
});

// ---- ประชุม ----
const seeMeetings = only('admin', 'wg', 'secretary', 'committee');
const meeting = (id) => { const m = get('SELECT * FROM meetings WHERE id=?', id); need(m, 'ไม่พบการประชุม', 404); return { ...m, attendees: JSON.parse(m.attendees) }; };
const openMeeting = (id) => { const m = meeting(id); need(m.status === 'planned', 'ปิดการประชุมแล้ว แก้ไขไม่ได้', 409); return m; };
const members = () => all('SELECT * FROM users WHERE active=1').map(pub).filter((u) => has(u, 'committee'));
function fullMeeting(id) {
  const m = meeting(id);
  // ปิดประชุมแล้วใช้ฉบับที่บันทึกไว้ เพราะบางเรื่องอาจกลับเข้าประชุมครั้งถัดไป
  const agenda = m.agenda ? JSON.parse(m.agenda) : all('SELECT r.*,u.name requester FROM requests r JOIN users u ON u.id=r.requester_id WHERE meeting_id=? ORDER BY r.submitted_at', id).map((r) => ({ ...r, ...itemsOf(r.id) }));
  const cm = m.status === 'closed' ? all('SELECT * FROM users').map(pub).filter((u) => m.attendees.includes(u.id)) : members();
  const cut = m.date && new Date(m.date + 'T00:00:00Z'); if (cut) cut.setUTCDate(cut.getUTCDate() - LIMITS.agendaCutoffDays);
  return { ...m, agenda, members: cm, quorum: Math.ceil(members().length / 2), cutoff: cut ? cut.toISOString().slice(0, 10) : '' };
}
app.get('/api/meetings', seeMeetings, (q, s) => s.json(all('SELECT id,no,fy,date,time,place,status,COALESCE(json_array_length(agenda),(SELECT COUNT(*) FROM requests r WHERE r.meeting_id=m.id)) n FROM meetings m ORDER BY date DESC')));
app.get('/api/meetings/:id', seeMeetings, (q, s) => s.json(fullMeeting(q.params.id)));
app.post('/api/meetings', only('secretary'), (q, s) => {
  const d = str(q.body?.date); need(isDate(d), 'กรุณาเลือกวันประชุม');
  const fy = fiscalYear(d), no = q.body.no ? Number(q.body.no) : (get('SELECT MAX(no) n FROM meetings WHERE fy=?', fy).n || 0) + 1;
  need(Number.isInteger(no) && no > 0 && no < 1000, 'ครั้งที่ประชุมไม่ถูกต้อง'); need(!get('SELECT id FROM meetings WHERE no=? AND fy=?', no, fy), `มีการประชุมครั้งที่ ${no}/${fy} แล้ว`);
  s.json(fullMeeting(run('INSERT INTO meetings(no,fy,date,time,place) VALUES(?,?,?,?,?)', no, fy, d, str(q.body.time, 50), str(q.body.place, 200)).lastInsertRowid));
});
app.put('/api/meetings/:id', only('secretary'), (q, s) => {
  const m = openMeeting(q.params.id), b = q.body || {}, d = str(b.date); need(isDate(d), 'วันประชุมไม่ถูกต้อง');
  need(fiscalYear(d) === m.fy, 'เลื่อนข้ามปีงบประมาณไม่ได้ ให้สร้างการประชุมใหม่');
  const ids = new Set(members().map((u) => u.id));
  const votable = new Map(fullMeeting(m.id).agenda.flatMap((r) => r.items.filter((i) => i.need).map((i) => [i.id, i])));
  tx(() => {
    run('UPDATE meetings SET date=?,time=?,place=?,summary=?,attendees=? WHERE id=?', d, str(b.time, 50), str(b.place, 200), str(b.summary, 20000), JSON.stringify((b.attendees || []).filter((x) => ids.has(x))), m.id);
    for (const x of b.resolutions || []) {
      need(votable.has(x.id), 'รายการนี้ไม่ได้อยู่ในวาระ', 404); need(Object.hasOwn(RES, x.resolution), 'มติไม่ถูกต้อง');
      const i = votable.get(x.id), qty = outcome(x) !== 'go' ? null : x.approved_qty == null ? i.qty : Number(x.approved_qty);
      need(qty === null || (Number.isInteger(qty) && qty > 0 && qty <= i.qty), `จำนวนที่อนุมัติของ ${i.name} ต้องอยู่ระหว่าง 1 ถึง ${i.qty}`);
      run('UPDATE items SET resolution=?,resolution_note=?,approved_qty=? WHERE id=?', x.resolution, str(x.note), qty, x.id);
    }
  });
  s.json(fullMeeting(m.id));
});
// การประชุมที่นำเข้าย้อนหลังโดยไม่ทราบวัน ใส่วันได้ครั้งเดียว
app.put('/api/meetings/:id/date', only('secretary'), (q, s) => {
  const m = meeting(q.params.id), d = str(q.body?.date); need(!m.date, 'การประชุมนี้มีวันที่แล้ว', 409);
  need(isDate(d) && d <= today(), 'กรุณาใส่วันประชุม และต้องไม่เกินวันนี้'); need(fiscalYear(d) === m.fy, `วันประชุมต้องอยู่ในปีงบประมาณ ${m.fy}`);
  run('UPDATE meetings SET date=? WHERE id=?', d, m.id); s.json(fullMeeting(m.id));
});
app.post('/api/meetings/:id/agenda', only('secretary'), (q, s) => {
  const m = openMeeting(q.params.id), r = get('SELECT * FROM requests WHERE id=?', q.body?.request_id); need(r, 'ไม่พบคำขอ', 404);
  tx(() => {
    if (q.body.remove || q.body.move_to) {
      need(r.meeting_id === m.id && r.status === 'agenda', 'คำขอไม่ได้อยู่ในวาระนี้', 409);
      const to = q.body.move_to ? openMeeting(q.body.move_to) : null; need(to?.id !== m.id, 'กรุณาเลือกรอบประชุมอื่น');
      setAgenda(r, to, q.user);
    } else { need(r.status === 'queue', 'คำขอนี้ไม่ได้รอเข้าวาระ', 409); setAgenda(r, m, q.user); }
  });
  s.json(fullMeeting(m.id));
});
// แยกรายการที่รอข้อมูลเป็นคำขอลูก รายการที่เห็นชอบแล้วจึงเดินต่อได้
function splitOff(r, items) {
  const root = r.root_id || r.id, base = get('SELECT req_no FROM requests WHERE id=?', root).req_no, k = get('SELECT COUNT(*) n FROM requests WHERE root_id=?', root).n + 2;
  const cols = 'requester_id,dept,doc_no,doc_date,title,reason,budget,location,phone,round,meeting_id,created_at,submitted_at,staff_count,pc_count,printer_count,workload,has_letter,plan,source,source_note';
  const id = run(`INSERT INTO requests(req_no,root_id,status,${cols}) SELECT ?,?,'info',${cols} FROM requests WHERE id=?`, `${base}-${k}`, root, r.id).lastInsertRowid;
  for (const i of items) run('UPDATE items SET request_id=? WHERE id=?', id, i.id);
  run('INSERT INTO files(request_id,kind,name,stored,size,user_id,at) SELECT ?,kind,name,stored,size,user_id,at FROM files WHERE request_id=? ORDER BY id', id, r.id);
  return id;
}
app.post('/api/meetings/:id/close', only('secretary'), (q, s) => {
  openMeeting(q.params.id); const m = fullMeeting(q.params.id), p = [];
  if (m.date > today()) p.push('ยังไม่ถึงวันประชุม');
  if (!m.agenda.length) p.push('ยังไม่มีเรื่องในวาระ');
  if (m.attendees.length < Math.max(1, m.quorum)) p.push(`ผู้เข้าประชุมไม่ครบองค์ประชุม (ต้องมีอย่างน้อย ${m.quorum} คน)`);
  for (const r of m.agenda) for (const i of r.items.filter((x) => x.need)) {
    if (!i.resolution) p.push(`${r.doc_no || r.req_no}: ${i.name} ยังไม่ได้ลงมติ`);
    else if (i.resolution !== 'approve' && !i.resolution_note) p.push(`${r.doc_no || r.req_no}: ${i.name} ต้องระบุ${{ revise: 'เรื่องที่ให้แก้ไข', reject: 'เหตุผลที่ไม่เห็นชอบ', info: 'ข้อมูลที่ต้องการเพิ่ม' }[i.resolution] || 'รายละเอียดมติ'}`);
  }
  need(!p.length, p.join('\n'));
  tx(() => {
    run("UPDATE meetings SET status='closed',closed_at=?,agenda=? WHERE id=?", now(), JSON.stringify(m.agenda), m.id);
    for (const r of m.agenda) {
      const wait = r.items.filter((i) => i.need && outcome(i) === 'info'), rest = r.items.filter((i) => !wait.includes(i)), n = rest.filter((i) => i.need);
      const note = (x) => [`ครั้งที่ ${m.no}/${m.fy}`, ...x.filter((i) => i.need).map((i) => `${i.name}: ${RES[i.resolution][0]}${i.approved_qty ? ` ${i.approved_qty} ${i.unit}` : ''}${i.resolution_note ? ` (${i.resolution_note})` : ''}`)].join('\n');
      if (wait.length && rest.length) { const c = splitOff(r, wait); log(c, q.user, 'ที่ประชุมลงมติ', note(wait)); log(r.id, q.user, 'แยกรายการที่รอข้อมูลเพิ่มเติม', get('SELECT req_no FROM requests WHERE id=?', c).req_no); }
      const st = !rest.length ? 'info' : n.some((i) => i.resolution === 'revise') ? 'amend' : 'decided';
      run('UPDATE requests SET status=? WHERE id=?', st, r.id); log(r.id, q.user, 'ที่ประชุมลงมติ', note(rest.length ? rest : wait));
    }
  });
  s.json(fullMeeting(m.id));
});

// ---- หลังมติ ----
app.post('/api/requests/:id/amend', only('head'), (q, s) => {
  const r = inState(q, 'amend'), c = str(q.body?.comment); need(r.requester_id === q.user.id, 'เฉพาะผู้ขอ', 403); need(c, 'ต้องระบุว่าแก้ไขอะไรแล้ว');
  tx(() => { run("UPDATE requests SET status='decided' WHERE id=?", r.id); log(r.id, q.user, 'แก้ไขตามมติแล้ว', c); }); s.json(full(load(r.id, q.user), q.user));
});
app.post('/api/requests/:id/info', only('head'), (q, s) => {
  const r = inState(q, 'info'), c = str(q.body?.comment); need(r.requester_id === q.user.id, 'เฉพาะผู้ขอ', 403); need(c, 'ต้องระบุว่าส่งข้อมูลอะไรเพิ่ม');
  tx(() => {
    saveNeed(r.id, q.body); run("UPDATE items SET resolution=NULL,resolution_note='',approved_qty=NULL WHERE request_id=?", r.id);
    run("UPDATE requests SET status='queue',meeting_id=NULL WHERE id=?", r.id); log(r.id, q.user, 'ส่งข้อมูลเพิ่มเติม รอเข้าวาระครั้งถัดไป', c);
  });
  s.json(full(load(r.id, q.user), q.user));
});
// ---- หนังสืออ้างอิงและประกาศ: ผู้ดูแลระบบเพิ่มและลบ ทุกคนที่เข้าระบบอ่านได้ ----
const REF_KINDS = ['notice', 'doc', 'image'];
const refList = () => all('SELECT id,kind,title,name,size,at FROM refs ORDER BY id DESC');
const refOf = (id) => { const f = get('SELECT * FROM refs WHERE id=?', id); need(f, 'ไม่พบเอกสาร', 404); return f; };
app.get('/api/refs', (q, s) => s.json(refList()));
app.get('/api/refs/:id/file', (q, s) => sendStored(s, refOf(q.params.id)));
app.post('/api/refs', only('admin'), express.raw({ type: () => true, limit: '20mb' }), (q, s) => {
  const kind = str(q.query.kind), title = str(q.query.title, 200), name = str(q.query.name, 200).replace(/[\\/\r\n]/g, '_'), ext = extname(name).toLowerCase();
  need(REF_KINDS.includes(kind), 'ประเภทไม่ถูกต้อง'); need(title, 'ยังไม่ได้ตั้งชื่อ');
  need(EXT[ext], 'รองรับไฟล์ PDF, JPG, PNG, DOCX, XLSX'); need(kind !== 'image' || EXT[ext].startsWith('image/'), 'ประเภทรูปภาพ ต้องเป็นไฟล์ JPG หรือ PNG'); need(Buffer.isBuffer(q.body) && q.body.length, 'ไฟล์ว่าง');
  const stored = randomUUID() + ext; writeFileSync(join(FILES_DIR, stored), q.body);
  run('INSERT INTO refs(kind,title,name,stored,size,user_id,at) VALUES(?,?,?,?,?,?,?)', kind, title, name, stored, q.body.length, q.user.id, now()); s.json(refList());
});
app.delete('/api/refs/:id', only('admin'), (q, s) => {
  const f = refOf(q.params.id); run('DELETE FROM refs WHERE id=?', f.id); if (existsSync(join(FILES_DIR, f.stored))) unlinkSync(join(FILES_DIR, f.stored)); s.json(refList());
});

// ---- ผู้ใช้ ----
const mask = (c) => `${c[0]}-xxxx-xxxxx-${c.slice(10, 12)}-${c[12]}`;
const userList = () => all('SELECT * FROM users ORDER BY id').map((u) => ({ ...pub(u), cid: mask(u.cid), demo: u.cid[0] === '0' }));
const validCid = (c) => /^\d{13}$/.test(c) && (c[0] === '0' || (11 - [...c.slice(0, 12)].reduce((a, x, i) => a + x * (13 - i), 0) % 11) % 10 === +c[12]);
function userBody(b, self) {
  const roles = ROLES.filter((r) => b.roles?.includes(r)), name = str(b.name, 200);
  need(name, 'ยังไม่ได้ใส่ชื่อ'); need(roles.length, 'เลือกบทบาทอย่างน้อย 1 อย่าง'); need(!roles.includes('head') || str(b.dept), 'หัวหน้างานต้องระบุหน่วยงาน');
  need(!self || (roles.includes('admin') && b.active !== false), 'ถอนสิทธิ์ผู้ดูแลของตัวเองไม่ได้');
  if (roles.includes('wg') && b.active !== false) need(all('SELECT * FROM users WHERE active=1').map(pub).filter((u) => has(u, 'wg') && u.id !== b.id).length < LIMITS.wgMax, `คณะทำงานครบ ${LIMITS.wgMax} คนแล้ว ให้ปิดหรือถอนบทบาทคนเดิมก่อน`);
  return { name, position: str(b.position, 200), dept: str(b.dept, 200), roles };
}
app.get('/api/users', only('admin'), (q, s) => s.json(userList()));
app.post('/api/users', only('admin'), (q, s) => {
  const cid = str(q.body?.cid).replace(/\D/g, ''); need(validCid(cid), 'เลขบัตรประชาชน 13 หลักไม่ถูกต้อง');
  need(!get('SELECT id FROM users WHERE cid=?', cid), 'มีผู้ใช้เลขนี้แล้ว'); addUser({ cid, ...userBody(q.body) }); s.json(userList());
});
app.put('/api/users/:id', only('admin'), (q, s) => {
  const id = Number(q.params.id); need(get('SELECT id FROM users WHERE id=?', id), 'ไม่พบผู้ใช้', 404);
  const u = userBody({ ...q.body, id }, id === q.user.id);
  run('UPDATE users SET name=?,position=?,dept=?,roles=?,active=? WHERE id=?', u.name, u.position, u.dept, JSON.stringify(u.roles), q.body.active === false ? 0 : 1, id);
  if (q.body.active === false) run('DELETE FROM sessions WHERE user_id=?', id);
  s.json(userList());
});

app.use('/api', () => { throw new Bad('ไม่พบคำสั่งนี้', 404); });
const dist = join(import.meta.dirname, '..', 'dist');
if (existsSync(dist)) { app.use(express.static(dist)); app.use((q, s) => s.sendFile('index.html', { root: dist })); }
app.use((e, q, s, n) => {
  const code = e instanceof Bad ? e.code : e.status || 500; if (code >= 500) console.error(e);
  s.status(code).json({ error: e instanceof Bad ? e.message : code === 413 ? 'ไฟล์ใหญ่เกิน 20 MB' : 'ระบบขัดข้อง ลองใหม่อีกครั้ง' });
});
