import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export const DATA_DIR = process.env.DATA_DIR || join(import.meta.dirname, '..', 'data');
export const FILES_DIR = join(DATA_DIR, 'files');
mkdirSync(FILES_DIR, { recursive: true });
export const db = new DatabaseSync(join(DATA_DIR, 'asset-request.db'));
db.exec(`
PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, cid TEXT UNIQUE NOT NULL, pin TEXT NOT NULL, name TEXT NOT NULL,
  position TEXT DEFAULT '', dept TEXT DEFAULT '', roles TEXT NOT NULL, active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS meetings(id INTEGER PRIMARY KEY, no INTEGER NOT NULL, fy INTEGER NOT NULL, date TEXT NOT NULL, time TEXT DEFAULT '',
  place TEXT DEFAULT '', status TEXT DEFAULT 'planned', attendees TEXT DEFAULT '[]', summary TEXT DEFAULT '', closed_at TEXT, UNIQUE(no,fy));
CREATE TABLE IF NOT EXISTS requests(id INTEGER PRIMARY KEY, req_no TEXT UNIQUE NOT NULL, requester_id INTEGER NOT NULL REFERENCES users(id),
  dept TEXT NOT NULL, doc_no TEXT DEFAULT '', doc_date TEXT DEFAULT '', title TEXT DEFAULT '', reason TEXT DEFAULT '', budget TEXT DEFAULT '',
  location TEXT DEFAULT '', phone TEXT DEFAULT '', status TEXT DEFAULT 'draft', round INTEGER DEFAULT 1, meeting_id INTEGER REFERENCES meetings(id),
  created_at TEXT NOT NULL, submitted_at TEXT, received_on TEXT);
CREATE TABLE IF NOT EXISTS items(id INTEGER PRIMARY KEY, request_id INTEGER NOT NULL REFERENCES requests(id) ON DELETE CASCADE, category TEXT NOT NULL,
  std_id INTEGER, name TEXT NOT NULL, spec TEXT DEFAULT '', spec_level TEXT DEFAULT 'equal', qty INTEGER NOT NULL, unit TEXT DEFAULT 'เครื่อง', price REAL NOT NULL,
  acquire TEXT DEFAULT 'new', old_asset_no TEXT DEFAULT '', old_year INTEGER, reason TEXT DEFAULT '', need_override INTEGER, resolution TEXT, resolution_note TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS votes(request_id INTEGER NOT NULL REFERENCES requests(id) ON DELETE CASCADE, round INTEGER NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id),
  comment TEXT DEFAULT '', at TEXT NOT NULL, PRIMARY KEY(request_id,round,user_id));
CREATE TABLE IF NOT EXISTS files(id INTEGER PRIMARY KEY, request_id INTEGER NOT NULL REFERENCES requests(id) ON DELETE CASCADE, kind TEXT NOT NULL,
  name TEXT NOT NULL, stored TEXT NOT NULL, size INTEGER NOT NULL, user_id INTEGER NOT NULL, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS logs(id INTEGER PRIMARY KEY, request_id INTEGER REFERENCES requests(id) ON DELETE CASCADE, user_id INTEGER, action TEXT NOT NULL, note TEXT DEFAULT '', at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS refs(id INTEGER PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, name TEXT NOT NULL, stored TEXT NOT NULL, size INTEGER NOT NULL, user_id INTEGER NOT NULL, at TEXT NOT NULL);
`);

// คอลัมน์ที่เพิ่มภายหลัง (ฐานข้อมูลเดิมใช้ต่อได้)
for (const [t, c, d] of [['requests', 'staff_count', 'INTEGER'], ['requests', 'pc_count', 'INTEGER'], ['requests', 'printer_count', 'INTEGER'], ['requests', 'workload', "TEXT DEFAULT ''"],
  ['requests', 'root_id', 'INTEGER'], ['requests', 'dir_no', "TEXT DEFAULT ''"], ['requests', 'dir_date', 'TEXT'], ['requests', 'has_letter', 'INTEGER DEFAULT 1'], ['requests', 'plan', "TEXT DEFAULT ''"], ['requests', 'source', "TEXT DEFAULT ''"], ['requests', 'source_note', "TEXT DEFAULT ''"], ['items', 'approved_qty', 'INTEGER'], ['meetings', 'agenda', 'TEXT']])
  if (!db.prepare(`PRAGMA table_info(${t})`).all().some((x) => x.name === c)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${d}`);
// ขั้นตอนเดิมหลังมติ (ลงนาม จัดหา ตรวจรับ ฯลฯ) ยุบเหลือ มีมติแล้ว หรือ ไม่ต้องผ่านคณะกรรมการ
db.exec("UPDATE requests SET status=CASE WHEN meeting_id IS NULL AND status<>'rejected' THEN 'direct' ELSE 'decided' END WHERE status IN ('sign','forward','director','procure','received','installed','done','rejected')");

export const all = (q, ...p) => db.prepare(q).all(...p);
export const get = (q, ...p) => db.prepare(q).get(...p);
export const run = (q, ...p) => db.prepare(q).run(...p);
export function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}
export function hashPin(pin) { const s = randomBytes(16); return s.toString('hex') + ':' + scryptSync(pin, s, 32).toString('hex'); }
export function checkPin(pin, h) { const [s, k] = h.split(':'); return timingSafeEqual(scryptSync(pin, Buffer.from(s, 'hex'), 32), Buffer.from(k, 'hex')); }

export function addUser(u) {
  return run('INSERT INTO users(cid,pin,name,position,dept,roles) VALUES(?,?,?,?,?,?)', u.cid, hashPin(u.cid.slice(-4)), u.name, u.position || '', u.dept || '', JSON.stringify(u.roles)).lastInsertRowid;
}

// เลขที่ขึ้นต้นด้วย 0 เป็นเลขสมมติ ไม่ใช่เลขบัตรจริง
if (!get('SELECT id FROM users LIMIT 1')) tx(() => {
  const owner = process.env.OWNER_CID;
  if (/^\d{13}$/.test(owner || '')) addUser({ cid: owner, name: process.env.OWNER_NAME || 'ผู้ดูแลระบบ', dept: 'กลุ่มงานสุขภาพดิจิทัล', position: 'ผู้ดูแลระบบ', roles: ['admin', 'head', 'wg', 'secretary', 'committee'] });
  const demo = (n, name, position, dept, roles) => addUser({ cid: String(n).padStart(13, '0'), name, position, dept, roles });
  demo(1001, 'หัวหน้า ตัวอย่าง ก', 'หัวหน้างาน', 'งานผู้ป่วยนอก', ['head']);
  demo(1002, 'หัวหน้า ตัวอย่าง ข', 'หัวหน้างาน', 'งานห้องปฏิบัติการ', ['head']);
  for (let i = 1; i <= 4; i++) demo(2000 + i, `คณะทำงาน ตัวอย่าง ${i}`, 'คณะทำงาน', '', ['wg']);
  demo(3001, 'เลขานุการ ตัวอย่าง', 'กรรมการและเลขานุการ', 'กลุ่มงานสุขภาพดิจิทัล', ['secretary', 'committee']);
  demo(4001, 'ประธาน ตัวอย่าง', 'ประธานกรรมการ', '', ['committee']);
  for (let i = 2; i <= 4; i++) demo(4000 + i, `กรรมการ ตัวอย่าง ${i}`, 'กรรมการ', '', ['committee']);
});
