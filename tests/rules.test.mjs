import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { readFileSync } from 'fs';
import { doc, getDoc, setDoc, updateDoc, getDocs, collection, query, where, writeBatch, serverTimestamp, Timestamp, deleteDoc, deleteField } from 'firebase/firestore';

const env = await initializeTestEnvironment({ projectId: 'demo-hadeer', firestore: { rules: readFileSync('../firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 } });
const now = new Date();
const utcMin = now.getUTCHours() * 60 + now.getUTCMinutes();
const tz = 600 - utcMin; // الوقت المحلي ≈ 10:00
const localNow = 600;
const p2 = n => String(n).padStart(2, '0');
const lt = new Date(now.getTime() + tz * 60000);
const today = lt.getUTCFullYear() + '-' + p2(lt.getUTCMonth() + 1) + '-' + p2(lt.getUTCDate());
const S = (startMin) => ({ startMin, endMin: 900, grace: 15, tz, workDays: [0,1,2,3,4,5,6], startTime: '09:55', endTime: '15:00' });

await env.withSecurityRulesDisabled(async c => {
  const db = c.firestore();
  const shifts = {
    late1: { name: 'متأخر', startTime: '09:00', endTime: '15:00', startMin: localNow - 60, endMin: 900 },
    eve: { name: 'مسائي', startTime: '12:00', endTime: '18:00', startMin: localNow + 120, endMin: localNow + 400 }
  };
  await setDoc(doc(db, 'orgs/a'), { name: 'جمعية', active: true, s: Object.assign(S(localNow - 5), { shifts }) });
  await setDoc(doc(db, 'orgs/b'), { name: 'متأخرة', active: true, s: S(localNow - 60) });
  await setDoc(doc(db, 'orgs/x'), { name: 'منتهية', active: true, expiresAt: Timestamp.fromDate(new Date(Date.now() - 86400000)), s: S(localNow - 5) });
  for (const o of ['a', 'b', 'x']) {
    await setDoc(doc(db, `orgs/${o}/members/admin1`), { role: 'admin', email: 'a@a.com' });
    await setDoc(doc(db, `orgs/${o}/sups/SUP1aaaa`), { name: 'أحمد', login: 'sup-1@x.app', uid: 'S1' + o });
    await setDoc(doc(db, `orgs/${o}/sups/SUP2bbbb`), { name: 'خالد' });
    await setDoc(doc(db, `supAccounts/S1${o}`), { org: o, supId: 'SUP1aaaa' });
  }
  await setDoc(doc(db, 'orgs/a/sups/SUP3cccc'), { name: 'سالم', shift: 'late1' });
  await setDoc(doc(db, 'orgs/a/sups/SUP4dddd'), { name: 'فهد', shift: 'eve' });
  await setDoc(doc(db, 'supAccounts/S2a'), { org: 'a', supId: 'SUP2bbbb' });
  await setDoc(doc(db, 'supAccounts/S3a'), { org: 'a', supId: 'SUP3cccc' });
  await setDoc(doc(db, 'supAccounts/S4a'), { org: 'a', supId: 'SUP4dddd' });
  await setDoc(doc(db, 'orgs/a/members/mon1'), { role: 'monitor', email: 'm@a.com' });
  await setDoc(doc(db, 'roles/legacy@x.com'), { role: 'admin' });
  await setDoc(doc(db, 'roles/legacy2@x.com'), { role: 'admin' });
  await setDoc(doc(db, 'hadeer/appData'), { supervisors: [] });
  await setDoc(doc(db, 'invites/inv@x.com'), { org: 'a', role: 'monitor', by: 'a@a.com' });
});

const pub = env.unauthenticatedContext().firestore();
const admin = env.authenticatedContext('admin1', { email: 'a@a.com' }).firestore();
const mon = env.authenticatedContext('mon1', { email: 'm@a.com' }).firestore();
const stranger = env.authenticatedContext('evil', { email: 'evil@x.com' }).firestore();
const legacy = env.authenticatedContext('L1', { email: 'Legacy@x.com' }).firestore();
const legacy2 = env.authenticatedContext('L2', { email: 'legacy2@x.com' }).firestore();
const inv = env.authenticatedContext('INV', { email: 'inv@x.com' }).firestore();
// حسابات المشرفين: S1a = أحمد في الجهة a، وهكذا
const sup = id => env.authenticatedContext(id, { email: `sup-${id.toLowerCase()}@hadeer-attendance.firebaseapp.com` }).firestore();
const s1a = sup('S1a'), s1b = sup('S1b'), s1x = sup('S1x'), s2a = sup('S2a'), s3a = sup('S3a'), s4a = sup('S4a');
const unmapped = sup('NOMAP');

let pass = 0, fail = 0;
async function t(name, p, ok) {
  try { await (ok ? assertSucceeds(p) : assertFails(p)); pass++; }
  catch (e) { fail++; console.log('FAIL:', name, '-', (e.message || e).toString().slice(0, 300)); }
}
const rec = (supId, st, extra = {}) => Object.assign({ supId, date: today, st, in: '10:00', inAt: serverTimestamp(), src: 'pin' }, extra);

// قراءة عامة: أسماء المشرفين عامة بلا أسرار، والسجلات لا
await t('pub get org', getDoc(doc(pub, 'orgs/a')), true);
await t('pub list orgs', getDocs(collection(pub, 'orgs')), false);
await t('pub get sup', getDoc(doc(pub, 'orgs/a/sups/SUP1aaaa')), true);
await t('pub list sups', getDocs(collection(pub, 'orgs/a/sups')), true);
await t('pub list recs', getDocs(collection(pub, 'orgs/a/recs')), false);
await t('pub get rec', getDoc(doc(pub, `orgs/a/recs/${today}_SUP1aaaa`)), false);
await t('stranger list recs', getDocs(collection(stranger, 'orgs/a/recs')), false);
await t('stranger write sup', setDoc(doc(stranger, 'orgs/a/sups/EVIL1234'), { name: 'x' }), false);
await t('admin other org', getDocs(collection(admin, 'orgs/b/recs')), true);
const other = env.authenticatedContext('adminB', {}).firestore();
await t('non-member other org', getDocs(collection(other, 'orgs/a/recs')), false);

// ربط حسابات المشرفين
await t('sup get own mapping', getDoc(doc(s1a, 'supAccounts/S1a')), true);
await t('sup get other mapping', getDoc(doc(s1a, 'supAccounts/S2a')), false);
await t('pub get mapping', getDoc(doc(pub, 'supAccounts/S1a')), false);
await t('list mappings', getDocs(collection(admin, 'supAccounts')), false);
await t('sup map self to other sup', setDoc(doc(unmapped, 'supAccounts/NOMAP'), { org: 'a', supId: 'SUP2bbbb' }), false);
await t('sup remap self', updateDoc(doc(s1a, 'supAccounts/S1a'), { supId: 'SUP2bbbb' }), false);
await t('mon create mapping', setDoc(doc(mon, 'supAccounts/NEWU1'), { org: 'a', supId: 'SUP2bbbb' }), false);
await t('admin create mapping', setDoc(doc(admin, 'supAccounts/NEWU1'), { org: 'a', supId: 'SUP2bbbb' }), true);
await t('admin mapping extra key', setDoc(doc(admin, 'supAccounts/NEWU2'), { org: 'a', supId: 'SUP2bbbb', role: 'admin' }), false);
await t('admin delete mapping', deleteDoc(doc(admin, 'supAccounts/NEWU1')), true);
const adminB = env.authenticatedContext('adminOnlyB', { email: 'b@b.com' }).firestore();
await env.withSecurityRulesDisabled(c => setDoc(doc(c.firestore(), 'orgs/b/members/adminOnlyB'), { role: 'admin', email: 'b@b.com' }));
await t('other org admin hijack mapping', setDoc(doc(adminB, 'supAccounts/S1a'), { org: 'b', supId: 'SUP1aaaa' }), false);
await t('other org admin delete mapping', deleteDoc(doc(adminB, 'supAccounts/S1a')), false);

// التحضير بحساب المشرف
await t('pub checkin without account', setDoc(doc(pub, `orgs/a/recs/${today}_SUP1aaaa`), rec('SUP1aaaa', 'present')), false);
await t('unmapped account checkin', setDoc(doc(unmapped, `orgs/a/recs/${today}_SUP1aaaa`), rec('SUP1aaaa', 'present')), false);
await t('sup checkin for another sup', setDoc(doc(s2a, `orgs/a/recs/${today}_SUP1aaaa`), rec('SUP1aaaa', 'present')), false);
await t('sup of org b in org a', setDoc(doc(s1b, `orgs/a/recs/${today}_SUP1aaaa`), rec('SUP1aaaa', 'present')), false);
await t('fake time', setDoc(doc(s1a, `orgs/a/recs/${today}_SUP1aaaa`), rec('SUP1aaaa', 'present', { inAt: Timestamp.fromDate(new Date(Date.now() - 3600000)) })), false);
await t('wrong date', setDoc(doc(s1a, `orgs/a/recs/2020-01-01_SUP1aaaa`), rec('SUP1aaaa', 'present', { date: '2020-01-01' })), false);
await t('extra field', setDoc(doc(s1a, `orgs/a/recs/${today}_SUP1aaaa`), rec('SUP1aaaa', 'present', { edit: 'x' })), false);
await t('sup get own rec (missing)', getDoc(doc(s1a, `orgs/a/recs/${today}_SUP1aaaa`)), true);
await t('sup get other rec', getDoc(doc(s1a, `orgs/a/recs/${today}_SUP2bbbb`)), false);
await t('checkin present', setDoc(doc(s1a, `orgs/a/recs/${today}_SUP1aaaa`), rec('SUP1aaaa', 'present')), true);
await t('sup get own rec', getDoc(doc(s1a, `orgs/a/recs/${today}_SUP1aaaa`)), true);
await t('sup list recs', getDocs(collection(s1a, 'orgs/a/recs')), false);
await t('checkin again', setDoc(doc(s1a, `orgs/a/recs/${today}_SUP1aaaa`), rec('SUP1aaaa', 'present')), false);
await t('late claims present', setDoc(doc(s1b, `orgs/b/recs/${today}_SUP1aaaa`), rec('SUP1aaaa', 'present')), false);
await t('late claims late', setDoc(doc(s1b, `orgs/b/recs/${today}_SUP1aaaa`), rec('SUP1aaaa', 'late')), true);
await t('expired org checkin', setDoc(doc(s1x, `orgs/x/recs/${today}_SUP1aaaa`), rec('SUP1aaaa', 'present')), false);
// الدوامات: يُحسب التأخير على دوام المشرف لا على الدوام العام
await t('shift late claims present', setDoc(doc(s3a, `orgs/a/recs/${today}_SUP3cccc`), rec('SUP3cccc', 'present')), false);
await t('shift late claims late', setDoc(doc(s3a, `orgs/a/recs/${today}_SUP3cccc`), rec('SUP3cccc', 'late')), true);
await t('evening shift too early', setDoc(doc(s4a, `orgs/a/recs/${today}_SUP4dddd`), rec('SUP4dddd', 'late')), false);
await t('checkout by other sup', updateDoc(doc(s2a, `orgs/a/recs/${today}_SUP1aaaa`), { out: '11:00', outAt: serverTimestamp() }), false);
await t('checkout fake st', updateDoc(doc(s1a, `orgs/a/recs/${today}_SUP1aaaa`), { out: '11:00', outAt: serverTimestamp(), st: 'excused' }), false);
await t('checkout', updateDoc(doc(s1a, `orgs/a/recs/${today}_SUP1aaaa`), { out: '11:00', outAt: serverTimestamp() }), true);
await t('checkout twice', updateDoc(doc(s1a, `orgs/a/recs/${today}_SUP1aaaa`), { out: '12:00', outAt: serverTimestamp() }), false);
await t('sup delete rec', deleteDoc(doc(s1a, `orgs/a/recs/${today}_SUP1aaaa`)), false);
// سجل استئذان مسبق ثم دخول
await env.withSecurityRulesDisabled(c => setDoc(doc(c.firestore(), `orgs/a/recs/${today}_SUP2bbbb`), { supId: 'SUP2bbbb', date: today, perm: '13:00' }));
await t('checkin onto perm by other', updateDoc(doc(s1a, `orgs/a/recs/${today}_SUP2bbbb`), { st: 'present', in: '10:00', inAt: serverTimestamp(), src: 'pin' }), false);
await t('checkin onto perm', updateDoc(doc(s2a, `orgs/a/recs/${today}_SUP2bbbb`), { st: 'present', in: '10:00', inAt: serverTimestamp(), src: 'pin' }), true);
await t('earlyLeave with perm', updateDoc(doc(s2a, `orgs/a/recs/${today}_SUP2bbbb`), { out: '13:00', outAt: serverTimestamp(), st: 'earlyLeave' }), true);

// الإدارة
await t('mon staff rec', setDoc(doc(mon, `orgs/a/recs/2026-01-01_SUP1aaaa`), { supId: 'SUP1aaaa', date: '2026-01-01', st: 'absent' }), true);
await t('mon bad id rec', setDoc(doc(mon, `orgs/a/recs/2026-01-02_SUP2bbbb`), { supId: 'SUP1aaaa', date: '2026-01-02', st: 'absent' }), false);
await t('mon add sup', setDoc(doc(mon, 'orgs/a/sups/NEW12345'), { name: 'س' }), false);
await t('admin add sup', setDoc(doc(admin, 'orgs/a/sups/NEW12345'), { name: 'سعد', createdAt: '2026', login: 'sup-new@x.app', uid: 'U9', shift: 'late1' }), true);
await t('admin sup bad shift id', setDoc(doc(admin, 'orgs/a/sups/NEW32345'), { name: 'سعد', shift: 'Bad Shift!' }), false);
await t('admin sup pin field', setDoc(doc(admin, 'orgs/a/sups/NEW42345'), { name: 'سعد', pin: '123456' }), false);
{ const b = writeBatch(admin);
  b.set(doc(admin, 'orgs/a/sups/NEW52345'), { name: 'ماجد', createdAt: '2026', login: 'sup-m@x.app', uid: 'U10' });
  b.set(doc(admin, 'supAccounts/U10'), { org: 'a', supId: 'NEW52345' });
  await t('admin add sup with account (batch)', b.commit(), true); }
await t('admin xss name', setDoc(doc(admin, 'orgs/a/sups/NEW22345'), { name: '<img src=x onerror=alert(1)>' }), false);
await t('admin shifts settings', updateDoc(doc(admin, 'orgs/a'), { 's.shifts': { abc: { name: 'x', startTime: '08:00', endTime: '12:00', startMin: 480, endMin: 720 } } }), true);
await t('admin shifts not map', updateDoc(doc(admin, 'orgs/a'), { 's.shifts': 'x' }), false);
// أعد الدوامات للاختبارات التالية
await env.withSecurityRulesDisabled(c => updateDoc(doc(c.firestore(), 'orgs/a'), { 's.shifts': { late1: { name: 'متأخر', startTime: '09:00', endTime: '15:00', startMin: localNow - 60, endMin: 900 } } }));
await t('admin settings', updateDoc(doc(admin, 'orgs/a'), { 's.grace': 20 }), true);
await t('admin activate self', updateDoc(doc(admin, 'orgs/a'), { active: true, expiresAt: null }), false);
await t('mon settings', updateDoc(doc(mon, 'orgs/a'), { 's.grace': 25 }), false);
await t('expired member read', getDocs(collection(admin, 'orgs/x/recs')), true);
await t('expired member write', setDoc(doc(admin, `orgs/x/recs/2026-01-01_SUP1aaaa`), { supId: 'SUP1aaaa', date: '2026-01-01', st: 'absent' }), false);
await t('admin add member', setDoc(doc(admin, 'orgs/a/members/newU'), { role: 'monitor', email: 'n@a.com', by: 'a@a.com' }), true);
await t('admin users index', setDoc(doc(admin, 'users/newU'), { org: 'a', role: 'monitor', email: 'n@a.com' }), true);
await t('mon add member', setDoc(doc(mon, 'orgs/a/members/newV'), { role: 'admin', email: 'v@a.com' }), false);
await t('stranger self member', setDoc(doc(stranger, 'orgs/a/members/evil'), { role: 'admin', email: 'evil@x.com' }), false);
await t('admin demote self', updateDoc(doc(admin, 'orgs/a/members/admin1'), { role: 'monitor' }), false);

// الدعوات
{ const b = writeBatch(inv);
  b.set(doc(inv, 'orgs/a/members/INV'), { role: 'monitor', email: 'inv@x.com' });
  b.set(doc(inv, 'users/INV'), { org: 'a', role: 'monitor', email: 'inv@x.com' });
  b.delete(doc(inv, 'invites/inv@x.com'));
  await t('claim invite', b.commit(), true); }
{ const b = writeBatch(stranger);
  b.set(doc(stranger, 'orgs/a/members/evil'), { role: 'monitor', email: 'evil@x.com' });
  await t('claim without invite', b.commit(), false); }

// الطلبات
{ const r = { supId: 'SUP1aaaa', supName: 'أحمد', type: 'leave', from: today, to: today, time: '', reason: 'سفر', status: 'pending', createdAt: new Date().toISOString() };
  const both = (fs, id, x) => { const b = writeBatch(fs); b.set(doc(fs, `orgs/a/reqs/${id}`), x); b.set(doc(fs, `orgs/a/sups/${x.supId}/reqs/${id}`), x); return b.commit(); };
  await t('pub request both', both(pub, 'R0', r), false);
  await t('sup request for other sup', both(s2a, 'R9', r), false);
  await t('sup request both', both(s1a, 'R1', r), true);
  await t('sup request only staff copy', setDoc(doc(s1a, 'orgs/a/reqs/R2'), r), false);
  await t('sup request approved', both(s1a, 'R3', Object.assign({}, r, { status: 'approved' })), false);
  await t('sup list own reqs', getDocs(collection(s1a, 'orgs/a/sups/SUP1aaaa/reqs')), true);
  await t('sup list other reqs', getDocs(collection(s2a, 'orgs/a/sups/SUP1aaaa/reqs')), false);
  await t('pub list own reqs', getDocs(collection(pub, 'orgs/a/sups/SUP1aaaa/reqs')), false);
  await t('sup list staff reqs', getDocs(collection(s1a, 'orgs/a/reqs')), false);
  await t('sup decide', updateDoc(doc(s1a, 'orgs/a/sups/SUP1aaaa/reqs/R1'), { status: 'approved' }), false);
  await t('mon decide', updateDoc(doc(mon, 'orgs/a/reqs/R1'), { status: 'approved' }), true); }

// الإشعارات
{ const n = { type: 'checkin', tone: 'success', title: 'حضور', body: '', supId: 'SUP1aaaa', date: today, ts: new Date().toISOString(), read: false, hidden: false, readBy: [], hiddenBy: [] };
  await t('pub staff notif', setDoc(doc(pub, 'orgs/a/staffNotifs/N0'), n), false);
  await t('other org sup staff notif', setDoc(doc(s1b, 'orgs/a/staffNotifs/N0'), n), false);
  await t('sup staff notif', setDoc(doc(s1a, 'orgs/a/staffNotifs/N1'), n), true);
  await t('sup read staff notifs', getDocs(collection(s1a, 'orgs/a/staffNotifs')), false);
  await t('mon read staff notifs', getDocs(collection(mon, 'orgs/a/staffNotifs')), true);
  await t('pub inbox', setDoc(doc(pub, 'orgs/a/sups/SUP1aaaa/inbox/N0'), n), false);
  await t('sup inbox of other', setDoc(doc(s2a, 'orgs/a/sups/SUP1aaaa/inbox/N0'), n), false);
  await t('sup inbox', setDoc(doc(s1a, 'orgs/a/sups/SUP1aaaa/inbox/N1'), n), true);
  await t('sup read inbox', getDocs(collection(s1a, 'orgs/a/sups/SUP1aaaa/inbox')), true);
  await t('pub read inbox', getDocs(collection(pub, 'orgs/a/sups/SUP1aaaa/inbox')), false);
  await t('other sup read inbox', getDocs(collection(s2a, 'orgs/a/sups/SUP1aaaa/inbox')), false);
  await t('sup inbox mark read', updateDoc(doc(s1a, 'orgs/a/sups/SUP1aaaa/inbox/N1'), { read: true }), true);
  await t('sup inbox change title', updateDoc(doc(s1a, 'orgs/a/sups/SUP1aaaa/inbox/N1'), { title: 'x' }), false);
  await t('mon inbox', setDoc(doc(mon, 'orgs/a/sups/SUP1aaaa/inbox/N2'), n), true); }

// سجل التعديلات
{ const l = (by, extra = {}) => Object.assign({ ts: serverTimestamp(), by, kind: 'rec', text: 'أحمد، يوم 2026-01-01: الحالة إلى «غائب»' }, extra);
  await t('mon log', setDoc(doc(mon, 'orgs/a/log/L1'), l('m@a.com')), true);
  await t('mon log fake by', setDoc(doc(mon, 'orgs/a/log/L2'), l('a@a.com')), false);
  await t('mon log fake time', setDoc(doc(mon, 'orgs/a/log/L3'), l('m@a.com', { ts: Timestamp.fromDate(new Date(2020, 0, 1)) })), false);
  await t('mon log bad kind', setDoc(doc(mon, 'orgs/a/log/L4'), l('m@a.com', { kind: 'hack' })), false);
  await t('mon log html', setDoc(doc(mon, 'orgs/a/log/L5'), l('m@a.com', { text: '<b>x</b>' })), false);
  await t('admin edit log', updateDoc(doc(admin, 'orgs/a/log/L1'), { text: 'لا شيء' }), false);
  await t('admin delete log', deleteDoc(doc(admin, 'orgs/a/log/L1')), false);
  await t('mon read log', getDocs(collection(mon, 'orgs/a/log')), true);
  await t('sup read log', getDocs(collection(s1a, 'orgs/a/log')), false);
  await t('sup write log', setDoc(doc(s1a, 'orgs/a/log/L6'), l('sup-s1a@hadeer-attendance.firebaseapp.com')), false);
  await t('expired org log', setDoc(doc(admin, 'orgs/x/log/L7'), l('a@a.com')), false);
  { const b = writeBatch(mon);
    b.set(doc(mon, `orgs/a/recs/2026-01-03_SUP1aaaa`), { supId: 'SUP1aaaa', date: '2026-01-03', st: 'absent' }, { merge: true });
    b.set(doc(mon, 'orgs/a/log/L8'), l('m@a.com'));
    await t('rec edit with log in one batch', b.commit(), true); } }

// طلبات الاشتراك
{ const lead = (extra = {}) => Object.assign({ org: 'جمعية النور', name: 'محمد', phone: '0501234567', city: 'الرياض', size: 'من ١٠ إلى ٣٠', note: '', status: 'new', createdAt: serverTimestamp() }, extra);
  await t('pub lead', setDoc(doc(pub, 'leads/D1'), lead()), true);
  await t('pub lead bad phone', setDoc(doc(pub, 'leads/D2'), lead({ phone: 'abc' })), false);
  await t('pub lead status won', setDoc(doc(pub, 'leads/D3'), lead({ status: 'won' })), false);
  await t('pub lead fake time', setDoc(doc(pub, 'leads/D4'), lead({ createdAt: Timestamp.fromDate(new Date(2020, 0, 1)) })), false);
  await t('pub lead html', setDoc(doc(pub, 'leads/D5'), lead({ note: '<script>' })), false);
  await t('pub lead extra', setDoc(doc(pub, 'leads/D6'), lead({ admin: true })), false);
  await t('pub read lead', getDoc(doc(pub, 'leads/D1')), false);
  await t('admin list leads', getDocs(collection(admin, 'leads')), false);
  await t('pub update lead', updateDoc(doc(pub, 'leads/D1'), { status: 'contacted' }), false); }

await t('mon geo', updateDoc(doc(mon, 'orgs/a'), { 's.geo': { enabled: true, lat: 1, lng: 2, radius: 150 } }), true);
await t('mon grace via geo path', updateDoc(doc(mon, 'orgs/a'), { 's.geo': { enabled: false }, 's.grace': 99 }), false);
{ const b = writeBatch(admin); for (let i = 0; i < 40; i++){ b.set(doc(admin, `orgs/a/sups/SUPX${i}aaaa`), { name: 'م' + i, createdAt: '2026', login: `sup-${i}@x.app`, uid: `UX${i}` }); b.set(doc(admin, `supAccounts/UX${i}`), { org: 'a', supId: `SUPX${i}aaaa` }); } await t('batch 40 sups with accounts', b.commit(), true); }
{ const b = writeBatch(mon); for (let i = 0; i < 60; i++) b.set(doc(mon, `orgs/a/recs/2026-02-${String(i%28+1).padStart(2,'0')}_S${i}xxxxx`), { supId: `S${i}xxxxx`, date: `2026-02-${String(i%28+1).padStart(2,'0')}`, st: 'absent' }, { merge: true }); await t('batch 60 recs', b.commit(), true); }

// المالك
await t('stranger bootstrap', (async () => { const b = writeBatch(stranger); b.set(doc(stranger, 'owners/evil'), { at: 1 }); b.set(doc(stranger, 'meta/bootstrap'), { by: 'evil' }); await b.commit(); })(), false);
await t('legacy bootstrap', (async () => { const b = writeBatch(legacy); b.set(doc(legacy, 'owners/L1'), { at: 1 }); b.set(doc(legacy, 'meta/bootstrap'), { by: 'L1' }); await b.commit(); })(), true);
await t('second bootstrap', (async () => { const b = writeBatch(legacy2); b.set(doc(legacy2, 'owners/L2'), { at: 1 }); b.set(doc(legacy2, 'meta/bootstrap'), { by: 'L2' }); await b.commit(); })(), false);
await t('owner create org', setDoc(doc(legacy, 'orgs/c'), { name: 'حلقة', active: true, expiresAt: null, s: S(600) }), true);
await t('admin create org', setDoc(doc(admin, 'orgs/d'), { name: 'حلقة', active: true, s: S(600) }), false);
await t('owner list orgs', getDocs(collection(legacy, 'orgs')), true);
await t('owner read legacy', getDoc(doc(legacy, 'hadeer/appData')), true);
await t('admin read legacy', getDoc(doc(admin, 'hadeer/appData')), false);
await t('pub read legacy', getDoc(doc(pub, 'hadeer/appData')), false);
await t('pub write legacy', setDoc(doc(pub, 'hadeer/appData'), { x: 1 }), false);
await t('owner write public meta', setDoc(doc(legacy, 'meta/public'), { defaultOrg: 'a' }), true);
await t('pub read public meta', getDoc(doc(pub, 'meta/public')), true);
await t('owner add owner', setDoc(doc(legacy, 'owners/L2'), { at: 1 }), true);
await t('owner list leads', getDocs(collection(legacy, 'leads')), true);
await t('owner update lead', updateDoc(doc(legacy, 'leads/D1'), { status: 'contacted' }), true);
await t('owner lead bad status', updateDoc(doc(legacy, 'leads/D1'), { status: 'x' }), false);
await t('owner lead change phone', updateDoc(doc(legacy, 'leads/D1'), { phone: '0500000000' }), false);
await t('owner delete lead', deleteDoc(doc(legacy, 'leads/D1')), true);
// سرية بيانات الجهات: المالك لا يقرأ ولا يكتب بيانات أي جهة
await t('owner no mapping outside migration', setDoc(doc(legacy, 'supAccounts/MIG1'), { org: 'c', supId: 'SUPM1aaaa' }), false);
await t('owner read recs', getDocs(collection(legacy, 'orgs/a/recs')), false);
await t('owner get rec', getDoc(doc(legacy, `orgs/a/recs/${today}_SUP1aaaa`)), false);
await t('owner read reqs', getDocs(collection(legacy, 'orgs/a/reqs')), false);
await t('owner read log', getDocs(collection(legacy, 'orgs/a/log')), false);
await t('owner read staffNotifs', getDocs(collection(legacy, 'orgs/a/staffNotifs')), false);
await t('owner read days', getDocs(collection(legacy, 'orgs/a/days')), false);
await t('owner read inbox', getDocs(collection(legacy, 'orgs/a/sups/SUP1aaaa/inbox')), false);
await t('owner read sup reqs', getDocs(collection(legacy, 'orgs/a/sups/SUP1aaaa/reqs')), false);
await t('owner write rec', setDoc(doc(legacy, `orgs/a/recs/${today}_SUP2bbbb`), { supId: 'SUP2bbbb', date: today, st: 'absent' }), false);
await t('owner add sup', setDoc(doc(legacy, 'orgs/a/sups/OWNX1aaa'), { name: 'دخيل' }), false);
await t('owner delete sup', deleteDoc(doc(legacy, 'orgs/a/sups/SUP2bbbb')), false);
await t('owner add req', setDoc(doc(legacy, 'orgs/a/reqs/OWR1'), { supId: 'SUP1aaaa' }), false);
await t('owner write days', setDoc(doc(legacy, 'orgs/a/days/2026-01-01'), { autoClosed: true }), false);
await t('owner get mapping', getDoc(doc(legacy, 'supAccounts/S1a')), false);
await t('owner change settings', updateDoc(doc(legacy, 'orgs/a'), { 's.grace': 30 }), false);
await t('owner change geo', updateDoc(doc(legacy, 'orgs/a'), { 's.geo': { enabled: false } }), false);
await t('owner add monitor member', setDoc(doc(legacy, 'orgs/a/members/NEWM'), { role: 'monitor', email: 'n@x.com', by: 'legacy@x.com' }), false);
await t('owner change member role', setDoc(doc(legacy, 'orgs/a/members/mon1'), { role: 'admin', email: 'm@a.com', by: '' }), false);
await t('owner delete member', deleteDoc(doc(legacy, 'orgs/a/members/mon1')), false);
await t('owner self member', setDoc(doc(legacy, 'orgs/a/members/L1'), { role: 'admin', email: 'legacy@x.com', by: '' }), false);
await t('owner delete org', deleteDoc(doc(legacy, 'orgs/a')), false);
await t('owner open migration window later', updateDoc(doc(legacy, 'orgs/a'), { migrateUntil: Timestamp.fromDate(new Date(Date.now() + 3600000)) }), false);
await t('owner create org with extra field', setDoc(doc(legacy, 'orgs/c2'), { name: 'حلقة', active: true, expiresAt: null, s: S(600), secret: 1 }), false);
// ما يبقى للمالك: الاشتراك، واسترجاع دخول المدير
await t('owner toggle org', updateDoc(doc(legacy, 'orgs/a'), { active: false }), true);
await t('owner extend org', updateDoc(doc(legacy, 'orgs/a'), { active: true, expiresAt: null }), true);
await t('owner rename org', updateDoc(doc(legacy, 'orgs/a'), { name: 'جمعية' }), true);
await t('owner list members', getDocs(collection(legacy, 'orgs/a/members')), true);
await t('owner provision admin', (async () => { const b = writeBatch(legacy); b.set(doc(legacy, 'orgs/a/members/NEWA'), { role: 'admin', email: 'new@x.com', by: 'legacy@x.com' }); b.set(doc(legacy, 'users/NEWA'), { org: 'a', role: 'admin', email: 'new@x.com' }); await b.commit(); })(), true);
await t('owner users without member', setDoc(doc(legacy, 'users/NOMEM'), { org: 'a', role: 'admin', email: 'z@x.com' }), false);
await t('owner provision monitor user', (async () => { const b = writeBatch(legacy); b.set(doc(legacy, 'orgs/a/members/NEWB'), { role: 'admin', email: 'b@x.com', by: '' }); b.set(doc(legacy, 'users/NEWB'), { org: 'a', role: 'monitor', email: 'b@x.com' }); await b.commit(); })(), false);
await t('owner provision another owner', setDoc(doc(legacy, 'orgs/a/members/L2'), { role: 'admin', email: 'legacy2@x.com', by: '' }), false);
await t('owner invite admin', setDoc(doc(legacy, 'invites/old@x.com'), { org: 'a', role: 'admin', by: 'legacy@x.com' }), true);
await t('owner invite monitor', setDoc(doc(legacy, 'invites/old2@x.com'), { org: 'a', role: 'monitor', by: 'legacy@x.com' }), false);
await t('owner invite to missing org', setDoc(doc(legacy, 'invites/old3@x.com'), { org: 'nope', role: 'admin', by: 'legacy@x.com' }), false);
await t('owner log entry', setDoc(doc(legacy, 'orgs/a/log/OWL1'), { ts: serverTimestamp(), by: 'Legacy@x.com', kind: 'owner', text: 'مالك المنصة أضاف مدير الجهة' }), true);
await t('owner log fake kind', setDoc(doc(legacy, 'orgs/a/log/OWL2'), { ts: serverTimestamp(), by: 'Legacy@x.com', kind: 'rec', text: 'x' }), false);
await t('admin log owner kind', setDoc(doc(admin, 'orgs/a/log/OWL3'), { ts: serverTimestamp(), by: 'a@a.com', kind: 'owner', text: 'x' }), false);
await t('new admin reads org', getDocs(collection(env.authenticatedContext('NEWA', { email: 'new@x.com' }).firestore(), 'orgs/a/recs')), true);
await t('owner list users', getDocs(collection(legacy, 'users')), false);
// المالك عضو مدعو لا يُقبل
await env.withSecurityRulesDisabled(async c => { await setDoc(doc(c.firestore(), 'invites/legacy2@x.com'), { org: 'a', role: 'admin', by: 'a@a.com' }); });
await t('owner accepts invite', setDoc(doc(legacy2, 'orgs/a/members/L2'), { role: 'admin', email: 'legacy2@x.com', by: 'a@a.com' }), false);

// نافذة ترحيل النظام القديم: مؤقتة ولمرة واحدة
const mig = Timestamp.fromDate(new Date(Date.now() + 3 * 3600000));
await t('owner migration window too long', setDoc(doc(legacy, 'orgs/m0'), { name: 'قديمة', active: true, expiresAt: null, s: S(600), migrateUntil: Timestamp.fromDate(new Date(Date.now() + 5 * 3600000)) }), false);
await t('owner create migration org', setDoc(doc(legacy, 'orgs/m'), { name: 'قديمة', active: true, expiresAt: null, s: S(600), createdAt: '2026', migrateUntil: mig }), true);
await t('owner create mapping (migration)', setDoc(doc(legacy, 'supAccounts/MIG1'), { org: 'm', supId: 'SUPM1aaaa' }), true);
await t('owner migrate sup', setDoc(doc(legacy, 'orgs/m/sups/SUPM1aaaa'), { name: 'أحمد', createdAt: '2026', login: 'x@x.app', uid: 'MIG1' }), true);
await t('owner migrate sup code', setDoc(doc(legacy, 'orgs/m/supCodes/SUPM1aaaa'), { c: '482915' }), true);
await t('owner cannot read migrated code', getDoc(doc(legacy, 'orgs/m/supCodes/SUPM1aaaa')), false);
await t('owner migrate decided req', (async () => { const r = { supId: 'SUPM1aaaa', supName: 'أحمد', type: 'leave', from: today, to: today, time: '', reason: '', status: 'approved', createdAt: '2026', decidedBy: 'x' }; const b = writeBatch(legacy); b.set(doc(legacy, 'orgs/m/reqs/OLD1'), r); b.set(doc(legacy, 'orgs/m/sups/SUPM1aaaa/reqs/OLD1'), r); await b.commit(); })(), true);
await t('owner migrate invite monitor', setDoc(doc(legacy, 'invites/oldmon@x.com'), { org: 'm', role: 'monitor', by: 'legacy@x.com' }), true);
await t('owner window not for other org', getDocs(collection(legacy, 'orgs/a/recs')), false);
await t('owner extend window', updateDoc(doc(legacy, 'orgs/m'), { migrateUntil: Timestamp.fromDate(new Date(Date.now() + 3.5 * 3600000)) }), false);
await t('owner close window', updateDoc(doc(legacy, 'orgs/m'), { migrateUntil: deleteField() }), true);
await t('owner after window', getDocs(collection(legacy, 'orgs/m/recs')), false);
await t('owner reopen window', updateDoc(doc(legacy, 'orgs/m'), { migrateUntil: mig }), false);
await env.withSecurityRulesDisabled(async c => {
  await setDoc(doc(c.firestore(), 'orgs/mx'), { name: 'قديمة', active: true, s: S(600), migrateUntil: Timestamp.fromDate(new Date(Date.now() - 60000)) });
  await setDoc(doc(c.firestore(), 'meta/migration'), { done: true });
});
await t('owner expired window', getDocs(collection(legacy, 'orgs/mx/recs')), false);
await t('owner second migration window', setDoc(doc(legacy, 'orgs/m2'), { name: 'قديمة', active: true, expiresAt: null, s: S(600), migrateUntil: mig }), false);

// أسماء المستخدمين لحسابات الإدارة
{ const L = n => `st-${n}@hadeer-attendance.firebaseapp.com`;
  const mk = (db, name, uid, login, org = 'a', role = 'monitor', extra = {}) => { const b = writeBatch(db);
    b.set(doc(db, `logins/${name}`), { login, org });
    b.set(doc(db, `orgs/${org}/members/${uid}`), Object.assign({ role, email: login, by: 'a@a.com', user: name, mustChange: true }, extra));
    b.set(doc(db, `users/${uid}`), { org, role, email: login });
    return b.commit(); };
  await t('admin create username account', mk(admin, 'ahmad', 'UA1', L('aaaaaaaabbbb')), true);
  await t('pub get login by name', getDoc(doc(pub, 'logins/ahmad')), true);
  await t('pub list logins', getDocs(collection(pub, 'logins')), false);
  await t('admin list logins', getDocs(collection(admin, 'logins')), false);
  await t('admin overwrite taken name in other org', setDoc(doc(admin, 'logins/ahmad'), { login: L('zzzzzzzzzzzz'), org: 'b' }), false);
  await t('mon create login', setDoc(doc(mon, 'logins/khalid'), { login: L('cccccccccccc'), org: 'a' }), false);
  await t('stranger create login', setDoc(doc(stranger, 'logins/khalid'), { login: L('cccccccccccc'), org: 'a' }), false);
  await t('login to real email', setDoc(doc(admin, 'logins/khalid'), { login: 'victim@gmail.com', org: 'a' }), false);
  await t('bad username', setDoc(doc(admin, 'logins/Bad Name'), { login: L('cccccccccccc'), org: 'a' }), false);
  await t('login extra field', setDoc(doc(admin, 'logins/khalid'), { login: L('cccccccccccc'), org: 'a', role: 'admin' }), false);
  await t('member user without login', setDoc(doc(admin, 'orgs/a/members/UA2'), { role: 'monitor', email: L('dddddddddddd'), by: '', user: 'nobody' }), false);
  await t('member user of other account', setDoc(doc(admin, 'orgs/a/members/UA3'), { role: 'admin', email: L('eeeeeeeeeeee'), by: '', user: 'ahmad' }), false);
  await t('member bad mustChange', setDoc(doc(admin, 'orgs/a/members/UA4'), { role: 'monitor', email: 'x@x.com', by: '', mustChange: 'yes' }), false);
  const ua1 = env.authenticatedContext('UA1', { email: L('aaaaaaaabbbb') }).firestore();
  await t('username account reads org', getDocs(collection(ua1, 'orgs/a/recs')), true);
  await t('user clears own mustChange', updateDoc(doc(ua1, 'orgs/a/members/UA1'), { mustChange: false }), true);
  await t('user sets own mustChange true', updateDoc(doc(ua1, 'orgs/a/members/UA1'), { mustChange: true }), false);
  await t('user raises own role', updateDoc(doc(ua1, 'orgs/a/members/UA1'), { role: 'admin' }), false);
  await t('user log by username', setDoc(doc(ua1, 'orgs/a/log/UL1'), { ts: serverTimestamp(), by: 'ahmad', kind: 'rec', text: 'x' }), true);
  await t('user log by internal email', setDoc(doc(ua1, 'orgs/a/log/UL2'), { ts: serverTimestamp(), by: L('aaaaaaaabbbb'), kind: 'rec', text: 'x' }), true);
  await t('user log by other name', setDoc(doc(ua1, 'orgs/a/log/UL3'), { ts: serverTimestamp(), by: 'boss', kind: 'rec', text: 'x' }), false);
  await t('mon log by username of other', setDoc(doc(mon, 'orgs/a/log/UL4'), { ts: serverTimestamp(), by: 'ahmad', kind: 'rec', text: 'x' }), false);
  await t('admin acct log', setDoc(doc(admin, 'orgs/a/log/UL5'), { ts: serverTimestamp(), by: 'a@a.com', kind: 'acct', text: 'إنشاء حساب' }), true);
  await t('admin role change keeps user', updateDoc(doc(admin, 'orgs/a/members/UA1'), { role: 'admin' }), true);
  await t('admin role back', updateDoc(doc(admin, 'orgs/a/members/UA1'), { role: 'monitor' }), true);
  // تعيين كلمة مؤقتة: حساب جديد لنفس الاسم وإلغاء القديم
  const reset = (db, org, oldUid, name, newUid, login, role = 'monitor') => { const b = writeBatch(db);
    b.delete(doc(db, `orgs/${org}/members/${oldUid}`)); b.delete(doc(db, `users/${oldUid}`));
    b.set(doc(db, `logins/${name}`), { login, org });
    b.set(doc(db, `orgs/${org}/members/${newUid}`), { role, email: login, by: 'x', user: name, mustChange: true });
    b.set(doc(db, `users/${newUid}`), { org, role, email: login });
    return b.commit(); };
  await t('mon reset username', reset(mon, 'a', 'UA1', 'ahmad', 'UA9', L('ffffffffffff')), false);
  await t('admin reset username', reset(admin, 'a', 'UA1', 'ahmad', 'UA5', L('gggggggggggg')), true);
  await t('old account loses access', getDocs(collection(ua1, 'orgs/a/recs')), false);
  await t('admin other org relink', setDoc(doc(env.authenticatedContext('admin1', { email: 'a@a.com' }).firestore(), 'logins/ahmad'), { login: L('hhhhhhhhhhhh'), org: 'b' }), false);
  // مالك المنصة: مدير جهة باسم مستخدم، واسترجاعه
  await t('owner create username admin', mk(legacy, 'boss', 'UB1', L('iiiiiiiiiiii'), 'a', 'admin', { by: 'legacy@x.com' }), true);
  await t('owner create username monitor', mk(legacy, 'mon2', 'UB2', L('jjjjjjjjjjjj'), 'a', 'monitor', { by: 'legacy@x.com' }), false);
  await t('owner login for missing org', setDoc(doc(legacy, 'logins/ghost'), { login: L('kkkkkkkkkkkk'), org: 'nope' }), false);
  await t('owner reset admin username', reset(legacy, 'a', 'UB1', 'boss', 'UB3', L('llllllllllll'), 'admin'), true);
  await t('owner reset monitor username', reset(legacy, 'a', 'UA5', 'ahmad', 'UB4', L('mmmmmmmmmmmm')), false);
  await t('owner delete login', deleteDoc(doc(legacy, 'logins/boss')), false);
  await t('owner still no data', getDocs(collection(legacy, 'orgs/a/recs')), false);
  await t('admin remove username account', (async () => { const b = writeBatch(admin); b.delete(doc(admin, 'orgs/a/members/UA5')); b.delete(doc(admin, 'users/UA5')); b.delete(doc(admin, 'logins/ahmad')); await b.commit(); })(), true);
  await t('admin of other org delete login', deleteDoc(doc(env.authenticatedContext('adminB', {}).firestore(), 'logins/boss')), false); }

// ---------- فحص الأمان (ديسمبر ٢٠٢٦) ----------
{
  // ١) حقن نص في نطاق تقييد الموقع يصل لوحة المدير
  await t('mon geo radius html', updateDoc(doc(mon, 'orgs/a'), { 's.geo': { enabled: true, radius: '<img src=x onerror=alert(1)>' } }), false);
  await t('mon geo lat html', updateDoc(doc(mon, 'orgs/a'), { 's.geo': { enabled: true, lat: '"><b>', lng: 1, radius: 100 } }), false);
  await t('mon geo enabled string', updateDoc(doc(mon, 'orgs/a'), { 's.geo': { enabled: 'yes', radius: 100 } }), false);
  await t('mon geo numbers ok', updateDoc(doc(mon, 'orgs/a'), { 's.geo': { enabled: true, lat: 24.7136, lng: 46.6753, radius: 200 } }), true);
  await t('mon geo numeric strings ok', updateDoc(doc(mon, 'orgs/a'), { 's.geo': { enabled: false, lat: '24.7', lng: '46.6', radius: '150' } }), true);
  await t('mon geo nulls ok', updateDoc(doc(mon, 'orgs/a'), { 's.geo': { enabled: false, lat: null, lng: null, radius: 150 } }), true);
  await t('admin settings bad geo', updateDoc(doc(admin, 'orgs/a'), { 's.geo': { enabled: true, radius: '1<script>' } }), false);
  // ٢) حالة الطلب تُعرض داخل وسم HTML
  await env.withSecurityRulesDisabled(async c => {
    const r = { supId: 'SUP1aaaa', supName: 'أحمد', type: 'leave', from: today, to: today, time: '', reason: '', status: 'pending', createdAt: '2026' };
    await setDoc(doc(c.firestore(), 'orgs/a/reqs/SEC1'), r); await setDoc(doc(c.firestore(), 'orgs/a/sups/SUP1aaaa/reqs/SEC1'), r);
  });
  await t('mon req status html', updateDoc(doc(mon, 'orgs/a/reqs/SEC1'), { status: 'x"><img src=x onerror=alert(1)>' }), false);
  await t('mon sup copy status html', setDoc(doc(mon, 'orgs/a/sups/SUP1aaaa/reqs/SEC1'), { status: 'x"><b>' }, { merge: true }), false);
  await t('mon req new html status', setDoc(doc(mon, 'orgs/a/reqs/SEC2'), { supId: 'SUP1aaaa', status: '<b>', type: 'leave' }), false);
  await t('mon req bad type', updateDoc(doc(mon, 'orgs/a/reqs/SEC1'), { type: '<b>' }), false);
  await t('mon req bad supName', updateDoc(doc(mon, 'orgs/a/reqs/SEC1'), { supName: '<b>' }), false);
  await t('mon approve req', updateDoc(doc(mon, 'orgs/a/reqs/SEC1'), { status: 'approved', decidedBy: 'm@a.com', decidedAt: '2026', note: '' }), true);
  await t('mon approve sup copy', setDoc(doc(mon, 'orgs/a/sups/SUP1aaaa/reqs/SEC1'), { status: 'approved', decidedBy: 'm@a.com', decidedAt: '2026', note: '' }, { merge: true }), true);
  await t('mon reject req', updateDoc(doc(mon, 'orgs/a/reqs/SEC1'), { status: 'rejected' }), true);
  await t('mon delete req', deleteDoc(doc(mon, 'orgs/a/reqs/SEC1')), true);
  // ٣) معرّف المشرف يدخل في خصائص HTML
  await t('admin sup id with quote', setDoc(doc(admin, 'orgs/a/sups/x"><b>'), { name: 'سعد' }), false);
  await t('admin sup normal id', setDoc(doc(admin, 'orgs/a/sups/SECsup0001'), { name: 'سعد' }), true);
  // ٤) دعوة جهة أخرى لا تُحوَّل
  await env.withSecurityRulesDisabled(c => setDoc(doc(c.firestore(), 'invites/target@x.com'), { org: 'a', role: 'admin', by: 'a@a.com' }));
  await t('other org admin hijacks invite', setDoc(doc(adminB, 'invites/target@x.com'), { org: 'b', role: 'admin', by: 'b@b.com' }), false);
  await t('own org admin edits invite', setDoc(doc(admin, 'invites/target@x.com'), { org: 'a', role: 'monitor', by: 'a@a.com' }), true);
  await t('other org admin new invite', setDoc(doc(adminB, 'invites/fresh@x.com'), { org: 'b', role: 'monitor', by: 'b@b.com' }), true);
  // ٥) الدعوة تُستهلك عند قبولها: لا يعود بها عضو أُزيل
  await env.withSecurityRulesDisabled(c => setDoc(doc(c.firestore(), 'invites/back@x.com'), { org: 'a', role: 'admin', by: 'a@a.com' }));
  const back = env.authenticatedContext('BACK', { email: 'back@x.com' }).firestore();
  { const b = writeBatch(back);
    b.set(doc(back, 'orgs/a/members/BACK'), { role: 'admin', email: 'back@x.com' });
    b.set(doc(back, 'users/BACK'), { org: 'a', role: 'admin', email: 'back@x.com' });
    await t('accept invite but keep it', b.commit(), false); }
  { const b = writeBatch(back);
    b.set(doc(back, 'orgs/a/members/BACK'), { role: 'admin', email: 'back@x.com' });
    b.set(doc(back, 'users/BACK'), { org: 'a', role: 'admin', email: 'back@x.com' });
    b.delete(doc(back, 'invites/back@x.com'));
    await t('accept invite and consume it', b.commit(), true); }
  await t('admin removes member', deleteDoc(doc(admin, 'orgs/a/members/BACK')), true);
  await t('removed member rejoins', setDoc(doc(back, 'orgs/a/members/BACK'), { role: 'admin', email: 'back@x.com' }), false);
}
// أرقام جوالات المشرفين: لمدير الجهة فقط
{
  await t('admin sets sup phone', setDoc(doc(admin, 'orgs/a/supPhones/SUP1aaaa'), { p: '966512345678' }), true);
  await t('admin reads sup phone', getDoc(doc(admin, 'orgs/a/supPhones/SUP1aaaa')), true);
  await t('admin lists sup phones', getDocs(collection(admin, 'orgs/a/supPhones')), true);
  await t('monitor reads sup phone', getDoc(doc(mon, 'orgs/a/supPhones/SUP1aaaa')), true);
  await t('monitor lists sup phones', getDocs(collection(mon, 'orgs/a/supPhones')), true);
  await t('monitor sets sup phone', setDoc(doc(mon, 'orgs/a/supPhones/SUP2bbbb'), { p: '966512345678' }), false);
  await t('public reads sup phone', getDoc(doc(pub, 'orgs/a/supPhones/SUP1aaaa')), false);
  await t('supervisor reads own phone', getDoc(doc(sup('S1a'), 'orgs/a/supPhones/SUP1aaaa')), false);
  await t('owner reads sup phone', getDoc(doc(legacy, 'orgs/a/supPhones/SUP1aaaa')), false);
  await t('owner lists sup phones', getDocs(collection(legacy, 'orgs/a/supPhones')), false);
  await t('other org admin reads phone', getDoc(doc(adminB, 'orgs/a/supPhones/SUP1aaaa')), false);
  await t('phone for missing sup', setDoc(doc(admin, 'orgs/a/supPhones/NOPEnope'), { p: '966512345678' }), false);
  await t('phone bad format', setDoc(doc(admin, 'orgs/a/supPhones/SUP2bbbb'), { p: '+966512345678' }), false);
  await t('phone too short', setDoc(doc(admin, 'orgs/a/supPhones/SUP2bbbb'), { p: '1234567' }), false);
  await t('phone extra key', setDoc(doc(admin, 'orgs/a/supPhones/SUP2bbbb'), { p: '966512345678', name: 'x' }), false);
  { const b = writeBatch(admin);
    b.set(doc(admin, 'orgs/a/sups/NEWsup01'), { name: 'جديد', createdAt: new Date().toISOString() });
    b.set(doc(admin, 'orgs/a/supPhones/NEWsup01'), { p: '201001234567' });
    await t('new sup with phone in one batch', b.commit(), true); }
  await t('monitor deletes sup phone', deleteDoc(doc(mon, 'orgs/a/supPhones/SUP1aaaa')), false);
  await t('admin deletes sup phone', deleteDoc(doc(admin, 'orgs/a/supPhones/SUP1aaaa')), true);
  await t('public list of sups still works', getDocs(collection(pub, 'orgs/a/sups')), true);
}
// رموز المشرفين المحفوظة: يقرؤها مدير الجهة ومشرف المتابعة فقط
{
  await t('admin sets sup code', setDoc(doc(admin, 'orgs/a/supCodes/SUP1aaaa'), { c: '482915' }), true);
  await t('admin reads sup code', getDoc(doc(admin, 'orgs/a/supCodes/SUP1aaaa')), true);
  await t('admin lists sup codes', getDocs(collection(admin, 'orgs/a/supCodes')), true);
  await t('monitor reads sup code', getDoc(doc(mon, 'orgs/a/supCodes/SUP1aaaa')), true);
  await t('monitor lists sup codes', getDocs(collection(mon, 'orgs/a/supCodes')), true);
  await t('monitor sets sup code', setDoc(doc(mon, 'orgs/a/supCodes/SUP1aaaa'), { c: '111111' }), false);
  await t('monitor deletes sup code', deleteDoc(doc(mon, 'orgs/a/supCodes/SUP1aaaa')), false);
  await t('public reads sup code', getDoc(doc(pub, 'orgs/a/supCodes/SUP1aaaa')), false);
  await t('public lists sup codes', getDocs(collection(pub, 'orgs/a/supCodes')), false);
  await t('owner reads sup code', getDoc(doc(legacy, 'orgs/a/supCodes/SUP1aaaa')), false);
  await t('owner lists sup codes', getDocs(collection(legacy, 'orgs/a/supCodes')), false);
  await t('owner sets sup code', setDoc(doc(legacy, 'orgs/a/supCodes/SUP1aaaa'), { c: '111111' }), false);
  await t('other org admin reads code', getDoc(doc(adminB, 'orgs/a/supCodes/SUP1aaaa')), false);
  await t('other org admin sets code', setDoc(doc(adminB, 'orgs/a/supCodes/SUP1aaaa'), { c: '111111' }), false);
  await t('supervisor reads own code', getDoc(doc(s1a, 'orgs/a/supCodes/SUP1aaaa')), false);
  await t('supervisor reads other code', getDoc(doc(s2a, 'orgs/a/supCodes/SUP1aaaa')), false);
  await t('supervisor lists codes', getDocs(collection(s2a, 'orgs/a/supCodes')), false);
  await t('supervisor updates own code', setDoc(doc(s1a, 'orgs/a/supCodes/SUP1aaaa'), { c: '654321' }), true);
  await t('supervisor sets other code', setDoc(doc(s2a, 'orgs/a/supCodes/SUP1aaaa'), { c: '111111' }), false);
  await t('supervisor of other org sets code', setDoc(doc(s1b, 'orgs/a/supCodes/SUP1aaaa'), { c: '111111' }), false);
  await t('supervisor deletes own code', deleteDoc(doc(s1a, 'orgs/a/supCodes/SUP1aaaa')), false);
  await t('code for missing sup', setDoc(doc(admin, 'orgs/a/supCodes/NOPEnope'), { c: '482915' }), false);
  await t('code too short', setDoc(doc(admin, 'orgs/a/supCodes/SUP2bbbb'), { c: '12345' }), false);
  await t('code not digits', setDoc(doc(admin, 'orgs/a/supCodes/SUP2bbbb'), { c: '12a456' }), false);
  await t('code as number', setDoc(doc(admin, 'orgs/a/supCodes/SUP2bbbb'), { c: 482915 }), false);
  await t('code extra key', setDoc(doc(admin, 'orgs/a/supCodes/SUP2bbbb'), { c: '482915', name: 'x' }), false);
  { const b = writeBatch(admin);
    b.set(doc(admin, 'orgs/a/sups/NEWsup02'), { name: 'جديد', createdAt: new Date().toISOString() });
    b.set(doc(admin, 'orgs/a/supCodes/NEWsup02'), { c: '730264' });
    await t('new sup with code in one batch', b.commit(), true); }
  await t('admin deletes sup code', deleteDoc(doc(admin, 'orgs/a/supCodes/SUP1aaaa')), true);
}
console.log(`passed ${pass}, failed ${fail}`);
await env.cleanup();
process.exit(fail ? 1 : 0);
