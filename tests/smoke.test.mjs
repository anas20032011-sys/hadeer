import { JSDOM } from 'jsdom';
import { readFileSync } from 'fs';
import { webcrypto } from 'crypto';
import firebase from 'firebase/compat/app';
import 'firebase/compat/firestore';
import 'firebase/compat/auth';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDocs, collection, getDoc, deleteDoc } from 'firebase/firestore';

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
    supervisors: [{ id: 'sup_1', name: 'أحمد <b>x</b>', pin: '1234' }, { id: 'sup_2', name: 'خالد', pin: '567812' }, { id: 'sup_3', name: 'سعد', pin: '567812' }],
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

const html = readFileSync('../index.html', 'utf8').replace(/<script src="(https:[^"]+|vendor\/[^"]+)"><\/script>/g, '');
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
  fb.auth = Object.assign(function () { return fb._app.auth(); }, { EmailAuthProvider: firebase.auth.EmailAuthProvider });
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
      // الموقع يستخدم نوافذ بهويته؛ في الاختبار تُجاب تلقائيًا عبر confirm و prompt أعلاه (إلا حيث نختبر النافذة نفسها)
      w.__dlgHook = (k, m, v) => (k === 'confirm' ? w.confirm(m) : w.prompt(m, v));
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
await until(() => A.q('#migrateCard').style.display === '', 8000, 'migcard');
ok(A.q('#migrateCard').style.display === '', 'بطاقة الترحيل ظاهرة');
A.type('#migSlug', 'main'); A.type('#migName', 'جمعية التجربة'); A.type('#migAdmin', 'boss@x.com'); A.click('#migBtn');
const migTxt = await until(() => { const t = A.q('#migResult').textContent; return t.includes('تم الترحيل') || t.includes('تعذّر') ? t : null; }, 60000, 'mig');
console.log('   ', migTxt);
ok(migTxt && migTxt.includes('تم الترحيل'), 'الترحيل تم');
// الرمز القديم يبقى إن كان ٦ أرقام وغير مكرر، وغيره يُولَّد ويظهر للمدير مرة واحدة
const migCodes = A.ev('pmRows.map(r => [r.name, r.pin])');
ok(!A.q('#pinModal').hidden && migCodes.length === 2 && migCodes.every(([, p]) => /^\d{6}$/.test(p)), 'نافذة الرموز الجديدة ظهرت برمزين (لأحمد ولصاحب الرمز المكرر)');
const codeOf = n => (migCodes.find(([m]) => m.startsWith(n)) || [])[1];
A.click('#pmDone');
ok(A.q('#pinModal').hidden && A.ev('pmRows.length') === 0, 'إغلاق نافذة الرموز يمسحها من الصفحة');
await env.withSecurityRulesDisabled(async c => {
  const db = c.firestore();
  const sups = await getDocs(collection(db, 'orgs/main/sups'));
  ok(sups.size === 3, 'ترحيل ٣ مشرفين');
  ok(sups.docs.every(d => !/[<>]/.test(d.data().name)), 'الأسماء نظيفة من الوسوم');
  ok(sups.docs.every(d => d.data().login && d.data().uid && !('pin' in d.data())), 'لكل مشرف حساب، ولا يُخزَّن أي رمز');
  const acc = await getDocs(collection(db, 'supAccounts'));
  ok(acc.size === 3 && acc.docs.every(d => d.data().org === 'main'), 'ربط حسابات المشرفين بالجهة');
  ok((await getDocs(collection(db, 'orgs/main/pins'))).size === 0 && (await getDocs(collection(db, 'orgs/main/supPins'))).size === 0, 'لا فهرس رموز عام');
  const mcodes = await getDocs(collection(db, 'orgs/main/supCodes'));
  ok(mcodes.size === 3 && mcodes.docs.some(d => d.data().c === '567812') && mcodes.docs.some(d => d.data().c === codeOf('أحمد')), 'الترحيل حفظ رموز المشرفين داخل الجهة');
  const recs = await getDocs(collection(db, 'orgs/main/recs'));
  ok(recs.size === 2, 'ترحيل سجلين');
  const reqs = await getDocs(collection(db, 'orgs/main/reqs'));
  ok(reqs.size === 1, 'ترحيل الطلب');
  const inv = await getDoc(doc(db, 'invites/mon@x.com'));
  ok(inv.exists() && inv.data().role === 'monitor', 'دعوة لمشرف المتابعة القديم');
  const pub = await getDoc(doc(db, 'meta/public'));
  ok(pub.data().defaultOrg === 'main', 'الجهة الافتراضية main');
});
// سرية الجهات: المالك يرى إدارة المنصة فقط
await env.withSecurityRulesDisabled(async c => {
  const o = await getDoc(doc(c.firestore(), 'orgs/main'));
  ok(!('migrateUntil' in o.data()), 'نافذة الترحيل أُغلقت بعد الانتهاء');
  const m = (await getDocs(collection(c.firestore(), 'orgs/main/members'))).docs.map(d => d.data());
  ok(m.length === 1 && m[0].email === 'boss@x.com' && m[0].role === 'admin', 'مدير الجهة بعد الترحيل هو البريد المكتوب، وليس المالك');
});
await sleep(1500);
ok(A.ev('ORG') === null && A.ev('state.supervisors.length') === 0 && A.ev('Object.keys(state.records).length') === 0, 'المالك لا يحمّل بيانات أي جهة');
ok(A.q('#platform').classList.contains('active'), 'المالك في صفحة المنصة');
const vis = sel => [...A.document.querySelectorAll(sel)].filter(b => b.style.display !== 'none' && !(b.closest('.sb-group') && b.closest('.sb-group').style.display === 'none')).map(b => b.dataset.tab);
ok(JSON.stringify(vis('.sidebar .nav-item[data-tab]:not(#loginTabBtn)')) === '["platform"]', 'قائمة المالك: المنصة فقط');
A.click('.sidebar [data-tab="dashboard"]');
ok(A.q('#platform').classList.contains('active'), 'المالك لا يفتح لوحة الجهة');
ok(await until(() => A.q('#orgList').textContent.includes('boss@x.com'), 10000, 'admins'), 'المنصة تعرض بريد مدير الجهة');
ok(!A.q('#orgList [data-oenter]'), 'لا يوجد زر دخول إلى بيانات الجهة');
const denied = await A.ev("Promise.all(['recs','reqs','log','staffNotifs','days'].map(c => db.collection('orgs').doc('main').collection(c).get().then(() => 'ok', e => e.code)))");
ok(denied.every(x => x === 'permission-denied'), 'القواعد تمنع المالك من قراءة بيانات الجهة مباشرة');
// مالك المنصة يغيّر كلمة مروره من صفحة «المنصة» بلا بريد
{ const signInOk = async (email, pw) => (await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: pw, returnSecureToken: true }) })).ok;
  A.ev("goTab('platform')"); A.click('#ownerPwBtn');
  ok(!A.q('#pwModal').hidden && !A.q('#pwCurWrap').hidden && A.q('#pwLogout').textContent === 'إلغاء', 'زر «تغيير كلمة المرور» يفتح النافذة ويطلب كلمة المرور الحالية');
  A.type('#pwCur', 'wrongpass1'); A.type('#pwNew', 'ownerNew2026'); A.type('#pwNew2', 'ownerNew2026'); A.click('#pwSave');
  ok(await until(() => A.q('#pwResult').textContent.includes('الحالية غير صحيحة'), 8000, 'wrong cur'), 'كلمة المرور الحالية الخاطئة تُرفض');
  A.type('#pwCur', 'password123'); A.click('#pwSave');
  ok(await until(() => A.q('#pwModal').hidden, 10000, 'pw saved'), 'حُفظت كلمة المرور الجديدة وأُغلقت النافذة');
  ok(await signInOk('owner@x.com', 'ownerNew2026') && !(await signInOk('owner@x.com', 'password123')), 'الدخول بالكلمة الجديدة يعمل والقديمة توقفت');
  ok(A.ev('isOwner') && A.ev('auth.currentUser') !== null, 'المالك بقي مسجّل الدخول بعد التغيير'); }
