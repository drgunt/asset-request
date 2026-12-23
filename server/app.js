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
const REQ_FILES = ['letter', 'quote', 'repair', 'photo', 'need', 'other'], PICS = { photo: 'รูปถ่ายสถานที่ติดตั้ง', need: 'รูปถ่ายหน้างานขณะปฏิบัติงาน' };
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
  const r = get('SELECT r.*, u.name requester, u.position requester_position FROM requests r JOIN users u ON u.id=r.requester_id WHERE r.id=?', id);
  need(r && (r.requester_id === u.id || (r.status !== 'draft' && has(u, 'admin', 'wg', 'secretary', 'committee'))), 'ไม่พบคำขอนี้', 404);
  return r;
}
const due = (r) => r.submitted_at && ['wg', 'queue', 'agenda'].includes(r.status)
  ? LIMITS.considerDays - Math.floor((Date.now() - new Date(r.submitted_at)) / 864e5) : null;
const full = (r, u) => ({
  ...r, ...itemsOf(r.id), daysLeft: due(r),
  meeting: r.meeting_id ? get('SELECT id,no,fy,date,time,place,status,closed_at FROM meetings WHERE id=?', r.meeting_id) : null,
  files: all('SELECT f.id,f.kind,f.name,f.size,f.at,u.name by_name FROM files f JOIN users u ON u.id=f.user_id WHERE request_id=? ORDER BY f.id', r.id),
  votes: all('SELECT v.user_id,v.comment,v.at,u.name FROM votes v JOIN users u ON u.id=v.user_id WHERE request_id=? AND round=? ORDER BY v.at', r.id, r.round),
  logs: all('SELECT l.*,u.name FROM logs l LEFT JOIN users u ON u.id=l.user_id WHERE request_id=? ORDER BY l.id DESC', r.id),
  canEdit: r.requester_id === u.id && ['draft', 'returned'].includes(r.status),
});

app.get('/api/requests', (q, s) => {
  const wide = has(q.user, 'admin', 'wg', 'secretary', 'committee');
  const rows = all(`SELECT r.*,u.name requester,m.no m_no,m.fy m_fy,m.date m_date,(SELECT 1 FROM votes v WHERE v.request_id=r.id AND v.round=r.round AND v.user_id=?) voted,
    (SELECT COUNT(*) FROM votes v WHERE v.request_id=r.id AND v.round=r.round) vote_count
    FROM requests r JOIN users u ON u.id=r.requester_id LEFT JOIN meetings m ON m.id=r.meeting_id
    WHERE r.requester_id=? OR (? AND r.status<>'draft') ORDER BY r.id DESC`, q.user.id, q.user.id, wide ? 1 : 0);
  s.json(rows.map((r) => { const e = itemsOf(r.id); return { ...r, total: e.total, level: e.level, itemNames: e.items.map((i) => i.name), daysLeft: due(r) }; }));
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
  if (kind === 'signed') need(has(q.user, 'secretary') && r.status === 'sign', 'แนบเอกสารลงนามได้เฉพาะเลขานุการในขั้นรอลงนาม', 403);
  else { need(REQ_FILES.includes(kind), 'ชนิดเอกสารไม่ถูกต้อง'); if (r.status === 'info') need(r.requester_id === q.user.id, 'เฉพาะผู้ขอ', 403); else mine(q); }
  need(!PICS[kind] || ['.jpg', '.jpeg', '.png'].includes(ext), `${PICS[kind]} ต้องเป็นไฟล์ JPG หรือ PNG`);
  need(EXT[ext], 'รองรับไฟล์ PDF, JPG, PNG, DOCX, XLSX'); need(Buffer.isBuffer(q.body) && q.body.length, 'ไฟล์ว่าง');
  const stored = randomUUID() + ext; writeFileSync(join(FILES_DIR, stored), q.body);
  run('INSERT INTO files(request_id,kind,name,stored,size,user_id,at) VALUES(?,?,?,?,?,?,?)', r.id, kind, name, stored, q.body.length, q.user.id, now());
  log(r.id, q.user, 'แนบไฟล์', name); s.json(full(load(r.id, q.user), q.user));
});
app.get('/api/files/:id', (q, s) => {
  const f = get('SELECT * FROM files WHERE id=?', q.params.id); need(f, 'ไม่พบไฟล์', 404); load(f.request_id, q.user);
  const t = EXT[extname(f.stored)];
  s.set({ 'Content-Type': t, 'Content-Disposition': `${t.startsWith('application/octet') ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(f.name)}` });
  s.sendFile(f.stored, { root: FILES_DIR });
});
app.delete('/api/requests/:id/files/:fid', only('head'), (q, s) => {
  const o = load(q.params.id, q.user), r = o.status === 'info' && o.requester_id === q.user.id ? o : mine(q);
  const f = get('SELECT * FROM files WHERE id=? AND request_id=?', q.params.fid, r.id); need(f, 'ไม่พบไฟล์', 404);
  if (r.status === 'info') need(f.at > get('SELECT closed_at c FROM meetings WHERE id=?', r.meeting_id).c, 'ลบเอกสารที่ที่ประชุมพิจารณาไปแล้วไม่ได้', 409);
  run('DELETE FROM files WHERE id=?', f.id); if (!get('SELECT 1 x FROM files WHERE stored=?', f.stored) && existsSync(join(FILES_DIR, f.stored))) unlinkSync(join(FILES_DIR, f.stored));
  log(r.id, q.user, 'ลบไฟล์แนบ', f.name); s.json(full(load(r.id, q.user), q.user));
});

