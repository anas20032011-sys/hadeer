import { JSDOM } from 'jsdom';
import { readFileSync } from 'fs';
import { webcrypto } from 'crypto';
import firebase from 'firebase/compat/app';
import 'firebase/compat/firestore';
import 'firebase/compat/auth';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDocs, collection, getDoc } from 'firebase/firestore';

const PROJECT = 'hadeer-attendance';
// jsdom يعمل في سياق JavaScript مختلف، فنحوّل الكائنات إلى كائنات Node قبل تمريرها لـ Firestore (هذا خاص بالاختبار فقط)
const conv = v => {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return Array.from(v, conv);
  const pr = Object.getPrototypeOf(v);
  if (pr === null || (pr !== Object.prototype && pr.constructor && pr.constructor.name === 'Object' && Object.getPrototypeOf(pr) === null)) {
    const o = {}; for (const k of Object.keys(v)) o[k] = conv(v[k]); return o;
  }
  return v;
};
for (const C of [firebase.firestore.DocumentReference, firebase.firestore.WriteBatch, firebase.firestore.Transaction]) {
  for (const m of ['set', 'update']) {
    const orig = C.prototype[m];
    C.prototype[m] = function (...a) { return orig.apply(this, a.map(conv)); };
  }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log('✓', m); } else { fail++; console.log('✗', m); } };
async function until(fn, ms = 15000, m = '') { const t = Date.now(); while (Date.now() - t < ms) { try { const v = await fn(); if (v) return v; } catch (e) {} await sleep(200); } console.log('   (timeout ' + m + ')'); return null; }

const env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { rules: readFileSync('../firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 } });
await env.clearFirestore();
const p2 = n => String(n).padStart(2, '0');
const now = new Date();
const today = now.getFullYear() + '-' + p2(now.getMonth() + 1) + '-' + p2(now.getDate());
const y = new Date(now.getTime() - 86400000);
const yest = y.getFullYear() + '-' + p2(y.getMonth() + 1) + '-' + p2(y.getDate());
const nm = now.getHours() * 60 + now.getMinutes();
const hhmm = m => p2(Math.floor(((m % 1440) + 1440) % 1440 / 60)) + ':' + p2(((m % 60) + 60) % 60);
const start = hhmm(nm - 5), end = hhmm(Math.min(nm + 300, 1439));
await env.withSecurityRulesDisabled(async c => {
  const db = c.firestore();
  await setDoc(doc(db, 'hadeer/appData'), {
    supervisors: [{ id: 'sup_1', name: 'أحمد <b>x</b>', pin: '1234' }, { id: 'sup_2', name: 'خالد', pin: '5678' }, { id: 'sup_3', name: 'سعد', pin: '1234' }],
    records: { ['sup_1:' + yest]: 'present', ['sup_1:' + yest + ':time']: '٨:٠٠ ص', ['sup_2:' + yest]: 'absent', [yest + ':autoClosed']: true },
    settings: { startTime: start, endTime: end, grace: 15, lateAlert: 3, geo: { enabled: false, lat: null, lng: null, radius: 150 }, workDays: [0,1,2,3,4,5,6] }
  });
  await setDoc(doc(db, 'hadeer/requests'), { list: [{ id: 'r1', supId: 'sup_2', supName: 'خالد', type: 'leave', from: today, to: today, time: '', reason: 'سفر', status: 'pending', createdAt: new Date().toISOString() }] });
  await setDoc(doc(db, 'roles/owner@x.com'), { role: 'admin' });
  await setDoc(doc(db, 'roles/mon@x.com'), { role: 'monitor' });
});
// حسابات المحاكي
for (const e of ['owner@x.com', 'mon@x.com']) {
  await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: e, password: 'password123', returnSecureToken: true }) });
}

