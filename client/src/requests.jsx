import { useEffect, useRef, useState } from 'react';
import { docName, titleOf, api, useApp, useAct, baht, thDate, thTime, STATUS, LEVEL, MATCH, resolText, ACQ, FILEKIND, Tag, Field } from './lib.jsx';

export function RequestList() {
  const { user, has, go } = useApp(), [rows, setRows] = useState(null), [f, setF] = useState('todo'), [q, setQ] = useState(''), { act, Err } = useAct();
  useEffect(() => { act(async () => setRows(await api('GET', '/requests'))); }, []);
  const todo = (r) => (r.requester_id === user.id && ['draft', 'returned', 'amend', 'info'].includes(r.status)) || (has('wg') && r.status === 'wg' && !r.voted)
    || (has('secretary') && ['queue', 'sign', 'forward', 'director', 'procure', 'received', 'installed'].includes(r.status));
  const tabs = [['todo', 'รอฉันดำเนินการ', todo], ['open', 'กำลังดำเนินการ', (r) => !['done', 'rejected', 'draft'].includes(r.status)], ['all', 'ทั้งหมด', () => true]];
  const list = (rows || []).filter(tabs.find((t) => t[0] === f)[2]).filter((r) => (r.req_no + r.doc_no + r.title + r.dept + r.itemNames.join()).toLowerCase().includes(q.toLowerCase()));
  return <><div className="head"><h1>คำขอ</h1>{has('head') && <button className="primary" onClick={() => go('new')}>สร้างคำขอ</button>}</div>
    <div className="bar"><div className="tabs">{tabs.map(([k, l, t]) => <button key={k} aria-pressed={f === k} onClick={() => setF(k)}>{l} {rows ? rows.filter(t).length : ''}</button>)}</div>
      <input type="search" aria-label="ค้นหา" placeholder="ค้นหาเลขหนังสือ เรื่อง หน่วยงาน" value={q} onChange={(e) => setQ(e.target.value)} /></div>{Err}
    {rows && !list.length ? <p className="empty">{f === 'todo' ? 'ไม่มีคำขอที่รอคุณดำเนินการ' : 'ไม่พบคำขอ'}</p> :
      <div className="scroll"><table className="click"><thead><tr><th>เลขที่หนังสือ / คำขอ</th><th>เรื่อง</th><th>หน่วยงาน</th><th className="num">วงเงิน (บาท)</th><th>สถานะ</th></tr></thead>
        <tbody>{list.map((r) => <tr key={r.id} onClick={() => go('r/' + r.id)}><td><a href={'#/r/' + r.id}>{docName(r)}</a>{r.doc_no && <small>{r.req_no}</small>}</td>
          <td>{titleOf(r)}<small>{r.itemNames.length} รายการ</small></td><td>{r.dept}</td><td className="num">{baht(r.total)}</td>
          <td><Tag v={STATUS[r.status]} />{r.status === 'wg' && <small>เห็นชอบแล้ว {r.vote_count}/3</small>}{r.status === 'agenda' && <small>ครั้งที่ {r.m_no}/{r.m_fy} วันที่ {thDate(r.m_date)}</small>}
            {r.daysLeft !== null && r.daysLeft <= 14 && <small className="warn">{r.daysLeft < 0 ? `เกินกำหนด ${-r.daysLeft} วัน` : `เหลือ ${r.daysLeft} วัน จาก 60 วัน`}</small>}</td></tr>)}</tbody></table></div>}</>;
}

