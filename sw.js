// Print Hub service worker — precaches the app shell so it works offline and
// stays installable. All paths resolve relative to this script's own location,
// so it works at a domain root or a GitHub Pages subpath.
const BASE = new URL('./', self.location)

function rel(path) {
  return new URL(path, BASE).href
}

const FALLBACK_PATHS = [
  '',
  'index.html',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable.png',
  'icons/apple-touch-icon.png',
]

let activeCache = 'printhub-shell'

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      let urls = FALLBACK_PATHS.map(rel)
      try {
        const response = await fetch(rel('precache.json'), { cache: 'no-store' })
        if (response.ok) {
          const manifest = await response.json()
          if (manifest && Array.isArray(manifest.urls) && manifest.urls.length > 0) {
            urls = manifest.urls.map((p) => rel(p))
            if (typeof manifest.version === 'string' && manifest.version) {
              activeCache = `printhub-${manifest.version}`
            }
          }
        }
      } catch {
        // No precache list (dev server). Known routes are enough to install.
      }
      const cache = await caches.open(activeCache)
      await Promise.all(
        urls.map(async (url) => {
          try {
            const response = await fetch(url)
            if (response.ok) await cache.put(url, response)
          } catch {
            // One missing file should not block the rest of the shell.
          }
        }),
      )
      await self.skipWaiting()
    })(),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys()
      await Promise.all(
        keys
          .filter((key) => key.startsWith('printhub-') && key !== activeCache)
          .map((key) => caches.delete(key)),
      )
      await self.clients.claim()
    })(),
  )
})

function isStaticAsset(url) {
  return (
    url.pathname.includes('/assets/') ||
    url.pathname.includes('/icons/') ||
    url.pathname.endsWith('.png') ||
    url.pathname.endsWith('.webmanifest') ||
    url.pathname.endsWith('.woff2') ||
    url.pathname.endsWith('.css') ||
    url.pathname.endsWith('.js') ||
    url.pathname.endsWith('.jpg') ||
    url.pathname.endsWith('.ico')
  )
}

async function currentCache() {
  const keys = await caches.keys()
  const named =
    keys.find((key) => key === activeCache) || keys.find((key) => key.startsWith('printhub-'))
  return caches.open(named || activeCache)
}

async function cachedNavigation(request) {
  const cache = await currentCache()
  const candidates = [request, rel(''), rel('index.html')]
  for (const candidate of candidates) {
    const hit = await cache.match(candidate)
    if (hit) return hit
  }
  const shell = (await cache.match(rel(''))) || (await cache.match(rel('index.html')))
  if (shell) return shell
  return new Response(
    'Print Hub is not available offline yet. Open it once while you have a signal.',
    { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } },
  )
}

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return

  // Navigations: network first so deploys show up, cache fallback offline.
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request)
          if (response.ok) {
            const cache = await currentCache()
            await cache.put(request, response.clone())
          }
          return response
        } catch {
          return cachedNavigation(request)
        }
      })(),
    )
    return
  }

  // Static assets: cache first, fill the cache on first use.
  if (!isStaticAsset(url)) return

  event.respondWith(
    (async () => {
      const cache = await currentCache()
      const cached = await cache.match(request)
      if (cached) return cached
      try {
        const response = await fetch(request)
        if (response.ok) await cache.put(request, response.clone())
        return response
      } catch {
        return new Response('', { status: 504 })
      }
    })(),
  )
})