const oob = async (email) => {
  const r = await (await fetch(`http://127.0.0.1:9099/emulator/v1/projects/${PROJECT}/oobCodes`)).json();
  return (r.oobCodes || []).filter(x => x.email === email && x.requestType === 'PASSWORD_RESET').map(x => x.oobCode);
};
const setPass = async (email, pw) => {
  const codes = await until(async () => { const c = await oob(email); return c.length ? c : null; }, 10000, 'oob ' + email);
  const res = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:resetPassword?key=fake', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ oobCode: codes[codes.length - 1], newPassword: pw }) });
  return res.ok;
};
ok(await setPass('boss@x.com', 'bosspass123'), 'وصل مدير الجهة رابط تعيين كلمة المرور، وعيّنها بنفسه');
// مدير الجهة يدخل ويدير بياناتها
const M = page(BASE);
await sleep(1500);
M.type('#loginEmail', 'boss@x.com'); M.type('#loginPass', 'bosspass123'); M.click('#loginBtn');
ok(await until(() => M.ev('currentRole') === 'admin' && M.ev('ORG') === 'main', 15000, 'boss'), 'مدير الجهة دخل جهته');
await until(() => M.ev('state.supervisors.length') === 3, 10000, 'sups');
ok(M.ev('state.supervisors.length') === 3, 'لوحة الإدارة حمّلت المشرفين');
ok(await until(() => M.ev("Object.keys(state.records).length") >= 3, 10000, "recs"), "لوحة الإدارة حمّلت السجلات");
ok(M.q('.owner-only').style.display === 'none', 'مدير الجهة لا يرى صفحة المنصة');
const idOf = (W, n) => W.ev(`(state.supervisors.find(s => s.name.startsWith('${n}')) || {}).id`);
const pick = (W, sel, n) => { W.q(sel).value = idOf(W, n); };

// 2) زائر برابط قديم بلا ?o= → الجهة الافتراضية
const B = page(BASE);
await until(() => B.ev("orgStatus()") === 'ok' && B.ev('state.supervisors.length') === 3, 15000, 'puborg');
ok(B.ev('ORG') === 'main' && B.ev("orgMode") === 'public', 'الرابط القديم يفتح الجهة الافتراضية');
ok(B.q('#checkinSup').options.length === 4, 'قائمة الأسماء في صفحة التحضير');
const checkin = async (W, n, pin, re = /تم تسجيل|تعذّر|غير صحيح|ما يفتح|انتهى|اختر اسمك/) => {
  await until(() => !W.q('#checkinBtn').disabled, 25000, 'btn ' + n);
  W.q('#checkinResult').innerHTML = '';
  pick(W, '#checkinSup', n); W.type('#checkinPin', pin); W.click('#checkinBtn');
  const t = await until(() => { const t = W.q('#checkinResult').textContent; return re.test(t) ? t : null; }, 25000, 'checkin ' + n);
  await until(() => !W.q('#checkinBtn').disabled, 25000, 'done ' + n);
  return t;
};
let r = await checkin(B, 'خالد', '999999');
ok(r && r.includes('الاسم أو الرمز غير صحيح'), 'رمز خاطئ مرفوض');
r = await checkin(B, 'سعد', '567812');
ok(r && r.includes('غير صحيح'), 'الرمز المكرر القديم لم يعد يعمل لصاحبه الثاني');
const r1 = await checkin(B, 'خالد', '567812');
console.log('   ', r1);
ok(r1 && r1.includes('تم تسجيل حضور خالد'), 'التحضير بالاسم والرمز نجح (رمز قديم من ٦ أرقام بقي كما هو)');
ok(B.ev('supSession === null') && B.ev('supAuth.currentUser === null'), 'خرج حساب المشرف بعد التسجيل');
const r2 = await checkin(B, 'خالد', '567812', /تم تسجيل خروج|تعذّر/);
ok(r2 && r2.includes('تم تسجيل خروج'), 'تسجيل الخروج نجح');
await env.withSecurityRulesDisabled(async c => {
  const recs = await getDocs(collection(c.firestore(), 'orgs/main/recs'));
  const mine = recs.docs.map(d => d.data()).find(d => d.date === today);
  ok(mine && mine.inAt && mine.outAt && mine.src === 'pin', 'السجل بختم وقت الخادم');
});
ok(B.ev('state.records') && Object.keys(B.ev('state.records')).length === 0, 'الزائر لا يحمّل سجلات الجهة');
const r1b = await checkin(B, 'أحمد', codeOf('أحمد'));
ok(r1b && r1b.includes('تم تسجيل حضور أحمد'), 'المشرف ذو الرمز المولَّد يحضّر به');