const blank = () => ({ key: Math.random(), category: 'hw', std_id: '', name: '', spec: '', spec_level: 'equal', qty: 1, unit: 'เครื่อง', price: '', acquire: 'new', old_asset_no: '', old_year: '', reason: '' });
export function RequestForm({ id }) {
  const { ref, go } = useApp(), { act, busy, Err, setErr } = useAct(), [r, setR] = useState(id ? null : { items: [blank()], files: [] }), rid = useRef(id);
  useEffect(() => { if (id) act(async () => { const x = await api('GET', '/requests/' + id); if (!x.canEdit) return go('r/' + id); setR({ ...x, items: x.items.map((i) => ({ ...i, key: i.id, std_id: i.std_id || '', old_year: i.old_year || '' })) }); }); }, [id]);
  if (!r) return Err;
  const set = (k) => (e) => setR({ ...r, [k]: e.target.value });
  const setI = (n, p) => setR((o) => ({ ...o, items: o.items.map((x, j) => j === n ? { ...x, ...p } : x) }));
  const save = async () => { const x = await api(rid.current ? 'PUT' : 'POST', '/requests' + (rid.current ? '/' + rid.current : ''), { ...r, items: r.items.map((i) => ({ ...i, qty: Number(i.qty), price: Number(i.price) })) }); rid.current = x.id; setR((o) => ({ ...o, files: x.files })); return x; };
  const upload = (kind, fs) => act(async () => { await save(); await sendFiles(rid.current, kind, fs, (x) => setR((o) => ({ ...o, files: x.files }))); });
  const total = r.items.reduce((s, i) => s + i.qty * i.price, 0), must = [r.has_letter && 'letter', r.items.some((i) => i.acquire === 'replace') && 'repair', 'photo', 'need'], std = ref.limits.useStandard, picks = (k) => <Uploads kinds={[k]} must={must} files={r.files} busy={busy} onPick={upload} />;
  const input = (k, l, p = {}) => <Field label={l} wide={p.wide}>{p.area ? <textarea rows={3} value={r[k] || ''} onChange={set(k)} /> : <input {...p.i} value={r[k] || ''} onChange={set(k)} />}</Field>;
  return <><div className="head"><h1>{id ? 'แก้ไขคำขอ' : 'สร้างคำขอ'}</h1></div>
    <section className="card"><h2>หนังสือภายใน</h2><label className="tick"><input type="checkbox" checked={!!r.has_letter} onChange={(e) => setR({ ...r, has_letter: e.target.checked })} /> มีหนังสือภายใน</label>
      {!!r.has_letter && <div className="grid">{input('doc_no', 'เลขที่หนังสือภายใน')}{input('doc_date', 'วันที่หนังสือ', { i: { type: 'date' } })}{input('title', 'เรื่อง', { wide: true })}</div>}</section>
    <section className="card"><h2>สถานที่ติดตั้ง</h2><div className="grid">
      {input('location', 'สถานที่ติดตั้ง (อาคาร ชั้น ห้อง)')}{input('phone', 'เบอร์ติดต่อ')}
      <Field label="แหล่งเงิน (ไม่บังคับ)"><select value={r.budget || ''} onChange={set('budget')}><option value="">ไม่ระบุ</option>{['งบประมาณประจำปี', 'เงินเหลือจ่าย', 'เงินบำรุง', 'เงินนอกงบประมาณอื่น', 'คำของบประมาณประจำปี (ขาขึ้น)', 'ไม่ใช้งบประมาณ'].map((x) => <option key={x}>{x}</option>)}</select></Field></div>{picks('photo')}</section>
    <section className="card"><h2>ข้อมูลความจำเป็นและภาระงาน</h2>{input('reason', 'เหตุผลความจำเป็น', { area: true })}<NeedFields v={r} set={(p) => setR((o) => ({ ...o, ...p }))} />{picks('need')}<p className="muted">ระวังอย่าให้เห็นหน้าผู้ป่วยหรือข้อมูลผู้ป่วยบนจอ</p></section>
    <h2>รายการที่ขอ</h2>
    {r.items.map((i, n) => { const c = ref.categories[i.category], s = ref.standards.find((x) => x.id === Number(i.std_id)), off = std && c.std && i.price !== '' && (!s || Number(i.price) > s.price || i.spec_level === 'lower');
      const young = i.acquire === 'replace' && i.old_year > 2500 && new Date().getFullYear() + 543 - i.old_year < ref.limits.replaceYears;
      return <section className="card" key={i.key}><div className="head"><h3>รายการที่ {n + 1}</h3>{r.items.length > 1 && <button onClick={() => setR({ ...r, items: r.items.filter((_, j) => j !== n) })}>ลบรายการ</button>}</div><div className="grid">
        <Field label="ประเภท"><select value={i.category} onChange={(e) => setI(n, { category: e.target.value, std_id: '', acquire: ref.categories[e.target.value].std ? i.acquire : 'new' })}>{Object.entries(ref.categories).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></Field>
        {std && c.std && <Field label="เทียบเกณฑ์ราคากลาง ต.ค. 2569"><select value={i.std_id} onChange={(e) => { const t = ref.standards.find((x) => x.id === Number(e.target.value)); setI(n, t ? { std_id: t.id, name: t.name, price: t.price, spec: t.spec } : { std_id: '' }); }}><option value="">ไม่มีในเกณฑ์</option>{ref.standards.map((x) => <option key={x.id} value={x.id}>{x.id}. {x.name} ({baht(x.price)} {x.unit})</option>)}</select></Field>}
        <Field label="ชื่อรายการ" wide><input value={i.name} onChange={(e) => setI(n, { name: e.target.value })} /></Field>
        <Field label="จำนวน"><input type="number" min="1" value={i.qty} onChange={(e) => setI(n, { qty: e.target.value })} /></Field><Field label="หน่วยนับ"><input value={i.unit} onChange={(e) => setI(n, { unit: e.target.value })} /></Field>
        <Field label="ราคาต่อหน่วย (บาท)"><input type="number" min="0" step="any" value={i.price} onChange={(e) => setI(n, { price: e.target.value })} /></Field>
        {c.std && <>{std && <Field label="คุณลักษณะเทียบเกณฑ์"><select value={i.spec_level} onChange={(e) => setI(n, { spec_level: e.target.value })}><option value="equal">เทียบเท่าเกณฑ์</option><option value="higher">สูงกว่าเกณฑ์</option><option value="lower">ต่ำกว่าเกณฑ์</option></select></Field>}
          <Field label="การจัดหา"><select value={i.acquire} onChange={(e) => setI(n, { acquire: e.target.value })}>{Object.entries(ACQ).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field></>}
        {i.acquire === 'replace' && <><Field label="เลขครุภัณฑ์เดิม"><input value={i.old_asset_no} onChange={(e) => setI(n, { old_asset_no: e.target.value })} /></Field><Field label="เริ่มใช้เมื่อปี พ.ศ."><input type="number" value={i.old_year} onChange={(e) => setI(n, { old_year: e.target.value })} /></Field></>}
        <Field label="รายละเอียด / คุณลักษณะ" wide><textarea rows={3} value={i.spec} onChange={(e) => setI(n, { spec: e.target.value })} /></Field>
        {(off || young || i.reason) && <Field wide label={young ? 'เหตุผลความจำเป็น (เครื่องเดิมใช้มาไม่ถึง 7 ปี)' : 'เหตุผลความจำเป็น (ไม่ตรงเกณฑ์ราคากลาง)'}><textarea rows={2} value={i.reason} onChange={(e) => setI(n, { reason: e.target.value })} /></Field>}</div>
        <p className="muted">{c.need === undefined ? 'เข้ากรรมการเมื่อราคาต่อหน่วยหรือทั้งโครงการเกิน 20,000 บาท' : (c.need ? 'ต้องเข้ากรรมการ: ' : 'ไม่ต้องเข้ากรรมการ: ') + c.why} · รวม {baht(i.qty * i.price)} บาท</p></section>; })}
    <button onClick={() => setR({ ...r, items: [...r.items, blank()] })}>เพิ่มรายการ</button>
    <section className="card"><h2>เอกสารแนบ</h2><Uploads kinds={[...(r.has_letter ? ['letter'] : []), 'quote', 'repair', 'photo', 'need', 'other']} must={must} files={r.files} busy={busy} onPick={upload} />
      <Files files={r.files} onDel={(f) => act(async () => { const x = await api('DELETE', `/requests/${rid.current}/files/${f.id}`); setR((o) => ({ ...o, files: x.files })); })} /></section>
    {Err}<div className="actions"><b>รวม {baht(total)} บาท</b><button disabled={busy} onClick={() => act(async () => { const x = await save(); go('r/' + x.id); })}>บันทึกร่าง</button>
      <button className="primary" disabled={busy} onClick={() => act(async () => { setErr(''); await save(); await api('POST', `/requests/${rid.current}/submit`); go('r/' + rid.current); })}>ส่งให้คณะทำงาน</button></div></>;
}
const PICS = ['photo', 'need'];
async function sendFiles(id, kind, fs, done) { for (const f of fs) done(await api('POST', `/requests/${id}/files?kind=${kind}&name=${encodeURIComponent(f.name)}`, null, f)); }
const Uploads = ({ kinds, must = [], files, busy, onPick }) => <ul className="uplist">{kinds.map((k) => { const n = files.filter((f) => f.kind === k).length, req = must.includes(k);
  return <li key={k}><span>{FILEKIND[k]} {n ? <small>แนบแล้ว {n} ไฟล์</small> : req ? <small className="warn">ต้องแนบ</small> : <small>ถ้ามี</small>}</span>
    <label className={'btn' + (busy ? ' off' : '')}>เลือก{PICS.includes(k) ? 'รูป' : 'ไฟล์'}<input type="file" className="pick" multiple aria-label={'แนบ' + FILEKIND[k]} accept={PICS.includes(k) ? '.jpg,.jpeg,.png' : '.pdf,.jpg,.jpeg,.png,.docx,.xlsx'} disabled={busy} onChange={(e) => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) onPick(k, fs); }} /></label></li>; })}</ul>;
