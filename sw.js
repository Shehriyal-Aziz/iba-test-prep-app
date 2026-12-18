// IBA MCQ Prep — service worker
// Strategy: NETWORK-FIRST. When online you always get the newest app.js / JSON /
// HTML (so new MCQs show up right after a Vercel deploy); every successful
// response is cached, and when offline the cached copy is used.
const CACHE_NAME = "iba-mcq-v1"; // bump only if you change the CORE list below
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
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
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
