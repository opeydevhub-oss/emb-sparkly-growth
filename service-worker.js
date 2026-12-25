"use strict";

// Vite bundles application modules into hashed assets under /assets. Do not
// precache the old source paths (assets/js/app.js, auth.js, login.js): those
// files are not present in the production dist folder and would make
// cache.addAll() reject the entire install, leaving an older worker active.
const CACHE_NAME = "emb-growth-shell-v21";
const BASE_PATH = new URL(".", self.registration.scope).pathname;
const APP_SHELL = [
  BASE_PATH,
  `${BASE_PATH}index.html`,
  `${BASE_PATH}login.html`,
  `${BASE_PATH}assets/icon.svg`,
  `${BASE_PATH}assets/css/app.css`,
  `${BASE_PATH}manifest.webmanifest`
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  // Always prefer the latest HTML so dashboard fixes and theme controls are not
  // trapped behind an old cached page. Keep the cached shell as an offline fallback.
  if (request.mode === "navigate" || request.destination === "document") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => caches.match(request).then((cached) => cached || caches.match(`${BASE_PATH}index.html`)))
    );
    return;
  }

  // JavaScript and CSS must check the network first. Vite's hashed modules are
  // intentionally not precached; cache successful network responses only.
  if (request.destination === "script" || request.destination === "style") {
    event.respondWith(
      fetch(request, { cache: "no-store" })
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => caches.match(request, { ignoreSearch: true }))
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      });
    })
  );
});
