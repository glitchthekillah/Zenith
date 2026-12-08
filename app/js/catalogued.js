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
const cover = (x, href, extra = '') => `<a class="card" ${href}><div class="art">${x.cover ? `<img loading="lazy" src="${esc(x.cover)}" alt="">` : `<span class="ph">${esc(x.t || '')}</span>`}${extra}</div><div class="meta"><b>${esc(x.t || '')}</b><small>${esc([x.yr, x.ty].filter(Boolean).join(' · '))}</small></div></a>`;
const signIn = () => `<div class="empty"><h2>Sign in to your Zenith account</h2><p>Zenith Catalogued uses the same account: your lists, ratings and listening, right here.</p><button class="btn gold" data-acc-open="in">Sign in</button></div>`;

const abs = (u) => (!u ? '' : u.startsWith('/') ? SITE + u : u);
const bar = (p) => `<i class="cz-bar"><i style="width:${Math.max(2, Math.min(100, p * 100)).toFixed(1)}%"></i></i>`;
let LIST = null; // the profile, kept while you move between tabs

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
    const feat = `<article class="cz-feat" data-cat-key="${esc(first.key)}" data-cat-t="${esc(first.t)}" data-cat-ty="${esc(first.ty)}">${first.cover ? `<div class="cz-fbg" style="background-image:url('${esc(first.cover)}')"></div><img src="${esc(first.cover)}" alt="">` : ''}
      <div class="cz-ftext"><small class="cz-eyebrow">Pick up where you left off</small><h2>${esc(first.t)}</h2><p class="cz-next">Next: <b>${esc(first.next)}</b></p>${prog(first)}<div class="cz-acts">${acts(first)}</div></div></article>`;
    const cards = rest.map((x) => `<article class="cz-tile" data-cat-key="${esc(x.key)}" data-cat-t="${esc(x.t)}" data-cat-ty="${esc(x.ty)}">${x.cover ? `<img src="${esc(x.cover)}" alt="" loading="lazy">` : '<span class="ph"></span>'}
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
    const grid = shown.map((i) => `<a class="cz-poster" href="#/catalogued/lists/${kind}/${st}" data-cat-key="${esc(i.key)}" data-cat-t="${esc(i.t)}" data-cat-ty="${esc(i.ty)}" data-cat-rate title="${esc(i.t)}">
      <span class="cz-art">${i.cover ? `<img loading="lazy" src="${esc(i.cover)}" alt="">` : `<span class="ph">${esc(i.t || '')}</span>`}${i.score != null ? `<em class="cz-score">${(+i.score).toFixed(1)}</em>` : ''}${i.fav ? `<em class="cz-fav">${icon('heart')}</em>` : ''}<span class="cz-hover">${icon('star')} Rate</span>${i.total && i.progress && i.progress < i.total ? bar(i.progress / i.total) : ''}</span>
      <b>${esc(i.t || '')}</b><small>${esc([i.yr, i.total && i.progress < i.total ? `${i.progress || 0}/${i.total}` : ''].filter(Boolean).join(' · '))}</small></a>`).join('');
    return hero + `<div class="cz-lists">${rail}<div>${pills}${grid ? `<div class="cz-grid">${grid}</div>` : '<div class="empty"><h2>Nothing here yet</h2></div>'}</div></div>`;
  }

  const d = await call(`/listening?user=${encodeURIComponent(m.handle)}&range=month&n=10&tz=${new Date().getTimezoneOffset()}`).catch(() => null);
  if (!d || !d.total?.n) return hero + '<div class="empty"><h2>No listening this month</h2><p>Play music in Zenith (signed in) or use the Zenith Tracker, and it lands here.</p></div>';
  const ranks = (rows, sub) => { const max = rows[0]?.n || 1; return rows.map((r, i) => `<div class="cz-rank"><span class="cz-n">${i + 1}</span><span class="cz-rt"><b>${esc(r.name)}</b>${sub ? `<small>${esc(r.artist || '')}</small>` : ''}${bar(r.n / max)}</span><span class="cz-pc">${r.n.toLocaleString()}</span></div>`).join(''); };
  const top = d.artists?.[0];
  return hero + `<div class="cz-listen">
    <article class="cz-big"><small class="cz-eyebrow">This month</small><div class="cz-bignums"><span><b>${d.total.n.toLocaleString()}</b>plays</span><span><b>${Math.round((d.total.ms || 0) / 3.6e6)}</b>hours</span></div>${top ? `<p>Most played: <b>${esc(top.name)}</b>, ${top.n.toLocaleString()} plays</p>` : ''}</article>
    <section class="cz-col"><h3 class="cz-h">Top artists</h3>${ranks(d.artists || [])}</section>
    <section class="cz-col"><h3 class="cz-h">Top songs</h3>${ranks(d.tracks || [], true)}</section>
    <section class="cz-col"><h3 class="cz-h">Top albums</h3>${ranks(d.albums || [], true)}</section></div>`;
});

// ── Rate or update anything (also from movie and show pages) ────────────
export async function rateDialog(key, title, ty) {
  if (!ready()) { toast('Sign in to your Zenith account to rate', 'err'); return; }
  let d; try { d = await call(`/media/${encodeURIComponent(key)}`); } catch (e) { toast(e.message, 'err'); return; }
  const e = d.mine?.entry, r = d.mine?.ratings?.[key], m = d.media || {}, eps = ['TV', 'Anime'].includes(m.ty || ty);
  const opts = ['Watching', 'Finished', 'Completed', 'Planning', 'Paused', 'Dropped', 'Rewatching'].filter((s) => (m.ty === 'Game' ? true : s !== 'Finished'));
  const dlg = modal(`<h2>${esc(m.t || title)}</h2><form class="cat-form">
    <label class="lab">Status<select name="st">${opts.map((s) => `<option value="${s}"${(e?.status || (eps ? 'Watching' : 'Completed')) === s ? ' selected' : ''}>${word(s, m.ty || ty)}</option>`).join('')}</select></label>
    <label class="lab">Score <b class="cat-val">${r ? (+r.score).toFixed(1) : '–'}</b><input type="range" name="sc" min="0" max="10" step="0.5" value="${r ? r.score : 7}"></label>
    <label class="chk"><input type="checkbox" name="none" ${r ? '' : 'checked'}> No score</label>
    ${eps ? `<label class="lab">Episodes watched<input type="number" name="pr" min="0" ${m.total ? `max="${m.total}"` : ''} value="${e?.progress || 0}">${m.total ? `<small class="hint">of ${m.total}</small>` : ''}</label>` : ''}
    <label class="lab">Why this score? (optional)<textarea name="note" rows="3">${esc(r?.note || '')}</textarea></label>
    <div class="acts"><button class="btn gold">Save</button><button type="button" class="btn" data-open="${SITE}/m/${encodeURIComponent(key)}">Open on Catalogued</button></div></form>`);
  const f = dlg.querySelector('form');
  f.sc.oninput = () => { f.none.checked = false; dlg.querySelector('.cat-val').textContent = (+f.sc.value).toFixed(1); };
  f.onsubmit = async (ev) => {
    ev.preventDefault(); const b = f.querySelector('.btn.gold'); b.disabled = true;
    try {
      const st = f.st.value, done = st === 'Completed' || st === 'Finished';
      await call(`/entry/${encodeURIComponent(key)}`, { method: 'PUT', body: { status: st, progress: eps ? Math.max(0, +f.pr.value || 0) : done ? 1 : 0 } });
      if (!f.none.checked) await call('/rating', { method: 'PUT', body: { key, score: +f.sc.value, note: f.note.value.trim(), label: m.t || title } });
      else if (r) await call(`/rating?key=${encodeURIComponent(key)}`, { method: 'DELETE' });
      dlg.close(); LIST = null; toast('Saved to Catalogued', 'ok'); paintRateButtons();
    } catch (x) { toast(x.message, 'err'); b.disabled = false; }
  };
}
// The Catalogued key for a Jellyfin movie or show (TMDB id from the server's metadata)
const keyOf = (it) => (it?.Type === 'Movie' && it.ProviderIds?.Tmdb ? `tmdb-movie:${it.ProviderIds.Tmdb}` : it?.Type === 'Series' && it.ProviderIds?.Tmdb ? `tmdb-tv:${it.ProviderIds.Tmdb}` : '');
// Movie and show pages: a Rate button with your score, filled in after the page shows
export const rateButton = (it) => (ready() && keyOf(it) ? `<button class="btn big cat-rate" data-cat-key="${esc(keyOf(it))}" data-cat-t="${esc(it.Name)}" data-cat-ty="${it.Type === 'Movie' ? 'Movie' : 'TV'}" data-cat-rate>${icon('star')} Rate</button>` : '');
async function paintRateButtons() {
  for (const b of $$('.cat-rate[data-cat-key]')) {
    const d = await call(`/media/${encodeURIComponent(b.dataset.catKey)}`).catch(() => null), r = d?.mine?.ratings?.[b.dataset.catKey], e = d?.mine?.entry;
    b.innerHTML = `${icon('star')} ${r ? `Your score ${(+r.score).toFixed(1)}` : e ? word(e.status, b.dataset.catTy) : 'Rate'}`;
  }
}
new MutationObserver(() => { const b = $('.cat-rate[data-cat-key]:not([data-painted])'); if (b) { $$('.cat-rate').forEach((x) => (x.dataset.painted = 1)); paintRateButtons(); } }).observe(document.body, { childList: true, subtree: true });

// ── Finished on Jellyfin: marked watched on Catalogued (Settings can turn this off) ──
async function track(it) {
  if (!ready() || !settings.catalogued.track) return;
  try {
    if (it.Type === 'Movie' && keyOf(it)) { await call(`/entry/${encodeURIComponent(keyOf(it))}`, { method: 'PUT', body: { status: 'Completed', progress: 1 } }); return; }
    if (it.Type !== 'Episode' || !it.SeriesId || !(it.ParentIndexNumber > 0) || !it.IndexNumber) return;
    const series = await jf.item(it.SeriesId); const key = keyOf(series); if (!key) return;
    const d = await call(`/media/${encodeURIComponent(key)}`);
    const ss = (d.media?.seasons || []).filter((x) => x.n > 0), abs = ss.filter((x) => x.n < it.ParentIndexNumber).reduce((a, x) => a + x.eps, 0) + it.IndexNumber;
    const cur = d.mine?.entry?.progress || 0, total = d.media?.total || 0;
    if (abs > cur) await call(`/entry/${encodeURIComponent(key)}`, { method: 'PUT', body: { status: total && abs >= total ? 'Completed' : 'Watching', progress: abs } });
  } catch {}
}
window.zenithCatTrack = track;

document.addEventListener('click', async (e) => {
  const rate = e.target.closest('[data-cat-rate]');
  if (rate) { e.preventDefault(); const row = rate.closest('[data-cat-key]'); return rateDialog(row.dataset.catKey, row.dataset.catT, row.dataset.catTy); }
  const plus = e.target.closest('[data-cat-plus]');
  if (plus) { plus.disabled = true; LIST = null; try { const d = await call(`/media/${encodeURIComponent(plus.dataset.catPlus)}`), cur = d.mine?.entry?.progress || 0, total = d.media?.total || 0; await call(`/entry/${encodeURIComponent(plus.dataset.catPlus)}`, { method: 'PUT', body: { status: total && cur + 1 >= total ? 'Completed' : 'Watching', progress: cur + 1 } }); toast('Marked on Catalogued', 'ok'); location.hash = '#/catalogued/next?' + Date.now(); } catch (x) { toast(x.message, 'err'); plus.disabled = false; } return; }
  const play = e.target.closest('[data-cat-play]');
  if (play) { const tmdb = play.dataset.catPlay.split(':')[1]; const s = await jf.findTmdb('tv', tmdb, play.dataset.t).catch(() => null); if (s) location.hash = `#/item/${s.Id}`; else toast("That show isn't on your Jellyfin server", 'err'); }
});
