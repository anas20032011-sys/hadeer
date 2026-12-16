import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { readFileSync } from 'fs';
import { doc, getDoc, setDoc, updateDoc, getDocs, collection, query, where, writeBatch, serverTimestamp, Timestamp, deleteDoc } from 'firebase/firestore';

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
  await setDoc(doc(db, 'orgs/a'), { name: 'جمعية', active: true, s: S(localNow - 5) });
  await setDoc(doc(db, 'orgs/b'), { name: 'متأخرة', active: true, s: S(localNow - 60) });
  await setDoc(doc(db, 'orgs/x'), { name: 'منتهية', active: true, expiresAt: Timestamp.fromDate(new Date(Date.now() - 86400000)), s: S(localNow - 5) });
  for (const o of ['a', 'b', 'x']) {
    await setDoc(doc(db, `orgs/${o}/members/admin1`), { role: 'admin', email: 'a@a.com' });
    await setDoc(doc(db, `orgs/${o}/sups/SUP1aaaa`), { name: 'أحمد' });
    await setDoc(doc(db, `orgs/${o}/sups/SUP2bbbb`), { name: 'خالد' });
    await setDoc(doc(db, `orgs/${o}/pins/KEY1`), { supId: 'SUP1aaaa' });
    await setDoc(doc(db, `orgs/${o}/supPins/SUP1aaaa`), { pin: '1234' });
  }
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

let pass = 0, fail = 0;
async function t(name, p, ok) {
  try { await (ok ? assertSucceeds(p) : assertFails(p)); pass++; }
  catch (e) { fail++; console.log('FAIL:', name, '-', (e.message || e).toString().slice(0, 300)); }
}
const rec = (supId, st, extra = {}) => Object.assign({ supId, date: today, st, in: '10:00', inAt: serverTimestamp(), src: 'pin' }, extra);

// قراءة عامة
await t('pub get org', getDoc(doc(pub, 'orgs/a')), true);
await t('pub list orgs', getDocs(collection(pub, 'orgs')), false);
await t('pub get sup', getDoc(doc(pub, 'orgs/a/sups/SUP1aaaa')), true);
await t('pub list sups', getDocs(collection(pub, 'orgs/a/sups')), false);
await t('pub get pin', getDoc(doc(pub, 'orgs/a/pins/KEY1')), true);
await t('pub list pins', getDocs(collection(pub, 'orgs/a/pins')), false);
await t('pub read supPins', getDoc(doc(pub, 'orgs/a/supPins/SUP1aaaa')), false);
await t('mon read supPins', getDoc(doc(mon, 'orgs/a/supPins/SUP1aaaa')), false);
await t('admin read supPins', getDoc(doc(admin, 'orgs/a/supPins/SUP1aaaa')), true);
await t('pub list recs', getDocs(collection(pub, 'orgs/a/recs')), false);
await t('stranger list recs', getDocs(collection(stranger, 'orgs/a/recs')), false);
await t('stranger list sups', getDocs(collection(stranger, 'orgs/a/sups')), false);
await t('stranger write sup', setDoc(doc(stranger, 'orgs/a/sups/EVIL1234'), { name: 'x' }), false);
await t('admin other org', getDocs(collection(admin, 'orgs/b/recs')), true);
const other = env.authenticatedContext('adminB', {}).firestore();
await t('non-member other org', getDocs(collection(other, 'orgs/a/recs')), false);

// التحضير بالرمز
await t('fake time', setDoc(doc(pub, `orgs/a/recs/${today}_SUP1aaaa`), rec('SUP1aaaa', 'present', { inAt: Timestamp.fromDate(new Date(Date.now() - 3600000)) })), false);
await t('wrong date', setDoc(doc(pub, `orgs/a/recs/2020-01-01_SUP1aaaa`), rec('SUP1aaaa', 'present', { date: '2020-01-01' })), false);
await t('unknown sup', setDoc(doc(pub, `orgs/a/recs/${today}_NOPE1234`), rec('NOPE1234', 'present')), false);
await t('extra field', setDoc(doc(pub, `orgs/a/recs/${today}_SUP1aaaa`), rec('SUP1aaaa', 'present', { edit: 'x' })), false);
await t('checkin present', setDoc(doc(pub, `orgs/a/recs/${today}_SUP1aaaa`), rec('SUP1aaaa', 'present')), true);
await t('checkin again', setDoc(doc(pub, `orgs/a/recs/${today}_SUP1aaaa`), rec('SUP1aaaa', 'present')), false);
await t('late claims present', setDoc(doc(pub, `orgs/b/recs/${today}_SUP1aaaa`), rec('SUP1aaaa', 'present')), false);
await t('late claims late', setDoc(doc(pub, `orgs/b/recs/${today}_SUP1aaaa`), rec('SUP1aaaa', 'late')), true);
await t('expired org checkin', setDoc(doc(pub, `orgs/x/recs/${today}_SUP1aaaa`), rec('SUP1aaaa', 'present')), false);
await t('checkout fake st', updateDoc(doc(pub, `orgs/a/recs/${today}_SUP1aaaa`), { out: '11:00', outAt: serverTimestamp(), st: 'excused' }), false);
await t('checkout', updateDoc(doc(pub, `orgs/a/recs/${today}_SUP1aaaa`), { out: '11:00', outAt: serverTimestamp() }), true);
await t('checkout twice', updateDoc(doc(pub, `orgs/a/recs/${today}_SUP1aaaa`), { out: '12:00', outAt: serverTimestamp() }), false);
await t('pub delete rec', deleteDoc(doc(pub, `orgs/a/recs/${today}_SUP1aaaa`)), false);
await t('pub get rec', getDoc(doc(pub, `orgs/a/recs/${today}_SUP1aaaa`)), true);
// سجل استئذان مسبق ثم دخول
await env.withSecurityRulesDisabled(c => setDoc(doc(c.firestore(), `orgs/a/recs/${today}_SUP2bbbb`), { supId: 'SUP2bbbb', date: today, perm: '13:00' }));
await t('checkin onto perm', updateDoc(doc(pub, `orgs/a/recs/${today}_SUP2bbbb`), { st: 'present', in: '10:00', inAt: serverTimestamp(), src: 'pin' }), true);
await t('earlyLeave with perm', updateDoc(doc(pub, `orgs/a/recs/${today}_SUP2bbbb`), { out: '13:00', outAt: serverTimestamp(), st: 'earlyLeave' }), true);

