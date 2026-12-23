// กฎตามระเบียบ สธ. ว่าด้วยการบริหารและจัดหาระบบคอมพิวเตอร์ พ.ศ. 2569 และแนวทางการพิจารณาฯ 2569
export const LIMITS = {
  useStandard: false,         // เปิดเป็น true เมื่อจะเริ่มเทียบเกณฑ์ราคากลาง (จึงจะตรวจวงเงินไม่ตรงเกณฑ์ 1 ล้านได้)
  hospitalTotal: 5_000_000,   // ข้อ 20: รพศ./รพท. ทั้งโครงการ
  hospitalNonStd: 1_000_000,  // ข้อ 20: รายการไม่ตรงเกณฑ์รวมกัน
  province: 10_000_000, region: 50_000_000, ministry: 200_000_000, // ข้อ 19
  smallService: 20_000,       // แนวทางฯ 2.2.2 / 2.3
  considerDays: 60,           // ข้อ 21(2)
  reportDays: 30,             // ข้อ 21(4)
  replaceYears: 7,            // เกณฑ์ราคากลาง ต.ค. 2569
  wgApprove: 3, wgMin: 4, wgMax: 5, agendaCutoffDays: 7,
};

// adjustable = คณะทำงานเปลี่ยนได้ว่าต้องเข้ากรรมการหรือไม่ (เอกสารให้ดุลยพินิจ หรือไม่ได้ระบุไว้ตรง ๆ)
export const CATEGORIES = {
  hw:       { label: 'คอมพิวเตอร์และอุปกรณ์', need: true, std: true, why: 'ซื้อฮาร์ดแวร์ต้องเข้ากรรมการทุกวงเงิน' },
  net:      { label: 'อุปกรณ์เครือข่าย LAN / WiFi', need: true, std: true, why: 'ซื้อฮาร์ดแวร์ต้องเข้ากรรมการทุกวงเงิน' },
  cctv:     { label: 'กล้องวงจรปิด', need: true, std: true, why: 'กล้องวงจรปิดนับเป็นระบบคอมพิวเตอร์' },
  software: { label: 'โปรแกรมหรือระบบงาน (ได้กรรมสิทธิ์)', need: true, std: true, why: 'จัดหาระบบงานต้องเข้ากรรมการ' },
  service:  { label: 'ซอฟต์แวร์เช่าใช้ / คลาวด์', std: true },
  install:  { label: 'ติดตั้งจุด LAN / WiFi (ใช้อุปกรณ์ที่มีอยู่)', need: false, adjustable: true, why: 'งานติดตั้ง ไม่มีการซื้อครุภัณฑ์' },
  material: { label: 'วัสดุคอมพิวเตอร์', need: false, adjustable: true, why: 'วัสดุไม่ต้องเสนอกรรมการ' },
  maintain: { label: 'จ้างบำรุงรักษา (ไม่เพิ่มฟังก์ชัน)', need: false, adjustable: true, why: 'บำรุงรักษาไม่ต้องเสนอกรรมการ' },
};

export const thaiYear = (d = new Date()) => d.getFullYear() + 543;
export const fiscalYear = (iso) => { const [y, m] = iso.split('-').map(Number); return y + 543 + (m >= 10 ? 1 : 0); };

// ตารางเทียบเกณฑ์ แนวทางฯ ข้อ 2.1.1
export function matchStd(item, std) {
  if (!CATEGORIES[item.category].std) return 'na';
  if (!std) return 'none';
  return item.spec_level !== 'lower' && item.price <= std.price ? 'match' : 'nomatch';
}

export function evaluate(items, stdById, useStd = LIMITS.useStandard) {
  const total = items.reduce((s, i) => s + i.qty * i.price, 0);
  const out = items.map((i) => {
    const c = CATEGORIES[i.category];
    let need = c.need, why = c.why;
    if (i.category === 'service') {
      need = i.price > LIMITS.smallService || total > LIMITS.smallService;
      why = need ? 'ราคาต่อหน่วยหรือทั้งโครงการเกิน 20,000 บาท' : 'ไม่เกิน 20,000 บาท ทั้งต่อหน่วยและทั้งโครงการ';
    }
    if (c.adjustable && i.need_override !== null && i.need_override !== undefined) {
      need = !!i.need_override; why = 'คณะทำงานกำหนด';
    }
    return { ...i, amount: i.qty * i.price, need, why, adjustable: !!c.adjustable, match: useStd ? matchStd(i, stdById.get(i.std_id)) : 'na' };
  });
  const needed = out.filter((i) => i.need);
  const systemTotal = needed.reduce((s, i) => s + i.amount, 0);
  const nonStdTotal = !useStd ? 0 : needed.filter((i) => i.match !== 'match').reduce((s, i) => s + i.amount, 0);
  let level = 'none';
  if (needed.length) {
    if (systemTotal <= LIMITS.hospitalTotal && nonStdTotal <= LIMITS.hospitalNonStd) level = 'hospital';
    else if (systemTotal <= LIMITS.province) level = 'province';
    else if (systemTotal <= LIMITS.region) level = 'region';
    else if (systemTotal <= LIMITS.ministry) level = 'ministry';
    else level = 'mdes';
  }
  return { items: out, total, systemTotal, nonStdTotal, level };
}

export function itemProblems(i, std, year = thaiYear(), useStd = LIMITS.useStandard) {
  const p = [];
  if (!CATEGORIES[i.category]) return ['ประเภทรายการไม่ถูกต้อง'];
  if (!i.name?.trim()) p.push('ยังไม่ได้ใส่ชื่อรายการ');
  if (!(Number.isInteger(i.qty) && i.qty > 0)) p.push('จำนวนต้องเป็นจำนวนเต็มมากกว่า 0');
  if (!(Number.isFinite(i.price) && i.price >= 0)) p.push('ราคาต่อหน่วยไม่ถูกต้อง');
  if (i.price === 0 && i.category !== 'install') p.push('ยังไม่ได้ใส่ราคาต่อหน่วย');
  const m = useStd ? matchStd(i, std) : 'na', reason = i.reason?.trim();
  if ((m === 'nomatch' || m === 'none') && !reason) p.push('ไม่ตรงเกณฑ์ราคากลาง ต้องระบุเหตุผลความจำเป็น');
  if (i.acquire === 'replace') {
    if (!i.old_asset_no?.trim()) p.push('ขอทดแทน ต้องระบุเลขครุภัณฑ์เดิม');
    if (!(i.old_year >= 2500 && i.old_year <= year)) p.push('ขอทดแทน ต้องระบุปี พ.ศ. ที่เริ่มใช้เครื่องเดิม');
    else if (year - i.old_year < LIMITS.replaceYears && !reason) p.push(`เครื่องเดิมใช้มาไม่ถึง ${LIMITS.replaceYears} ปี ต้องระบุเหตุผลความจำเป็น`);
  }
  return p;
}
