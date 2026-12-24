// จัดประเภทอุปกรณ์จากหมวดและชื่อรายการ ใช้กรองและสรุปในหน้าการประชุม
const BY_CATEGORY = { install: 'งานติดตั้ง LAN / WiFi', material: 'วัสดุ', maintain: 'บำรุงรักษา', software: 'ซอฟต์แวร์ / ระบบงาน', service: 'ซอฟต์แวร์ / ระบบงาน', cctv: 'กล้องวงจรปิด' };
export const MIXED = 'หลายชนิดรวมกัน', OTHER = 'อื่นๆ';
// คำที่เจาะจงกว่าต้องมาก่อน เช่น เครื่องคอมพิวเตอร์โน้ตบุ๊ก ไม่นับเป็นคอมพิวเตอร์ตั้งโต๊ะ
const FIRST = [['ซอฟต์แวร์ / ระบบงาน', /^ชุดโปรแกรม/], [OTHER, /^(ตู้|ค่าเช่าพื้นที่|อุปกรณ์กระจายการทำงาน)/], ['โน้ตบุ๊ก', /โน้ต\s?บุ๊?[กค]|notebook|laptop/i], ['แท็บเล็ต', /แท็บเล็?ต|tablet|ipad/i], ['เครื่องแม่ข่าย', /แม่ข่าย|server/i]];
// ที่เหลือดูว่าคำไหนขึ้นก่อนในชื่อ เช่น เครื่องพิมพ์สำหรับคอมพิวเตอร์ คือเครื่องพิมพ์
const REST = [['คอมพิวเตอร์', /คอมพิวเตอร์|computer|mini\s?pc/i], ['เครื่องพิมพ์', /เครื่องพิมพ์|ปริ้น|printer/i], ['สแกนเนอร์', /สแกน|scanner/i], ['เครื่องสำรองไฟฟ้า', /สำรองไฟ|\bups\b/i], ['จอภาพ', /จอภาพ|จอแสดงภาพ|จอคอม|monitor/i],
  ['Access Point', /access\s?point|ไร้สาย|wi-?fi/i], ['Switch', /switch|สวิตช์/i], ['งานติดตั้ง LAN / WiFi', /จุด\s?lan|เดินสาย/i]];
export const KIND_ORDER = ['คอมพิวเตอร์', 'โน้ตบุ๊ก', 'แท็บเล็ต', 'จอภาพ', 'เครื่องพิมพ์', 'สแกนเนอร์', 'เครื่องสำรองไฟฟ้า', 'Access Point', 'Switch', 'เครื่องแม่ข่าย', 'งานติดตั้ง LAN / WiFi', 'กล้องวงจรปิด', 'ซอฟต์แวร์ / ระบบงาน', 'บำรุงรักษา', 'วัสดุ', MIXED, OTHER];

function byName(name) {
  const f = FIRST.find(([, re]) => re.test(name)); if (f) return f[0];
  const hit = REST.map(([k, re]) => [k, name.search(re)]).filter((x) => x[1] >= 0).sort((a, b) => a[1] - b[1])[0];
  return hit ? hit[0] : OTHER;
}
export function kindOf(i) {
  const parts = new Set(i.name.split(' + ').map(byName));
  return parts.size > 1 ? MIXED : BY_CATEGORY[i.category] || [...parts][0];
}
// สเปก = ชื่อรายการ ตามด้วยบรรทัดแรกของคุณลักษณะถ้ามี
export const specOf = (i) => { const s = (i.spec || '').trim().split('\n')[0].trim(); return s && s !== i.name ? `${i.name} · ${s.length > 70 ? s.slice(0, 70) + '…' : s}` : i.name; };
// กรองระดับเรื่อง: คำค้น (เลขที่หนังสือ เลขที่คำขอ หน่วยงาน) แผน และช่วงวันที่หนังสือ
const norm = (s) => String(s || '').toLowerCase().replace(/[๐-๙]/g, (d) => '๐๑๒๓๔๕๖๗๘๙'.indexOf(d));
export function matchRequest(r, f) {
  const hay = norm([r.doc_no, r.req_no, r.dept].join(' '));
  return norm(f.q).split(/\s+/).every((w) => hay.includes(w)) && (!f.plan || (f.plan === 'none' ? !r.plan : r.plan === f.plan))
    && ((!f.from && !f.to) || (!!r.doc_date && (!f.from || r.doc_date >= f.from) && (!f.to || r.doc_date <= f.to)));
}
export const isGo = (i) => ['approve', 'revise', 'other_go'].includes(i.resolution);

// รวมจำนวนตามหน่วยนับ รายการที่ไม่ทราบจำนวนแยกบอกไว้ ไม่นับเป็นศูนย์
export function sumText(rows, qty) {
  const u = new Map(); let unknown = 0;
  for (const { i } of rows) { const n = Number(qty(i)); if (n > 0) u.set(i.unit, (u.get(i.unit) || 0) + n); else unknown++; }
  return [...[...u].map(([k, n]) => `${n.toLocaleString('th-TH')} ${k}`), unknown && `ไม่ระบุจำนวน ${unknown} รายการ`].filter(Boolean).join(', ') || '-';
}
export function groupKinds(agenda) {
  const g = new Map();
  for (const r of agenda) for (const i of r.items) if (i.need) { const k = kindOf(i); g.set(k, [...(g.get(k) || []), { r, i }]); }
  return KIND_ORDER.filter((k) => g.has(k)).map((kind) => {
    const rows = g.get(kind), go = rows.filter(({ i }) => isGo(i));
    return { kind, rows, requests: new Set(rows.map(({ r }) => r.id)).size, asked: sumText(rows, (i) => i.qty), approved: go.length ? sumText(go, (i) => i.approved_qty) : '-' };
  });
}