// الإدارة
await t('mon staff rec', setDoc(doc(mon, `orgs/a/recs/2026-01-01_SUP1aaaa`), { supId: 'SUP1aaaa', date: '2026-01-01', st: 'absent' }), true);
await t('mon bad id rec', setDoc(doc(mon, `orgs/a/recs/2026-01-02_SUP2bbbb`), { supId: 'SUP1aaaa', date: '2026-01-02', st: 'absent' }), false);
await t('mon add sup', setDoc(doc(mon, 'orgs/a/sups/NEW12345'), { name: 'س' }), false);
await t('admin add sup', setDoc(doc(admin, 'orgs/a/sups/NEW12345'), { name: 'سعد' }), true);
await t('admin xss name', setDoc(doc(admin, 'orgs/a/sups/NEW22345'), { name: '<img src=x onerror=alert(1)>' }), false);
await t('admin pin', setDoc(doc(admin, 'orgs/a/pins/KEY9'), { supId: 'NEW12345' }), true);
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
  const b = writeBatch(pub); b.set(doc(pub, 'orgs/a/reqs/R1'), r); b.set(doc(pub, 'orgs/a/sups/SUP1aaaa/reqs/R1'), r);
  await t('pub request both', b.commit(), true);
  await t('pub request only staff copy', setDoc(doc(pub, 'orgs/a/reqs/R2'), r), false);
  const b2 = writeBatch(pub); b2.set(doc(pub, 'orgs/a/reqs/R3'), Object.assign({}, r, { status: 'approved' })); b2.set(doc(pub, 'orgs/a/sups/SUP1aaaa/reqs/R3'), Object.assign({}, r, { status: 'approved' }));
  await t('pub request approved', b2.commit(), false);
  await t('pub list own reqs', getDocs(collection(pub, 'orgs/a/sups/SUP1aaaa/reqs')), true);
  await t('pub list staff reqs', getDocs(collection(pub, 'orgs/a/reqs')), false);
  await t('pub decide', updateDoc(doc(pub, 'orgs/a/sups/SUP1aaaa/reqs/R1'), { status: 'approved' }), false);
  await t('mon decide', updateDoc(doc(mon, 'orgs/a/reqs/R1'), { status: 'approved' }), true); }

// الإشعارات
{ const n = { type: 'checkin', tone: 'success', title: 'حضور', body: '', supId: 'SUP1aaaa', date: today, ts: new Date().toISOString(), read: false, hidden: false, readBy: [], hiddenBy: [] };
  await t('pub staff notif', setDoc(doc(pub, 'orgs/a/staffNotifs/N1'), n), true);
  await t('pub read staff notifs', getDocs(collection(pub, 'orgs/a/staffNotifs')), false);
  await t('mon read staff notifs', getDocs(collection(mon, 'orgs/a/staffNotifs')), true);
  await t('pub inbox', setDoc(doc(pub, 'orgs/a/sups/SUP1aaaa/inbox/N1'), n), true);
  await t('pub inbox mark read', updateDoc(doc(pub, 'orgs/a/sups/SUP1aaaa/inbox/N1'), { read: true }), true);
  await t('pub inbox change title', updateDoc(doc(pub, 'orgs/a/sups/SUP1aaaa/inbox/N1'), { title: 'x' }), false);
  await t('pub inbox overwrite', setDoc(doc(pub, 'orgs/a/sups/SUP1aaaa/inbox/N1'), Object.assign({}, n, { title: 'مزيف' })), false); }
await t('mon geo', updateDoc(doc(mon, 'orgs/a'), { 's.geo': { enabled: true, lat: 1, lng: 2, radius: 150 } }), true);
await t('mon grace via geo path', updateDoc(doc(mon, 'orgs/a'), { 's.geo': { enabled: false }, 's.grace': 99 }), false);
{ const b = writeBatch(admin); for (let i = 0; i < 40; i++) b.set(doc(admin, `orgs/a/pins/K${i}`), { supId: `SUPX${i}aaaa` }); await t('batch 40 pins', b.commit(), true); }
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

await t('owner migrate decided req', (async () => { const r = { supId: 'SUP1aaaa', supName: 'أحمد', type: 'leave', from: today, to: today, time: '', reason: '', status: 'approved', createdAt: '2026', decidedBy: 'x' }; const b = writeBatch(legacy); b.set(doc(legacy, 'orgs/a/reqs/OLD1'), r); b.set(doc(legacy, 'orgs/a/sups/SUP1aaaa/reqs/OLD1'), r); await b.commit(); })(), true);
console.log(`passed ${pass}, failed ${fail}`);
await env.cleanup();
process.exit(fail ? 1 : 0);
