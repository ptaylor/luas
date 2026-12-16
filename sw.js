// sw.js — Luas service worker.
//
// The app shell (page, styles, scripts, icons) is cached so the app opens
// offline. Live forecasts are deliberately never cached: a stale departure
// time is worse than an honest "offline" message. The forecast feed is
// cross-origin and left alone here.
//
// A service worker only runs over HTTPS or localhost — see README.md.

const VERSION = "v0.6";
const SHELL_CACHE = `luas-shell-${VERSION}`;

const SHELL_URLS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./js/app.js",
  "./js/luas.js",
  "./js/stops.js",
  "./icons/icon.svg",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-512-maskable.png",
  "./icons/icon-180.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_URLS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith("luas-shell-") && key !== SHELL_CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // leave the live feed to the page
  event.respondWith(shellRespond(request));
});

async function shellRespond(request) {
  const cache = await caches.open(SHELL_CACHE);
  const cached = await cache.match(request, { ignoreSearch: true });
  if (cached) return cached;
  try {
    const fresh = await fetch(request);
    if (fresh.ok) await cache.put(request, fresh.clone());
    return fresh;
  } catch {
    if (request.mode === "navigate") {
      const shell = await cache.match("./index.html");
      if (shell) return shell;
    }
    return new Response("Offline and not cached.", {
      status: 503,
      headers: { "Content-Type": "text/plain" },
    });
  }
}