// มีค่าใช้จ่ายต้องให้ผู้อำนวยการอนุมัติก่อนจัดซื้อ
const toBuy = (total) => total > 0 ? 'director' : 'procure';

// ---- คณะทำงาน ----
const inState = (q, ...st) => { const r = load(q.params.id, q.user); need(st.includes(r.status), 'สถานะคำขอเปลี่ยนไปแล้ว กรุณาเปิดหน้านี้ใหม่', 409); return r; };
app.post('/api/requests/:id/review', only('wg'), (q, s) => {
  const r = inState(q, 'wg'), c = str(q.body?.comment);
  if (q.body?.decision === 'return') {
    need(c, 'ต้องระบุเรื่องที่ให้แก้ไข');
    tx(() => { run("UPDATE requests SET status='returned' WHERE id=?", r.id); log(r.id, q.user, 'คณะทำงานส่งกลับแก้ไข', c); });
  } else tx(() => {
    need(!get('SELECT 1 x FROM votes WHERE request_id=? AND round=? AND user_id=?', r.id, r.round, q.user.id), 'คุณให้ความเห็นชอบแล้ว', 409);
    run('INSERT INTO votes VALUES(?,?,?,?,?)', r.id, r.round, q.user.id, c, now()); log(r.id, q.user, 'คณะทำงานเห็นชอบ', c);
    if (get('SELECT COUNT(*) n FROM votes WHERE request_id=? AND round=?', r.id, r.round).n >= LIMITS.wgApprove) {
      const { level: lv, total } = itemsOf(r.id);
      run('UPDATE requests SET status=? WHERE id=?', lv === 'none' ? toBuy(total) : 'queue', r.id);
      log(r.id, q.user, lv === 'none' ? 'ผ่านคณะทำงาน ไม่ต้องเข้ากรรมการ' : 'ผ่านคณะทำงาน รอเข้าวาระประชุม');
    }
  });
  s.json(full(load(r.id, q.user), q.user));
});
app.post('/api/requests/:id/need', only('wg'), (q, s) => {
  const r = inState(q, 'wg'), i = get('SELECT * FROM items WHERE id=? AND request_id=?', q.body?.item_id, r.id);
  need(i && CATEGORIES[i.category].adjustable, 'รายการนี้ระเบียบกำหนดไว้แล้ว เปลี่ยนไม่ได้');
  tx(() => {
    run('UPDATE items SET need_override=? WHERE id=?', q.body.need ? 1 : 0, i.id);
    run('DELETE FROM votes WHERE request_id=? AND round=?', r.id, r.round);
    log(r.id, q.user, q.body.need ? 'กำหนดให้เข้ากรรมการ' : 'กำหนดไม่ต้องเข้ากรรมการ', `${i.name} (เริ่มนับความเห็นชอบใหม่)`);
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
  const cut = new Date(m.date + 'T00:00:00Z'); cut.setUTCDate(cut.getUTCDate() - LIMITS.agendaCutoffDays);
  return { ...m, agenda, members: cm, quorum: Math.ceil(members().length / 2), cutoff: cut.toISOString().slice(0, 10) };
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
app.post('/api/meetings/:id/agenda', only('secretary'), (q, s) => {
  const m = openMeeting(q.params.id), r = get('SELECT * FROM requests WHERE id=?', q.body?.request_id); need(r, 'ไม่พบคำขอ', 404);
  tx(() => {
    if (q.body.remove) {
      need(r.meeting_id === m.id && r.status === 'agenda', 'คำขอไม่ได้อยู่ในวาระนี้', 409);
      run("UPDATE requests SET meeting_id=NULL,status='queue' WHERE id=?", r.id); run("UPDATE items SET resolution=NULL,resolution_note='',approved_qty=NULL WHERE request_id=?", r.id);
      log(r.id, q.user, 'นำออกจากวาระ', `ครั้งที่ ${m.no}/${m.fy}`);
    } else {
      need(r.status === 'queue', 'คำขอนี้ไม่ได้รอเข้าวาระ', 409);
      run("UPDATE requests SET meeting_id=?,status='agenda' WHERE id=?", m.id, r.id); log(r.id, q.user, 'บรรจุเข้าวาระประชุม', `ครั้งที่ ${m.no}/${m.fy}`);
    }
  });
  s.json(fullMeeting(m.id));
});
// แยกรายการที่รอข้อมูลเป็นคำขอลูก รายการที่เห็นชอบแล้วจึงเดินต่อได้
function splitOff(r, items) {
  const root = r.root_id || r.id, base = get('SELECT req_no FROM requests WHERE id=?', root).req_no, k = get('SELECT COUNT(*) n FROM requests WHERE root_id=?', root).n + 2;
  const cols = 'requester_id,dept,doc_no,doc_date,title,reason,budget,location,phone,round,meeting_id,created_at,submitted_at,staff_count,pc_count,printer_count,workload,has_letter';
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
      const st = !rest.length ? 'info' : !rest.some((i) => !i.need || outcome(i) === 'go') ? 'rejected' : n.some((i) => i.resolution === 'revise') ? 'amend'
        : n.some((i) => outcome(i) === 'go') ? 'sign' : toBuy(rest.reduce((s, i) => s + (i.need ? 0 : i.amount), 0));
      run('UPDATE requests SET status=? WHERE id=?', st, r.id); log(r.id, q.user, 'ที่ประชุมลงมติ', note(rest.length ? rest : wait));
    }
  });
  s.json(fullMeeting(m.id));
});

