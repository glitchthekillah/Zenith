// Zenith Hub: the product catalog (with the latest downloads from GitHub releases) and "request for my device".
// Edit PRODUCTS to add or change what Hub shows; Hub picks it up on its next start, no app update needed.

// Platforms Hub knows: windows, mac, linux, android, androidtv.
// Each download: { platform, kind (exe, portable, msi, dmg, deb, rpm, appimage, tar, apk), match: regex on the release asset name }
// A product with `web` instead of downloads opens a website on every platform.
// Logos and screenshots are served from Catalogued's public site: /hub/<id>/icon.png and shot1.jpg, shot2.jpg, ...
const IMG = 'https://catalogued.glitchthekillah.com/hub/';
const art = (id, shots) => ({ icon: `${IMG}${id}/icon.png`, shots: Array.from({ length: shots }, (_, i) => `${IMG}${id}/shot${i + 1}.jpg`) });

export const PRODUCTS = [
  {
    id: 'zenith', ...art('zenith', 7), name: 'Zenithfin', repo: 'glitchthekillah/Zenith', color: ['#f6a33c', '#e0577b', '#6c3fd1'],
    tagline: 'Movies, shows, music, books and manga in one app.',
    about: 'A free app for your Jellyfin, Kavita and Seerr server: watch movies and shows, listen to music, read books and manga, and request new titles.',
    category: 'Media', featured: true,
    downloads: [
      { platform: 'windows', kind: 'exe', match: '_x64-setup\\.exe$' },
      { platform: 'windows', kind: 'portable', match: '_x64-portable\\.exe$' },
      { platform: 'linux', kind: 'deb', match: '_amd64\\.deb$' },
      { platform: 'linux', kind: 'appimage', match: '\\.AppImage$' },
      { platform: 'mac', kind: 'dmg', match: '\\.dmg$' },
      { platform: 'android', kind: 'apk', match: '_android\\.apk$' },
      { platform: 'androidtv', kind: 'apk', match: '_android\\.apk$' },
    ],
  },
  {
    id: 'zenithclipper', ...art('zenithclipper', 3), name: 'ZenithClipper', repo: 'glitchthekillah/ZenithClipper', color: ['#5be3c7', '#1f9bd1', '#173a8c'],
    tagline: 'Save the last moments of your game with one key.',
    about: 'A lightweight clipping app: it keeps a rolling buffer and saves a clip when you press the hotkey.',
    category: 'Gaming',
    downloads: [
      { platform: 'windows', kind: 'exe', match: '_x64-setup\\.exe$' },
      { platform: 'windows', kind: 'portable', match: '_x64-portable\\.zip$' },
      { platform: 'linux', kind: 'deb', match: '_amd64\\.deb$' },
      { platform: 'linux', kind: 'appimage', match: '\\.AppImage$' },
      { platform: 'linux', kind: 'tar', match: '-linux-x64\\.tar\\.gz$' },
      { platform: 'mac', kind: 'dmg', match: '\\.dmg$' },
    ],
  },
  {
    id: 'zenithoverdrive', ...art('zenithoverdrive', 5), name: 'ZenithOverdrive', repo: 'glitchthekillah/ZenithOverdrive', color: ['#c6ff4d', '#2fbf4a', '#0d5c2c'],
    tagline: 'Gaming mode for Windows in one tap.',
    about: 'Switches your PC between Gaming and Normal mode: closes what you don\'t need, frees memory and gets out of the way.',
    category: 'Gaming',
    downloads: [
      { platform: 'windows', kind: 'exe', match: '^ZenithOverdrive\\.exe$' },
    ],
  },
  {
    id: 'catalogued', ...art('catalogued', 2), name: 'Zenith Catalogued', color: ['#ffe08a', '#f5b82e', '#a0661a'],
    tagline: 'Rate and track everything you watch, play, read and listen to.',
    about: 'One place for anime, shows, movies, games, manga, books and music, with its own play tracker (the Zenith Tracker) for Spotify, YouTube Music and more.',
    category: 'Media', web: 'https://catalogued.glitchthekillah.com',
    downloads: [
      { platform: 'windows', kind: 'exe', label: 'Zenith Tracker', url: 'https://catalogued.glitchthekillah.com/download/ZenithTracker.exe' },
      { platform: 'linux', kind: 'deb', label: 'Zenith Tracker', url: 'https://catalogued.glitchthekillah.com/download/ZenithTracker-Linux.deb' },
      { platform: 'linux', kind: 'appimage', label: 'Zenith Tracker', url: 'https://catalogued.glitchthekillah.com/download/ZenithTracker-x86_64.AppImage' },
      { platform: 'mac', kind: 'zip', label: 'Zenith Tracker', url: 'https://catalogued.glitchthekillah.com/download/ZenithTracker-Mac.zip' },
      { platform: 'android', kind: 'apk', label: 'Zenith Tracker', url: 'https://catalogued.glitchthekillah.com/download/ZenithTracker-Android.apk' },
    ],
  },
  {
    id: 'almighty', ...art('almighty', 1), name: 'The Almighty', color: ['#ffd27a', '#d18a2a', '#5a3410'],
    tagline: 'A Discord bot that does a bit of everything.',
    about: 'Music, anime, games, stats, TTS and more for your Discord server.',
    category: 'Discord', web: 'https://thealmightybot.com', downloads: [],
  },
  {
    id: 'zenithrpg', ...art('zenithrpg', 0), name: 'ZenithRPG', color: ['#f5d27a', '#c9962a', '#1a2a55'],
    tagline: 'A living fantasy world run by local AI.',
    about: 'A role-playing game where the world keeps going without you: people, towns, realms and wars, on your own PC with a phone app.',
    category: 'Games', comingSoon: true, downloads: [],
  },
];

