// ใส่คำขอตัวอย่างผ่าน API ด้วยบัญชีสมมติ (ต้องเปิดเซิร์ฟเวอร์ไว้ก่อน)
const base = `http://127.0.0.1:${process.env.API_PORT || 3021}/api`, H = { 'X-App': 'asset-request' };
async function login(n) {
  const cid = String(n).padStart(13, '0');
  const r = await fetch(base + '/login', { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ cid, pin: cid.slice(-4) }) });
  if (!r.ok) throw new Error((await r.json()).error); const Cookie = r.headers.get('set-cookie').split(';')[0];
  return async (m, u, b, raw) => { const x = await fetch(base + u, { method: m, headers: { ...H, Cookie, 'Content-Type': raw ? 'application/octet-stream' : 'application/json' }, body: raw || (b && JSON.stringify(b)) }); const j = await x.json(); if (!x.ok) throw new Error(j.error); return j; };
}
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const [a, b, sec, ...wg] = await Promise.all([1001, 1002, 3001, 2001, 2002, 2003].map(login));
if ((await sec('GET', '/requests')).some((r) => r.doc_no.startsWith('ตัวอย่าง'))) { console.log('มีข้อมูลตัวอย่างแล้ว'); process.exit(); }
const { standards } = await a('GET', '/ref'), std = (id, qty, o) => { const s = standards.find((x) => x.id === id); return { category: 'hw', std_id: id, name: s.name, spec: s.spec, price: s.price, qty, unit: 'เครื่อง', ...o }; };
async function send(h, no, title, location, items, votes, quote) {
  const r = await h('POST', '/requests', { doc_no: `ตัวอย่าง 0033/${no}`, doc_date: '2026-12-15', title, reason: 'ข้อมูลตัวอย่างสำหรับทดลองใช้ระบบ', location, phone: '34404', budget: 'เงินบำรุง', items });
  await h('POST', `/requests/${r.id}/files?kind=letter&name=letter.png`, null, png);
  if (quote) await h('POST', `/requests/${r.id}/files?kind=quote&name=quote.png`, null, png);
  await h('POST', `/requests/${r.id}/submit`); for (const w of wg.slice(0, votes)) await w('POST', `/requests/${r.id}/review`, {});
}
await send(a, 101, 'ขอคอมพิวเตอร์และเครื่องพิมพ์ทดแทน', 'อาคารผู้ป่วยนอก ชั้น 1', [std(4, 5, { acquire: 'replace', old_asset_no: 'ตย-001 ถึง 005', old_year: 2560 }), std(43, 2), std(60, 5)], 3);
await send(b, 102, 'ขอขยายสัญญาณ WiFi และเดินจุด LAN', 'อาคารห้องปฏิบัติการ ชั้น 2', [std(36, 4, { category: 'net', acquire: 'expand' }), { category: 'net', name: 'PoE Switch 48 ช่อง', price: 65000, qty: 1, unit: 'เครื่อง', reason: 'จำนวนจุดเกินกว่า Switch 24 ช่องในเกณฑ์รองรับได้' }, { category: 'install', name: 'เดินสาย LAN', price: 0, qty: 8, unit: 'จุด' }], 3, true);
await send(b, 103, 'ขอติดตั้งจุด LAN เพิ่ม', 'ห้องเจาะเลือด', [{ category: 'install', name: 'ติดตั้งจุด LAN', price: 0, qty: 2, unit: 'จุด' }], 1);
await send(a, 104, 'ขอโน้ตบุ๊กสำหรับงานสำนักงาน', 'ห้องประชุม ชั้น 1', [std(9, 1)], 0);
console.log('ใส่ข้อมูลตัวอย่าง 4 คำขอแล้ว');
