import { useEffect, useRef, useState } from 'react';
import { api, useApp, useAct, baht, thDate, Tag, Field } from './lib.jsx';

const KIND = { notice: ['ประกาศ', 'amber'], doc: ['เอกสาร', 'blue'], image: ['รูปภาพ', 'green'] };
const size = (n) => n < 1e6 ? Math.max(1, Math.round(n / 1e3)) + ' KB' : (n / 1e6).toFixed(1) + ' MB';
function Standards() {
  const { ref } = useApp(), [q, setQ] = useState('');
  return <><div className="head"><div><h2>เกณฑ์ราคากลาง</h2><p className="muted">กระทรวงดิจิทัลฯ ประกาศ 14 ตุลาคม 2569 ราคารวม VAT และค่าติดตั้งแล้ว</p></div><input type="search" aria-label="ค้นหา" placeholder="ค้นหารายการ" value={q} onChange={(e) => setQ(e.target.value)} /></div>
    <div className="scroll"><table><thead><tr><th>ข้อ</th><th>รายการ</th><th className="num">ราคา</th></tr></thead><tbody>{ref.standards.filter((s) => s.name.toLowerCase().includes(q.toLowerCase())).map((s) => <tr key={s.id}><td>{s.id}</td><td>{s.spec ? <details><summary>{s.name}</summary><pre>{s.spec}</pre></details> : s.name}</td><td className="num">{baht(s.price)} {s.unit}</td></tr>)}</tbody></table></div></>;
}
function Add({ onDone }) {
  const [f, setF] = useState({ kind: 'notice', title: '', file: null }), pick = useRef(null), { act, busy, Err } = useAct();
  const send = (e) => { e.preventDefault(); act(async () => { onDone(await api('POST', `/refs?${new URLSearchParams({ kind: f.kind, title: f.title, name: f.file.name })}`, null, f.file)); setF({ ...f, title: '', file: null }); pick.current.value = ''; }); };
  return <form className="card" onSubmit={send}><h2>เพิ่มเอกสาร</h2><div className="grid"><Field label="ประเภท"><select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{Object.entries(KIND).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select></Field>
    <Field label="ชื่อ"><input required maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
    <Field label="ไฟล์ (ไม่เกิน 20 MB)"><input ref={pick} type="file" required accept={f.kind === 'image' ? '.jpg,.jpeg,.png' : '.pdf,.jpg,.jpeg,.png,.docx,.xlsx'} onChange={(e) => setF({ ...f, file: e.target.files[0] })} /></Field></div>{Err}
    <div className="btns"><button className="primary" disabled={busy}>เพิ่ม</button></div></form>;
}
export function Refs({ tab = '' }) {
  const { has, go } = useApp(), [rows, setRows] = useState(null), { act, busy, Err } = useAct(), admin = has('admin');
  useEffect(() => { act(async () => setRows(await api('GET', '/refs'))); }, []);
  const list = (rows || []).filter((r) => !tab || r.kind === tab), n = (k) => rows ? rows.filter((r) => !k || r.kind === k).length : '';
  return <><div className="head"><h1>หนังสืออ้างอิงและประกาศ</h1></div>
    <div className="tabs groups">{[['', 'ทั้งหมด'], ...Object.entries(KIND).map(([k, [l]]) => [k, l]), ['standards', 'ราคากลาง']].map(([k, l]) => <button key={k} aria-pressed={tab === k} onClick={() => go(k ? 'refs/' + k : 'refs')}>{l} {k !== 'standards' && n(k)}</button>)}</div>
    {tab === 'standards' ? <Standards /> : <>{admin && <Add onDone={setRows} />}{Err}
      {rows && !list.length ? <p className="empty">ยังไม่มีเอกสาร</p> : <div className="scroll"><table><thead><tr><th>ชื่อ</th><th>ประเภท</th><th>วันที่ลง</th>{admin && <th></th>}</tr></thead><tbody>{list.map((r) => <tr key={r.id}>
        <td><a href={`/api/refs/${r.id}/file`} target="_blank" rel="noreferrer">{r.title}</a><small>{r.name} · {size(r.size)}</small></td><td><Tag v={KIND[r.kind]} /></td><td className="nowrap">{thDate(r.at)}</td>
        {admin && <td><button disabled={busy} onClick={() => confirm(`ลบ "${r.title}" ใช่หรือไม่ ลบแล้วกู้คืนไม่ได้`) && act(async () => setRows(await api('DELETE', '/refs/' + r.id)))}>ลบ</button></td>}</tr>)}</tbody></table></div>}</>}</>;
}
