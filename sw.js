const CACHE_NAME = "mininotes-v11";
const ASSETS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./styles/app.css",
  "./fonts/terminess-regular.woff2",
  "./fonts/terminess-bold.woff2",
  "./icons/icon.svg",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./src/main.js",
  "./src/db.js",
  "./src/records.js",
  "./src/github.js",
  "./src/zettel.js",
  "./src/td.js",
  "./src/tdm.js",
  "./src/habits.js",
  "./src/markdown.js",
  "./src/ui/modals.js",
  "./src/ui/tagFilter.js",
  "./src/ui/notesView.js",
  "./src/ui/tasksView.js",
  "./src/ui/habitsView.js",
  "./src/ui/syncModal.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // Never intercept GitHub API calls — sync is always explicit & live.
  if (url.origin !== self.location.origin) return;

  // Network-first for app assets so updates arrive automatically, with instant offline cache fallback.
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || caches.match("./index.html")))
  );
});