const COUNTS = [['staff_count', 'เจ้าหน้าที่', 'คน'], ['pc_count', 'คอมพิวเตอร์ที่มีอยู่', 'เครื่อง'], ['printer_count', 'เครื่องพิมพ์ที่มีอยู่', 'เครื่อง']];
const NeedFields = ({ v, set }) => <div className="grid">{COUNTS.map(([k, l, u]) => <Field key={k} label={`${l} (${u})`}><input type="number" min="0" value={v[k] ?? ''} onChange={(e) => set({ [k]: e.target.value })} /></Field>)}
  <Field label="ภาระงาน เช่น จำนวนเตียง ห้องตรวจ ผู้รับบริการต่อวัน" wide><textarea rows={3} value={v.workload || ''} onChange={(e) => set({ workload: e.target.value })} /></Field></div>;
export function NeedInfo({ r }) {
  const n = COUNTS.filter(([k]) => r[k] != null).map(([k, l, u]) => `${l} ${r[k]} ${u}`).join(' · ');
  return n || r.workload ? <p className="pre">{[n, r.workload].filter(Boolean).join('\n')}</p> : null;
}
const isPic = (f) => /\.(jpe?g|png)$/i.test(f.name);
const Files = ({ files, onDel, canDel = () => true }) => files.length ? <ul className="files">{files.map((f) => <li key={f.id}><a href={'/api/files/' + f.id} target="_blank" rel="noreferrer">{PICS.includes(f.kind) && isPic(f) && <img src={'/api/files/' + f.id} alt="" loading="lazy" />}{f.name}</a><small>{FILEKIND[f.kind]}</small>{onDel && canDel(f) && <button onClick={() => onDel(f)}>ลบ</button>}</li>)}</ul> : <p className="muted">ยังไม่มีไฟล์แนบ</p>;

