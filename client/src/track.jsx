import { useEffect, useState } from 'react';
import { PLAN, api, useApp, useAct, thDate, STATUS, RESOL, Tag, Peek, Field, docName, titleOf, routeOf, roundText, CLOSED } from './lib.jsx';

const GROUPS = [
  ['all', 'ทั้งหมด', () => true],
  ['wg', 'รอคณะทำงาน', (r) => r.status === 'wg'],
  ['direct', 'ไม่ต้องผ่านคณะกรรมการ', (r) => r.status === 'direct'],
  ['queue', 'รอเข้ารอบประชุม', (r) => r.status === 'queue'],
  ['agenda', 'อยู่ในรอบประชุม', (r) => r.status === 'agenda'],
  ['back', 'รอผู้ขอ', (r) => ['returned', 'info', 'amend'].includes(r.status)],
  ['decided', 'มีมติแล้ว', (r) => r.status === 'decided']];

export function Track() {
  const { has } = useApp(), [rows, setRows] = useState(null), [g, setG] = useState('all'), [q, setQ] = useState(''), [m, setM] = useState(''), { act, Err } = useAct();
  const refresh = () => act(async () => setRows(await api('GET', '/requests?all=1')));
  useEffect(() => { refresh(); }, []);
  const all = rows || [], meets = [...new Map(all.flatMap((r) => r.rounds).map((x) => [x.id, x])).values()].sort((a, b) => b.date.localeCompare(a.date));
  const base = all.filter((r) => (!m || r.rounds.some((x) => x.id === Number(m))) && (docName(r) + r.req_no + titleOf(r) + r.dept).toLowerCase().includes(q.toLowerCase()));
  const list = base.filter(GROUPS.find((x) => x[0] === g)[2]), idle = (r) => Math.max(0, Math.floor((Date.now() - new Date(r.last_at)) / 864e5));
  return <><div className="head"><h1>คณะทำงาน</h1></div>
    <div className="tabs groups">{GROUPS.map(([k, l, f]) => <button key={k} aria-pressed={g === k} onClick={() => setG(k)}>{l} {rows ? base.filter(f).length : ''}</button>)}</div>
    <div className="grid filters"><Field label="รอบประชุม"><select value={m} onChange={(e) => { setM(e.target.value); if (e.target.value) setG('all'); }}><option value="">ทุกรอบ</option>{meets.map((x) => <option key={x.id} value={x.id}>ครั้งที่ {x.no}/{x.fy} ({x.date ? thDate(x.date) : 'ยังไม่ระบุวันที่'})</option>)}</select></Field>
      <Field label="ค้นหา"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="เลขหนังสือ เรื่อง หน่วยงาน" /></Field></div>{Err}
    {rows && !list.length ? <p className="empty">ไม่มีคำร้องในกลุ่มนี้</p> :
      <div className="scroll"><table><thead><tr><th>คำร้อง</th><th>ผลของคณะทำงาน</th><th>ถึงขั้นไหน</th><th>รอบประชุม</th></tr></thead><tbody>{list.map((r) => { const picked = !['wg', 'returned'].includes(r.status); return <tr key={r.id}>
        <td><Peek id={r.id} onClose={refresh}>{titleOf(r)}</Peek><small>{docName(r)} · {r.dept}{r.plan && ' · ' + PLAN[r.plan]}</small></td>
        <td>{picked ? <Tag v={routeOf(r)} /> : r.status === 'returned' ? 'ส่งกลับผู้ขอ' : has('wg') ? <Peek className="btn" id={r.id} onClose={refresh}>เลือกผล</Peek> : 'ยังไม่ได้เลือก'}</td>
        <td><Tag v={STATUS[r.status]} />{r.results.length > 0 && <small>{r.results.map((x) => RESOL[x]).join(', ')}</small>}{!CLOSED.includes(r.status) && <small className={idle(r) >= 14 ? 'warn' : ''}>{idle(r) ? `ไม่มีความเคลื่อนไหว ${idle(r)} วัน` : 'มีความเคลื่อนไหววันนี้'}</small>}</td>
        <td>{roundText(r) || (r.status === 'direct' ? 'ไม่ต้องเข้า' : 'ยังไม่เข้ารอบ')}{r.status === 'queue' && r.rounds.length > 0 && <small>รอเข้ารอบถัดไป</small>}</td></tr>; })}</tbody></table></div>}</>;
}