const SIZE = (n) => !n ? null : n > 1e9 ? (n / 1e9).toFixed(1) + ' GB' : (n / 1e6).toFixed(0) + ' MB';

// Latest release of a public repo, cached at the edge for 15 minutes (no database writes)
async function latest(repo, env, ctx) {
  const key = new Request(`https://hub-cache.invalid/${repo}`);
  const cache = caches.default;
  const hit = await cache.match(key);
  if (hit) return hit.json();
  const headers = { 'User-Agent': 'ZenithHub', Accept: 'application/vnd.github+json' };
  if (env.GITHUB_TOKEN) headers.Authorization = 'Bearer ' + env.GITHUB_TOKEN;
  const r = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, { headers });
  const j = r.ok ? await r.json() : null;
  // GitHub often refuses its API to shared Cloudflare addresses without a token: read the public release pages then
  const out = j ? { tag: j.tag_name, published: j.published_at, notes: (j.body || '').slice(0, 4000), assets: (j.assets || []).map((a) => ({ name: a.name, url: a.browser_download_url, size: a.size })) } : await fromPages(repo);
  if (out) ctx.waitUntil(cache.put(key, new Response(JSON.stringify(out), { headers: { 'Cache-Control': 'max-age=900' } })));
  return out;
}

async function fromPages(repo) {
  const ua = { 'User-Agent': 'Mozilla/5.0 (ZenithHub)' };
  const r = await fetch(`https://github.com/${repo}/releases/latest`, { headers: ua, redirect: 'manual' });
  const tag = decodeURIComponent((r.headers.get('location') || '').split('/releases/tag/')[1] || '');
  if (!tag) return null;
  const html = await (await fetch(`https://github.com/${repo}/releases/expanded_assets/${encodeURIComponent(tag)}`, { headers: ua })).text();
  const assets = [];
  const re = /href="(\/[^"]+\/releases\/download\/[^"]+)"/g;
  for (let m; (m = re.exec(html));) {
    const url = 'https://github.com' + m[1], name = decodeURIComponent(m[1].split('/').pop());
    if (assets.some((a) => a.name === name)) continue;
    const near = html.slice(m.index, m.index + 1500).match(/>\s*([\d.]+) (KB|MB|GB)\s*</);
    const sz = near ? parseFloat(near[1]) * { KB: 1e3, MB: 1e6, GB: 1e9 }[near[2]] : 0;
    assets.push({ name, url, size: sz });
  }
  let notes = '', published = null;
  try {
    const feed = await (await fetch(`https://github.com/${repo}/releases.atom`, { headers: ua })).text();
    const e = feed.split('<entry>')[1] || '';
    published = (e.match(/<updated>([^<]+)</) || [])[1] || null;
    notes = ((e.match(/<content type="html">([\s\S]*?)<\/content>/) || [])[1] || '')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
      .replace(/<li>/g, '- ').replace(/<\/(p|li|h\d)>/g, '\n').replace(/<[^>]+>/g, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 4000);
  } catch {}
  return { tag, published, notes, assets };
}

export async function catalog(env, ctx) {
  const products = await Promise.all(PRODUCTS.map(async (p) => {
    const rel = p.repo ? await latest(p.repo, env, ctx).catch(() => null) : null;
    const downloads = [];
    for (const d of p.downloads) {
      if (d.url) { downloads.push({ platform: d.platform, kind: d.kind, label: d.label || null, url: d.url, name: d.url.split('/').pop(), size: null }); continue; }
      const a = rel?.assets.find((x) => new RegExp(d.match).test(x.name));
      if (a) downloads.push({ platform: d.platform, kind: d.kind, label: d.label || null, url: a.url, name: a.name, size: SIZE(a.size) });
    }
    const { repo, ...meta } = p;
    return { ...meta, version: rel?.tag?.replace(/^v/, '') || null, released: rel?.published || null, notes: rel?.notes || null, downloads };
  }));
  return { products, updated: new Date().toISOString() };
}

// "Request for my device": kept in KV (needs no database writes); the owner reads them at /v1/hub/requests
export async function request(body, env, ip) {
  if (!env.SESSIONS) throw new Error('no store');
  const app = String(body.app || '').slice(0, 40), platform = String(body.platform || '').slice(0, 20);
  if (!PRODUCTS.some((p) => p.id === app)) return { error: 'Unknown app.' };
  const day = new Date().toISOString().slice(0, 10);
  const limitKey = `hubreq-limit:${day}:${ip}`;
  const n = Number(await env.SESSIONS.get(limitKey)) || 0;
  if (n >= 5) return { error: "You've sent a few requests today already. Try again tomorrow." };
  const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').slice(0, max);
  const specs = {};
  for (const [k, v] of Object.entries(body.specs || {}).slice(0, 20)) specs[clean(k, 30)] = clean(v, 200);
  const rec = { app, platform, specs, note: clean(body.note, 500), at: new Date().toISOString() };
  await env.SESSIONS.put(`hubreq:${Date.now()}:${crypto.randomUUID().slice(0, 8)}`, JSON.stringify(rec), { expirationTtl: 180 * 86400 });
  await env.SESSIONS.put(limitKey, String(n + 1), { expirationTtl: 86400 });
  return { ok: true };
}

export async function requests(env) {
  const list = await env.SESSIONS.list({ prefix: 'hubreq:', limit: 500 });
  const out = [];
  for (const k of list.keys.slice(-200).reverse()) { const v = await env.SESSIONS.get(k.name, 'json'); if (v) out.push(v); }
  return out;
}
