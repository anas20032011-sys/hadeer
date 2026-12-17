// عامل خدمة بسيط: يجعل الموقع قابلًا للتثبيت كتطبيق، ويعرض إشعارات المتصفح.
// الصفحة تُجلب من الشبكة دائمًا (حتى يصل كل تحديث فورًا)، والنسخة المحفوظة تُستخدم فقط عند انقطاع الإنترنت.
// على النسخة القديمة في GitHub Pages: امسح المحفوظ وألغِ تسجيل عامل الخدمة، فالموقع الرسمي على Firebase.
if(/\.github\.io$/i.test(self.location.hostname)){
  self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.map(k => caches.delete(k)))).then(() => self.registration.unregister())));
}
const CACHE = 'hadeer-shell-v3';
const SHELL = ['./', 'manifest.webmanifest', 'brand/favicon.svg', 'brand/icon-192.png', 'brand/icon-512.png',
  'brand/fonts/tajawal-arabic-400-normal.woff2', 'brand/fonts/tajawal-arabic-500-normal.woff2',
  'brand/fonts/tajawal-arabic-700-normal.woff2', 'brand/fonts/tajawal-arabic-800-normal.woff2', 'brand/fonts/tajawal-arabic-900-normal.woff2',
  'brand/fonts/tajawal-latin-400-normal.woff2', 'brand/fonts/tajawal-latin-500-normal.woff2',
  'brand/fonts/tajawal-latin-700-normal.woff2', 'brand/fonts/tajawal-latin-800-normal.woff2', 'brand/fonts/tajawal-latin-900-normal.woff2'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())
));
self.addEventListener('fetch', e => {
  const req = e.request;
  if(req.method !== 'GET') return;
  const url = new URL(req.url);
  if(url.origin !== self.location.origin) return; // Firebase والمكتبات الخارجية تمرّ كما هي
  if(req.mode === 'navigate'){
    e.respondWith(fetch(req).then(res => {
      if(res.ok){ const copy = res.clone(); caches.open(CACHE).then(c => c.put('./', copy)); }
      return res;
    }).catch(() => caches.match('./').then(r => r || caches.match(req))));
    return;
  }
  // الأيقونات والملف التعريفي: من الشبكة، ومن النسخة المحفوظة عند الانقطاع
  e.respondWith(fetch(req).catch(() => caches.match(req)));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type:'window', includeUncontrolled:true }).then(list => {
    for(const c of list){ if('focus' in c) return c.focus(); }
    return self.clients.openWindow('./');
  }));
});
