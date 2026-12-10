// Zenith Catalogued inside the app: your lists, what's next, your listening, rating anything you watch,
// and finished movies and episodes marked watched there by themselves. It's the same Zenith account,
// so there's nothing extra to sign in to.
import { $, $$, esc, icon, route, toast, modal, http, settings, save, plural } from './core.js';
import * as jf from './jellyfin.js';
import { account } from './account.js';

const SITE = 'https://catalogued.glitchthekillah.com', API = SITE + '/api';
settings.catalogued = Object.assign({ track: true }, settings.catalogued || {});
export const ready = () => account.signedIn;
const call = (path, opts = {}) => http(API + path, { ...opts, headers: { ...(opts.headers || {}), Authorization: 'Bearer ' + account.token } });
let ME = null;
async function me() { if (!ME) ME = await call('/me').catch(() => null); return ME?.handle ? ME : null; }

const KINDS = [['Anime', 'Anime'], ['TV', 'TV'], ['Movie', 'Movies'], ['Game', 'Games'], ['Manga', 'Manga'], ['Book', 'Books'], ['Album', 'Music']];
const STATUS = { Watching: 'Watching', Rewatching: 'Rewatching', Finished: 'Finished', Completed: 'Completed', Paused: 'Paused', Dropped: 'Dropped', Planning: 'Plan to watch', Owned: 'Owned' };
const word = (st, ty) => (st === 'Completed' && ['Movie', 'TV'].includes(ty) ? 'Finished' : ty === 'Game' && st === 'Watching' ? 'Playing' : ['Manga', 'Book'].includes(ty) && st === 'Watching' ? 'Reading' : ty === 'Album' && st === 'Watching' ? 'Listening' : STATUS[st] || st);
const sc = (v) => (v == null ? '' : `<span class="cat-sc">${(+v).toFixed(1)}</span>`);
// Mature images (Steam's content flags, AniList's adult flag) are blurred with an eye to reveal; Settings > General turns it off
const blurMature = (x) => x?.mature && settings.app.matureBlur !== false;
const VEIL = '<button class="cz-veil" data-cz-reveal title="Mature image. Click to show"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg><span>Mature</span></button>';
const cover = (x, href, extra = '') => `<a class="card" ${href}><div class="art${blurMature(x) ? ' cz-mature' : ''}">${x.cover ? `<img loading="lazy" src="${esc(x.cover)}" alt="">` : `<span class="ph">${esc(x.t || '')}</span>`}${blurMature(x) ? VEIL : ''}${extra}</div><div class="meta"><b>${esc(x.t || '')}</b><small>${esc([x.yr, x.ty].filter(Boolean).join(' · '))}</small></div></a>`;
const signIn = () => `<div class="empty"><h2>Sign in to your Zenith account</h2><p>Zenith Catalogued uses the same account: your lists, ratings and listening, right here.</p><button class="btn gold" data-acc-open="in">Sign in</button></div>`;

const abs = (u) => (!u ? '' : u.startsWith('/') ? SITE + u : u);
const bar = (p) => `<i class="cz-bar"><i style="width:${Math.max(2, Math.min(100, p * 100)).toFixed(1)}%"></i></i>`;
let LIST = null; const ZF = {};
// Your Catalogued ratings on Zenithfin's posters: "You rated 9.0" with stars
let MINE = null, mineAt = 0, mineBusy = null;
async function mine() {
  if (MINE && Date.now() - mineAt < 120e3) return MINE;
  if (!mineBusy) mineBusy = (async () => { const m = await me(); if (!m) return new Map(); const sc = await call(`/myscores${MINE === false ? '?fresh=1' : ''}`).catch(() => ({})); MINE = new Map(Object.entries(sc || {}).filter(([, v]) => v?.score != null).map(([k, v]) => [k, { v: +v.score, part: !!v.partial }])); mineAt = Date.now(); return MINE; })().finally(() => { mineBusy = null; });
  return mineBusy;
}
export async function decorateRatings() {
  if (!ready() || settings.app.catBadges === false) return;
  const cards = document.querySelectorAll('.card[data-ck]:not([data-cr])'); if (!cards.length) return;
  const map = await mine().catch(() => null); if (!map) return;
  cards.forEach((c) => { c.dataset.cr = '1'; const x = map.get(c.dataset.ck); const art = c.querySelector('.art'); if (!x || !art) return; const v = x.v; art.insertAdjacentHTML('beforeend', `<span class="cat-you${x.part ? ' part' : ''}" title="${x.part ? 'Your rating so far: not every season is rated yet' : 'Your rating on Catalogued'}"><small>${x.part ? 'Rated so far' : 'You rated'}</small><b>${v.toFixed(1)}</b>${starRow(v)}</span>`); });
}
{ let t = 0; new MutationObserver(() => { clearTimeout(t); t = setTimeout(decorateRatings, 250); }).observe(document.documentElement, { childList: true, subtree: true }); } // the profile, kept while you move between tabs