// 3) صفحة «سجلي» وطلب جديد
pick(B, '#meSupSel', 'خالد'); B.type('#mePin', '567812'); B.click('#meEnterBtn');
ok(await until(() => B.ev('meSup'), 15000, 'me'), 'دخول «سجلي» بالاسم والرمز');
ok(await until(() => B.q('#meDays').textContent.includes('حاضر') || B.q('#meDays').textContent.includes('متأخر'), 15000, 'medays'), 'سجلي يعرض حضور اليوم');
ok(await until(() => B.q('#meReqList').textContent.includes('إجازة'), 10000, 'mereqs'), 'سجلي يعرض الطلب المرحّل');
B.q('#reqType').value = 'permission'; B.q('#reqType').dispatchEvent(new B.Event('change'));
B.type('#reqTime', '13:00'); B.type('#reqReason', 'موعد <script>');
B.click('#reqSubmitBtn');
const rr = await until(() => { const t = B.q('#meReqResult').textContent; return t ? t : null; }, 15000, 'req');
console.log('   ', rr);
ok(rr && rr.includes('تم إرسال طلبك'), 'إرسال طلب استئذان');
// المشرف يغيّر رمزه من «سجلي» فتتحدث النسخة المحفوظة عند الإدارة
B.ev('window.__prompt = "567813"'); B.click('#meChangePinBtn');
await sleep(2500);
B.ev('window.__prompt = undefined');
await env.withSecurityRulesDisabled(async c => {
  const sidK = (await getDocs(collection(c.firestore(), 'orgs/main/sups'))).docs.find(d => d.data().name === 'خالد').id;
  ok((await getDoc(doc(c.firestore(), `orgs/main/supCodes/${sidK}`))).data().c === '567813', 'تغيير المشرف رمزه من «سجلي» يحدّث رمزه المحفوظ');
});
B.ev('window.__prompt = "567812"'); B.click('#meChangePinBtn');
await sleep(2500);
B.ev('window.__prompt = undefined');

// 4) الإدارة توافق
const pend = await until(() => M.ev("requests.filter(r => r.status === 'pending').length") === 2, 15000, 'reqs');
ok(pend, 'الطلب الجديد ظاهر عند الإدارة');
const rid = M.ev("requests.find(r => r.type === 'permission').id");
M.ev('goTab("requests")');
await sleep(300);
M.click(`[data-approve="${rid}"]`);
ok(await until(() => M.ev(`(requests.find(r => r.id === '${rid}') || {}).status`) === 'approved', 15000), 'الموافقة على الطلب');
ok(await until(() => B.q('#meReqList').textContent.includes('تمت الموافقة'), 15000, 'mirror'), 'المشرف يرى الموافقة');
ok(await until(() => M.ev(`state.records[Object.keys(state.records).find(k => k.endsWith('${today}:perm'))]`) === '13:00', 10000), 'الاستئذان أُضيف للسجل');

// 5) إضافة مشرف بحساب جديد
M.ev("goTab('manage')");
// الرمز والجوال مطلوبان
M.type('#newSupName', 'فهد'); M.type('#newSupPin', ''); M.type('#newSupPhone', '0551234567'); M.click('#addSupBtn');
await sleep(800);
ok(M.q('#pinModal').hidden && M.ev('state.supervisors.length') === 3, 'لا يُضاف مشرف بلا رمز');
M.type('#newSupPin', '246810'); M.type('#newSupPhone', ''); M.click('#addSupBtn');
await sleep(800);
ok(M.q('#pinModal').hidden && M.ev('state.supervisors.length') === 3, 'لا يُضاف مشرف بلا رقم جوال');
M.type('#newSupPhone', '12ab'); M.click('#addSupBtn');
await sleep(800);
ok(M.q('#pinModal').hidden && M.ev('state.supervisors.length') === 3, 'لا يُضاف مشرف برقم جوال غير صالح');
M.type('#newSupPin', ''); M.click('#genPinBtn');
ok(/^\d{6}$/.test(M.q('#newSupPin').value), 'زر «توليد» يملأ رمزًا من ٦ أرقام');
ok(await until(() => (M.q('#manageList').textContent || '').includes('بلا جوال'), 8000, 'nophone tag'), 'المشرفون القدامى بلا رقم يظهر لهم «بلا جوال» ولا يُمنعون');
M.type('#newSupName', 'فهد'); M.type('#newSupPin', '246810'); M.type('#newSupPhone', '055 123 4567'); M.click('#addSupBtn');
ok(await until(() => !M.q('#pinModal').hidden && M.ev('pmRows.length') === 1 && M.ev('pmRows[0].pin') === '246810', 20000, 'add'), 'إضافة مشرف تُظهر رمزه مرة واحدة');
{ const a = M.q('#pmTable a.wa-btn'); const href = a ? a.getAttribute('href') : '';
  const txtW = decodeURIComponent(href.split('?text=')[1] || '');
  ok(!M.q('#pmH3').hidden && href.startsWith('https://wa.me/966551234567?text='), 'نافذة الرمز فيها زر واتساب لرقم المشرف');
  ok(txtW.includes('246810') && txtW.includes('فهد') && txtW.includes('?o=main') && txtW.includes('حاضر'), 'رسالة واتساب فيها الاسم والرمز ورابط التحضير');
  ok(a.getAttribute('target') === '_blank', 'زر واتساب يفتح في نافذة جديدة'); }
M.click('#pmDone');
await env.withSecurityRulesDisabled(async c => {
  const sidN = (await getDocs(collection(c.firestore(), 'orgs/main/sups'))).docs.find(d => d.data().name === 'فهد');
  const ph = await getDoc(doc(c.firestore(), `orgs/main/supPhones/${sidN.id}`));
  ok(ph.exists() && ph.data().p === '966551234567' && !('phone' in sidN.data()) && !('p' in sidN.data()), 'الرقم محفوظ في مكان خاص لا في قائمة المشرفين العامة');
  const cd = await getDoc(doc(c.firestore(), `orgs/main/supCodes/${sidN.id}`));
  ok(cd.exists() && cd.data().c === '246810' && !('pin' in sidN.data()) && !('c' in sidN.data()), 'الرمز محفوظ في مكان خاص لا في قائمة المشرفين العامة');
});
await env.withSecurityRulesDisabled(async c => {
  const acc = await getDocs(collection(c.firestore(), 'supAccounts'));
  ok(acc.size === 4, 'المشرف الجديد أُضيف مع ربط حسابه');
});
const C = page(BASE + '?o=main');
await until(() => C.ev("orgStatus()") === 'ok' && C.ev('state.supervisors.length') === 4, 15000);
const r3 = await checkin(C, 'فهد', '246810');
ok(r3 && r3.includes('تم تسجيل حضور فهد'), 'المشرف الجديد يحضّر برمزه');
ok(await until(() => M.ev("state.supervisors.filter(s => state.records[s.id + ':' + fmtDate(new Date())]).length") >= 3, 10000), 'لوحة الإدارة ترى التحضير لحظيًا');

