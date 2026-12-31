// Keeps this program's files, so that it starts without a network. `kon ship web` writes the names and SUM, which is made
// from the files: when one of them changes, all are fetched again, and used from the next start on.
const SUM = '@SUM@', FILES = [@FILES@];
const own = `${self.registration.scope} `, store = own + SUM;

self.addEventListener('install', event => event.waitUntil((async () => {
    const files = await caches.open(store);
    await files.addAll(FILES.map(name => new Request(name, { cache: 'reload' })));
})()));
self.addEventListener('activate', event => event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith(own) && name !== store) await caches.delete(name);
})()));
self.addEventListener('fetch', event => {
    if (event.request.method !== 'GET') return;
    event.respondWith((async () => {
        const files = await caches.open(store);
        return await files.match(event.request, { ignoreSearch: true }) ?? fetch(event.request);
    })());
});
