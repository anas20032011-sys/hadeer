// يزيل نطاقات github.io من «النطاقات المصرّح بها» في Firebase Authentication،
// لأن النسخة القديمة على GitHub Pages أُغلقت. يعمل في كل نشر ولا يغيّر شيئًا إن لم يجد نطاقًا منها.
// لا يطبع المفتاح ولا أي رمز، ويكتفي بتحذير إن لم تكفِ صلاحيات حساب الخدمة، فلا يوقف النشر.
import { readFileSync } from 'node:fs';
import { cert } from 'firebase-admin/app';

const projectId = process.argv[2];
const sa = JSON.parse(readFileSync(process.env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'));
const { access_token } = await cert(sa).getAccessToken();
const url = `https://identitytoolkit.googleapis.com/admin/v2/projects/${projectId}/config`;
const headers = { Authorization: `Bearer ${access_token}`, 'Content-Type': 'application/json' };

const warn = (msg) => { console.log(`::warning::${msg}`); process.exit(0); };
const res = await fetch(url, { headers });
if (!res.ok) warn(`Could not read Auth config (HTTP ${res.status}). The service account may lack permission.`);
const cfg = await res.json();
const before = cfg.authorizedDomains || [];
const after = before.filter(d => !/(^|\.)github\.io$/i.test(d));
console.log('Authorized domains now:', before.join(', '));
if (after.length === before.length) { console.log('No github.io domain to remove.'); process.exit(0); }
if (after.length === 0) warn('Refusing to leave the authorized domains list empty.');
const upd = await fetch(`${url}?updateMask=authorizedDomains`, { method: 'PATCH', headers, body: JSON.stringify({ authorizedDomains: after }) });
if (!upd.ok) warn(`Could not update authorized domains (HTTP ${upd.status}). The service account may lack permission.`);
const done = (await upd.json()).authorizedDomains || [];
console.log('Removed:', before.filter(d => !done.includes(d)).join(', '));
console.log('Authorized domains after:', done.join(', '));
