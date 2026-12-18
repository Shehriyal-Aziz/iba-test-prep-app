// IBA MCQ Prep — service worker
// Strategy: NETWORK-FIRST. When online you always get the newest app.js / JSON /
// HTML (so new MCQs show up right after a Vercel deploy); every successful
// response is cached, and when offline the cached copy is used.
// BUILD_ID is replaced by vercel.json's buildCommand on EVERY deploy (git commit
// id). So each push = new sw.js bytes = browser installs the new worker, which
// deletes ALL old caches on activate. Locally it stays "dev" (no replacement).
const BUILD_ID = "__BUILD_ID__";
const CACHE_NAME = "iba-mcq-" + BUILD_ID;
const CORE = [
  "./",
  "./index.html",
  "./app.js",
  "./style.css",
  "./manifest.json",
  "./icon-192.png",
  "./icon-512.png",
  "./subject/english/english.html",
  "./subject/english/iba-mcqs.json",
  "./subject/math/math.html",
  "./subject/math/math.json",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      // allSettled: one missing file must NOT make the whole install fail
      .then((cache) => Promise.allSettled(CORE.map((url) => cache.add(url))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      // wipe EVERY old cache (any name), keep only this build's cache
      const keys = await caches.keys();
      const old = keys.filter((k) => k !== CACHE_NAME);
      await Promise.all(old.map((k) => caches.delete(k)));
      await self.clients.claim();
      // An update just replaced an older version -> refresh the open pages
      // right away (works even if the page itself is still the old app.js).
      if (old.length) {
        const wins = await self.clients.matchAll({ type: "window" });
        wins.forEach((c) => c.navigate(c.url).catch(() => {}));
      }
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  if (new URL(req.url).origin !== self.location.origin) return; // only our own files

  event.respondWith(
    fetch(req, { cache: "no-cache" })
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return res;
      })
      .catch(() =>
        caches.match(req, { ignoreSearch: true }).then(
          (hit) =>
            hit ||
            (req.mode === "navigate" ? caches.match("./index.html") : undefined),
        ),
      ),
  );
});