// 6) الإشعارات
await env.withSecurityRulesDisabled(async c => {
  const n = await getDocs(collection(c.firestore(), 'orgs/main/staffNotifs'));
  ok(n.size >= 2, 'إشعارات الإدارة تُكتب في مساحة الجهة (' + n.size + ')');
  const sid = (await getDocs(collection(c.firestore(), 'orgs/main/sups'))).docs.find(d => d.data().name === 'خالد').id;
  const inbox = await getDocs(collection(c.firestore(), `orgs/main/sups/${sid}/inbox`));
  ok(inbox.size >= 1, 'إشعار المشرف في صندوقه');
});

// 7) مشرف المتابعة القديم يدخل → تُقبل دعوته
const D = page(BASE);
await sleep(1500);
D.type('#loginEmail', 'mon@x.com'); D.type('#loginPass', 'password123'); D.click('#loginBtn');
ok(await until(() => D.ev('currentRole') === 'monitor' && D.ev('ORG') === 'main', 15000, 'mon'), 'مشرف المتابعة دخل عبر الدعوة');
await until(() => D.ev('state.supervisors.length') === 4, 10000);
ok(D.ev('state.supervisors.length') === 4, 'مشرف المتابعة يرى المشرفين');
ok(await until(() => D.ev('codesReady') && D.ev(`supCodes.get('${idOf(M, 'فهد')}')`) === '246810', 10000, 'mon codes'), 'مشرف المتابعة يرى رموز المشرفين');
D.ev("goTab('qrgeo')"); D.click('#showCodesBtn');
ok(await until(() => !D.q('#pinModal').hidden && D.ev('pmRows.length') === 4, 8000, 'mon pins'), 'نافذة «رموز المشرفين» تظهر لمشرف المتابعة');
{ const a = [...D.q('#pmTable').querySelectorAll('a.wa-btn')].find(x => decodeURIComponent(x.getAttribute('href')).includes('246810'));
  ok(a && a.getAttribute('href').startsWith('https://wa.me/966551234567?text='), 'مشرف المتابعة يرسل الرمز نفسه عبر واتساب إلى رقم المشرف'); }
D.click('#pmClose');
ok(D.q('#pinModal').hidden, 'إغلاق نافذة الرموز المحفوظة بلا تنبيه');
ok(C.ev('supCodes.size') === 0, 'صفحة التحضير العامة لا تحمّل الرموز');

// 8) إنشاء جهة ثانية
A.ev('goTab("platform")');
A.type('#orgSlug', 'halaqa'); A.type('#orgName', 'حلقة ثانية'); A.type('#orgAdminEmail', 'h@x.com'); A.type('#orgDays', '30');
A.click('#orgCreateBtn');
await sleep(4000);
await env.withSecurityRulesDisabled(async c => {
  const o = await getDoc(doc(c.firestore(), 'orgs/halaqa'));
  ok(o.exists() && o.data().active === true && o.data().expiresAt, 'جهة جديدة باشتراك ٣٠ يومًا');
  const m = await getDocs(collection(c.firestore(), 'orgs/halaqa/members'));
  ok(m.size === 1, 'حساب مدير الجهة الجديدة');
});
ok(await setPass('h@x.com', 'hpass12345'), 'مدير الجهة الجديدة عيّن كلمة مروره من الرابط');
const E = page(BASE);
await sleep(1500);
E.type('#loginEmail', 'h@x.com'); E.type('#loginPass', 'hpass12345'); E.click('#loginBtn');
ok(await until(() => E.ev('currentRole') === 'admin' && E.ev('ORG') === 'halaqa', 15000, 'h'), 'مدير الجهة الثانية يدخل جهته');
await sleep(2000);
ok(E.ev('state.supervisors.length') === 0 && !E.ev('isOwner'), 'لا يرى مشرفي الجهة الأولى');
// استرجاع الدخول: المالك يضيف مديرًا ويرسل رابط كلمة المرور، بلا وصول للبيانات
await until(() => A.q('[data-oadmin="halaqa"]'), 10000, 'oadmin');
A.ev('window.__prompt = "second@x.com"');
A.click('[data-oadmin="halaqa"]');
ok(await until(() => A.q('#orgList').textContent.includes('second@x.com'), 15000, 'second'), 'المالك أضاف مديرًا ثانيًا للجهة');
const before = (await oob('h@x.com')).length;
A.click('[data-oreset="h@x.com"]');
ok(await until(async () => (await oob('h@x.com')).length > before, 10000, 'reset'), 'المالك أرسل رابط تعيين كلمة المرور لمدير الجهة');
await env.withSecurityRulesDisabled(async c => {
  const log = (await getDocs(collection(c.firestore(), 'orgs/halaqa/log'))).docs.map(x => x.data());
  ok(log.some(l => l.kind === 'owner' && l.text.includes('second@x.com')), 'إضافة المالك للمدير ظاهرة في سجل تعديلات الجهة');
  const pw = (await getDocs(collection(c.firestore(), 'orgs/halaqa/members'))).docs.map(d => JSON.stringify(d.data())).join();
  ok(!/pass/i.test(pw), 'لا تُخزَّن كلمة مرور');
});

