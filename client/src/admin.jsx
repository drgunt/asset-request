import { useEffect, useState } from 'react';
import { api, useApp, useAct, baht, ROLE, Field } from './lib.jsx';

export function Standards() {
  const { ref } = useApp(), [q, setQ] = useState('');
  return <><div className="head"><div><h1>เกณฑ์ราคากลาง</h1><p className="muted">กระทรวงดิจิทัลฯ ประกาศ 14 ตุลาคม 2569 ราคารวม VAT และค่าติดตั้งแล้ว</p></div><input type="search" aria-label="ค้นหา" placeholder="ค้นหารายการ" value={q} onChange={(e) => setQ(e.target.value)} /></div>
    <div className="scroll"><table><thead><tr><th>ข้อ</th><th>รายการ</th><th className="num">ราคา</th></tr></thead><tbody>{ref.standards.filter((s) => s.name.toLowerCase().includes(q.toLowerCase())).map((s) => <tr key={s.id}><td>{s.id}</td><td>{s.spec ? <details><summary>{s.name}</summary><pre>{s.spec}</pre></details> : s.name}</td><td className="num">{baht(s.price)} {s.unit}</td></tr>)}</tbody></table></div></>;
}
export function Users() {
  const { ref, user } = useApp(), [rows, setRows] = useState([]), [e, setE] = useState(null), { act, busy, Err, setErr } = useAct();
  useEffect(() => { act(async () => setRows(await api('GET', '/users'))); }, []);
  const wg = rows.filter((u) => u.active && u.roles.includes('wg')).length, open = (u) => { setErr(''); setE(u); scrollTo(0, 0); };
  return <><div className="head"><h1>ผู้ใช้และคณะทำงาน</h1>{!e && <button className="primary" onClick={() => open({ cid: '', name: '', position: '', dept: '', roles: ['head'], active: true })}>เพิ่มผู้ใช้</button>}</div>
    <p className={wg < ref.limits.wgMin ? 'warn' : 'muted'}>คณะทำงาน {wg} คน (กำหนดไว้ 4-5 คน)</p>
    {e && <form className="card" onSubmit={(x) => { x.preventDefault(); act(async () => { setRows(await api(e.id ? 'PUT' : 'POST', '/users' + (e.id ? '/' + e.id : ''), e)); setE(null); if (e.id === user.id) location.reload(); }); }}><div className="grid">
      {e.id ? <Field label="เลข 13 หลัก"><input disabled value={e.cid} /></Field> : <Field label="เลข 13 หลัก (4 ตัวท้ายเป็นรหัสเข้าระบบ)"><input required inputMode="numeric" value={e.cid} onChange={(x) => setE({ ...e, cid: x.target.value })} /></Field>}
      {[['name', 'ชื่อ-สกุล'], ['position', 'ตำแหน่ง'], ['dept', 'หน่วยงาน']].map(([k, l]) => <Field key={k} label={l}><input required={k === 'name'} value={e[k]} onChange={(x) => setE({ ...e, [k]: x.target.value })} /></Field>)}</div>
      <fieldset className="checks"><legend>บทบาท (เลือกได้หลายอย่างในคนเดียว เช่น ผู้ดูแลระบบและคณะทำงาน)</legend>{Object.entries(ROLE).map(([k, l]) => <label key={k}><input type="checkbox" checked={e.roles.includes(k)} onChange={(x) => setE({ ...e, roles: x.target.checked ? [...e.roles, k] : e.roles.filter((r) => r !== k) })} /> {l}</label>)}{e.id && <label><input type="checkbox" checked={e.active} onChange={(x) => setE({ ...e, active: x.target.checked })} /> เปิดใช้งาน</label>}</fieldset>
      {Err}<div className="btns"><button className="primary" disabled={busy}>บันทึก</button><button type="button" onClick={() => { setErr(''); setE(null); }}>ยกเลิก</button></div></form>}{!e && Err}
    <div className="scroll"><table><thead><tr><th>ชื่อ</th><th>เลข 13 หลัก</th><th>หน่วยงาน</th><th>บทบาท</th><th></th></tr></thead><tbody>{rows.map((u) => <tr key={u.id} className={u.active ? '' : 'off'}><td>{u.name}<small>{u.position}{!u.active && ' · ปิดใช้งาน'}</small></td><td className="nowrap">{u.cid}{u.demo && <small>เลขสมมติ</small>}</td><td>{u.dept || '-'}</td><td>{u.roles.map((r) => ROLE[r]).join(', ')}</td><td><button onClick={() => open(u)}>แก้ไข</button></td></tr>)}</tbody></table></div></>;
}
