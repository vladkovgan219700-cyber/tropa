/* Тропа — service worker: работа без интернета и напоминания, когда приложение закрыто.
   Чтобы пользователи получили новую версию сайта, увеличьте номер VERSION. */
const VERSION = 'tropa-v1';
const CORE = ['./', './index.html', './nutrition-data.js', './manifest.webmanifest',
  './icons/icon-192.png', './icons/icon-512.png', './icons/badge-96.png', './icons/apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== VERSION && k !== VERSION + '-fonts' && k !== 'tropa-state').map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Свои файлы: сначала сеть (чтобы видеть обновления), без сети — из кэша
  if (url.origin === location.origin) {
    e.respondWith((async () => {
      const cache = await caches.open(VERSION);
      try {
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      } catch (err) {
        return (await cache.match(req, { ignoreSearch: true })) ||
               (req.mode === 'navigate' ? await cache.match('./index.html') : Response.error());
      }
    })());
    return;
  }
  // Шрифты Google: из кэша, если уже скачаны
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith((async () => {
      const cache = await caches.open(VERSION + '-fonts');
      const hit = await cache.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
      return res;
    })());
  }
  // Погода (Open-Meteo) и прочее — только из сети
});

/* Напоминание: страница кладёт в Cache Storage расписание и готовый текст на сегодня.
   Здесь он показывается один раз в день, если время наступило и занятия ещё не было. */
function todayKey(d) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
async function checkReminder() {
  const c = await caches.open('tropa-state');
  const r = await c.match('/__tropa_plan');
  if (!r) return;
  const plan = await r.json();
  if (!plan.on) return;
  const now = new Date(), day = todayKey(now);
  const shown = await c.match('/__tropa_shown');
  if (shown && (await shown.text()) === day) return;
  const [h, m] = String(plan.time || '08:00').split(':').map(Number);
  if (now.getHours() * 60 + now.getMinutes() < h * 60 + (m || 0)) return;
  if (plan.date === day && plan.done) return;
  const body = plan.date === day ? plan.text : plan.generic;
  await self.registration.showNotification('Тропа', {
    body, tag: 'tropa-remind', icon: 'icons/icon-192.png', badge: 'icons/badge-96.png', lang: 'ru'
  });
  await c.put('/__tropa_shown', new Response(day));
}

// Фоновая проверка (Chrome и Edge для установленного приложения; частоту определяет браузер)
self.addEventListener('periodicsync', e => {
  if (e.tag === 'tropa-remind') e.waitUntil(checkReminder());
});
// Проверка по запросу открытой страницы
self.addEventListener('message', e => {
  if (e.data === 'check-reminder') e.waitUntil(checkReminder());
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(wins => {
    for (const w of wins) if ('focus' in w) return w.focus();
    return self.clients.openWindow('./');
  }));
});