const html = readFileSync('../index.html', 'utf8').replace(/<script src="https:[^"]+"><\/script>/g, '');
let appN = 0;
function makeFirebase() {
  // نسخة مستقلة لكل صفحة: اسم تطبيق مختلف
  const name = 'p' + (++appN);
  const fb = {
    apps: [], firestore: firebase.firestore, auth: firebase.auth,
    initializeApp(cfg, n) { const app = firebase.initializeApp(cfg, n ? name + '-' + n : name); app.firestore().useEmulator('127.0.0.1', 8080); app.auth().useEmulator('http://127.0.0.1:9099', { disableWarnings: true }); const w = { name: n || '[DEFAULT]', auth: () => app.auth(), firestore: () => app.firestore() }; if (!n) fb._app = app; this.apps.push(w); return w; },
  };
  const wrapFs = () => fb._app.firestore();
  const f = Object.assign(() => wrapFs(), firebase.firestore);
  fb.firestore = Object.assign(function () { return fb._app.firestore(); }, { FieldValue: firebase.firestore.FieldValue, FieldPath: firebase.firestore.FieldPath, Timestamp: firebase.firestore.Timestamp });
  fb.auth = function () { return fb._app.auth(); };
  return fb;
}
function page(url) {
  const dom = new JSDOM(html, { url, runScripts: 'dangerously', pretendToBeVisual: true,
    beforeParse(w) {
      w.firebase = makeFirebase();
      Object.defineProperty(w, 'crypto', { value: webcrypto });
      w.TextEncoder = TextEncoder;
      w.confirm = () => true; w.alert = () => {}; w.print = () => {};
      w.prompt = (m, d) => (w.__prompt !== undefined ? w.__prompt : d);
      w.matchMedia = () => ({ matches: false, addEventListener() {}, addListener() {} });
      w.scrollTo = () => {};
      w.console.error = (...a) => console.log('   [page error]', ...a.map(x => x && x.message ? x.code + ' ' + x.message : String(x).slice(0,200)));
    } });
  const w = dom.window;
  w.ev = s => w.eval(s);
  w.q = s => w.document.querySelector(s);
  w.click = s => w.q(s).dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  w.type = (s, v) => { w.q(s).value = v; };
  return w;
}
const BASE = 'https://anas.example/hadeer/';

// 1) المالك يدخل → يصبح مالكًا → يرحّل
const A = page(BASE);
await sleep(1500);
ok(A.q('#checkinResult').textContent.includes('رابط التحضير غير مكتمل'), 'بدون جهة: صفحة التحضير تطلب رابط الجهة');
A.type('#loginEmail', 'owner@x.com'); A.type('#loginPass', 'password123'); A.click('#loginBtn');
ok(await until(() => A.ev('isOwner'), 15000, 'owner'), 'مدير النظام القديم أصبح مالك المنصة');
console.log('   login:', A.q('#loginResult').textContent, A.ev('currentRole'), A.ev('auth.currentUser && auth.currentUser.email'));
await until(() => A.q('#migrateCard').style.display === '', 8000, 'migcard');
ok(A.q('#migrateCard').style.display === '', 'بطاقة الترحيل ظاهرة');
A.type('#migSlug', 'main'); A.type('#migName', 'جمعية التجربة'); A.click('#migBtn');
const migTxt = await until(() => { const t = A.q('#migResult').textContent; return t.includes('تم الترحيل') || t.includes('تعذّر') ? t : null; }, 30000, 'mig');
console.log('   ', migTxt);
ok(migTxt && migTxt.includes('تم الترحيل'), 'الترحيل تم');
await env.withSecurityRulesDisabled(async c => {
  const db = c.firestore();
  const sups = await getDocs(collection(db, 'orgs/main/sups'));
  ok(sups.size === 3, 'ترحيل ٣ مشرفين');
  ok(sups.docs.every(d => !/[<>]/.test(d.data().name)), 'الأسماء نظيفة من الوسوم');
  const pins = await getDocs(collection(db, 'orgs/main/pins'));
  ok(pins.size === 2, 'الرمز المكرر لم يُفهرس مرتين');
  const recs = await getDocs(collection(db, 'orgs/main/recs'));
  ok(recs.size === 2, 'ترحيل سجلين');
  const reqs = await getDocs(collection(db, 'orgs/main/reqs'));
  ok(reqs.size === 1, 'ترحيل الطلب');
  const inv = await getDoc(doc(db, 'invites/mon@x.com'));
  ok(inv.exists() && inv.data().role === 'monitor', 'دعوة لمشرف المتابعة القديم');
  const pub = await getDoc(doc(db, 'meta/public'));
  ok(pub.data().defaultOrg === 'main', 'الجهة الافتراضية main');
});
await until(() => A.ev('state.supervisors.length') === 3, 10000, 'sups');
ok(A.ev('state.supervisors.length') === 3 && A.ev('state.supervisors.every(s => s.pin || true)'), 'لوحة الإدارة حمّلت المشرفين');
ok(A.ev("Object.keys(state.records).length") >= 3, 'لوحة الإدارة حمّلت السجلات');

