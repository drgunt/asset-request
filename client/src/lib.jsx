import { createContext, useContext, useState } from 'react';
export async function api(method, url, body, raw) {
  const r = await fetch('/api' + url, { method, headers: { 'X-App': 'asset-request', 'Content-Type': raw ? 'application/octet-stream' : 'application/json' }, body: raw || (body ? JSON.stringify(body) : undefined) });
  const j = await r.json().catch(() => ({ error: 'ติดต่อเซิร์ฟเวอร์ไม่ได้' }));
  if (!r.ok) { const e = new Error(j.error || 'ระบบขัดข้อง'); e.status = r.status; throw e; }
  return j;
}
export const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);
export const baht = (n) => Number(n || 0).toLocaleString('th-TH', { maximumFractionDigits: 2 });
export const PLAN = { in: 'ในแผน', out: 'นอกแผน' };
// ข้อมูลที่นำเข้าอาจไม่มีราคาหรือจำนวน
export const money = (n) => n ? baht(n) : '-';
export const qtyText = (i) => i.qty ? `${i.qty} ${i.unit}` : 'ไม่ระบุ';
export const thDate = (s) => s ? new Date(s.length === 10 ? s + 'T00:00' : s).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' }) : '-';
export const thTime = (s) => new Date(s).toLocaleString('th-TH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export const STATUS = {
  draft: ['ฉบับร่าง', 'gray'], returned: ['ส่งกลับแก้ไข', 'red'], wg: ['รอคณะทำงาน', 'amber'], queue: ['รอเข้ารอบประชุม', 'amber'], agenda: ['อยู่ในวาระประชุม', 'blue'],
  info: ['รอข้อมูลเพิ่มเติม', 'red'], amend: ['รอแก้ไขตามมติ', 'red'], direct: ['ไม่ต้องผ่านคณะกรรมการ', 'green'], decided: ['มีมติแล้ว', 'green'] };
export const LEVEL = { none: 'ไม่ต้องเข้ากรรมการ', hospital: 'กรรมการ รพ. พิจารณาได้', province: 'เกินอำนาจ รพ. ต้องเสนอ สสจ.', region: 'เกินอำนาจ รพ. ต้องเสนอเขตสุขภาพ', ministry: 'เกินอำนาจ รพ. ต้องเสนอกระทรวง สธ.', mdes: 'เกิน 200 ล้าน ต้องเสนอกระทรวงดิจิทัลฯ' };
export const MATCH = { match: ['ตรงเกณฑ์', 'green'], nomatch: ['ไม่ตรงเกณฑ์', 'red'], none: ['ไม่มีในเกณฑ์', 'amber'], na: ['-', ''] };
export const RESOL = { approve: 'เห็นชอบในหลักการ', revise: 'เห็นชอบในหลักการและขอให้แก้ไข', reject: 'ไม่เห็นชอบในหลักการ', info: 'รอข้อมูลเพิ่มเติม', other_go: 'อื่นๆ (ดำเนินการต่อ)', other_end: 'อื่นๆ (จบเรื่อง)' };
export const resolText = (i) => RESOL[i.resolution] + (i.approved_qty ? ` ${i.approved_qty} ${i.unit}` : '');
export const ACQ = { new: 'จัดหาใหม่ (ไม่เคยมี)', expand: 'เพิ่มจำนวน (มีใช้อยู่แล้ว)', replace: 'ทดแทนของเดิม' };
export const FILEKIND = { letter: 'หนังสือภายใน', plan: 'เอกสารอนุมัติแผน', quote: 'ใบเสนอราคา', repair: 'ใบงานช่าง', photo: 'รูปถ่ายสถานที่ติดตั้ง', need: 'รูปถ่ายหน้างานขณะปฏิบัติงาน', other: 'อื่นๆ เช่น ใบสรุปประชุม ใบคำสั่งการ', signed: 'แบบรายงานที่ลงนามแล้ว' };
// คำขอที่ไม่มีหนังสือภายใน ใช้เลขคำขอและชื่อรายการแทน
export const docName = (r) => r.doc_no || r.req_no;
export const titleOf = (r) => r.title || (r.itemNames || r.items.map((i) => i.name)).filter(Boolean).join(', ') || 'คำขอ';
// คำแนะนำตามระเบียบก่อนคณะทำงานเลือก หลังเลือกแล้วคือผลที่เลือก
export const routeOf = (r) => r.level === 'none' ? ['ไม่ต้องผ่านคณะกรรมการ', 'green'] : ['ส่งเข้าคณะกรรมการ', 'blue'];
export const roundText = (r) => r.rounds.map((m) => `${m.no}/${m.fy}`).join(', ');
export const dayText = (d) => d ? 'วันที่ ' + thDate(d) : 'ยังไม่ระบุวันที่';
export const meetText = (m) => `ครั้งที่ ${m.no}/${m.fy} ${dayText(m.date)}`;
export const today = () => new Date().toLocaleDateString('sv-SE');
// รอบประชุมที่ยังไม่ปิด เรียงจากรอบที่ใกล้ที่สุด รอบที่เลยวันแล้วอยู่ท้าย
export const openRounds = (ms) => ms.filter((m) => m.status === 'planned').sort((a, b) => (a.date < today()) - (b.date < today()) || a.date.localeCompare(b.date));
export const CLOSED = ['draft', 'direct', 'decided'];
export const ROLE = { head: 'หัวหน้างาน (ผู้ขอ)', wg: 'คณะทำงาน', secretary: 'เลขานุการ', committee: 'กรรมการ', admin: 'ผู้ดูแลระบบ' };
// ลิงก์คำขอเปิดเป็น pop up (กด Ctrl หรือปุ่มกลางเพื่อเปิดเต็มหน้าในแท็บใหม่)
export function Peek({ id, view, onClose, className, children }) {
  const { peek } = useApp();
  return <a className={className} href={'#/w/' + id} aria-haspopup="dialog" onClick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); peek({ id, view, onClose }); }}>{children}</a>;
}
export const Tag = ({ v }) => v?.[1] ? <span className={'tag ' + v[1]}>{v[0]}</span> : <span>{v?.[0]}</span>;
export const Field = ({ label, children, wide }) => <label className={'field' + (wide ? ' wide' : '')}><span>{label}</span>{children}</label>;
export function useAct() {
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const act = async (fn) => { setErr(''); setBusy(true); try { return await fn(); } catch (e) { setErr(e.message); } finally { setBusy(false); } };
  return { err, setErr, busy, act, Err: err ? <div className="err" role="alert">{err}</div> : null };
}
