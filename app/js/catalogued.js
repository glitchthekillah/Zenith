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

route('catalogued', async (tab = '', kind = '') => {
  tab = String(tab).split('?')[0];
  if (!ready()) return signIn();
  const m = await me();
  if (!m) return `<div class="empty"><h2>Set up Catalogued</h2><p>Pick a username on Catalogued once, then everything shows up here.</p><button class="btn gold" data-open="${SITE}">Open Catalogued</button></div>`;
  if (!tab) tab = 'next';
  const chips = `<div class="chips">${[['next', 'Up next'], ['lists', 'My lists'], ['listening', 'Listening']].map(([k, l]) => `<a class="chip ${k === tab ? 'on' : ''}" href="#/catalogued/${k}" style="text-decoration:none">${l}</a>`).join('')}</div>`;
  const top = `<div class="page-head"><div><span class="kicker">Zenith Catalogued</span><h1>${esc(m.handle)}</h1></div><div class="acts"><button class="btn" data-open="${SITE}/u/${encodeURIComponent(m.handle)}">${icon('link')} Open profile</button></div></div>${chips}`;
  if (tab === 'next') {
    const d = await call(`/watch?user=${encodeURIComponent(m.handle)}&m=upnext`).catch(() => ({ shows: [] }));
    const rows = d.shows.map((x) => `<div class="cat-row" data-cat-key="${esc(x.key)}" data-cat-t="${esc(x.t)}" data-cat-ty="${esc(x.ty)}">${x.cover ? `<img src="${esc(x.cover)}" alt="" loading="lazy">` : '<span class="ph"></span>'}<span class="cat-t"><b>${esc(x.t)}</b><small>Next: ${esc(x.next)}${x.left > 1 ? ` · ${x.left} to go` : ''}</small></span>
      <span class="cat-acts">${jf.ready() && x.key.startsWith('tmdb-tv') ? `<button class="btn small gold" data-cat-play="${esc(x.key)}" data-t="${esc(x.t)}">${icon('play')} Play</button>` : ''}<button class="btn small" data-cat-plus="${esc(x.key)}">+1 episode</button><button class="btn small" data-cat-rate>Rate</button></span></div>`).join('');
    return top + (rows ? `<div class="cat-list">${rows}</div>` : '<div class="empty"><h2>Nothing in progress</h2><p>Shows and anime you\'re watching show up here with the next episode.</p></div>');
  }
  if (tab === 'lists') {
    const u = await call(`/u/${encodeURIComponent(m.handle)}`);
    const have = KINDS.filter(([k]) => u.items.some((i) => i.ty === k));
    if (!kind) kind = have[0]?.[0] || 'Anime';
    const its = u.items.filter((i) => i.ty === kind), order = ['Watching', 'Rewatching', 'Finished', 'Completed', 'Paused', 'Planning', 'Dropped', 'Owned'];
    const groups = order.map((st) => [st, its.filter((i) => i.status === st)]).filter(([, l]) => l.length);
    return top + `<div class="chips small">${have.map(([k, l]) => `<a class="chip ${k === kind ? 'on' : ''}" href="#/catalogued/lists/${k}" style="text-decoration:none">${l}</a>`).join('')}</div>`
      + (groups.map(([st, l]) => `<section class="row"><div class="row-head"><h3>${word(st, kind)} <small class="hint">${l.length}</small></h3></div><div class="grid">${l.map((i) => cover(i, `href="#/catalogued/lists/${kind}" data-cat-key="${esc(i.key)}" data-cat-t="${esc(i.t)}" data-cat-ty="${esc(i.ty)}" data-cat-rate`, i.score != null ? sc(i.score) : '')).join('')}</div></section>`).join('') || '<div class="empty"><h2>Nothing here yet</h2></div>');
  }
  const d = await call(`/listening?user=${encodeURIComponent(m.handle)}&range=month&n=10&tz=${new Date().getTimezoneOffset()}`).catch(() => null);
  if (!d || !d.total?.n) return top + '<div class="empty"><h2>No listening this month</h2><p>Play music in Zenith (signed in) or use the Zenith Tracker, and it lands here.</p></div>';
  const bars = (rows, sub) => rows.map((r, i) => `<div class="trk"><span class="trk-n">${i + 1}</span><span class="trk-t"><b>${esc(r.name)}</b>${sub ? `<small>${esc(r.artist || '')}</small>` : ''}</span><span class="trk-d">${r.n}</span><span></span></div>`).join('');
  return top + `<p class="hint">${d.total.n.toLocaleString()} plays this month · ${Math.round((d.total.ms || 0) / 3.6e6)} hours</p><div class="cat-cols"><div><h3>Top artists</h3><div class="trk-list">${bars(d.artists)}</div></div><div><h3>Top songs</h3><div class="trk-list">${bars(d.tracks, true)}</div></div><div><h3>Top albums</h3><div class="trk-list">${bars(d.albums, true)}</div></div></div>`;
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
      dlg.close(); toast('Saved to Catalogued', 'ok'); paintRateButtons();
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
  if (plus) { plus.disabled = true; try { const d = await call(`/media/${encodeURIComponent(plus.dataset.catPlus)}`), cur = d.mine?.entry?.progress || 0, total = d.media?.total || 0; await call(`/entry/${encodeURIComponent(plus.dataset.catPlus)}`, { method: 'PUT', body: { status: total && cur + 1 >= total ? 'Completed' : 'Watching', progress: cur + 1 } }); toast('Marked on Catalogued', 'ok'); location.hash = '#/catalogued/next?' + Date.now(); } catch (x) { toast(x.message, 'err'); plus.disabled = false; } return; }
  const play = e.target.closest('[data-cat-play]');
  if (play) { const tmdb = play.dataset.catPlay.split(':')[1]; const s = await jf.findTmdb('tv', tmdb, play.dataset.t).catch(() => null); if (s) location.hash = `#/item/${s.Id}`; else toast("That show isn't on your Jellyfin server", 'err'); }
});
