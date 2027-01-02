/* 화면 파일만 저장해 오프라인에서도 열리게 해요. 가계부 숫자는 앱이 휴대폰 저장공간에 따로 보관해요. */
var CACHE = 'dash-shell-v69';
var SHELL = ['./', './index.html', './style.css', './theme.css', './app.js', './admin.js', './pc.js', './entry.js', './manifest.webmanifest', './icons/icon-192.png?v=3', './icons/icon-180.png?v=3', './icons/pig.svg', './icons/pig-sleep.svg', './icons/pig-face.svg', './icons/pig-tail.svg'];
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(SHELL); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // 스크립트 API는 그대로 통과
  // 네트워크 먼저, 안 되면 저장본
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(function (r) {
    var copy = r.clone();
    caches.open(CACHE).then(function (c) { c.put(e.request, copy); });
    return r;
  }).catch(function () { return caches.match(e.request).then(function (m) { return m || caches.match('./index.html'); }); }));
});