// 8ب) الدخول باسم مستخدم بدل البريد
A.ev('goTab("platform")');
A.type('#orgSlug', 'nadi'); A.type('#orgName', 'نادي التجربة'); A.type('#orgAdminEmail', 'nadi.admin'); A.type('#orgDays', '');
A.click('#orgCreateBtn');
ok(await until(() => !A.q('#pinModal').hidden && A.ev('pmRows.length') === 1, 15000, 'tp1'), 'إنشاء جهة بمدير باسم مستخدم يعرض كلمة مرور مؤقتة مرة واحدة');
const tp1 = A.ev('pmRows[0].pin');
ok(A.ev('pmRows[0].name') === 'nadi.admin' && /^[a-z0-9]{10}$/.test(tp1) && A.q('#pmH1').textContent === 'اسم المستخدم', 'النافذة تعرض اسم المستخدم وكلمته المؤقتة');
A.click('#pmDone');
await env.withSecurityRulesDisabled(async c => {
  const l = await getDoc(doc(c.firestore(), 'logins/nadi.admin'));
  ok(l.exists() && l.data().org === 'nadi' && /^st-[a-z0-9]+@hadeer-attendance\.firebaseapp\.com$/.test(l.data().login), 'اسم المستخدم مربوط ببريد داخلي');
  const m = (await getDocs(collection(c.firestore(), 'orgs/nadi/members'))).docs.map(d => d.data());
  ok(m.length === 1 && m[0].user === 'nadi.admin' && m[0].role === 'admin' && m[0].mustChange === true, 'مدير الجهة باسم مستخدم، ومطالب بتغيير كلمته');
  ok(!JSON.stringify(m).includes(tp1), 'لا تُخزَّن كلمة المرور المؤقتة');
});
ok(await until(() => A.q('#orgList').textContent.includes('nadi.admin') && A.q('[data-ouser="nadi.admin"]'), 10000, 'ouser'), 'المنصة تعرض اسم مستخدم المدير وزر كلمة المرور المؤقتة');
const U = page(BASE);
await sleep(1500);
U.type('#loginEmail', 'nobody.here'); U.type('#loginPass', 'x12345678'); U.click('#loginBtn');
ok(await until(() => U.q('#loginResult').textContent.includes('غير صحيحة'), 8000, 'nouser'), 'اسم مستخدم غير موجود: بيانات الدخول غير صحيحة');
U.type('#loginEmail', ' Nadi.Admin '); U.type('#loginPass', tp1); U.click('#loginBtn');
ok(await until(() => U.ev('currentRole') === 'admin' && U.ev('ORG') === 'nadi', 15000, 'uadmin'), 'مدير الجهة دخل باسم المستخدم');
ok(!U.q('#pwModal').hidden && U.q('#pwClose').hidden, 'بعد الدخول بكلمة مؤقتة: نافذة تغيير كلمة المرور إلزامية');
ok(U.q('#userEmail').textContent === 'nadi.admin', 'الشريط يعرض اسم المستخدم لا البريد الداخلي');
U.type('#pwNew', 'short'); U.type('#pwNew2', 'short'); U.click('#pwSave');
ok(U.q('#pwResult').textContent.includes('٨'), 'كلمة قصيرة مرفوضة');
U.type('#pwNew', 'nadipass123'); U.type('#pwNew2', 'nadipass123'); U.click('#pwSave');
ok(await until(() => U.q('#pwModal').hidden, 10000, 'pwsave'), 'حفظ كلمة المرور الجديدة يغلق النافذة');
await env.withSecurityRulesDisabled(async c => {
  const m = (await getDocs(collection(c.firestore(), 'orgs/nadi/members'))).docs.map(d => d.data());
  ok(m[0].mustChange === false, 'لم يعد مطالبًا بتغيير كلمة المرور');
});
// المدير ينشئ مشرف متابعة باسم مستخدم
U.ev('goTab("accounts")');
U.type('#newAccEmail', 'mon.one'); U.q('#newAccRole').value = 'monitor'; U.click('#addAccBtn');
ok(await until(() => !U.q('#pinModal').hidden && U.ev('pmRows.length') === 1, 15000, 'tp2'), 'إنشاء حساب باسم مستخدم من صفحة الحسابات يعرض كلمة مؤقتة');
const tp2 = U.ev('pmRows[0].pin'); U.click('#pmDone');
ok(await until(() => U.q('#accountsList').textContent.includes('mon.one') && U.q('[data-ureset]'), 10000, 'accrow'), 'الحساب ظاهر في القائمة بزر كلمة المرور المؤقتة');
U.click('[data-ureset]');
ok(await until(() => !U.q('#pinModal').hidden && U.ev('pmRows.length') === 1, 15000, 'tp3'), 'تعيين كلمة مؤقتة جديدة لمن نسي كلمته');
const tp3 = U.ev('pmRows[0].pin'); U.click('#pmDone');
ok(tp3 !== tp2, 'الكلمة المؤقتة الجديدة مختلفة');
const V = page(BASE);
await sleep(1500);
V.type('#loginEmail', 'mon.one'); V.type('#loginPass', tp2); V.click('#loginBtn');
ok(await until(() => V.q('#loginResult').textContent.includes('غير صحيحة'), 8000, 'oldtp'), 'الكلمة المؤقتة القديمة لم تعد تعمل');
V.type('#loginPass', tp3); V.click('#loginBtn');
ok(await until(() => V.ev('currentRole') === 'monitor' && V.ev('ORG') === 'nadi', 15000, 'vmon'), 'مشرف المتابعة دخل باسم المستخدم والكلمة الجديدة');
ok(!V.q('#pwModal').hidden, 'ومطالب بتغييرها');
await env.withSecurityRulesDisabled(async c => {
  const log = (await getDocs(collection(c.firestore(), 'orgs/nadi/log'))).docs.map(x => x.data());
  ok(log.some(l => l.kind === 'acct' && l.by === 'nadi.admin' && l.text.includes('mon.one')), 'السجل يوقّع باسم المستخدم ويذكر إنشاء الحساب وتعيين الكلمة');
  ok((await getDocs(collection(c.firestore(), 'orgs/nadi/members'))).size === 2, 'الحساب القديم أُلغي ولم يتكرر العضو');
});
// المالك يعيّن كلمة مؤقتة لمدير الجهة الذي نسي كلمته (حل أخير)، ويظهر ذلك في سجل الجهة
A.click('[data-ouser="nadi.admin"]');
ok(await until(() => !A.q('#pinModal').hidden && A.ev('pmRows.length') === 1, 15000, 'tp4'), 'المالك عيّن كلمة مؤقتة لمدير الجهة');
const tp4 = A.ev('pmRows[0].pin'); A.click('#pmDone');
await env.withSecurityRulesDisabled(async c => {
  const log = (await getDocs(collection(c.firestore(), 'orgs/nadi/log'))).docs.map(x => x.data());
  ok(log.some(l => l.kind === 'owner' && l.text.includes('كلمة مرور مؤقتة') && l.text.includes('nadi.admin')), 'إجراء المالك ظاهر في سجل تعديلات الجهة');
});
const W2 = page(BASE);
await sleep(1500);
W2.type('#loginEmail', 'nadi.admin'); W2.type('#loginPass', 'nadipass123'); W2.click('#loginBtn');
ok(await until(() => W2.q('#loginResult').textContent.includes('غير صحيحة'), 8000, 'oldadm'), 'كلمة مدير الجهة السابقة توقفت');
W2.type('#loginPass', tp4); W2.click('#loginBtn');
ok(await until(() => W2.ev('currentRole') === 'admin' && W2.ev('ORG') === 'nadi', 15000, 'w2'), 'مدير الجهة دخل بالكلمة المؤقتة من المالك');
const ownerDenied = await A.ev("db.collection('orgs').doc('nadi').collection('recs').get().then(() => 'ok', e => e.code)");
ok(ownerDenied === 'permission-denied', 'المالك ما زال لا يقرأ بيانات الجهة');