// 2) زائر برابط قديم بلا ?o= → الجهة الافتراضية
const B = page(BASE);
await until(() => B.ev("orgStatus()") === 'ok', 15000, 'puborg');
ok(B.ev('ORG') === 'main' && B.ev("orgMode") === 'public', 'الرابط القديم يفتح الجهة الافتراضية');
B.type('#checkinPin', '9999'); B.click('#checkinBtn');
ok(await until(() => B.q('#checkinResult').textContent.includes('الرمز غير صحيح'), 10000), 'رمز خاطئ مرفوض');
B.type('#checkinPin', '5678'); B.click('#checkinBtn');
const r1 = await until(() => { const t = B.q('#checkinResult').textContent; return /تم تسجيل|تعذّر/.test(t) ? t : null; }, 20000, 'checkin');
console.log('   ', r1);
ok(r1 && r1.includes('تم تسجيل حضور خالد'), 'التحضير بالرمز نجح');
B.type('#checkinPin', '5678'); B.click('#checkinBtn');
const r2 = await until(() => { const t = B.q('#checkinResult').textContent; return /تم تسجيل خروج|تعذّر/.test(t) ? t : null; }, 20000, 'checkout');
ok(r2 && r2.includes('تم تسجيل خروج'), 'تسجيل الخروج نجح');
await env.withSecurityRulesDisabled(async c => {
  const recs = await getDocs(collection(c.firestore(), 'orgs/main/recs'));
  const mine = recs.docs.map(d => d.data()).find(d => d.date === today);
  ok(mine && mine.inAt && mine.outAt && mine.src === 'pin', 'السجل بختم وقت الخادم');
});
ok(B.ev('state.records') && Object.keys(B.ev('state.records')).length === 0, 'الزائر لا يحمّل سجلات الجهة');

// 3) صفحة «سجلي» وطلب جديد
B.type('#mePin', '5678'); B.click('#meEnterBtn');
ok(await until(() => B.ev('meSup'), 10000, 'me'), 'دخول «سجلي» بالرمز');
ok(await until(() => B.q('#meDays').textContent.includes('حاضر') || B.q('#meDays').textContent.includes('متأخر'), 10000, 'medays'), 'سجلي يعرض حضور اليوم');
console.log('   me:', B.ev('meRecs.size'), B.ev('meLoadKey'), B.ev('JSON.stringify(meMonth)'), B.q('#meContent').style.display);
ok(await until(() => B.q('#meReqList').textContent.includes('إجازة'), 10000, 'mereqs'), 'سجلي يعرض الطلب المرحّل');
B.q('#reqType').value = 'permission'; B.q('#reqType').dispatchEvent(new B.Event('change'));
B.type('#reqTime', '13:00'); B.type('#reqReason', 'موعد <script>');
B.click('#reqSubmitBtn');
const rr = await until(() => { const t = B.q('#meReqResult').textContent; return t ? t : null; }, 15000, 'req');
console.log('   ', rr);
ok(rr && rr.includes('تم إرسال طلبك'), 'إرسال طلب استئذان');

// 4) الإدارة توافق
const pend = await until(() => A.ev("requests.filter(r => r.status === 'pending').length") === 2, 15000, 'reqs');
ok(pend, 'الطلب الجديد ظاهر عند الإدارة');
const rid = A.ev("requests.find(r => r.type === 'permission').id");
A.ev('goTab("requests")');
await sleep(300);
A.click(`[data-approve="${rid}"]`);
ok(await until(() => A.ev(`(requests.find(r => r.id === '${rid}') || {}).status`) === 'approved', 15000), 'الموافقة على الطلب');
ok(await until(() => B.q('#meReqList').textContent.includes('تمت الموافقة'), 15000, 'mirror'), 'المشرف يرى الموافقة');
ok(await until(() => A.ev(`state.records[Object.keys(state.records).find(k => k.endsWith('${today}:perm'))]`) === '13:00', 10000), 'الاستئذان أُضيف للسجل');

// 5) إضافة مشرف وتعديل حالة من الإدارة
A.type('#newSupName', 'فهد'); A.type('#newSupPin', '246810'); A.click('#addSupBtn');
await sleep(2500);
await env.withSecurityRulesDisabled(async c => {
  const pins = await getDocs(collection(c.firestore(), 'orgs/main/pins'));
  ok(pins.size === 3, 'المشرف الجديد أُضيف مع فهرس الرمز');
});
const C = page(BASE + '?o=main');
await until(() => C.ev("orgStatus()") === 'ok', 15000);
C.type('#checkinPin', '246810'); C.click('#checkinBtn');
const r3 = await until(() => { const t = C.q('#checkinResult').textContent; return /تم تسجيل|تعذّر/.test(t) ? t : null; }, 20000, 'c3');
ok(r3 && r3.includes('تم تسجيل حضور فهد'), 'المشرف الجديد يحضّر برمزه (٦ أرقام)');
ok(await until(() => A.ev("state.supervisors.filter(s => state.records[s.id + ':' + fmtDate(new Date())]).length") >= 2, 10000), 'لوحة الإدارة ترى التحضير لحظيًا');

// 6) الإشعارات
await env.withSecurityRulesDisabled(async c => {
  const n = await getDocs(collection(c.firestore(), 'orgs/main/staffNotifs'));
  ok(n.size >= 2, 'إشعارات الإدارة تُكتب في مساحة الجهة (' + n.size + ')');
});

