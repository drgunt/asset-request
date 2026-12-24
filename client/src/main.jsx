import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { api, Ctx, Field, ROLE, useAct } from './lib.jsx';
import { RequestList, RequestForm, RequestView } from './requests.jsx';
import { MeetingList, MeetingView } from './meetings.jsx';
import { Track } from './track.jsx';
import { Users } from './admin.jsx';
import { Refs } from './refs.jsx';
import './style.css';

function Login({ onLogin }) {
  const [cid, setCid] = useState(''), [pin, setPin] = useState(''), { act, busy, Err } = useAct();
  return <main className="login"><form className="card" onSubmit={(e) => { e.preventDefault(); act(async () => onLogin(await api('POST', '/login', { cid, pin }))); }}>
    <h1>ระบบขอครุภัณฑ์คอมพิวเตอร์</h1><p className="muted">โรงพยาบาลพุทธชินราช พิษณุโลก</p>
    <Field label="เลขประจำตัวประชาชน 13 หลัก"><input inputMode="numeric" autoComplete="username" maxLength={17} value={cid} onChange={(e) => setCid(e.target.value)} autoFocus required /></Field>
    <Field label="รหัสเข้าระบบ (4 ตัวท้าย)"><input type="password" inputMode="numeric" autoComplete="current-password" maxLength={4} value={pin} onChange={(e) => setPin(e.target.value)} required /></Field>
    {Err}<button className="primary" disabled={busy}>เข้าสู่ระบบ</button></form></main>;
}
function Pop({ p, close }) {
  const el = useRef(null);
  useEffect(() => { el.current.showModal(); addEventListener('hashchange', close); return () => removeEventListener('hashchange', close); }, []);
  return <dialog ref={el} className="pop noprint" aria-label="รายละเอียดคำขอ" onClose={close}><button className="x" onClick={() => el.current.close()}>ปิด</button><RequestView id={p.id} staff pop view={p.view} /></dialog>;
}
const read = () => location.hash.slice(2).split('/');
function App() {
  const [user, setUser] = useState(undefined), [ref, setRef] = useState(null), [path, setPath] = useState(read()), [pop, setPop] = useState(null);
  useEffect(() => { const h = () => { setPath(read()); scrollTo(0, 0); }; addEventListener('hashchange', h); api('GET', '/me').then(setUser, () => setUser(null)); return () => removeEventListener('hashchange', h); }, []);
  useEffect(() => { if (user) api('GET', '/ref').then(setRef); }, [user]);
  if (user === undefined) return null;
  if (!user) return <Login onLogin={(u) => { location.hash = '#/'; setUser(u); }} />;
  if (!ref) return null;
  const staff = ['admin', 'wg', 'secretary', 'committee'], has = (...r) => r.some((x) => user.roles.includes(x)), [a, b, c] = path;
  const nav = [['', 'คำขอ', has('head')], ['wg', 'คณะทำงาน', has(...staff)], ['meetings', 'การประชุม', has(...staff)], ['refs', 'หนังสืออ้างอิงและประกาศ', true], ['users', 'ผู้ใช้และคณะทำงาน', has('admin')]].filter((n) => n[2]);
  const page = a === 'new' ? <RequestForm /> : a === 'r' && c === 'edit' ? <RequestForm key={b} id={b} /> : a === 'r' ? <RequestView key={b} id={b} />
    : a === 'w' && has(...staff) ? <RequestView key={'w' + b} id={b} staff /> : (a === 'wg' || (!a && !has('head'))) && has(...staff) ? <Track /> : a === 'meetings' ? <MeetingList /> : a === 'm' ? <MeetingView key={b} id={b} /> : a === 'refs' || a === 'standards' ? <Refs tab={a === 'standards' ? a : b} /> : a === 'users' && has('admin') ? <Users /> : <RequestList />;
  const cur = { r: '', new: '', m: 'meetings', w: 'wg', standards: 'refs' }[a] ?? (a || has('head') ? a : 'wg');
  return <Ctx.Provider value={{ user, ref, has, peek: setPop, go: (h) => { location.hash = '#/' + h; } }}>
    <header className="top"><strong>ขอครุภัณฑ์คอมพิวเตอร์</strong><nav>{nav.map(([h, l]) => <a key={h} href={'#/' + h} aria-current={cur === h ? 'page' : undefined}>{l}</a>)}</nav>
      <div className="who"><span title={user.roles.map((r) => ROLE[r]).join(', ')}>{user.name}</span><button onClick={() => api('POST', '/logout').finally(() => setUser(null))}>ออก</button></div></header>
    <main className="page">{page}</main>{pop && <Pop key={pop.id} p={pop} close={() => { setPop(null); pop.onClose?.(); }} />}</Ctx.Provider>;
}
createRoot(document.getElementById('root')).render(<App />);