// 9) تعديل الحالة يدويًا من الإدارة (حفظ الفرق فقط) مع سجل التعديلات
const sid2 = idOf(M, 'سعد');
M.ev(`state.records['${sid2}:${today}'] = 'excused'; saveState();`);
await sleep(2500);
await env.withSecurityRulesDisabled(async c => {
  const d = await getDoc(doc(c.firestore(), `orgs/main/recs/${today}_${sid2}`));
  ok(d.exists() && d.data().st === 'excused', 'تعديل يدوي يُحفظ في وثيقة اليوم وحدها');
});
M.ev(`delete state.records['${sid2}:${today}']; saveState();`);
await sleep(2500);
await env.withSecurityRulesDisabled(async c => {
  const d = await getDoc(doc(c.firestore(), `orgs/main/recs/${today}_${sid2}`));
  ok(!d.exists(), 'مسح الحالة يحذف الوثيقة');
  const log = (await getDocs(collection(c.firestore(), 'orgs/main/log'))).docs.map(x => x.data());
  ok(log.some(l => l.kind === 'rec' && l.text.includes('سعد') && l.text.includes('إجازة') && l.by === 'boss@x.com'), 'سجل التعديلات حفظ تعديل الحالة ومن قام به');
  ok(log.some(l => l.kind === 'req' && l.text.includes('وافق')), 'سجل التعديلات حفظ الموافقة على الطلب');
  ok(log.some(l => l.kind === 'sup' && l.text.includes('فهد')), 'سجل التعديلات حفظ إضافة المشرف');
});
M.ev('goTab("log")');
ok(await until(() => M.q('#logList').textContent.includes('سعد'), 10000, 'logview'), 'صفحة سجل التعديلات تعرض التعديلات');

// 10) الدوامات: دوام مسائي لسعد يمنعه من التسجيل الآن، ويحفظ في وثيقته
M.ev("goTab('manage')");
const evStart = hhmm(nm + 120), evEnd = hhmm(Math.min(nm + 300, 1439));
M.ev(`shiftDraft = { eve01: { name:'مسائي', startTime:'${evStart}', endTime:'${evEnd}' } }; renderShifts();`);
M.click('#saveSettingsBtn');
await sleep(2500);
M.ev('renderManage()');
const shSel = M.q(`[data-supshift="${sid2}"]`);
ok(!!shSel, 'قائمة الدوام تظهر بجانب كل مشرف');
shSel.value = 'eve01'; shSel.dispatchEvent(new M.Event('change', { bubbles: true }));
await sleep(2500);
await env.withSecurityRulesDisabled(async c => {
  const o = await getDoc(doc(c.firestore(), 'orgs/main'));
  ok(o.data().s.shifts && o.data().s.shifts.eve01 && o.data().s.shifts.eve01.startMin === ((nm + 120) % 1440), 'الدوام المسائي محفوظ في إعدادات الجهة');
  const sd = await getDoc(doc(c.firestore(), `orgs/main/sups/${sid2}`));
  ok(sd.data().shift === 'eve01', 'دوام المشرف محفوظ في وثيقته');
});
await until(() => C.ev(`(state.supervisors.find(s => s.id === '${sid2}') || {}).shift`) === 'eve01', 10000, 'shift sync');

// 11) إعادة تعيين رمز سعد
M.ev('window.__prompt = ""');
const oldUid = M.ev(`state.supervisors.find(s => s.id === '${sid2}').uid`);
M.click(`.edit-btn[data-id="${sid2}"]`);
ok(await until(() => !M.q('#pinModal').hidden && M.ev('pmRows.length') === 1, 20000, 'reset'), 'إعادة التعيين تُظهر الرمز الجديد');
const saadCode = M.ev('pmRows[0].pin');
ok((M.q('#pmTable a.wa-btn') || {}).href === 'https://wa.me/?text=' + encodeURIComponent(M.ev(`supWaText('سعد', '${saadCode}')`)), 'بلا رقم: زر واتساب يفتح الرسالة ليختار المدير جهة الاتصال');
M.click('#pmDone');
await until(() => C.ev(`(state.supervisors.find(s => s.id === '${sid2}') || {}).uid`) !== oldUid, 10000, 'uid sync');
await env.withSecurityRulesDisabled(async c => {
  ok(!(await getDoc(doc(c.firestore(), `supAccounts/${oldUid}`))).exists(), 'ربط الحساب القديم حُذف');
});
r = await checkin(C, 'سعد', codeOf('سعد'));
ok(r && r.includes('غير صحيح'), 'الرمز القديم توقف بعد إعادة التعيين');
r = await checkin(C, 'سعد', saadCode);
ok(r && r.includes('ما يفتح'), 'الرمز الجديد يعمل، والتسجيل مغلق قبل دوامه المسائي');