// พิมพ์: cover = ใบปะหน้า, list = ใบสรุปรายการ, both = ทั้งสองใบ (เลือกด้วย CSS ใน style.css)
const printAs = (mode) => { document.documentElement.dataset.print = mode; print(); };
function Cover({ r }) {
  const HOSP = 'โรงพยาบาลพุทธชินราช พิษณุโลก', d = r.doc_date || r.submitted_at || new Date().toISOString();
  const date = new Date(d.length === 10 ? d + 'T00:00' : d).toLocaleDateString('th-TH', { day: 'numeric', month: 'long', year: 'numeric' });
  return <article className="cover"><h1>บันทึกข้อความ</h1>
    <p className="row"><b>ส่วนราชการ</b><span>{r.dept} {HOSP} โทร. {r.phone || '-'}</span></p>
    <p className="row"><b>ที่</b><span>{r.doc_no}</span><b>วันที่</b><span>{date}</span></p>
    <p className="row"><b>เรื่อง</b><span>{r.title || 'ขออนุมัติจัดหาครุภัณฑ์คอมพิวเตอร์และอุปกรณ์'}</span></p>
    <p className="to"><b>เรียน</b> ผู้อำนวยการ{HOSP}</p>
    <p className="para">ด้วย {r.dept} {HOSP} มีความประสงค์ขออนุมัติจัดหารายการดังต่อไปนี้ เพื่อใช้งาน ณ {r.location || '-'}</p>
    <ol>{r.items.map((i) => <li key={i.id}>{i.name} จำนวน {i.qty} {i.unit}{i.acquire === 'replace' && ` (ทดแทนของเดิม เลขครุภัณฑ์ ${i.old_asset_no || '-'})`}</li>)}</ol>
    {r.total > 0 && <p className="para">รวมเป็นเงินประมาณ {baht(r.total)} บาท{r.budget && ` จาก${r.budget}`}</p>}
    <p className="para pre">เหตุผลความจำเป็น {r.reason || '-'}</p>
    <p className="para">จึงเรียนมาเพื่อโปรดพิจารณาอนุมัติ</p>
    <div className="by">ลงชื่อ ........................................<br />({r.requester})<br />{r.requester_position}<br />{r.dept}</div>
    <div className="order"><b>คำสั่งผู้อำนวยการ</b><br />☐ อนุมัติ &nbsp; ☐ ไม่อนุมัติ ........................................<br /><br />ลงชื่อ ........................................<br />(........................................)<br />วันที่ ....................</div>
    <p className="refno">คำขอ {r.req_no}</p></article>;
}

