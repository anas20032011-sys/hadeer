// ينشر firestore.rules بحساب الخدمة عبر Firebase Admin SDK
// (أداة firebase deploy تحتاج صلاحية إضافية للتحقق من تفعيل الواجهات، وهذا الطريق لا يحتاجها)
import { readFileSync } from 'node:fs';
import { initializeApp, cert } from 'firebase-admin/app';
import { getSecurityRules } from 'firebase-admin/security-rules';

const [rulesPath, projectId] = process.argv.slice(2);
const sa = JSON.parse(readFileSync(process.env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'));
initializeApp({ credential: cert(sa), projectId });
const rs = await getSecurityRules().releaseFirestoreRulesetFromSource(readFileSync(rulesPath, 'utf8'));
console.log('Firestore rules released:', rs.name);