// 11ب) رقم الجوال وإرسال رمز جديد عبر واتساب من قائمة المشرفين
M.ev("renderManage()");
M.ev('window.__prompt = "+966 50 111 2222"');
M.click(`.phone-btn[data-id="${sid2}"]`);
await sleep(2000);
await env.withSecurityRulesDisabled(async c => {
  const ph = await getDoc(doc(c.firestore(), `orgs/main/supPhones/${sid2}`));
  ok(ph.exists() && ph.data().p === '966501112222', 'المدير يضيف رقم جوال للمشرف');
});
ok(await until(() => (M.q('#manageList').textContent || '').includes('+966501112222'), 8000, 'phone row'), 'الرقم يظهر تحت اسم المشرف للمدير');
// نافذة رقم الجوال بهوية «حاضر» لا نافذة المتصفح
M.ev('window.__dlgHook = null');
M.click(`.phone-btn[data-id="${sid2}"]`);
ok(await until(() => !M.q('#uiDialog').hidden, 3000, 'dlg'), 'زر الجوال يفتح نافذة بهوية «حاضر»');
ok(M.q('#dlgTitle').textContent === 'رقم جوال واتساب' && !M.q('#dlgField').hidden && M.q('#dlgInput').value === '+966501112222' && M.q('#dlgInput').getAttribute('inputmode') === 'tel', 'النافذة فيها العنوان والرقم الحالي ولوحة أرقام الهاتف');
M.click('#dlgCancel');
ok(M.q('#uiDialog').hidden, 'زر «إلغاء» يغلق النافذة');
M.click(`.phone-btn[data-id="${sid2}"]`);
await until(() => !M.q('#uiDialog').hidden, 3000, 'dlg2');
M.type('#dlgInput', '0501112223'); M.click('#dlgOk');
ok(await until(() => M.ev(`supPhones.get('${sid2}')`) === '966501112223', 8000, 'dlg save'), 'حفظ الرقم من النافذة');
M.click(`.phone-btn[data-id="${sid2}"]`);
await until(() => !M.q('#uiDialog').hidden, 3000, 'dlg3');
M.type('#dlgInput', '+966 50 111 2222'); M.q('#dlgInput').dispatchEvent(new M.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
ok(await until(() => M.ev(`supPhones.get('${sid2}')`) === '966501112222' && M.q('#uiDialog').hidden, 8000, 'dlg enter'), 'زر Enter يحفظ من النافذة');
M.ev('window.__dlgHook = (k, m, v) => (k === "confirm" ? window.confirm(m) : window.prompt(m, v))');
ok(!/(^|[^\w.])(confirm|prompt|alert)\(/m.test(html.replace(/deferred\.prompt\(/g, '')), 'لا توجد نوافذ متصفح (confirm أو prompt أو alert) في الموقع');
M.ev('window.__prompt = "abc"');
M.click(`.phone-btn[data-id="${sid2}"]`);
await sleep(1000);
ok(M.ev(`supPhones.get('${sid2}')`) === '966501112222', 'الرقم غير الصالح لا يُحفظ');
M.ev('window.__prompt = ""');
const uidBeforeWa = M.ev(`state.supervisors.find(s => s.id === '${sid2}').uid`);
ok(await until(() => (M.q('#manageList').textContent || '').includes(saadCode), 8000, 'code row'), 'رمز المشرف المحفوظ يظهر للمدير في القائمة');
{ const a = M.q(`#manageList a.wa-ic[href*="966501112222"]`); const href = a ? a.getAttribute('href') : '';
  ok(!M.q(`.wa-send[data-id="${sid2}"]`) && href.startsWith('https://wa.me/966501112222?text=') && decodeURIComponent(href).includes(saadCode), 'زر واتساب في القائمة يرسل رمز المشرف الحالي نفسه'); }
await sleep(1500);
ok(M.ev(`state.supervisors.find(s => s.id === '${sid2}').uid`) === uidBeforeWa, 'الإرسال عبر واتساب لا يغيّر الرمز');
r = await checkin(C, 'سعد', saadCode);
ok(r && r.includes('ما يفتح'), 'الرمز يبقى يعمل بعد إرساله');
// مشرف أُضيف قبل حفظ الرموز: يُنشأ له رمز مرة واحدة فقط ثم يثبت
await env.withSecurityRulesDisabled(async c => { await deleteDoc(doc(c.firestore(), `orgs/main/supCodes/${sid2}`)); });
ok(await until(() => M.q(`.wa-send[data-id="${sid2}"]`) && (M.q('#manageList').textContent || '').includes('رمزه غير محفوظ'), 8000, 'nocode'), 'المشرف بلا رمز محفوظ يظهر له «رمزه غير محفوظ»');
M.click(`.wa-send[data-id="${sid2}"]`);
ok(await until(() => !M.q('#pinModal').hidden && M.ev('pmRows.length') === 1, 20000, 'wa reset'), 'المرة الأولى فقط: يُنشأ رمز جديد ويظهر');
const waCode = M.ev('pmRows[0].pin');
{ const href = M.q('#pmTable a.wa-btn').getAttribute('href');
    ok(href.startsWith('https://wa.me/966501112222?text=') && decodeURIComponent(href).includes(waCode), 'الزر يفتح محادثة المشرف ومعها رمزه'); }
M.click('#pmDone');
await until(() => C.ev(`(state.supervisors.find(s => s.id === '${sid2}') || {}).uid`) !== uidBeforeWa, 10000, 'uid sync2');
await env.withSecurityRulesDisabled(async c => {
  ok((await getDoc(doc(c.firestore(), `orgs/main/supCodes/${sid2}`))).data().c === waCode, 'الرمز الجديد حُفظ');
});
ok(await until(() => M.q(`#manageList a.wa-ic[href*="966501112222"]`) && !M.q(`.wa-send[data-id="${sid2}"]`), 8000, 'fixed'), 'بعدها يرسل الزر الرمز المحفوظ دون تغيير');
r = await checkin(C, 'سعد', saadCode);
ok(r && r.includes('غير صحيح'), 'الرمز السابق توقف بعد إعادة التعيين الأولى');
r = await checkin(C, 'سعد', waCode);
ok(r && r.includes('ما يفتح'), 'الرمز المرسَل عبر واتساب يعمل');
ok(C.ev(`supPhones.size`) === 0, 'صفحة التحضير العامة لا تحمّل أرقام الجوالات');
const ns = M.ev(`JSON.stringify(['0512345678', '+966 51 234 5678', '00966512345678', '512345678', '+20 100 123 4567', '٠٥١٢٣٤٥٦٧٨', '', '12', 'abc'].map(normPhone))`);
ok(ns === JSON.stringify(['966512345678', '966512345678', '966512345678', '966512345678', '201001234567', '966512345678', '', null, null]), 'تنسيق أرقام الجوال: السعودي المحلي والدولي والأرقام العربية');

// 12) استيراد Excel: قراءة الأعمدة
const parsed = M.ev(`JSON.stringify(parseSupRows([['الاسم', 'الرمز', 'الدوام'], ['نايف', '135792', 'مسائي'], ['', '', ''], ['ماجد', '', 'غير موجود']]))`);
const pr = JSON.parse(parsed);
ok(pr.length === 2 && pr[0].name === 'نايف' && pr[0].pin === '135792' && pr[0].shift === 'eve01' && pr[1].shift === '', 'قراءة ملف الاستيراد: الاسم والرمز والدوام');
const pr3 = JSON.parse(M.ev(`JSON.stringify(parseSupRows([['الاسم', 'الرمز (اختياري)', 'الدوام (اختياري)', 'جوال واتساب (اختياري)'], ['نايف', '', '', '0512345678']]))`));
ok(pr3.length === 1 && pr3[0].phone === '0512345678' && pr3[0].pin === '', 'قالب الاستيراد يقرأ عمود الجوال');
const ci = JSON.parse(M.ev(`JSON.stringify(checkImportRows(parseSupRows([['الاسم', 'الرمز (٦ أرقام)', 'جوال واتساب', 'الدوام (اختياري)'], ['نايف', '135792', '0512345678', ''], ['ماجد', '', '0512345679', ''], ['بدر', '24680', '0512345670', ''], ['تركي', '112233', '', ''], ['فهد', '111222', '0512345671', '']])))`));
ok(ci.todo.length === 1 && ci.todo[0].name === 'نايف' && ci.todo[0].phone === '966512345678', 'الاستيراد يقبل الصف المكتمل فقط');
ok(JSON.stringify(ci.badPin) === JSON.stringify(['ماجد', 'بدر']) && JSON.stringify(ci.badPhone) === JSON.stringify(['تركي']) && JSON.stringify(ci.skipped) === JSON.stringify(['فهد']), 'الاستيراد يذكر من نقصه الرمز أو الجوال، ومن هو موجود مسبقًا');
const nh = JSON.parse(M.ev(`JSON.stringify(parseSupRows([['سامي', '123456', '0500000001']]))`));
ok(nh[0].pin === '123456' && nh[0].phone === '0500000001', 'ملف بلا عناوين: الاسم ثم الرمز ثم الجوال');
const pr2 = JSON.parse(M.ev(`JSON.stringify(parseSupRows([['نايف'], ['ماجد']]))`));
ok(pr2.length === 2, 'ملف بلا عناوين يُقرأ عموده الأول أسماءً');

// 13) ملخص المشاركة
const txt = M.ev(`periodSummaryText({ rawName:'الترم', startStr:'${today}', endStr:'${today}', perSup:[{ name:'خالد', totals:{ present:1, absent:2, late:1, excused:0, earlyLeave:0, excusedAbsent:0 } }, { name:'فهد', totals:{ present:3, absent:0, late:0, excused:0, earlyLeave:0, excusedAbsent:0 } }] })`);
ok(txt.includes('خالد: 2 غياب، 1 تأخير') && !txt.includes('فهد:') && txt.includes('الترم'), 'ملخص واتساب يذكر الغياب والتأخير فقط');

// 14) حذف مشرف يحذف ربط حسابه
const sidF = idOf(M, 'فهد');
const uidF = M.ev(`state.supervisors.find(s => s.id === '${sidF}').uid`);
const loginF = M.ev(`state.supervisors.find(s => s.id === '${sidF}').login`);
M.ev("renderManage()");
M.click(`.del-btn[data-id="${sidF}"]`);
await sleep(3000);
await env.withSecurityRulesDisabled(async c => {
  const sp = await getDoc(doc(c.firestore(), `orgs/main/sups/${sidF}`));
  const acc = await getDoc(doc(c.firestore(), `supAccounts/${uidF}`));
  ok(!sp.exists() && !acc.exists(), 'حذف المشرف حذف اسمه وربط حسابه');
  ok(!(await getDoc(doc(c.firestore(), `orgs/main/supPhones/${sidF}`))).exists(), 'حذف المشرف حذف رقم جواله');
  ok(!(await getDoc(doc(c.firestore(), `orgs/main/supCodes/${sidF}`))).exists(), 'حذف المشرف حذف رمزه المحفوظ');
});
ok(await until(() => C.ev("state.supervisors.length") === 3 && ![...C.q('#checkinSup').options].some(o => o.textContent === 'فهد'), 10000, 'delsync'), 'المشرف المحذوف اختفى من قائمة التحضير');
await env.withSecurityRulesDisabled(async c => {
  await setDoc(doc(c.firestore(), `orgs/main/sups/${sidF}`), { name:'فهد', createdAt:new Date().toISOString(), login:loginF, uid:uidF });
});
await until(() => C.ev("state.supervisors.length") === 4, 10000, 'readd');
r = await checkin(C, 'فهد', '246810');
ok(r && r.includes('غير صحيح'), 'حساب المشرف المحذوف يُرفض حتى لو أُعيد اسمه، لأن ربطه بالجهة حُذف');

// 15) مشرف المتابعة يحفظ الموقع فقط
D.ev("state.settings.geo = { enabled:true, lat:24.7, lng:46.7, radius:200 }; saveState();");
await sleep(2500);
await env.withSecurityRulesDisabled(async c => {
  const o = await getDoc(doc(c.firestore(), 'orgs/main'));
  ok(o.data().s.geo && o.data().s.geo.enabled === true, 'مشرف المتابعة حفظ تقييد الموقع');
});

// 16) إيقاف الجهة يوقف التحضير
await env.withSecurityRulesDisabled(c => setDoc(doc(c.firestore(), 'orgs/main'), { active: false }, { merge: true }));
await until(() => C.ev("orgStatus()") === 'off', 10000, 'off');
await until(() => C.q('#checkinPin').disabled, 10000, 'offui');
ok(C.q('#checkinResult').textContent.includes('متوقف') && C.q('#checkinPin').disabled && C.q('#checkinSup').disabled, 'الجهة الموقوفة: التحضير مغلق برسالة واضحة');

console.log(`\npassed ${pass}, failed ${fail}`);
process.exit(fail ? 1 : 0);
