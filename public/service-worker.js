"use strict";

const CACHE_NAME = "emb-growth-shell-v8";
const BASE_PATH = new URL(".", self.registration.scope).pathname;
const APP_SHELL = [
  BASE_PATH,
  `${BASE_PATH}index.html`,
  `${BASE_PATH}login.html`,
  `${BASE_PATH}assets/icon.svg`,
  `${BASE_PATH}assets/css/app.css`,
  `${BASE_PATH}assets/js/app.js`,
  `${BASE_PATH}assets/js/auth.js`,
  `${BASE_PATH}assets/js/login.js`,
  `${BASE_PATH}manifest.webmanifest`
];

async function networkFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetch(request, { cache: "no-cache" });
    if (response.ok) await cache.put(request, response.clone());
    return response;
  } catch {
    const cached = await cache.match(request);
    if (cached) return cached;
    throw new Error("This page asset is unavailable while offline.");
  }
}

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

  // Always fetch navigation, JavaScript and CSS from the network first. This
  // prevents an installed PWA from keeping an old dashboard build indefinitely.
  const isAppCode = request.destination === "script" ||
    request.destination === "style" ||
    /\\.(?:m?js|css)$/.test(url.pathname);

  if (request.mode === "navigate" || request.destination === "document" || isAppCode) {
    event.respondWith(networkFirst(request));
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