route('catalogued', async (tab = '', kind = '', st = '') => {
  tab = String(tab).split('?')[0];
  if (!ready()) return signIn();
  const m = await me();
  if (!m) return `<div class="empty"><h2>Set up Catalogued</h2><p>Pick a username on Catalogued once, then everything shows up here.</p><button class="btn gold" data-open="${SITE}">Open Catalogued</button></div>`;
  if (!tab) tab = 'next';
  const u = LIST && LIST.handle === m.handle && Date.now() - LIST.at < 60e3 ? LIST : (LIST = Object.assign(await call(`/u/${encodeURIComponent(m.handle)}`).catch(() => ({ items: [] })), { at: Date.now() }));
  const items = u.items || [], rated = items.filter((i) => i.score != null);
  const avg = rated.length ? rated.reduce((a, i) => a + +i.score, 0) / rated.length : null;
  const now = items.filter((i) => i.status === 'Watching').sort((a, b) => (b.updated || 0) - (a.updated || 0));
  const bg = abs(u.banner) || now[0]?.cover || items[0]?.cover || '';
  const TABS = [['next', 'Up next', 'play'], ['lists', 'My lists', 'grid'], ['listening', 'Listening', 'music']];
  const hero = `<section class="cz-hero">${bg ? `<div class="cz-bg" style="background-image:url('${esc(bg)}')"></div>` : ''}
    <div class="cz-id">${u.avatar ? `<img class="cz-av" src="${esc(abs(u.avatar))}" alt="">` : `<span class="cz-av">${esc(m.handle[0].toUpperCase())}</span>`}
      <div><small>Your Catalogued</small><h1>${esc(m.handle)}</h1></div>
      <button class="btn small" data-open="${SITE}/u/${encodeURIComponent(m.handle)}">${icon('link')} Profile</button></div>
    <div class="cz-stats"><span><b>${items.length.toLocaleString()}</b>on lists</span><span><b>${now.length}</b>in progress</span><span><b>${rated.length.toLocaleString()}</b>rated</span><span><b>${avg == null ? '–' : avg.toFixed(1)}</b>average score</span></div>
    <nav class="cz-tabs">${TABS.map(([k, l, ic]) => `<a class="${k === tab ? 'on' : ''}" href="#/catalogued/${k}">${icon(ic)}${l}</a>`).join('')}</nav></section>`;

  if (tab === 'next') {
    const d = await call(`/watch?user=${encodeURIComponent(m.handle)}&m=upnext`).catch(() => ({ shows: [] }));
    if (!d.shows.length) return hero + '<div class="empty"><h2>Nothing in progress</h2><p>Shows and anime you\'re watching show up here with the next episode.</p></div>';
    const [first, ...rest] = d.shows;
    const it = (x) => items.find((i) => i.key === x.key) || {};
    const acts = (x) => `${jf.ready() && x.key.startsWith('tmdb-tv') ? `<button class="btn gold" data-cat-play="${esc(x.key)}" data-t="${esc(x.t)}">${icon('play')} Play</button>` : ''}<button class="btn" data-cat-plus="${esc(x.key)}">${icon('check')} Watched it</button><button class="btn" data-cat-rate>${icon('star')} Rate</button>`;
    const prog = (x) => { const i = it(x); return i.total ? `${bar((i.progress || 0) / i.total)}<small>${i.progress || 0} of ${i.total} episodes${x.left > 1 ? ` · ${x.left} to go` : ''}</small>` : `<small>${x.left > 1 ? `${x.left} episodes to go` : 'Last one out'}</small>`; };
    const feat = `<article class="cz-feat${blurMature(first) ? ' cz-mature' : ''}" data-cat-key="${esc(first.key)}" data-cat-t="${esc(first.t)}" data-cat-ty="${esc(first.ty)}">${blurMature(first) ? VEIL : ''}${first.cover ? `<div class="cz-fbg" style="background-image:url('${esc(first.cover)}')"></div><img src="${esc(first.cover)}" alt="">` : ''}
      <div class="cz-ftext"><small class="cz-eyebrow">Pick up where you left off</small><h2>${esc(first.t)}</h2><p class="cz-next">Next: <b>${esc(first.next)}</b></p>${prog(first)}<div class="cz-acts">${acts(first)}</div></div></article>`;
    const cards = rest.map((x) => `<article class="cz-tile${blurMature(x) ? ' cz-mature' : ''}" data-cat-key="${esc(x.key)}" data-cat-t="${esc(x.t)}" data-cat-ty="${esc(x.ty)}">${blurMature(x) ? VEIL : ''}${x.cover ? `<img src="${esc(x.cover)}" alt="" loading="lazy">` : '<span class="ph"></span>'}
      <div><b>${esc(x.t)}</b><span class="cz-next">${esc(x.next)}</span>${prog(x)}<div class="cz-acts">${acts(x).replaceAll('class="btn', 'class="btn small')}</div></div></article>`).join('');
    return hero + feat + (cards ? `<h3 class="cz-h">Also watching <small>${rest.length}</small></h3><div class="cz-tiles">${cards}</div>` : '');
  }

  if (tab === 'lists') {
    const have = KINDS.filter(([k]) => items.some((i) => i.ty === k));
    if (!kind || !have.some(([k]) => k === kind)) kind = have[0]?.[0] || 'Anime';
    const its = items.filter((i) => i.ty === kind), order = ['Watching', 'Rewatching', 'Finished', 'Completed', 'Paused', 'Planning', 'Dropped', 'Owned'];
    const sts = order.filter((s) => its.some((i) => i.status === s));
    if (!sts.includes(st)) st = sts[0] || '';
    const shown = its.filter((i) => i.status === st).sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || (b.updated || 0) - (a.updated || 0));
    const rail = `<aside class="cz-rail">${have.map(([k, l]) => `<a class="${k === kind ? 'on' : ''}" href="#/catalogued/lists/${k}"><span>${l}</span><small>${items.filter((i) => i.ty === k).length}</small></a>`).join('')}</aside>`;
    const pills = `<div class="cz-pills">${sts.map((s) => `<a class="${s === st ? 'on' : ''}" href="#/catalogued/lists/${kind}/${s}">${word(s, kind)} <small>${its.filter((i) => i.status === s).length}</small></a>`).join('')}</div>`;
    const card = (i) => `<a class="cz-poster" href="#/catalogued/lists/${kind}/${st}" data-cat-key="${esc(i.key)}" data-cat-t="${esc(i.t)}" data-cat-ty="${esc(i.ty)}" data-cat-rate title="${esc(i.t)}">
      <span class="cz-art${blurMature(i) ? ' cz-mature' : ''}">${i.cover ? `<img loading="lazy" src="${esc(i.cover)}" alt="">` : `<span class="ph">${esc(i.t || '')}</span>`}${blurMature(i) ? VEIL : ''}${i.score != null ? `<em class="cz-score">${(+i.score).toFixed(1)}</em>` : ''}${i.fav ? `<em class="cz-fav">${icon('heart')}</em>` : ''}<span class="cz-hover">${icon('star')} Rate</span>${i.total && i.progress && i.progress < i.total ? bar(i.progress / i.total) : ''}</span>
      <b>${esc(i.t || '')}</b><small>${esc([i.yr, i.total && i.progress < i.total ? `${i.progress || 0}/${i.total}` : ''].filter(Boolean).join(' · '))}</small></a>`;
    // Search, sort and genre, all instant (no reload)
    const genres = [...new Set(its.filter((i) => i.status === st).flatMap((i) => i.genres || []))].sort();
    const F = (ZF[kind + st] ||= { q: '', sort: 'score', genre: '' });
    const SORTS = [['score', 'Highest score'], ['low', 'Lowest score'], ['title', 'Title A to Z'], ['year', 'Newest release'], ['old', 'Oldest release'], ['updated', 'Recently updated']];
    const list = () => { const q = F.q.trim().toLowerCase(); const l = shown.filter((i) => (!q || (i.t || '').toLowerCase().includes(q)) && (!F.genre || (i.genres || []).includes(F.genre)));
      const by = { score: (a, b) => (b.score ?? -1) - (a.score ?? -1), low: (a, b) => (a.score ?? 99) - (b.score ?? 99), title: (a, b) => (a.t || '').localeCompare(b.t || ''), year: (a, b) => (b.yr || 0) - (a.yr || 0), old: (a, b) => (a.yr || 9999) - (b.yr || 9999), updated: (a, b) => (b.updated || 0) - (a.updated || 0) }[F.sort];
      return l.sort((a, b) => by(a, b) || (b.updated || 0) - (a.updated || 0)); };
    const gridHTML = () => { const l = list(); return l.length ? l.map(card).join('') : '<div class="empty" style="grid-column:1/-1"><h2>No matches</h2><p>Try another search or genre.</p></div>'; };
    setTimeout(() => {
      const g = $('#czgrid'), cnt = $('#czcount'); if (!g) return;
      const repaint = () => { g.innerHTML = gridHTML(); cnt.textContent = `${list().length.toLocaleString()} shown`; };
      $('#czq').oninput = (e) => { F.q = e.target.value; repaint(); };
      $('#czbar').addEventListener('pick', (e) => { const n = e.target.dataset.name; F[n] = e.detail; repaint(); });
    }, 0);
    const bar = `<div class="cz-bar" id="czbar"><label class="cz-search">${icon('search')}<input id="czq" placeholder="Search ${esc(word(st, kind).toLowerCase())}" value="${esc(F.q)}"></label>
      <span class="cz-sel">${picker('sort', SORTS, F.sort)}</span>${genres.length ? `<span class="cz-sel">${picker('genre', [['', 'All genres'], ...genres.map((x) => [x, x])], F.genre)}</span>` : ''}<span class="cz-count" id="czcount">${list().length.toLocaleString()} shown</span></div>`;
    const grid = gridHTML();
    return hero + `<div class="cz-lists">${rail}<div>${pills}${shown.length ? `${bar}<div class="cz-grid" id="czgrid">${grid}</div>` : '<div class="empty"><h2>Nothing here yet</h2></div>'}</div></div>`;
  }

  // ── Listening: the same picture as on the site, with covers and artist photos ──
  const range = ['week', 'month', 'year', 'all'].includes(kind) || /^\d{4}$/.test(kind) ? kind : 'month';
  const d = await call(`/listening?user=${encodeURIComponent(m.handle)}&range=${range}&n=10&tz=${new Date().getTimezoneOffset()}`).catch(() => null);
  const ranges = [['week', 'This week'], ['month', 'This month'], ['year', 'Last 12 months'], ['all', 'All time'], ...((d?.years || []).map((y) => [String(y.y), String(y.y)]))];
  const seg = `<div class="lz-range">${ranges.map(([k, l]) => `<a class="${k === range ? 'on' : ''}" href="#/catalogued/listening/${k}">${l}</a>`).join('')}</div>`;
  if (!d || !d.total?.n) return hero + seg + '<div class="empty"><h2>Nothing played yet</h2><p>Play music in Zenith (signed in) or install the Zenith Tracker, and it lands here.</p><button class="btn gold" data-open="' + SITE + '/tracker">Get the tracker</button></div>';
  const plays = (n) => `${n.toLocaleString()} ${n === 1 ? 'play' : 'plays'}`, hrs = Math.round((d.total.ms || 0) / 3.6e6);
  // Streak: days in a row up to today (or yesterday) with something played
  const dayset = new Set((d.days || []).map((x) => x.d)), iso = (t) => new Date(t - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  let streak = 0, t = Date.now(); if (!dayset.has(iso(t))) t -= 864e5; while (dayset.has(iso(t))) { streak++; t -= 864e5; }
  const clock = Array.from({ length: 24 }, (_, h) => (d.clock || []).find((x) => x.h === h)?.n || 0), cmax = Math.max(1, ...clock), busy = clock.indexOf(Math.max(...clock));
  const hr = (h) => `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`;
  const months = (d.months || []).slice(-12), mmax = Math.max(1, ...months.map((x) => x.n));
  const mname = (s) => new Date(s + '-15').toLocaleDateString(undefined, { month: 'short' });
  const site = (k, r) => `${SITE}/u/${encodeURIComponent(m.handle)}/music/${k === 'artist' ? `artist/${encodeURIComponent(r.name)}` : `track/${encodeURIComponent(r.artist)}/${encodeURIComponent(k === 'track' ? r.name : r.name)}`}`;
  const art = (k, r, cls) => `<span class="${cls}${k === 'artist' ? ' round' : ''}" data-lz-ar="${esc(k === 'artist' ? r.name : r.artist || '')}" data-lz-tr="${esc(k === 'track' ? r.name : '')}" data-lz-al="${esc(k === 'album' ? r.name : '')}">${icon(k === 'artist' ? 'user' : 'music')}</span>`;
  const ranks = (rows, k) => { const mx = rows[0]?.n || 1; return rows.map((r, i) => `<button class="lz-row" data-open="${esc(k === 'album' ? `${SITE}/u/${encodeURIComponent(m.handle)}/music/artist/${encodeURIComponent(r.artist)}` : site(k, r))}"><span class="lz-n">${i + 1}</span>${art(k, r, 'lz-th')}<span class="lz-t"><b>${esc(r.name)}</b>${k !== 'artist' ? `<small>${esc(r.artist || '')}</small>` : ''}<i class="lz-bar"><i style="width:${(r.n / mx) * 100}%"></i></i></span><span class="lz-c">${r.n.toLocaleString()}</span></button>`).join(''); };
  const ago = (t) => { const s = Date.now() / 1000 - t; return s < 3600 ? `${Math.max(1, Math.round(s / 60))}m ago` : s < 86400 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago`; };
  const top = [['artist', d.artists[0], 'Top artist'], ['album', d.albums[0], 'Top album'], ['track', d.tracks[0], 'Top song']].filter((x) => x[1]);
  setTimeout(lzArt, 0);
  return hero + seg + `<div class="lz">
    <div class="lz-stats"><div><b>${d.total.n.toLocaleString()}</b><span>Plays</span></div><div><b>${hrs.toLocaleString()}</b><span>${hrs === 1 ? 'Hour' : 'Hours'}</span></div><div><b>${(d.total.artists || 0).toLocaleString()}</b><span>Artists</span></div><div><b>${(d.total.tracks || 0).toLocaleString()}</b><span>Songs</span></div><div><b>${streak}</b><span>Day streak</span></div><div><b>${Math.max(...clock) ? hr(busy) : '–'}</b><span>Busiest hour</span></div></div>
    <div class="lz-hi">${top.map(([k, r, l]) => `<button class="lz-card" data-open="${esc(k === 'album' ? `${SITE}/u/${encodeURIComponent(m.handle)}/music/artist/${encodeURIComponent(r.artist)}` : site(k, r))}">${art(k, r, 'lz-cart')}<span class="lz-ct"><small>${l}</small><b>${esc(r.name)}</b>${k !== 'artist' && r.artist ? `<span>${esc(r.artist)}</span>` : ''}<em>${plays(r.n)}</em></span></button>`).join('')}</div>
    <div class="lz-cols"><section class="lz-box"><h3>Top artists</h3>${ranks(d.artists, 'artist')}</section><section class="lz-box"><h3>Top songs</h3>${ranks(d.tracks, 'track')}</section><section class="lz-box"><h3>Top albums</h3>${ranks(d.albums, 'album')}</section></div>
    <div class="lz-cols two"><section class="lz-box"><h3>When you listen</h3><div class="lz-clock">${clock.map((n, h) => `<i title="${hr(h)}: ${plays(n)}" style="--h:${(n / cmax) * 100}%" class="${h === busy && n ? 'peak' : ''}"></i>`).join('')}</div><div class="lz-axis"><span>12 AM</span><span>6 AM</span><span>12 PM</span><span>6 PM</span><span>11 PM</span></div></section>
      <section class="lz-box"><h3>Plays by month</h3><div class="lz-months">${months.map((x) => `<span><i style="--h:${(x.n / mmax) * 100}%" title="${plays(x.n)}"></i><small>${mname(x.m)}</small></span>`).join('')}</div></section></div>
    <section class="lz-box"><h3>Recently played</h3><div class="lz-recent">${(d.recent || []).slice(0, 12).map((p) => `<button class="lz-rp" data-open="${esc(site('track', { name: p.track, artist: p.artist }))}">${art('track', { name: p.track, artist: p.artist }, 'lz-th')}<span class="lz-t"><b>${esc(p.track)}</b><small>${esc(p.artist)}</small></span><span class="lz-when">${ago(p.ts)}</span></button>`).join('')}</div></section>
    ${d.loved?.length ? `<section class="lz-box"><h3>Loved songs</h3><div class="lz-recent">${d.loved.slice(0, 8).map((l) => `<button class="lz-rp" data-open="${esc(site('track', { name: l.track, artist: l.artist }))}">${art('track', { name: l.track, artist: l.artist }, 'lz-th')}<span class="lz-t"><b>${esc(l.track)}</b><small>${esc(l.artist)}</small></span>${icon('heart', 'lz-heart')}</button>`).join('')}</div></section>` : ''}
  </div>`;
});
// Covers and artist photos for the Listening tab (from Catalogued, which asks Deezer)
const LZ = new Map();
function lzArt() {
  for (const el of document.querySelectorAll('[data-lz-ar]:not([data-done])')) {
    el.dataset.done = 1; const k = `${el.dataset.lzAr}|${el.dataset.lzTr}|${el.dataset.lzAl}`;
    if (!LZ.has(k)) LZ.set(k, call(`/art?artist=${encodeURIComponent(el.dataset.lzAr)}&track=${encodeURIComponent(el.dataset.lzTr)}&album=${encodeURIComponent(el.dataset.lzAl)}`).then((x) => x.url || '').catch(() => ''));
    LZ.get(k).then((u) => { if (u) { el.innerHTML = `<img src="${esc(u)}" alt="" loading="lazy">`; el.classList.add('has'); } });
  }
}

// ── Rate or update anything (also from movie and show pages) ────────────
// ── The Catalogued editor, the same one as on the site: status, score with stars, progress, dates,
// rewatches, per-season scores for shows, a note, spoilers, private, favourite ──
const STAR = '<svg viewBox="0 0 24 24"><path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4-4.7-4.4 6.4-.8z"/></svg>';
export const starRow = (v) => `<span class="cz-stars" aria-label="${v == null ? 'Not rated' : `${(+v).toFixed(1)} out of 10`}"><span>${STAR.repeat(5)}</span><span class="on" style="width:${v == null ? 0 : v * 10}%">${STAR.repeat(5)}</span></span>`;
const tone = (v) => (v == null ? '' : v >= 8 ? 'hi' : v >= 6 ? 'mid' : v >= 4 ? 'lo' : 'bad');
const STCOL = { Watching: '#5ee39a', Rewatching: '#7fc8ff', Finished: '#ffb547', Completed: '#8c6bff', Planning: '#a7a4bb', Paused: '#ffd36b', Dropped: '#ff6b7a', Owned: '#ff6fa5' };
// A dropdown in Zenith's style (the system one can't be styled on Windows)
function picker(name, options, value) {
  return `<div class="zpick" data-name="${name}"><input type="hidden" name="${name}" value="${esc(value)}"><button type="button" class="zpick-btn" aria-haspopup="listbox"><i style="background:${STCOL[value] || 'var(--mute)'}"></i><span>${esc(options.find((o) => o[0] === value)?.[1] || '')}</span>${icon('chevron')}</button>
    <div class="zpick-list" role="listbox" hidden>${options.map(([v, l]) => `<button type="button" role="option" data-v="${esc(v)}" class="${v === value ? 'on' : ''}"><i style="background:${STCOL[v] || 'var(--mute)'}"></i>${esc(l)}${v === value ? icon('check') : ''}</button>`).join('')}</div></div>`;
}
document.addEventListener('click', (e) => {
  const btn = e.target.closest('.zpick-btn'), opt = e.target.closest('.zpick-list [data-v]');
  for (const l of document.querySelectorAll('.zpick-list:not([hidden])')) if (!l.parentElement.contains(e.target) || opt) l.hidden = true;
  if (btn) { const l = btn.nextElementSibling; l.hidden = !l.hidden; return; }
  if (opt) {
    const p = opt.closest('.zpick'), v = opt.dataset.v; p.querySelector('input').value = v;
    p.querySelector('.zpick-btn span').textContent = opt.textContent; p.querySelector('.zpick-btn i').style.background = STCOL[v] || 'var(--mute)';
    p.querySelectorAll('[data-v]').forEach((o) => { o.classList.toggle('on', o === opt); o.querySelector('.i')?.remove(); }); opt.insertAdjacentHTML('beforeend', icon('check'));
    p.dispatchEvent(new CustomEvent('pick', { bubbles: true, detail: v }));
  }
});
export async function rateDialog(key, title, ty, unitLabel = '') {
  if (!ready()) { toast('Sign in to your Zenith account to rate', 'err'); return; }
  const mk = key.split('#')[0], unit = key.includes('#');
  let d; try { d = await call(`/media/${encodeURIComponent(mk)}`); } catch (e) { toast(e.message, 'err'); return; }
  const m = d.media || {}, T = m.ty || ty, e = d.mine?.entry || { status: ['Movie'].includes(T) || m.unit === 'Watch' || m.unit === 'Read' ? 'Completed' : 'Watching', progress: 0 }, r = d.mine?.ratings?.[key];
  const isG = T === 'Game', noProg = T === 'Movie' || m.unit === 'Watch' || m.unit === 'Read';
  const progLabel = isG ? 'Hours played' : ['Manga', 'Book', 'Novel', 'One Shot'].includes(T) ? 'Chapters read' : T === 'Album' ? 'Tracks heard' : 'Episodes watched';
  const reLabel = { Game: 'Times replayed', Manga: 'Times reread', Book: 'Times reread', Novel: 'Times reread', Album: 'Times relistened' }[T] || 'Times rewatched';
  const opts = ['Watching', 'Rewatching', 'Finished', 'Completed', 'Planning', 'Paused', 'Dropped', 'Owned'].filter((s) => isG || (s !== 'Finished' && s !== 'Owned')).map((s) => [s, word(s, T)]);
  const seasons = !unit && mk.startsWith('tmdb-tv') ? (m.seasons || []).filter((x) => x.n > 0) : [];
  const sc0 = r ? +r.score : 0, bg = m.banner || m.cover || '';
  const dlg = modal(`<form class="czed">
    <div class="czed-head${blurMature(m) ? ' cz-mature' : ''}">${blurMature(m) ? VEIL : ''}${bg ? `<div class="czed-bg${m.banner ? ' sharp' : ''}" style="background-image:url('${esc(bg)}')"></div>` : ''}${m.cover ? `<img class="czed-cv" src="${esc(m.cover)}" alt="">` : ''}
      <div class="czed-t"><small>${esc([m.yr, T].filter(Boolean).join(' · '))}</small><h2>${esc(unitLabel || m.t || title)}</h2></div>
      <button type="button" class="czed-fav${e.fav ? ' on' : ''}" aria-label="Favourite" title="Favourite">${icon('heart')}</button></div>
    <div class="czed-body">
      ${unit ? '' : `<div class="czed-row"><label class="lab">Status${picker('st', opts, e.status)}</label>${noProg ? '' : `<label class="lab">${progLabel}<span class="czed-step"><button type="button" data-step="-1" aria-label="Less">${icon('minus')}</button><input type="number" name="pr" min="0" step="${isG ? 0.1 : 1}" ${m.total && !isG ? `max="${m.total}"` : ''} value="${isG ? Math.round((e.progress || 0) / 6) / 10 : e.progress || 0}"><button type="button" data-step="1" aria-label="More">${icon('plus')}</button></span>${m.total && !isG ? `<small class="hint">of ${m.total}</small>` : ''}</label>`}</div>`}
      ${seasons.length ? `<div class="czed-seas"><span class="hint">Scores are per season. The show's score is their average.</span>${seasons.flatMap((x) => d.mine?.parts?.[x.n] ? d.mine.parts[x.n].map((p) => ({ ...x, name: p.name, pk: p.key, ps: p.score })) : [x]).map((x) => { const sr = x.pk ? (x.ps != null ? { score: x.ps } : null) : d.mine?.ratings?.[`${mk}#s${x.n}`]; return `<div class="czed-s"><b>${esc(x.name)}</b>${starRow(sr?.score ?? null)}<em class="${tone(sr?.score ?? null)}">${sr ? (+sr.score).toFixed(1) : '–'}</em><button type="button" class="btn small" data-season="${x.n}"${x.pk ? ` data-pk="${esc(x.pk)}"` : ''} data-sname="${esc(x.name)}">${sr ? 'Change' : 'Rate'}</button></div>`; }).join('')}</div>`
        : `<div class="czed-score"><div class="czed-big"><b class="${r ? tone(sc0) : ''}">${r ? sc0.toFixed(1) : '–'}</b>${starRow(r ? sc0 : null)}</div><input type="range" name="sc" min="0" max="10" step="0.1" value="${sc0}" style="--p:${sc0 * 10}%"><div class="czed-ticks"><span>0</span><span>2.5</span><span>5</span><span>7.5</span><span>10</span></div></div>`}
      ${unit ? '' : `<div class="czed-row three"><label class="lab">Start date<input type="date" name="sd" value="${esc(e.start || '')}"></label><label class="lab">Finish date<input type="date" name="fd" value="${esc(e.finish || '')}"></label><label class="lab">${reLabel}<input type="number" name="rw" min="0" value="${e.rewatches || 0}"></label></div>`}
      ${seasons.length ? '' : `<label class="lab">Why this score?<textarea name="note" rows="3" placeholder="Optional. Shows under your rating and on your profile.">${esc(r?.note || '')}</textarea></label>
      <div class="czed-toggles"><label class="tog"><input type="checkbox" name="none" ${!r && !unit ? 'checked' : ''}><span></span>No score yet</label><label class="tog"><input type="checkbox" name="sp" ${r?.spoiler ? 'checked' : ''}><span></span>Contains spoilers</label><label class="tog"><input type="checkbox" name="pv" ${r?.private ? 'checked' : ''}><span></span>Private</label></div>`}
    </div>
    <div class="czed-foot">${(unit ? r : d.mine?.entry) ? `<button type="button" class="btn ghost danger" data-del>${icon('trash')} Remove</button>` : ''}<span class="sp"></span><button type="button" class="btn" data-open="${SITE}/m/${encodeURIComponent(mk)}">${icon('link')} Catalogued</button><button class="btn gold">Save</button></div></form>`, { wide: true });
  const f = dlg.querySelector('form');
  const paint = () => { if (!f.sc) return; const none = f.none?.checked, v = +f.sc.value; const b = dlg.querySelector('.czed-big b'); b.textContent = none ? '–' : v.toFixed(1); b.className = none ? '' : tone(v); dlg.querySelector('.czed-big .cz-stars .on').style.width = `${none ? 0 : v * 10}%`; f.sc.style.setProperty('--p', `${v * 10}%`); f.sc.classList.toggle('off', !!none); };
  if (f.sc) f.sc.oninput = () => { if (f.none) f.none.checked = false; paint(); };
  if (f.none) f.none.onchange = paint; paint();
  dlg.querySelector('.czed-fav').onclick = (ev) => ev.currentTarget.classList.toggle('on');
  dlg.querySelectorAll('[data-step]').forEach((b) => (b.onclick = () => { const s = isG ? 0.5 : 1; f.pr.value = Math.max(0, Math.round((+f.pr.value + s * +b.dataset.step) * 10) / 10); if (m.total && !isG) f.pr.value = Math.min(m.total, +f.pr.value); }));
  f.addEventListener('pick', (ev) => { if (!f.pr || isG) return; if ((ev.detail === 'Completed' || ev.detail === 'Finished') && m.total) f.pr.value = m.total; });
  const saveEntry = () => call(`/entry/${encodeURIComponent(mk)}`, { method: 'PUT', body: { status: f.st.value, progress: noProg ? (['Completed', 'Finished'].includes(f.st.value) ? 1 : 0) : isG ? Math.round(+f.pr.value * 60) : Math.max(0, +f.pr.value || 0), start: f.sd.value, finish: f.fd.value, rewatches: +f.rw.value || 0, fav: dlg.querySelector('.czed-fav').classList.contains('on') } });
  dlg.querySelectorAll('[data-season]').forEach((b) => (b.onclick = async () => { try { await saveEntry(); } catch {} dlg.close(); rateDialog(b.dataset.pk || `${mk}#s${b.dataset.season}`, title, T, `${m.t || title} · ${b.dataset.sname}`); }));
  const del = dlg.querySelector('[data-del]');
  if (del) del.onclick = async () => { try { await call(unit ? `/rating?key=${encodeURIComponent(key)}` : `/entry/${encodeURIComponent(mk)}`, { method: 'DELETE' }); dlg.close(); LIST = null; toast('Removed from Catalogued', 'ok'); paintRateButtons(); } catch (x) { toast(x.message, 'err'); } };
  f.onsubmit = async (ev) => {
    ev.preventDefault(); const b = f.querySelector('.btn.gold'); b.disabled = true;
    try {
      if (!unit) await saveEntry();
      if (!seasons.length) {
        if (!f.none?.checked) await call('/rating', { method: 'PUT', body: { key, score: +f.sc.value, note: f.note.value.trim(), spoiler: f.sp.checked, private: f.pv.checked, label: unit ? unitLabel : '' } });
        else if (r) await call(`/rating?key=${encodeURIComponent(key)}`, { method: 'DELETE' });
      }
      dlg.close(); LIST = null; MINE = false; toast('Saved to Catalogued', 'ok'); paintRateButtons(); document.querySelectorAll('.card[data-cr]').forEach((c) => { c.removeAttribute('data-cr'); c.querySelector('.cat-you')?.remove(); }); decorateRatings();
    } catch (x) { toast(x.message, 'err'); b.disabled = false; }
  };
}
// The Catalogued key for a Jellyfin movie or show (TMDB id from the server's metadata)
// For a show's Episodes row: the season Catalogued says you're on, and seasons AniList splits into parts
const SEAS = new Map();
export async function seasonInfo(it) {
  const k = keyOf(it); if (!ready() || !k.startsWith('tmdb-tv:')) return { pick: 0, parts: {} };
  const hit = SEAS.get(k); if (hit && Date.now() - hit.at < 60e3) return hit.v;
  const d = await call(`/media/${encodeURIComponent(k)}`).catch(() => null), e = d?.mine?.entry, ss = (d?.media?.seasons || []).filter((x) => x.n > 0).sort((a, b) => a.n - b.n);
  let pick = 0;
  if (e && !['Completed', 'Finished'].includes(e.status) && e.progress > 0) { let cum = 0; for (const z of ss) { cum += z.eps || 0; if (e.progress < cum) { pick = z.n; break; } } }
  const v = { pick, parts: d?.mine?.parts || {} }; SEAS.set(k, { at: Date.now(), v }); return v;
}
export const keyOf = (it) => (it?.Type === 'Movie' && it.ProviderIds?.Tmdb ? `tmdb-movie:${it.ProviderIds.Tmdb}` : it?.Type === 'Series' && it.ProviderIds?.Tmdb ? `tmdb-tv:${it.ProviderIds.Tmdb}` : '');
// Movie and show pages: a Rate button with your score, filled in after the page shows
export const rateButton = (it) => (ready() && keyOf(it) ? `<button class="btn big cat-rate" data-cat-key="${esc(keyOf(it))}" data-cat-t="${esc(it.Name)}" data-cat-ty="${it.Type === 'Movie' ? 'Movie' : 'TV'}" data-cat-rate>${icon('star')} Rate</button>` : '');
async function paintRateButtons() {
  for (const b of $$('.cat-rate[data-cat-key]')) {
    const d = await call(`/media/${encodeURIComponent(b.dataset.catKey)}`).catch(() => null), r = d?.mine?.ratings?.[b.dataset.catKey], e = d?.mine?.entry;
    b.classList.toggle('scored', !!r); b.dataset.tone = r ? tone(+r.score) : '';
    b.innerHTML = r ? `<span class="cr-l">Your score</span><b>${(+r.score).toFixed(1)}</b>${starRow(+r.score)}` : `${icon('star')} ${e ? word(e.status, b.dataset.catTy) : 'Rate'}`;
  }
}
new MutationObserver(() => { const b = $('.cat-rate[data-cat-key]:not([data-painted])'); if (b) { $$('.cat-rate').forEach((x) => (x.dataset.painted = 1)); paintRateButtons(); } }).observe(document.body, { childList: true, subtree: true });

// ── Finished on Jellyfin: marked watched on Catalogued (Settings can turn this off) ──
async function track(it) {
  if (!ready() || !settings.catalogued.track) return;
  try {
    if (it.Type === 'Movie' && keyOf(it)) { await call(`/entry/${encodeURIComponent(keyOf(it))}`, { method: 'PUT', body: { status: 'Completed', progress: 1 } }); return askRating(keyOf(it), it.Name, 'Movie'); }
    if (it.Type !== 'Episode' || !it.SeriesId || !(it.ParentIndexNumber > 0) || !it.IndexNumber) return;
    const series = await jf.item(it.SeriesId); const key = keyOf(series); if (!key) return;
    const d = await call(`/media/${encodeURIComponent(key)}`);
    const ss = (d.media?.seasons || []).filter((x) => x.n > 0), abs = ss.filter((x) => x.n < it.ParentIndexNumber).reduce((a, x) => a + x.eps, 0) + it.IndexNumber;
    const cur = d.mine?.entry?.progress || 0, total = d.media?.total || 0;
    if (abs > cur) await call(`/entry/${encodeURIComponent(key)}`, { method: 'PUT', body: { status: total && abs >= total ? 'Completed' : 'Watching', progress: abs } });
    if (total && abs >= total) askRating(key, series.Name, 'TV');
  } catch { toast("Couldn't mark that watched on Catalogued. It'll need marking by hand.", 'err'); }
}
window.zenithCatTrack = track;
// Just finished: ask for a rating while it's fresh (the player has closed by now)
function askRating(key, title, ty) { setTimeout(() => rateDialog(key, title, ty).catch(() => {}), 600); }

document.addEventListener('click', async (e) => {
  const rate = e.target.closest('[data-cat-rate]');
  if (rate) { e.preventDefault(); const row = rate.closest('[data-cat-key]'); return rateDialog(row.dataset.catKey, row.dataset.catT, row.dataset.catTy); }
  const plus = e.target.closest('[data-cat-plus]');
  if (plus) { plus.disabled = true; LIST = null; try { const d = await call(`/media/${encodeURIComponent(plus.dataset.catPlus)}`), cur = d.mine?.entry?.progress || 0, total = d.media?.total || 0; await call(`/entry/${encodeURIComponent(plus.dataset.catPlus)}`, { method: 'PUT', body: { status: total && cur + 1 >= total ? 'Completed' : 'Watching', progress: cur + 1 } }); toast('Marked on Catalogued', 'ok'); location.hash = '#/catalogued/next?' + Date.now(); } catch (x) { toast(x.message, 'err'); plus.disabled = false; } return; }
  const play = e.target.closest('[data-cat-play]');
  if (play) { const tmdb = play.dataset.catPlay.split(':')[1]; const s = await jf.findTmdb('tv', tmdb, play.dataset.t).catch(() => null); if (s) location.hash = `#/item/${s.Id}`; else toast("That show isn't on your Jellyfin server", 'err'); }
});

document.addEventListener('click', (e) => { const b = e.target.closest('[data-cz-reveal]'); if (!b) return; e.preventDefault(); e.stopPropagation(); b.closest('.cz-mature')?.classList.add('cz-shown'); }, true);
