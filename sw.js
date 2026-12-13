// Modo offline: guarda os arquivos do app no aparelho.
// Ao mudar o app, aumente a VERSAO para os aparelhos baixarem a nova versão.
const VERSAO = 'financas-v11';
const ARQUIVOS = [
  './', './index.html', './css/estilo.css', './js/db.js', './js/firebase-config.js', './js/sync.js', './js/app.js',
  './manifest.webmanifest', './icones/icone.svg', './icones/icone-192.png', './icones/icone-512.png',
];
// Arquivos de fora que nunca mudam: biblioteca do Firebase e a fonte (letra) do app
const DE_FORA = ['https://www.gstatic.com/firebasejs/', 'https://fonts.googleapis.com/', 'https://fonts.gstatic.com/'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSAO).then(c => c.addAll(ARQUIVOS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSAO).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = e.request.url;
  // Firebase e fonte: guarda uma cópia para abrir sem internet
  if (DE_FORA.some(u => url.startsWith(u))) {
    e.respondWith(caches.match(e.request).then(r => r || fetch(e.request).then(resp => {
      const copia = resp.clone();
      caches.open(VERSAO).then(c => c.put(e.request, copia));
      return resp;
    })));
    return;
  }
  if (!url.startsWith(self.location.origin)) return;
  // Arquivos do app: tenta a internet primeiro (pega atualizações); sem internet, usa a cópia guardada.
  e.respondWith(
    fetch(e.request).then(r => {
      const copia = r.clone();
      caches.open(VERSAO).then(c => c.put(e.request, copia));
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('./index.html')))
  );
});