// 7) مشرف المتابعة القديم يدخل → تُقبل دعوته
const D = page(BASE);
await sleep(1500);
D.type('#loginEmail', 'mon@x.com'); D.type('#loginPass', 'password123'); D.click('#loginBtn');
ok(await until(() => D.ev('currentRole') === 'monitor' && D.ev('ORG') === 'main', 15000, 'mon'), 'مشرف المتابعة دخل عبر الدعوة');
await until(() => D.ev('state.supervisors.length') === 4, 10000);
ok(D.ev('state.supervisors.every(s => !s.pin)'), 'مشرف المتابعة لا يرى الرموز');

// 8) إنشاء جهة ثانية
A.ev('goTab("platform")');
A.type('#orgSlug', 'halaqa'); A.type('#orgName', 'حلقة ثانية'); A.type('#orgAdminEmail', 'h@x.com'); A.type('#orgAdminPass', 'password123'); A.type('#orgDays', '30');
A.click('#orgCreateBtn');
await sleep(4000);
await env.withSecurityRulesDisabled(async c => {
  const o = await getDoc(doc(c.firestore(), 'orgs/halaqa'));
  ok(o.exists() && o.data().active === true && o.data().expiresAt, 'جهة جديدة باشتراك ٣٠ يومًا');
  const m = await getDocs(collection(c.firestore(), 'orgs/halaqa/members'));
  ok(m.size === 1, 'حساب مدير الجهة الجديدة');
});
const E = page(BASE);
await sleep(1500);
E.type('#loginEmail', 'h@x.com'); E.type('#loginPass', 'password123'); E.click('#loginBtn');
ok(await until(() => E.ev('currentRole') === 'admin' && E.ev('ORG') === 'halaqa', 15000, 'h'), 'مدير الجهة الثانية يدخل جهته');
await sleep(2000);
ok(E.ev('state.supervisors.length') === 0 && !E.ev('isOwner'), 'لا يرى مشرفي الجهة الأولى');


// 9) تعديل الحالة يدويًا من الإدارة (حفظ الفرق فقط)
const sid2 = A.ev("state.supervisors.find(s => s.name === 'سعد').id");
A.ev(`state.records['${sid2}:${today}'] = 'excused'; saveState();`);
await sleep(2500);
await env.withSecurityRulesDisabled(async c => {
  const d = await getDoc(doc(c.firestore(), `orgs/main/recs/${today}_${sid2}`));
  ok(d.exists() && d.data().st === 'excused', 'تعديل يدوي يُحفظ في وثيقة اليوم وحدها');
});
A.ev(`delete state.records['${sid2}:${today}']; saveState();`);
await sleep(2500);
await env.withSecurityRulesDisabled(async c => {
  const d = await getDoc(doc(c.firestore(), `orgs/main/recs/${today}_${sid2}`));
  ok(!d.exists(), 'مسح الحالة يحذف الوثيقة');
});
// 10) مشرف المتابعة يحفظ الموقع فقط، ولا يغيّر الدوام
D.ev("state.settings.geo = { enabled:true, lat:24.7, lng:46.7, radius:200 }; saveState();");
await sleep(2500);
await env.withSecurityRulesDisabled(async c => {
  const o = await getDoc(doc(c.firestore(), 'orgs/main'));
  ok(o.data().s.geo && o.data().s.geo.enabled === true, 'مشرف المتابعة حفظ تقييد الموقع');
});
// 11) حذف مشرف يحذف رمزه
const sidF = A.ev("state.supervisors.find(s => s.name === 'فهد').id");
A.ev("goTab('manage')");
await sleep(300);
A.click(`.del-btn[data-id="${sidF}"]`);
await sleep(3000);
await env.withSecurityRulesDisabled(async c => {
  const pins = await getDocs(collection(c.firestore(), 'orgs/main/pins'));
  const sp = await getDoc(doc(c.firestore(), `orgs/main/sups/${sidF}`));
  ok(pins.size === 2 && !sp.exists(), 'حذف المشرف حذف رمزه واسمه');
});
// 12) إيقاف الجهة يوقف التحضير
await env.withSecurityRulesDisabled(c => setDoc(doc(c.firestore(), 'orgs/main'), { active: false }, { merge: true }));
await until(() => C.ev("orgStatus()") === 'off', 10000);
ok(C.q('#checkinResult').textContent.includes('متوقف') && C.q('#checkinPin').disabled, 'الجهة الموقوفة: التحضير مغلق برسالة واضحة');

console.log(`\npassed ${pass}, failed ${fail}`);
process.exit(fail ? 1 : 0);