export function RequestView({ id }) {
  const { user, has, go, ref } = useApp(), [r, setR] = useState(null), [c, setC] = useState(''), [d, setD] = useState(''), [nd, setNd] = useState({}), { act, busy, Err } = useAct();
  useEffect(() => { act(async () => { const x = await api('GET', '/requests/' + id); setR(x); setNd({ staff_count: x.staff_count, pc_count: x.pc_count, printer_count: x.printer_count, workload: x.workload }); }); }, [id]);
  if (!r) return Err;
  const std = ref.limits.useStandard;
  const post = (u, b) => act(async () => { setR(await api('POST', `/requests/${id}/${u}`, b)); setC(''); });
  const voted = r.votes.some((v) => v.user_id === user.id), sec = has('secretary');
  const comment = (l) => <Field label={l} wide><textarea rows={2} value={c} onChange={(e) => setC(e.target.value)} /></Field>;
  let box = null;
  if (r.canEdit) box = <><h2>{r.status === 'returned' ? 'คณะทำงานขอให้แก้ไข' : 'ฉบับร่าง'}</h2>{r.status === 'returned' && <p>{r.logs.find((l) => l.action === 'คณะทำงานส่งกลับแก้ไข')?.note}</p>}<div className="btns"><button className="primary" onClick={() => go(`r/${id}/edit`)}>แก้ไขและส่ง</button>{r.status === 'draft' && <button disabled={busy} onClick={() => confirm('ลบฉบับร่างนี้ใช่หรือไม่ ลบแล้วกู้คืนไม่ได้') && act(async () => { await api('DELETE', '/requests/' + id); go(''); })}>ลบร่าง</button>}</div></>;
  else if (r.status === 'wg' && has('wg')) box = voted ? <p>คุณเห็นชอบแล้ว รอคณะทำงานท่านอื่น ({r.votes.length}/3)</p> : <><h2>ความเห็นคณะทำงาน</h2>{comment('ความเห็น (ต้องใส่เมื่อส่งกลับ)')}<div className="btns"><button className="primary" disabled={busy} onClick={() => post('review', { comment: c })}>เห็นชอบ</button><button disabled={busy} onClick={() => post('review', { decision: 'return', comment: c })}>ส่งกลับแก้ไข</button></div></>;
  else if (r.status === 'queue' && sec) box = <><h2>รอเข้าวาระประชุม</h2><a className="btn" href="#/meetings">เลือกการประชุมเพื่อบรรจุวาระ</a></>;
  else if (r.status === 'amend' && r.requester_id === user.id) box = <><h2>แก้ไขตามมติที่ประชุม</h2>{comment('แก้ไขอะไรแล้วบ้าง')}<button className="primary" disabled={busy} onClick={() => post('amend', { comment: c })}>ยืนยันว่าแก้ไขแล้ว</button></>;
  else if (r.status === 'info' && r.requester_id === user.id) box = <><h2>ที่ประชุมขอข้อมูลเพิ่มเติม</h2><ul>{r.items.filter((i) => i.need).map((i) => <li key={i.id}>{i.name}: {i.resolution_note}</li>)}</ul><NeedFields v={nd} set={(p) => setNd((o) => ({ ...o, ...p }))} />
    <Uploads kinds={['photo', 'need', 'repair', 'quote', 'other']} files={r.files.filter((f) => f.at > r.meeting.closed_at)} busy={busy} onPick={(k, fs) => act(() => sendFiles(id, k, fs, setR))} />{comment('ส่งข้อมูลอะไรเพิ่ม')}<div className="btns"><button className="primary" disabled={busy} onClick={() => post('info', { ...nd, comment: c })}>ส่งข้อมูลและรอเข้าวาระครั้งถัดไป</button></div></>;
  else if (r.status === 'director' && sec) box = <><h2>รอผู้อำนวยการอนุมัติ</h2><div className="grid"><Field label="วันที่อนุมัติ"><input type="date" value={d} onChange={(e) => setD(e.target.value)} /></Field><Field label="เลขที่อนุมัติ (บ.) หรือเหตุผลที่ไม่อนุมัติ"><input value={c} onChange={(e) => setC(e.target.value)} /></Field></div>
    <div className="btns"><button className="primary" disabled={busy} onClick={() => act(async () => { setR(await api('POST', `/requests/${id}/advance`, { date: d, note: c })); setC(''); setD(''); })}>อนุมัติแล้ว ส่งพัสดุ</button><button disabled={busy} onClick={() => confirm('บันทึกว่าผู้อำนวยการไม่อนุมัติใช่หรือไม่') && post('advance', { decision: 'reject', note: c })}>ไม่อนุมัติ</button></div></>;
  else if (r.status === 'sign' && sec) { const ok = r.files.some((f) => f.kind === 'signed'); box = <><h2>รอ CIO หรือประธานลงนาม</h2><p>พิมพ์ใบสรุปรายการ เสนอลงนาม แล้วสแกนแนบกลับ</p><div className="btns"><label className="btn">แนบเอกสารที่ลงนามแล้ว<input type="file" hidden accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => { const f = e.target.files[0]; if (f) act(async () => setR(await api('POST', `/requests/${id}/files?kind=signed&name=${encodeURIComponent(f.name)}`, null, f))); }} /></label><button className="primary" disabled={busy || !ok} onClick={() => post('advance', {})}>{r.level === 'hospital' ? 'เสนอผู้อำนวยการ' : 'เสนอคณะกรรมการระดับถัดไป'}</button></div></>; }
  else if (r.status === 'forward' && sec) box = <><h2>{LEVEL[r.level]}</h2>{comment('เลขที่หนังสือหรือมติของระดับถัดไป')}<button className="primary" disabled={busy} onClick={() => post('advance', { note: c })}>บันทึกว่าเห็นชอบแล้ว เสนอผู้อำนวยการ</button></>;
  else if (r.status === 'procure' && sec) box = <><h2>บันทึกการตรวจรับ</h2><Field label="วันที่ตรวจรับ"><input type="date" value={d} onChange={(e) => setD(e.target.value)} /></Field><button className="primary" disabled={busy} onClick={() => post('advance', { date: d })}>ตรวจรับแล้ว</button></>;
  else if (['received', 'installed'].includes(r.status) && sec) box = <><h2>{r.status === 'received' ? 'บันทึกการติดตั้ง' : 'รายงานผลให้กระทรวง'}</h2>{comment('หมายเหตุ')}<button className="primary" disabled={busy} onClick={() => post('advance', { note: c })}>{r.status === 'received' ? 'ติดตั้งแล้ว' : 'รายงานผลแล้ว'}</button></>;
  const rep = r.received_on && ['received', 'installed'].includes(r.status) && new Date(new Date(r.received_on).getTime() + 30 * 864e5).toISOString();
  return <div className="rv"><Cover r={r} /><div className="sheet"><p className="printonly doc">ใบสรุปรายการขอครุภัณฑ์คอมพิวเตอร์ โรงพยาบาลพุทธชินราช พิษณุโลก</p><div className="head"><div><h1>{titleOf(r)}</h1><p className="muted">{r.req_no} · {r.dept} · {r.requester}</p></div><div className="btns noprint"><Tag v={STATUS[r.status]} /></div></div>{Err}
    <div className="btns noprint prints"><span className="muted">พิมพ์</span><button onClick={() => printAs('cover')}>ใบปะหน้า</button><button onClick={() => printAs('list')}>ใบสรุปรายการ</button><button onClick={() => printAs('both')}>ทั้งสองใบ</button></div>
    {box && <section className="card do noprint">{box}</section>}
    <section className="card"><dl>{!!r.has_letter && <><dt>เลขที่หนังสือ</dt><dd>{r.doc_no || '-'} ลงวันที่ {thDate(r.doc_date)}</dd></>}<dt>เหตุผลความจำเป็น</dt><dd>{r.reason || '-'}</dd>{(r.workload || COUNTS.some(([k]) => r[k] != null)) && <><dt>ข้อมูลความจำเป็น</dt><dd><NeedInfo r={r} /></dd></>}<dt>สถานที่ติดตั้ง</dt><dd>{r.location || '-'}</dd>{r.budget && <><dt>แหล่งเงิน</dt><dd>{r.budget}</dd></>}<dt>เบอร์ติดต่อ</dt><dd>{r.phone || '-'}</dd>
      <dt>เส้นทาง</dt><dd>{LEVEL[r.level]}</dd>{r.meeting && <><dt>การประชุม</dt><dd>ครั้งที่ {r.meeting.no}/{r.meeting.fy} วันที่ {thDate(r.meeting.date)}</dd></>}{r.dir_no && <><dt>ผู้อำนวยการอนุมัติ</dt><dd>บ. {r.dir_no} วันที่ {thDate(r.dir_date)}</dd></>}{r.daysLeft !== null && <><dt>กำหนดพิจารณา</dt><dd>เหลือ {r.daysLeft} วัน จาก 60 วัน</dd></>}{rep && <><dt>ต้องรายงานผลภายใน</dt><dd>{thDate(rep)}</dd></>}</dl></section>
    <h2>รายการ</h2><div className="scroll"><table><thead><tr><th>รายการ</th><th className="num">จำนวน</th><th className="num">ราคาต่อหน่วย</th><th className="num">รวม</th>{std && <th>เทียบเกณฑ์</th>}<th>กรรมการ</th><th>มติ</th></tr></thead><tbody>
      {r.items.map((i) => <tr key={i.id}><td>{i.name}<small>{ACQ[i.acquire]}{i.old_asset_no && ` · เดิม ${i.old_asset_no} (พ.ศ. ${i.old_year})`}</small>{i.reason && <small>เหตุผล: {i.reason}</small>}{i.spec && <details className="noprint"><summary>คุณลักษณะ</summary><pre>{i.spec}</pre></details>}</td><td className="num">{i.qty} {i.unit}</td><td className="num">{baht(i.price)}</td><td className="num">{baht(i.amount)}</td>{std && <td><Tag v={MATCH[i.match]} /></td>}
        <td>{i.need ? 'ต้องเข้า' : 'ไม่ต้องเข้า'}<small>{i.why}</small>{i.adjustable && r.status === 'wg' && has('wg') && <button className="noprint" disabled={busy} onClick={() => post('need', { item_id: i.id, need: !i.need })}>{i.need ? 'เปลี่ยนเป็นไม่ต้องเข้า' : 'เปลี่ยนเป็นต้องเข้า'}</button>}</td>
        <td>{r.meeting?.status === 'closed' && i.resolution ? resolText(i) : '-'}{r.meeting?.status === 'closed' && i.resolution_note && <small>{i.resolution_note}</small>}</td></tr>)}</tbody><tfoot><tr><td colSpan={3}>รวมทั้งสิ้น</td><td className="num">{baht(r.total)}</td><td colSpan={std ? 3 : 2}>{r.nonStdTotal > 0 && `ไม่ตรงเกณฑ์รวม ${baht(r.nonStdTotal)} บาท`}</td></tr></tfoot></table></div>
    <div className="sign printonly">{['ผู้รายงาน', 'ผู้เสนอโครงการ', 'ผู้เห็นชอบในหลักการ (CIO หรือประธานกรรมการ)'].map((x) => <div key={x}>ลงชื่อ ........................................<br />(........................................)<br />{x}<br />วันที่ ....................</div>)}</div>
    <div className="two noprint"><section className="card"><h2>เอกสารแนบ</h2><Files files={r.files} canDel={(f) => f.at > r.meeting?.closed_at} onDel={r.status === 'info' && r.requester_id === user.id ? (f) => act(async () => setR(await api('DELETE', `/requests/${id}/files/${f.id}`))) : null} /></section><section className="card"><h2>ประวัติ</h2><ol className="log">{r.logs.map((l) => <li key={l.id}><b>{l.action}</b> <span className="pre">{l.note}</span><small>{l.name} · {thTime(l.at)}</small></li>)}</ol></section></div></div></div>;
}