// ---- หลังมติ ----
app.post('/api/requests/:id/amend', only('head'), (q, s) => {
  const r = inState(q, 'amend'), c = str(q.body?.comment); need(r.requester_id === q.user.id, 'เฉพาะผู้ขอ', 403); need(c, 'ต้องระบุว่าแก้ไขอะไรแล้ว');
  tx(() => { run("UPDATE requests SET status='sign' WHERE id=?", r.id); log(r.id, q.user, 'แก้ไขตามมติแล้ว', c); }); s.json(full(load(r.id, q.user), q.user));
});
app.post('/api/requests/:id/info', only('head'), (q, s) => {
  const r = inState(q, 'info'), c = str(q.body?.comment); need(r.requester_id === q.user.id, 'เฉพาะผู้ขอ', 403); need(c, 'ต้องระบุว่าส่งข้อมูลอะไรเพิ่ม');
  tx(() => {
    saveNeed(r.id, q.body); run("UPDATE items SET resolution=NULL,resolution_note='',approved_qty=NULL WHERE request_id=?", r.id);
    run("UPDATE requests SET status='queue',meeting_id=NULL WHERE id=?", r.id); log(r.id, q.user, 'ส่งข้อมูลเพิ่มเติม รอเข้าวาระครั้งถัดไป', c);
  });
  s.json(full(load(r.id, q.user), q.user));
});
app.post('/api/requests/:id/advance', only('secretary'), (q, s) => {
  const r = inState(q, 'sign', 'forward', 'director', 'procure', 'received', 'installed'), d = str(q.body?.date), note = str(q.body?.note);
  let st, a;
  if (r.status === 'sign') {
    need(get("SELECT id FROM files WHERE request_id=? AND kind='signed'", r.id), 'ต้องแนบแบบรายงานที่ CIO หรือประธานลงนามแล้ว');
    [st, a] = itemsOf(r.id).level === 'hospital' ? ['director', 'ลงนามแล้ว เสนอผู้อำนวยการ'] : ['forward', 'ลงนามแล้ว เสนอคณะกรรมการระดับถัดไป'];
  } else if (r.status === 'forward') { need(note, 'ต้องระบุเลขที่หนังสือหรือมติของคณะกรรมการระดับถัดไป'); [st, a] = ['director', 'ระดับถัดไปเห็นชอบแล้ว เสนอผู้อำนวยการ']; }
  else if (r.status === 'director' && q.body?.decision === 'reject') { need(note, 'ต้องระบุเหตุผลที่ไม่อนุมัติ'); [st, a] = ['rejected', 'ผู้อำนวยการไม่อนุมัติ']; }
  else if (r.status === 'director') {
    need(note, 'ต้องระบุเลขที่อนุมัติ (บ.)'); need(isDate(d) && d <= today(), 'กรุณาใส่วันที่อนุมัติ และต้องไม่เกินวันนี้');
    run('UPDATE requests SET dir_no=?,dir_date=? WHERE id=?', str(note, 50), d, r.id); [st, a] = ['procure', 'ผู้อำนวยการอนุมัติ ส่งพัสดุ'];
  }
  else if (r.status === 'procure') { need(isDate(d) && d <= today(), 'กรุณาใส่วันที่ตรวจรับ และต้องไม่เกินวันนี้'); [st, a] = ['received', 'ตรวจรับแล้ว']; }
  else if (r.status === 'received') [st, a] = ['installed', 'ติดตั้งแล้ว'];
  else [st, a] = ['done', 'รายงานผลให้กระทรวงแล้ว'];
  tx(() => { run('UPDATE requests SET status=?,received_on=COALESCE(?,received_on) WHERE id=?', st, r.status === 'procure' ? d : null, r.id); log(r.id, q.user, a, note || (r.status === 'procure' ? d : '')); });
  s.json(full(load(r.id, q.user), q.user));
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
