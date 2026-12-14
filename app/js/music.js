// Music from Jellyfin: albums, artists, songs and playlists, played with no gap between songs.
// Songs are fetched whole and decoded, then each one is scheduled to start on the exact sample the last one ends,
// which is the only way a browser can play a live album or a DJ mix without a click or a pause between tracks.
import { $, $$, esc, icon, route, settings, save, toast, modal, confirmBox, fmtTime, plural, loading, http, desktop, render, groups, splitId, gsuf } from './core.js';
import * as jf from './jellyfin.js';
import { needServer } from './watch.js';
import { account } from './account.js';

const CAT = 'https://catalogued.glitchthekillah.com/api';
const AUDIO = 'Audio', FIELDS = 'PrimaryImageAspectRatio,MediaSources,ParentId,AlbumArtist,Artists,ArtistItems,AlbumId,AlbumPrimaryImageTag,RunTimeTicks,IndexNumber,ParentIndexNumber,ProductionYear,UserData';
settings.music = Object.assign({ volume: 0.9, shuffle: false, repeat: 'off', lists: [] }, settings.music || {});

// ── Jellyfin queries ───────────────────────────────────────────────────
const U = () => `/Users/${jf.userId()}`;
const q = (params) => jf.music(`${U()}/Items?${new URLSearchParams({ Recursive: 'true', Fields: FIELDS, ImageTypeLimit: '1', EnableImageTypes: 'Primary', ...params })}`);
const albums = (o = {}) => q({ IncludeItemTypes: 'MusicAlbum', SortBy: 'SortName', SortOrder: 'Ascending', Limit: '60', ...o });
const tracksOf = (albumId) => q({ ParentId: albumId, IncludeItemTypes: AUDIO, SortBy: 'ParentIndexNumber,IndexNumber,SortName', Limit: '500' }).then((r) => r.Items || []);
const artists = (o = {}) => jf.music(`/Artists/AlbumArtists?${new URLSearchParams({ UserId: jf.userId(), Fields: 'PrimaryImageAspectRatio', SortBy: 'SortName', Limit: '60', ImageTypeLimit: '1', ...o })}`);
const playlists = () => q({ IncludeItemTypes: 'Playlist', SortBy: 'SortName', MediaTypes: AUDIO }).then((r) => (r.Items || []).filter((p) => p.MediaType === AUDIO || !p.MediaType));
// Every server's music, not just the one in use: each list is asked of every Jellyfin, tagged with where it came from, then merged
const everywhere = async (fn) => (await Promise.all(groups.with('jellyfin').map((g) => Promise.resolve().then(() => groups.run(g, fn))
  .then((r) => groups.tag(g, Array.isArray(r) ? r : r?.Items || [])).catch(() => [])))).flat();
const SORT = { SortName: (x) => (x.SortName || x.Name || '').toLowerCase(), DateCreated: (x) => x.DateCreated || '', DatePlayed: (x) => x.UserData?.LastPlayedDate || '', PlayCount: (x) => x.UserData?.PlayCount || 0 };
const merged = (list, by = 'SortName', order = 'Ascending', n = Infinity) => { const k = SORT[by] || SORT.SortName, d = order === 'Descending' ? -1 : 1;
  return [...list].sort((a, b) => (k(a) > k(b) ? d : k(a) < k(b) ? -d : 0)).slice(0, n); };
// A song plays from, and reports back to, the server it came from
const inG = (t, fn) => { const g = t?._g && groups.byId(t._g); return g ? groups.run(g, fn) : fn(); };
const playlistItems_ = (id) => jf.music(`/Playlists/${id}/Items?${new URLSearchParams({ UserId: jf.userId(), Fields: FIELDS })}`).then((r) => r.Items || []);

// ── Files on this computer (desktop app): scanned by the app, played through zlocal:// ──
const LOCAL_BASE = /Windows|Android/i.test(navigator.userAgent) ? 'http://zlocal.localhost' : 'zlocal://localhost';
let LIB = null; // { folders, entries, scanned }
const albumKey = (e) => `${(e.album_artist || e.artist || '').toLowerCase()}\u0000${(e.album || '').toLowerCase()}`;
const asTrack = (e) => ({ Id: 'local:' + e.id, Name: e.title, Album: e.album, AlbumArtist: e.album_artist || e.artist, Artists: e.artist ? [e.artist] : [], RunTimeTicks: Math.round((e.duration || 0) * 1e7), IndexNumber: e.track || undefined, ParentIndexNumber: e.disc || undefined, ProductionYear: e.year || undefined, _local: e });
const artLocal = (e) => { if (e.art) return `${LOCAL_BASE}/art/${e.id}`; const k = albumKey(e), a = LIB?.entries.find((x) => x.art && albumKey(x) === k); return a ? `${LOCAL_BASE}/art/${a.id}` : ''; };
async function library(fresh = false) { if (!desktop?.libraryGet) return null; if (!LIB || fresh) LIB = await desktop.libraryGet().catch(() => null); return LIB; }
const localAlbums = () => { const m = new Map(); for (const e of (LIB?.entries || []).filter((x) => x.kind === 'audio')) { const k = albumKey(e); if (!m.has(k)) m.set(k, { key: k, name: e.album || 'Unknown album', artist: e.album_artist || e.artist, year: e.year, first: e, n: 0 }); m.get(k).n++; } return [...m.values()]; };
const artOf = (it, w = 300) => it?._local ? artLocal(it._local) : artOfJf(it, w);
const artOfJf = (it, w = 300) => jf.img(it, 'Primary', w) || (it.AlbumId && it.AlbumPrimaryImageTag ? jf.img({ ...it, ImageTags: {}, SeriesPrimaryImageTag: null }, 'Primary', w) : '');
const by = (t) => t.AlbumArtist || (t.Artists || []).join(', ') || '';
const secs = (t) => (t.RunTimeTicks || 0) / 1e7;
const square = (it, sub, href) => `<a class="card" href="${href}"><div class="art square">${artOf(it) ? `<img loading="lazy" src="${esc(artOf(it))}" alt="">` : `<span class="ph">${icon('music')}</span>`}</div><div class="meta"><b>${esc(it.Name)}</b><small>${esc(sub || '')}</small></div></a>`;
const albumCard = (a) => square(a, [a.AlbumArtist, a.ProductionYear].filter(Boolean).join(' · '), `#/album/${a.Id}${gsuf(a)}`);
const artistCard = (a) => square(a, a.AlbumCount ? plural(a.AlbumCount, 'album') : 'Artist', `#/artist/${a.Id}${gsuf(a)}`);
const listCard = (p) => square(p, `${p._z ? 'Zenithfin · ' : ''}${p.ChildCount ? plural(p.ChildCount, 'song') : 'Playlist'}`, p._z ? `#/zlist/${p.Id.slice(1)}` : `#/playlist/${p.Id}${gsuf(p)}`);
// Songs are kept by id between pages, so any row can be played from its list
const known = new Map();
const keep = (list) => { list.forEach((t) => { if (t && !t._local && !t._g) t._g = groups.active()?.id; known.set(t.Id, t); }); return list; };
// Songs as a Spotify-style table: number (play on hover), cover, title and artist, album, liked, length, more
settings.music.liked = settings.music.liked || []; // liked files on this computer (server songs use Jellyfin's favourites)
const isLiked = (t) => (t._local ? settings.music.liked.includes(t.Id) : !!t.UserData?.IsFavorite);
// Every song's save button works like the one in the player bar: + saves to Liked Songs, the check opens the playlist picker
const heart = (t) => saveBtn(t, 'icon-btn small trk-like');
function trackRows(list, { album = false, playlist = '' } = {}) {
  keep(list);
  const ids = list.map((t) => t.Id).join(',');
  return `<div class="trk-list tbl${album ? ' album' : ''}" data-ids="${ids}"><div class="trk-head"><span class="h-n">#</span><span>Title</span>${album ? '' : '<span>Album</span>'}<span></span><span class="h-d">${icon('clock')}</span><span></span></div>${list.map((t, i) => `<div class="trk${player.now?.Id === t.Id ? ' on' : ''}" data-tid="${t.Id}" data-i="${i}" tabindex="0">
    <span class="trk-n"><i>${album ? t.IndexNumber || i + 1 : i + 1}</i>${icon('play', 'hov')}${icon('pause', 'hpause')}<span class="eqb"><b></b><b></b><b></b></span></span>
    <span class="trk-t">${album ? '' : artOf(t, 80) ? `<img loading="lazy" src="${esc(artOf(t, 80))}" alt="">` : `<span class="lib-art" style="width:40px;height:40px">${icon('music')}</span>`}<span><b>${esc(t.Name)}</b><small>${t.ArtistItems?.length ? t.ArtistItems.map((a) => `<a href="#/artist/${a.Id}">${esc(a.Name)}</a>`).join(', ') : esc(by(t))}</small></span></span>
    ${album ? '' : `<span class="trk-al">${t._local ? `<a href="#/lalbum/${encodeURIComponent(albumKey(t._local))}">${esc(t.Album || '')}</a>` : t.AlbumId ? `<a href="#/album/${t.AlbumId}${gsuf(t)}">${esc(t.Album || '')}</a>` : esc(t.Album || '')}</span>`}
    ${heart(t)}<span class="trk-d">${fmtTime(secs(t))}</span>
    <button class="icon-btn small" data-trk-menu="${t.Id}"${playlist ? ` data-entry="${esc(t.PlaylistItemId || '')}" data-pl="${playlist}"` : ''} aria-label="More">${icon('list')}</button></div>`).join('')}</div>`;
}
const head = (kicker, title, sub = '') => `<div class="page-head"><div><span class="kicker">${kicker}</span><h1>${esc(title)}</h1>${sub}</div></div>`;
const chips = (on) => `<div class="chips">${[...(jf.ready() ? [['', 'Home'], ['albums', 'Albums'], ['artists', 'Artists'], ['songs', 'Songs']] : []), ['playlists', 'Playlists']].map(([k, l]) => `<a class="chip ${k === on ? 'on' : ''}" href="#/music${k ? '/' + k : ''}" style="text-decoration:none">${l}</a>`).join('')}</div>`;
const shelf = (title, html, link) => html ? `<section class="row"><div class="row-head"><h3>${title}</h3>${link ? `<a href="${link}">See all</a>` : ''}</div><div class="mus-shelf">${html}</div></section>` : '';

// ── Pages ──────────────────────────────────────────────────────────────
route('music', async (tab = '') => {
  tab = String(tab).split('?')[0];
  if (tab === 'files') { location.hash = '#/local/music'; return ''; }
  if (!jf.ready() && tab !== 'playlists') return needServer('Jellyfin');
  if (!tab) {
    const [recent, added, lists, played] = await Promise.all([
      everywhere(() => q({ IncludeItemTypes: AUDIO, SortBy: 'DatePlayed', SortOrder: 'Descending', Filters: 'IsPlayed', Limit: '12' })).then((l) => merged(l, 'DatePlayed', 'Descending', 12)),
      everywhere(() => albums({ SortBy: 'DateCreated', SortOrder: 'Descending', Limit: '18' })).then((l) => merged(l, 'DateCreated', 'Descending', 18)),
      everywhere(() => playlists()).then((l) => [...settings.music.lists.map((x) => ({ Id: 'z' + x.id, Name: x.name, ChildCount: x.items.length, _z: true })), ...merged(l)]),
      everywhere(() => q({ IncludeItemTypes: AUDIO, SortBy: 'PlayCount', SortOrder: 'Descending', Filters: 'IsPlayed', Limit: '12' })).then((l) => merged(l, 'PlayCount', 'Descending', 12))]);
    const empty = !recent.length && !added.length && !lists.length;
    return `${head('Music', 'Your music', '<div class="acts" style="margin-top:12px">' + (player.now ? '<a class="btn" href="#/nowplaying">' + icon('play') + ' Now playing</a>' : '') + '<button class="btn gold" data-mus-shuffle-all>' + icon('shuffle') + ' Shuffle everything</button><button class="btn" data-mus-newpl>' + icon('plus') + ' New playlist</button></div>')}${chips('')}
      ${empty ? '<div class="empty"><h2>No music yet</h2><p>Add a Music library to your Jellyfin server and your albums show up here.</p></div>' : ''}
      ${recent.length ? `<section class="row"><div class="row-head"><h3>Played lately</h3></div>${trackRows(recent)}</section>` : ''}
      ${shelf('New albums', added.map(albumCard).join(''), '#/music/albums')}
      ${shelf('Playlists', lists.map(listCard).join(''), '#/music/playlists')}
      ${played.length ? `<section class="row"><div class="row-head"><h3>Most played</h3></div>${trackRows(played)}</section>` : ''}`;
  }
  const kind = { albums: 'MusicAlbum', artists: 'Artist', songs: AUDIO, playlists: 'Playlist' }[tab]; if (!kind) return '';
  setTimeout(() => fill(tab, 0), 0);
  return `${head('Music', { albums: 'Albums', artists: 'Artists', songs: 'Songs', playlists: 'Playlists' }[tab])}${chips(tab)}
    <div class="mus-tools"><div class="field">${icon('search')}<input id="mus-q" placeholder="Filter ${tab}" autocomplete="off"></div>${tab === 'playlists' ? `<button class="btn" data-mus-newpl>${icon('plus')} New playlist</button>` : ''}${tab === 'songs' ? `<button class="btn gold" data-mus-shuffle-all>${icon('shuffle')} Shuffle all</button>` : ''}</div>
    <div id="mus-list" data-tab="${tab}">${loading(18, 'poster')}</div><div class="acts" style="justify-content:center;margin-top:20px"><button class="btn" id="mus-more" hidden>Load more</button></div>`;
});
async function fill(tab, start, term = $('#mus-q')?.value.trim() || '') {
  const box = $('#mus-list'); if (!box) return;
  const N = tab === 'songs' ? 200 : 60, o = { StartIndex: String(start), Limit: String(N), ...(term ? { SearchTerm: term } : {}) };
  try {
    const all = (fn) => everywhere(fn).then((l) => ({ Items: merged(l), full: l.length >= N }));
    const r = tab === 'albums' ? await all(() => albums(o)) : tab === 'artists' ? await all(() => artists(o)) : tab === 'songs' ? await all(() => q({ IncludeItemTypes: AUDIO, SortBy: 'SortName', ...o }))
      : { Items: [...settings.music.lists.map((l) => ({ Id: 'z' + l.id, Name: l.name, ChildCount: l.items.length, _z: true })), ...(jf.ready() ? merged(await everywhere(() => playlists())) : [])].filter((p) => !term || p.Name.toLowerCase().includes(term.toLowerCase())) };
    const list = r.Items || [];
    const html = tab === 'songs' ? trackRows(list) : `<div class="grid">${list.map(tab === 'albums' ? albumCard : tab === 'artists' ? artistCard : listCard).join('')}</div>`;
    if (!start) box.innerHTML = list.length ? html : `<div class="empty"><h2>${term ? 'Nothing matches' : 'Nothing here yet'}</h2></div>`; else box.insertAdjacentHTML('beforeend', html);
    const more = $('#mus-more'); if (more) { more.hidden = !r.full || tab === 'playlists'; more.onclick = () => fill(tab, start + N, term); }
  } catch (e) { box.innerHTML = `<div class="empty"><h2>Couldn't load your music</h2><p>${esc(e.message)}</p></div>`; }
}
let qt; document.addEventListener('input', (e) => { if (e.target.id !== 'mus-q') return; clearTimeout(qt); qt = setTimeout(() => fill($('#mus-list')?.dataset.tab, 0), 300); });

route('album', async (id) => {
  id = splitId(id);
  if (!jf.ready()) return needServer('Jellyfin');
  const [a, list] = await Promise.all([jf.item(id).then((x) => groups.tag(groups.active(), [x])[0]), tracksOf(id)]);
  const total = list.reduce((s, t) => s + secs(t), 0), discs = new Set(list.map((t) => t.ParentIndexNumber || 1)).size;
  const rows = discs > 1 ? [...new Set(list.map((t) => t.ParentIndexNumber || 1))].map((d) => `<h3 class="disc">Disc ${d}</h3>${trackRows(list.filter((t) => (t.ParentIndexNumber || 1) === d), { album: true })}`).join('') : trackRows(list, { album: true });
  return `<div class="mus-hero">${artOf(a, 600) ? `<img class="mus-cover" src="${esc(artOf(a, 600))}" alt="">` : `<div class="mus-cover ph">${icon('music')}</div>`}<div><span class="kicker">Album · on ${esc(groups.nameOf(groups.active()))}</span><h1>${esc(a.Name)}</h1>
    <p>${(a.AlbumArtists || []).map((x) => `<a href="#/artist/${x.Id}${gsuf(a)}">${esc(x.Name)}</a>`).join(', ') || esc(a.AlbumArtist || '')}${a.ProductionYear ? ` · ${a.ProductionYear}` : ''} · ${plural(list.length, 'song')} · ${fmtTime(total)}</p>
    <div class="acts"><button class="btn gold" data-play-list="${list.map((t) => t.Id).join(',')}">${icon('play')} Play</button><button class="btn" data-play-list="${list.map((t) => t.Id).join(',')}" data-shuf>${icon('shuffle')} Shuffle</button><button class="btn" data-add-pl="${list.map((t) => t.Id).join(',')}">${icon('plus')} Add to playlist</button></div></div></div>${rows}`;
});
route('artist', async (id) => {
  id = splitId(id);
  if (!jf.ready()) return needServer('Jellyfin');
  const [a, al, top] = await Promise.all([jf.item(id), albums({ AlbumArtistIds: id, SortBy: 'ProductionYear,SortName', SortOrder: 'Descending', Limit: '200' }).then((r) => r.Items || []),
    q({ ArtistIds: id, IncludeItemTypes: AUDIO, SortBy: 'PlayCount,SortName', SortOrder: 'Descending', Limit: '10' }).then((r) => r.Items || [])]);
  return `<div class="mus-hero">${artOf(a, 600) ? `<img class="mus-cover round" src="${esc(artOf(a, 600))}" alt="">` : `<div class="mus-cover round ph">${icon('mic')}</div>`}<div><span class="kicker">Artist</span><h1>${esc(a.Name)}</h1><p>${plural(al.length, 'album')}</p>
    <div class="acts"><button class="btn gold" data-play-artist="${id}">${icon('play')} Play all</button><button class="btn" data-play-artist="${id}" data-shuf>${icon('shuffle')} Shuffle</button></div></div></div>
    ${top.length ? `<section class="row"><div class="row-head"><h3>Top songs</h3></div>${trackRows(top)}</section>` : ''}
    <section class="row"><div class="row-head"><h3>Albums</h3></div><div class="grid">${al.map(albumCard).join('')}</div></section>`;
});
route('playlist', async (id) => {
  id = splitId(id);
  if (!jf.ready()) return needServer('Jellyfin');
  const [p, list] = await Promise.all([jf.item(id), playlistItems_(id)]);
  const ids = list.map((t) => t.Id).join(','), total = list.reduce((s, t) => s + secs(t), 0);
  return `<div class="mus-hero">${artOf(p, 600) ? `<img class="mus-cover" src="${esc(artOf(p, 600))}" alt="">` : `<div class="mus-cover ph">${icon('list')}</div>`}<div><span class="kicker">Playlist</span><h1>${esc(p.Name)}</h1><p>${plural(list.length, 'song')} · ${fmtTime(total)}</p>
    <div class="acts">${list.length ? `<button class="btn gold" data-play-list="${ids}">${icon('play')} Play</button><button class="btn" data-play-list="${ids}" data-shuf>${icon('shuffle')} Shuffle</button>` : ''}<button class="btn danger" data-pl-delete="${id}">${icon('x')} Delete playlist</button></div></div></div>
    ${list.length ? trackRows(list, { playlist: id }) : '<div class="empty"><h2>This playlist is empty</h2><p>Add songs from any album with the menu next to a song.</p></div>'}`;
});

// A playlist entry: a Jellyfin song id, or a file on this computer kept by its tags so a rescan can find it again
const ref = (id) => { if (!id.startsWith('local:')) return { jf: id, name: known.get(id)?.Name || '', artist: by(known.get(id) || {}) }; const e = known.get(id)?._local; return e ? { local: e.id, path: e.path, name: e.title, artist: e.artist } : { local: id.slice(6) }; };
async function resolve(items) {
  await library();
  const jfIds = items.filter((x) => x.jf && !known.get(x.jf)).map((x) => x.jf);
  if (jfIds.length && jf.ready()) { for (let i = 0; i < jfIds.length; i += 150) keep((await q({ Ids: jfIds.slice(i, i + 150).join(',') }).catch(() => ({ Items: [] }))).Items || []); }
  return items.map((x) => {
    if (x.jf) return known.get(x.jf) || null;
    const e = LIB?.entries.find((y) => y.id === x.local) || LIB?.entries.find((y) => y.path === x.path) || LIB?.entries.find((y) => x.name && y.title === x.name && y.artist === x.artist);
    return e ? keep([asTrack(e)])[0] : null;
  });
}
route('zlist', async (id) => {
  id = String(id).split('?')[0];
  const l = settings.music.lists.find((x) => x.id === id); if (!l) return '<div class="empty"><h2>That playlist is gone</h2></div>';
  const got = await resolve(l.items), list = got.filter(Boolean), missing = got.length - list.length;
  const rows = trackRows(list, { playlist: 'z' + id }).replace(/data-entry="[^"]*"/g, '');
  // entries for removal are positions in the saved list
  const withPos = rows.replace(/data-trk-menu="([^"]+)"\s+data-pl="(z[^"]+)"/g, (m, tid, pl) => { const i = got.findIndex((x) => x?.Id === tid); return `data-trk-menu="${tid}" data-pl="${pl}" data-entry="${i}"`; });
  const ids = list.map((t) => t.Id).join(','), total = list.reduce((a, t) => a + secs(t), 0);
  return `<div class="mus-hero"><div class="mus-cover ph">${icon('list')}</div><div><span class="kicker">Zenithfin playlist</span><h1>${esc(l.name)}</h1><p>${plural(list.length, 'song')} · ${fmtTime(total)}${missing ? ` · ${plural(missing, 'song')} not found (a server that's off, or a file that moved)` : ''}</p>
    <div class="acts">${list.length ? `<button class="btn gold" data-play-list="${ids}">${icon('play')} Play</button><button class="btn" data-play-list="${ids}" data-shuf>${icon('shuffle')} Shuffle</button>` : ''}<button class="btn danger" data-zl-delete="${id}">${icon('x')} Delete playlist</button></div></div></div>
    ${list.length ? withPos : '<div class="empty"><h2>This playlist is empty</h2><p>Add songs with the menu next to any song.</p></div>'}`;
});

// ── On this computer ───────────────────────────────────────────────────
// ── Local files: movies, TV shows, music and other videos from folders on this computer ──
// Names are read like media servers read them ("Dune Part Two (2024).mkv", "Severance S02E05.mkv", "Show/Season 2/05.mkv").
// Movies and shows are matched to TMDB through Zenith Catalogued (posters, titles), and when you're signed in
// to your Zenith account, finishing a movie or an episode marks it watched there.
const JUNK = /\b(2160p|1080[pi]|720p|576p|480p|4k|uhd|hdr(10)?\+?|dv|dolby ?vision|blu-?ray|bdrip|brrip|bdremux|remux|web-?dl|web-?rip|webrip|hdtv|dvdrip|hdrip|x ?26[45]|h ?26[45]|hevc|avc|xvid|divx|aac(2[ .]0|5[ .]1)?|ac3|e-?ac-?3|dts(-?hd)?|truehd|ddp?([257][ .][01])?|atmos|10 ?bit|8 ?bit|proper|repack|extended|unrated|remastered|imax|multi|dual audio|subbed|dubbed|complete)\b.*$/i;
const clean = (t) => String(t || '').replace(/[._]+/g, ' ').replace(/\[[^\]]*\]|\{[^}]*\}/g, ' ').replace(JUNK, '').replace(/[-–(\s]+$/, '').replace(/\s+/g, ' ').trim();
// The last year in a name is the release year ("Blade Runner 2049 (2017)", "1917.2019.1080p")
const yearSplit = (name) => {
  // Recordings and clips carry a date or time, not a release year ("Overwatch 2 2025-12-01 20-15-33", "vlc-record-2025-11-03")
  if (/(?:19|20)\d{2}[-._ ]?(?:0[1-9]|1[0-2])[-._ ]?(?:[0-2]\d|3[01])|\d{1,2}[-._:]\d{2}[-._:]\d{2}/.test(name) || /\b(vlc-record|replay|recording|clip|capture|screen ?rec|obs|gameplay|highlights?)\b/i.test(name)) return null;
  let best = null; for (const m of name.matchAll(/[ ._(\[-]+((?:19|20)\d{2})(?=[ ._)\]-]|$)/g)) { const t = clean(name.slice(0, m.index)); if (t && +m[1] <= new Date().getFullYear() + 1) best = [null, t, m[1]]; } return best; };
const segs = (p) => p.split(/[\\/]/);
function classify(e) {
  const parts = segs(e.path), name = parts[parts.length - 1].replace(/\.[^.]+$/, ''), dirs = parts.slice(0, -1).reverse();
  const showOf = (t) => { const y = clean(t).match(/^(.*?)\s*\(?((?:19|20)\d{2})\)?$/); return y && y[1] ? { show: y[1].trim(), year: +y[2] } : { show: clean(t), year: 0 }; };
  let m = name.match(/^(.*?)[ ._-]*[sS](\d{1,2})[ ._-]*[eE](\d{1,3})/) || name.match(/^(.*?)[ ._-]+(\d{1,2})x(\d{2,3})(?:\D|$)/);
  if (m) {
    let { show, year } = showOf(m[1]);
    if (!show) { const sd = dirs.findIndex((d) => /^(season|series|staffel|saison)[ ._-]*\d+$|^s\d{1,2}$/i.test(d)); ({ show, year } = showOf(dirs[sd >= 0 ? sd + 1 : 0] || '')); }
    if (show) return { type: 'episode', show, year, season: +m[2], ep: +m[3] };
  }
  const sd = dirs.findIndex((d) => /^(season|series|staffel|saison)[ ._-]*\d+$|^s\d{1,2}$/i.test(d));
  if (sd >= 0 && dirs[sd + 1]) { const ep = name.match(/(?:^|[^\d])(?:e|ep|episode)?[ ._-]*(\d{1,3})(?=[^\d]|$)/i); if (ep) { const { show, year } = showOf(dirs[sd + 1]); return { type: 'episode', show, year, season: +dirs[sd].match(/\d+/)[0], ep: +ep[1] }; } }
  const y = yearSplit(name); if (y) return { type: 'movie', title: y[1], year: +y[2] };
  const fy = yearSplit(dirs[0] || ''); if (fy) return { type: 'movie', title: fy[1], year: +fy[2] };
  return { type: 'video', title: clean(name) || name };
}
settings.localMeta = settings.localMeta || {}; settings.localWatched = settings.localWatched || {};
const metaKey = (kind, t, yr) => `${kind}|${t.toLowerCase()}|${yr || ''}`;
// Posters and titles from TMDB (through Catalogued, which needs your Zenith account); remembered on this device
let matching = null;
async function matchAll(items) {
  if (!account.signedIn) return 0;
  const want = [...new Map(items.map((x) => [metaKey(x.kind, x.t, x.yr), x])).values()].filter((x) => !(metaKey(x.kind, x.t, x.yr) in settings.localMeta)).slice(0, 120);
  if (!want.length) return 0;
  for (let i = 0; i < want.length; i += 40) {
    const part = want.slice(i, i + 40);
    const r = await http(CAT + '/match', { method: 'POST', headers: { Authorization: 'Bearer ' + account.token }, body: { items: part.map((x) => ({ t: x.t, yr: x.yr || undefined, kind: x.kind })) } }).catch(() => null);
    if (!Array.isArray(r)) break;
    part.forEach((x, j) => { settings.localMeta[metaKey(x.kind, x.t, x.yr)] = r[j] || null; });
  }
  save(); return want.length;
}
const meta = (kind, t, yr) => settings.localMeta[metaKey(kind, t, yr)] || null;
const nat = (a, b) => String(a || '').localeCompare(String(b || ''), undefined, { numeric: true, sensitivity: 'base' });
function sorted() {
  const vids = (LIB?.entries || []).filter((e) => e.kind === 'video').map((e) => ({ e, c: classify(e) }));
  for (const x of vids) if (x.c.type === 'movie' && metaKey('movie', x.c.title, x.c.year) in settings.localMeta && !meta('movie', x.c.title, x.c.year)) x.c = { type: 'video', title: x.c.title };
  const movies = vids.filter((x) => x.c.type === 'movie'), eps = vids.filter((x) => x.c.type === 'episode'), other = vids.filter((x) => x.c.type === 'video');
  const shows = new Map();
  for (const x of eps) { const k = `${x.c.show.toLowerCase()}|${x.c.year || ''}`; if (!shows.has(k)) shows.set(k, { key: k, show: x.c.show, year: x.c.year, eps: [] }); shows.get(k).eps.push(x); }
  for (const sh of shows.values()) sh.eps.sort((a, b) => a.c.season - b.c.season || a.c.ep - b.c.ep);
  return { movies: movies.sort((a, b) => nat(a.c.title, b.c.title)), shows: [...shows.values()].sort((a, b) => nat(a.show, b.show)), other: other.sort((a, b) => nat(a.c.title, b.c.title) || nat(a.e.path, b.e.path)) };
}
const watchedMark = (e) => settings.localWatched[e.id] ? '<span class="lf-seen">' + icon('check') + '</span>' : (settings.localResume || {})[e.id] && e.duration ? `<span class="bar"><i style="width:${Math.min(100, ((settings.localResume[e.id] / e.duration) * 100)).toFixed(0)}%"></i></span>` : '';
const posterCard = (title, sub, img, attrs, extra = '') => `<a class="card" ${attrs}><div class="art">${img ? `<img loading="lazy" src="${esc(img)}" alt="">` : `<span class="ph">${esc(title)}</span>`}${extra}</div><div class="meta"><b>${esc(title)}</b><small>${esc(sub || '')}</small></div></a>`;
// Local files search: filters the open tab as you type (every word must appear in the item's title or details).
// The text is kept while you switch tabs, so the same search runs over movies, shows, music and videos.
let lfQuery = '';
const lfFilter = () => {
  const view = document.querySelector('[data-lf-view]'); if (!view) return;
  const words = lfQuery.toLowerCase().split(/\s+/).filter(Boolean);
  const items = view.querySelectorAll('.grid > *, .vid-list > *');
  let shown = 0;
  items.forEach((el) => { const hit = words.every((w) => el.textContent.toLowerCase().includes(w)); el.hidden = !hit; if (hit) shown++; });
  const none = view.querySelector('.lf-none'); if (none) none.hidden = !(items.length && !shown);
  const n = document.querySelector('.lf-search small'); if (n) n.textContent = words.length && items.length ? `${shown} of ${items.length}` : '';
};
document.addEventListener('input', (e) => { if (!e.target.matches?.('[data-lf-q]')) return; lfQuery = e.target.value; lfFilter(); });
// Video previews for local files: a still from about a fifth of the way in, made in the background as rows come
// into view (two at a time) and kept on this computer, and a short muted clip that plays while you hover a row.
// Files the built-in player can't decode (some mkv) keep the film icon.
const LBASE = /Windows|Android/i.test(navigator.userAgent) ? 'http://zlocal.localhost' : 'zlocal://localhost';
const thumbDb = (() => { let p; return () => (p ||= new Promise((ok) => { try { const r = indexedDB.open('zenith-local-thumbs', 1); r.onupgradeneeded = () => r.result.createObjectStore('t'); r.onsuccess = () => ok(r.result); r.onerror = () => ok(null); } catch { ok(null); } })); })();
const thumbGet = async (id) => { const db = await thumbDb(); if (!db) return null; return new Promise((ok) => { const q = db.transaction('t').objectStore('t').get(id); q.onsuccess = () => ok(q.result || null); q.onerror = () => ok(null); }); };
const thumbPut = async (id, v) => { const db = await thumbDb(); if (db) try { db.transaction('t', 'readwrite').objectStore('t').put(v, id); } catch {} };
const grab = (id) => new Promise((ok) => {
  const v = document.createElement('video'); v.muted = true; v.preload = 'metadata'; v.crossOrigin = 'anonymous';
  const done = (x) => { clearTimeout(t); v.removeAttribute('src'); v.load(); ok(x); }, t = setTimeout(() => done('none'), 15000);
  v.onloadedmetadata = () => { v.currentTime = Math.min(isFinite(v.duration) ? v.duration * .2 : 5, 120); };
  v.onseeked = () => { try { const c = document.createElement('canvas'); c.width = 320; c.height = Math.round(320 * (v.videoHeight / v.videoWidth || .5625)); c.getContext('2d').drawImage(v, 0, 0, c.width, c.height); done(c.toDataURL('image/jpeg', .72)); } catch { done('none'); } };
  v.onerror = () => done('none'); v.src = `${LBASE}/file/${id}`;
});
const thumbQueue = []; let thumbBusy = 0;
const thumbNext = async () => {
  while (thumbBusy < 2 && thumbQueue.length) {
    const el = thumbQueue.shift(); if (!el.isConnected) continue; thumbBusy++;
    const id = el.dataset.lthumb; let src = await thumbGet(id);
    if (!src) { src = await grab(id); thumbPut(id, src); }
    if (src && src !== 'none' && el.isConnected) { el.insertAdjacentHTML('afterbegin', `<img alt="" src="${src}">`); el.classList.add('has'); }
    thumbBusy--;
  }
};
const thumbSeen = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { thumbSeen.unobserve(e.target); thumbQueue.push(e.target); } thumbNext(); }, { rootMargin: '300px' });
const thumbWatch = () => document.querySelectorAll('[data-lthumb]:not(.seen)').forEach((el) => { el.classList.add('seen'); thumbSeen.observe(el); });
document.addEventListener('mouseover', (e) => {
  const row = e.target.closest?.('.lf-vrow'); if (!row || row._pv) return;
  const box = row.querySelector('.lf-thumb.has'); if (!box) return;
  const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.src = `${LBASE}/file/${row.dataset.lvid}`;
  v.onloadedmetadata = () => { v.currentTime = isFinite(v.duration) ? v.duration * .25 : 10; v.play().catch(() => {}); };
  v.onplaying = () => box.classList.add('live'); box.append(v); row._pv = v;
  row.addEventListener('mouseleave', () => { v.pause(); v.removeAttribute('src'); v.load(); v.remove(); box.classList.remove('live'); row._pv = null; }, { once: true });
});
const LTABS = [['movies', 'Movies'], ['shows', 'TV shows'], ['music', 'Music'], ['videos', 'Videos'], ['folders', 'Folders']];
route('local', async (tab = '') => {
  tab = String(tab).split('?')[0];
  if (!desktop?.libraryGet) return `<div class="empty"><h2>Local files are in the desktop app</h2><p>Your own movies, shows, music and videos play in the Windows, Mac and Linux apps.</p></div>`;
  const lib = await library(true), all = sorted(), songs = (lib?.entries || []).filter((e) => e.kind === 'audio');
  const counts = { movies: all.movies.length, shows: all.shows.length, music: songs.length, videos: all.other.length, folders: lib?.folders.length || 0 };
  if (!tab) tab = lib?.folders.length ? (['movies', 'shows', 'music', 'videos'].find((k) => counts[k]) || 'folders') : 'folders';
  matchAll([...all.movies.map((x) => ({ kind: 'movie', t: x.c.title, yr: x.c.year })), ...all.shows.map((s) => ({ kind: 'tv', t: s.show, yr: s.year }))]).then((n) => { if (n && /^#\/local\/?(movies|shows)?\b/.test(location.hash)) render(); }).catch(() => {});
  const tabs = `<div class="chips">${LTABS.map(([k, l]) => `<a class="chip ${k === tab ? 'on' : ''}" href="#/local/${k}" style="text-decoration:none">${l}${counts[k] && k !== 'folders' ? ` <small>${counts[k]}</small>` : ''}</a>`).join('')}</div>`;
  const search = tab === 'folders' ? '' : `<label class="lf-search">${icon('search')}<input type="search" data-lf-q placeholder="Search ${LTABS.find(([k]) => k === tab)?.[1].toLowerCase() || 'local files'}" value="${esc(lfQuery)}" autocomplete="off" spellcheck="false"><small></small></label>`;
  const top = `<div class="page-head"><div><span class="kicker">On this computer</span><h1>Local files</h1></div><div class="acts"><button class="btn gold" data-lib-add>${icon('plus')} Add a folder</button>${lib?.folders.length ? `<button class="btn" data-lib-scan>${icon('refresh')} Rescan</button>` : ''}</div></div>${tabs}`;
  const empty = (what) => `<div class="empty"><h2>No ${what} found</h2><p>Add the folder you keep them in, or rescan if you just added files.</p></div>`;
  let body = '';
  if (tab === 'movies') body = all.movies.length ? `<div class="grid">${all.movies.map((x) => { const m = meta('movie', x.c.title, x.c.year); return posterCard(m?.t || x.c.title, m?.yr || x.c.year || '', m?.cover, `href="#/local/movies" data-lvid="${x.e.id}"`, watchedMark(x.e)); }).join('')}</div>` : empty('movies');
  else if (tab === 'shows') body = all.shows.length ? `<div class="grid">${all.shows.map((sh) => { const m = meta('tv', sh.show, sh.year), seen = sh.eps.filter((x) => settings.localWatched[x.e.id]).length; return posterCard(m?.t || sh.show, `${plural(sh.eps.length, 'episode')}${seen ? ` · ${seen} watched` : ''}`, m?.cover, `href="#/lshow/${encodeURIComponent(sh.key)}"`, seen === sh.eps.length ? '<span class="lf-seen">' + icon('check') + '</span>' : ''); }).join('')}</div>` : empty('TV shows');
  else if (tab === 'music') { const al = localAlbums().sort((a, b) => nat(a.artist, b.artist) || nat(a.name, b.name)); body = al.length ? `<div class="acts" style="margin-bottom:12px"><button class="btn gold" data-play-local-all>${icon('shuffle')} Shuffle all ${plural(songs.length, 'song')}</button></div><div class="grid">${al.map((a) => square({ ...asTrack(a.first), Name: a.name }, [a.artist, a.year || ''].filter(Boolean).join(' · '), `#/lalbum/${encodeURIComponent(a.key)}`)).join('')}</div>` : empty('music'); }
  else if (tab === 'videos') body = all.other.length ? `<div class="vid-list">${all.other.map((x) => { const v = x.e, at = (settings.localResume || {})[v.id]; return `<button class="acc-row lf-vrow" data-lvid="${v.id}"><span class="lf-thumb" data-lthumb="${v.id}">${icon('film')}</span><span><b>${esc(x.c.title)}</b><small>${[v.duration ? fmtTime(v.duration) : '', settings.localWatched[v.id] ? 'watched' : at ? `resume at ${fmtTime(at)}` : '', v.subs?.length ? plural(v.subs.length, 'subtitle file') : '', esc(v.path)].filter(Boolean).join(' · ')}</small></span>${icon('play')}</button>`; }).join('')}</div>` : empty('other videos');
  else body = `${lib?.folders.length ? `<div class="lib-folders">${lib.folders.map((f) => `<span class="chip">${icon('book')} ${esc(f)} <button class="icon-btn small" data-lib-rm="${esc(f)}" aria-label="Remove folder">${icon('x')}</button></span>`).join('')}</div><p class="hint">${plural(counts.movies, 'movie')}, ${plural(counts.shows, 'show')}, ${plural(songs.length, 'song')} and ${plural(counts.videos, 'other video')}${lib.scanned ? `. Checked ${new Date(lib.scanned * 1000).toLocaleString()}` : ''}.</p>` : ''}
    <div class="empty" style="text-align:left;max-width:640px"><h2>${lib?.folders.length ? 'How Zenithfin reads your files' : 'Add your movies, shows and music'}</h2><p>Pick the folders where you keep them. Zenith only reads them, it never changes, moves or uploads anything.</p>
    <p class="hint">Movies are found by name and year, like <b>Dune Part Two (2024).mkv</b>. Episodes by <b>S02E05</b> in the name, or a <b>Season 2</b> folder inside the show's folder. Songs by their tags. Subtitle files with the same name as a video (<b>Film.srt</b>, <b>Film.en.srt</b>) show up as subtitles.</p>
    ${account.signedIn ? '<p class="hint">Movies and shows get posters from TMDB, and finishing one marks it watched on Zenith Catalogued.</p>' : '<p class="hint">Sign in to your Zenith account to get posters, and to have what you finish marked watched on Zenith Catalogued.</p>'}</div>`;
  setTimeout(() => { lfFilter(); thumbWatch(); }, 0);
  return top + search + `<div data-lf-view>${body}<div class="empty lf-none" hidden><h2>Nothing matches</h2><p>Try fewer or different words.</p></div></div>`;
});
route('lshow', async (key) => {
  await library(); key = decodeURIComponent(String(key).split('?')[0]);
  const sh = sorted().shows.find((x) => x.key === key); if (!sh) return '<div class="empty"><h2>That show is gone</h2><p>Rescan your folders.</p></div>';
  const m = meta('tv', sh.show, sh.year), seasons = [...new Set(sh.eps.map((x) => x.c.season))];
  const next = sh.eps.find((x) => !settings.localWatched[x.e.id]) || sh.eps[0];
  return `<div class="mus-hero">${m?.cover ? `<img class="mus-cover poster" src="${esc(m.cover)}" alt="">` : `<div class="mus-cover poster ph">${icon('tv')}</div>`}<div><span class="kicker">TV show · on this computer</span><h1>${esc(m?.t || sh.show)}</h1><p>${[m?.yr || sh.year, plural(seasons.length, 'season'), plural(sh.eps.length, 'episode')].filter(Boolean).join(' · ')}</p>
    <div class="acts"><button class="btn gold" data-lvid="${next.e.id}">${icon('play')} ${next === sh.eps[0] && !settings.localWatched[next.e.id] ? 'Play' : `Play S${next.c.season} E${next.c.ep}`}</button></div></div></div>
    ${seasons.map((sn) => `<h3 class="disc">Season ${sn}</h3><div class="trk-list">${sh.eps.filter((x) => x.c.season === sn).map((x) => `<div class="trk${settings.localWatched[x.e.id] ? ' seen' : ''}" data-lvid="${x.e.id}" tabindex="0"><span class="trk-n">${settings.localWatched[x.e.id] ? icon('check') : x.c.ep}</span><span class="trk-t"><b>Episode ${x.c.ep}</b><small>${esc(segs(x.e.path).pop())}</small></span><span class="trk-d">${x.e.duration ? fmtTime(x.e.duration) : ''}</span><span></span></div>`).join('')}</div>`).join('')}`;
});
// Finished (the player calls this near the end): remember it, and mark it on Catalogued
window.zenithLocalWatched = async (e) => {
  settings.localWatched[e.id] = Date.now(); save();
  if (!account.signedIn) return;
  const c = classify(e), H = { Authorization: 'Bearer ' + account.token };
  try {
    if (c.type === 'movie') { const m = meta('movie', c.title, c.year); if (m?.key) await http(`${CAT}/entry/${encodeURIComponent(m.key)}`, { method: 'PUT', headers: H, body: { status: 'Completed', progress: 1 } }); }
    else if (c.type === 'episode') {
      const m = meta('tv', c.show, c.year); if (!m?.key) return;
      const d = await http(`${CAT}/media/${encodeURIComponent(m.key)}`, { headers: H });
      const ss = (d.media?.seasons || []).filter((x) => x.n > 0), before = ss.filter((x) => x.n < c.season).reduce((a, x) => a + x.eps, 0), abs = before + c.ep;
      const cur = d.mine?.entry?.progress || 0, total = d.media?.total || 0;
      if (abs > cur) await http(`${CAT}/entry/${encodeURIComponent(m.key)}`, { method: 'PUT', headers: H, body: { status: total && abs >= total ? 'Completed' : 'Watching', progress: abs } });
    }
  } catch {}
};
route('lalbum', async (key) => {
  await library(); key = decodeURIComponent(key);
  const list = keep((LIB?.entries || []).filter((e) => e.kind === 'audio' && albumKey(e) === key).map(asTrack));
  if (!list.length) return '<div class="empty"><h2>That album is gone</h2><p>Rescan your folders.</p></div>';
  const a = list[0], ids = list.map((t) => t.Id).join(','), total = list.reduce((x, t) => x + secs(t), 0), art = artOf(a);
  return `<div class="mus-hero">${art ? `<img class="mus-cover" src="${esc(art)}" alt="">` : `<div class="mus-cover ph">${icon('music')}</div>`}<div><span class="kicker">Album · on this computer</span><h1>${esc(a.Album || 'Unknown album')}</h1><p>${esc(a.AlbumArtist || '')}${a.ProductionYear ? ` · ${a.ProductionYear}` : ''} · ${plural(list.length, 'song')} · ${fmtTime(total)}</p>
    <div class="acts"><button class="btn gold" data-play-list="${ids}">${icon('play')} Play</button><button class="btn" data-play-list="${ids}" data-shuf>${icon('shuffle')} Shuffle</button><button class="btn" data-add-pl="${ids}">${icon('plus')} Add to playlist</button></div></div></div>${trackRows(list, { album: true })}`;
});
// Videos play in Zenith's full video player: resume, subtitles (files beside the video), speed, skip, picture in picture, mini player.
// The videos after it in the same folder are queued, so a folder of episodes plays like a show.
const asVideo = (e) => { const c = classify(e), m = c.type === 'movie' ? meta('movie', c.title, c.year) : c.type === 'episode' ? meta('tv', c.show, c.year) : null;
  return c.type === 'episode' ? { Id: 'local:' + e.id, Name: `Episode ${c.ep}`, Type: 'Movie', ProductionYear: `${m?.t || c.show} · S${c.season} E${c.ep}`, RunTimeTicks: Math.round((e.duration || 0) * 1e7), _local: e }
    : { Id: 'local:' + e.id, Name: m?.t || c.title, Type: 'Movie', ProductionYear: m?.yr || c.year || undefined, RunTimeTicks: Math.round((e.duration || 0) * 1e7), _local: e }; };
async function playVideo(id) {
  const e = LIB?.entries.find((x) => x.id === id); if (!e) return;
  const c = classify(e), sh = c.type === 'episode' ? sorted().shows.find((x) => x.eps.some((y) => y.e.id === id)) : null;
  const same = sh ? sh.eps.map((x) => x.e) : [];
  // Only episodes play on to the next one; clips and other videos just play by themselves
  const after = sh ? same.slice(same.findIndex((x) => x.id === id) + 1).map(asVideo) : [];
  try { await (await import('./player.js')).play(asVideo(e), { queue: after }); }
  catch (x) { toast(`Couldn't play this video here: ${x.message}`, 'err'); }
}
document.addEventListener('click', async (e) => {
  if (e.target.closest('[data-lib-add]')) { const b = e.target.closest('[data-lib-add]'); b.disabled = true; b.textContent = 'Scanning…'; try { const r = await desktop.libraryAdd(); if (r) { LIB = r; toast(`Found ${plural(r.entries.length, 'file')}`, 'ok'); } } catch (x) { toast(String(x?.message || x), 'err'); } location.hash = '#/local/' + (location.hash.match(/^#\/local\/(\w+)/)?.[1] || 'folders') + '?' + Date.now(); return; }
  if (e.target.closest('[data-lib-scan]')) { const b = e.target.closest('[data-lib-scan]'); b.disabled = true; b.textContent = 'Scanning…'; try { LIB = await desktop.libraryScan(); toast('Up to date', 'ok'); } catch (x) { toast(String(x?.message || x), 'err'); } location.hash = '#/local/' + (location.hash.match(/^#\/local\/(\w+)/)?.[1] || 'folders') + '?' + Date.now(); return; }
  const rm = e.target.closest('[data-lib-rm]'); if (rm) { LIB = await desktop.libraryRemove(rm.dataset.libRm); location.hash = '#/local/' + (location.hash.match(/^#\/local\/(\w+)/)?.[1] || 'folders') + '?' + Date.now(); return; }
  if (e.target.closest('[data-play-local-all]')) { setQueue(keep(LIB.entries.filter((x) => x.kind === 'audio').map(asTrack)), 0, true); return; }
  const lv = e.target.closest('[data-lvid]'); if (lv) { e.preventDefault(); playVideo(lv.dataset.lvid); return; }
  const zd = e.target.closest('[data-zl-delete]'); if (zd && await confirmBox('Delete this playlist? The songs stay where they are.', 'Delete')) { settings.music.lists = settings.music.lists.filter((x) => x.id !== zd.dataset.zlDelete); save(); location.hash = '#/music/playlists'; }
});

// ── Gapless player ─────────────────────────────────────────────────────
// Two sources at most: the song playing and the next one, already scheduled to start the moment the first ends.
const player = {
  ctx: null, gain: null, queue: [], order: [], pos: -1, now: null, playing: false,
  manual: [], from: '', recent: [], view: 'np', // manual: songs you queued yourself; they play first and stay when you start something else
  cur: null, next: null, // { i, t, buf, src, at (context time the song's 0:00 lands on), off }
  bufs: new Map(),
};
const ctx = () => {
  if (!player.ctx) { player.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'playback' }); player.gain = player.ctx.createGain(); player.gain.gain.value = settings.music.volume; player.gain.connect(player.ctx.destination); }
  return player.ctx;
};
// The original file first; if it can't be decoded (or fetched), a transcode
const noCors = new Set();
const directEls = new Set(); // plain audio elements for servers that block direct reads; only one may ever be heard
const hushOthers = (keep) => { for (const e of directEls) if (e !== keep) { clearTimeout(e._timer); e.pause(); } }; // servers that refuse direct reads, so we stop trying them first
function load(t) {
  if (player.bufs.has(t.Id)) return player.bufs.get(t.Id);
  const get = (url) => fetch(url).then((r) => { if (!r.ok) throw new Error(`The server answered ${r.status}.`); return r.arrayBuffer(); }).then((b) => ctx().decodeAudioData(b));
  // A friend's server may not let the app read its files directly (no CORS headers)
  const blocked = (file) => stream(file, true);
  const remote = (file, mp3) => { const o = new URL(file).origin; if (noCors.has(o)) return blocked(file);
    return get(file).catch((e) => { if (!(e instanceof TypeError)) return get(mp3); noCors.add(o); return blocked(file); }); };
  // Linux and Mac: decoding a whole song up front blocks WebKit for seconds, so local songs stream through an audio element instead
  // direct: a server that won't share its files with the page still plays through a plain audio element, streaming
  // from the first second. It can't go through the mixer, so its volume is set on the element itself.
  const stream = (url, direct) => new Promise((ok, bad) => { const el = new Audio(); el.preload = 'auto'; el.src = url; el.onloadedmetadata = () => { if (direct) { el._direct = true; el.volume = settings.music.volume; directEls.add(el); } else ctx().createMediaElementSource(el).connect(player.gain); ok({ el, duration: el.duration }); }; el.onerror = () => bad(new Error(el.error?.message || 'Load failed')); });
  const p = t._local && STREAM_LOCAL ? stream(`${LOCAL_BASE}/file/${t._local.id}`) : t._local ? get(`${LOCAL_BASE}/file/${t._local.id}?whole=1`) : remote(inG(t, () => jf.audioFile(t.Id)), inG(t, () => jf.audioTranscode(t.Id)));
  p.catch(() => player.bufs.delete(t.Id));
  player.bufs.set(t.Id, p);
  // Only the songs around the current one stay in memory
  const keepIds = new Set([player.now?.Id, t.Id, track(player.pos + 1)?.Id, track(player.pos - 1)?.Id]);
  for (const k of player.bufs.keys()) if (!keepIds.has(k)) { player.bufs.get(k)?.then((b) => { if (b?.el?._direct) { b.el.pause(); directEls.delete(b.el); b.el.removeAttribute('src'); b.el.load(); } }).catch(() => {}); player.bufs.delete(k); }
  return p;
}
const MAN = -2; // "the next song you queued yourself"
const track = (p) => { if (p === MAN) return player.manual[0] || null; if (!player.order.length) return null; if (p >= player.order.length) { if (settings.music.repeat !== 'all') return null; p %= player.order.length; } return p < 0 ? null : player.queue[player.order[p]]; };
const nextPos = () => (settings.music.repeat === 'one' ? (player.manualNow ? MAN - 1 : player.pos) : player.manual.length ? MAN : player.pos + 1 < player.order.length ? player.pos + 1 : settings.music.repeat === 'all' ? 0 : -1);
function stopSources() { for (const s of [player.cur, player.next]) { try { s?.src && (s.src.onended = null, s.src.stop()); } catch {} } player.cur = player.next = null; }
const STREAM_LOCAL = !/Windows|Android/i.test(navigator.userAgent);
function startSource(buf, when, off) {
  if (buf.el) {
    const el = buf.el; let timer = 0, cb = null;
    const go = () => { if (el._direct) hushOthers(el); el.currentTime = off; el.play().catch(() => {}); };
    const wait = (when - ctx().currentTime) * 1000; if (wait > 20) el._timer = timer = setTimeout(go, wait); else go();
    el.onended = () => cb?.();
    return { stop() { clearTimeout(timer); el.pause(); }, set onended(f) { cb = f; }, get onended() { return cb; } };
  } const src = ctx().createBufferSource(); src.buffer = buf; src.connect(player.gain); src.start(when, off); return src; }

let token = 0;
const remember = (t) => { player.recent = [t, ...player.recent.filter((x) => x.Id !== t.Id)].slice(0, 50); };
// given: play this exact song (seeking, resuming, Recently played) without moving through the queue
async function playAt(p, off = 0, given = null) {
  if (p === MAN - 1) { given = player.now; } // repeat one on a song you queued
  const t = given || track(p); if (!t) return stop();
  const my = ++token; stopSources();
  if (!given) { if (p === MAN) player.manual.shift(); else player.pos = p % player.order.length; player.manualNow = p === MAN; }
  if (!given || off === 0) remember(t);
  player.now = t; player.playing = true; scrobble.start(t); paint(true);
  let buf; try { buf = await load(t); player.fails = 0; } catch (e) {
    if (my !== token) return;
    // One bad file skips ahead; three in a row means something bigger is wrong, so stop instead of flooding toasts
    player.fails = (player.fails || 0) + 1;
    if (player.fails >= 3) { player.fails = 0; stop(); toast(`Couldn't play these songs (${e.message}). ${t._local ? 'Try Local files > Rescan, or check the folder is still there.' : 'Check your connection to the server.'}`, 'err'); window.ZenithReport?.report(e, { message: `Music playback failed: ${e.message}`, extra: { local: !!t._local, base: t._local ? LOCAL_BASE : 'jellyfin' } }); return; }
    toast(`Couldn't play ${t.Name}: ${e.message}`, 'err'); return skip(1); }
  if (my !== token) return;
  if (ctx().state === 'suspended') await ctx().resume();
  const at = ctx().currentTime + 0.05;
  player.cur = { t, buf, src: startSource(buf, at, off), at: at - off };
  player.cur.src.onended = () => { if (my === token && !player.next) ended(); };
  paint(); queueNext(my);
}
// Schedule the next song to begin exactly where this one stops
async function queueNext(my) {
  const np = nextPos(); if (np === -1) return;
  const t = np === MAN - 1 ? player.now : track(np); if (!t) return;
  let buf; try { buf = await load(t); } catch { return; }
  if (my !== token || !player.cur) return;
  const when = player.cur.at + player.cur.buf.duration;
  if (when < ctx().currentTime + 0.02) return; // too late to join cleanly; ended() picks it up
  const src = startSource(buf, when, 0);
  player.next = { t, buf, src, at: when, p: np };
  player.cur.src.onended = () => { if (my !== token) return; advance(); };
}
function advance() {
  const n = player.next; if (!n) return ended();
  scrobble.done(player.cur.t, player.cur.buf.duration);
  player.cur = n; player.next = null; if (n.p === MAN) player.manual.shift(); else if (n.p !== MAN - 1) { player.pos = n.p; player.manualNow = false; } else player.manualNow = true; player.now = n.t; remember(n.t); scrobble.start(n.t);
  const my = token; player.cur.src.onended = () => { if (my === token && !player.next) ended(); };
  paint(true); queueNext(my);
}
function ended() { if (player.cur) scrobble.done(player.cur.t, player.cur.buf.duration); const np = nextPos(); if (np === -1) { player.playing = false; player.cur = null; paint(); return; } playAt(np); }
const position = () => (player.cur ? Math.max(0, Math.min(player.cur.buf.duration, ctx().currentTime - player.cur.at)) : 0);
function toggle() {
  if (!player.now) return;
  if (!player.cur) return playAt(player.pos, 0, player.now);
  if (player.playing) { ctx().suspend(); player.cur?.buf.el?.pause(); hushOthers(null); player.playing = false; } else { ctx().resume(); player.cur?.buf.el?.play().catch(() => {}); player.playing = true; }
  paint();
}
function seek(s) { if (player.cur) playAt(player.pos, Math.max(0, Math.min(s, player.cur.buf.duration - 0.2)), player.now); }
function skip(d) { if (d < 0 && position() > 3) return seek(0); if (d > 0 && player.manual.length) return playAt(MAN); const p = player.pos + d; if (p < 0) return seek(0); if (p >= player.order.length && settings.music.repeat !== 'all') return stop(); playAt(p % player.order.length); }
// Drop the song lined up to follow and line up whatever comes next now
function resched() { if (player.next) { try { player.next.src.onended = null; player.next.src.stop(); } catch {} player.next = null; } if (player.cur) { const my = token; player.cur.src.onended = () => { if (my === token && !player.next) ended(); }; queueNext(my); } paint(true); }
function stop() { token++; stopSources(); player.playing = false; paint(); }
function setQueue(list, start = 0, shuffle = settings.music.shuffle, from = '') {
  list = list.filter(Boolean); if (!list.length) return;
  player.from = from || ($('#view h1')?.textContent || '').trim() || 'this list';
  player.queue = list; player.order = list.map((_, i) => i);
  if (shuffle) { const first = player.order.splice(start, 1)[0]; for (let i = player.order.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [player.order[i], player.order[j]] = [player.order[j], player.order[i]]; } player.order.unshift(first); start = 0; }
  playAt(start);
  if (document.body.classList.contains('tv')) location.hash = '#/nowplaying'; // no player bar on TV: show the full view
}
function addNext(list, now = false) {
  if (!player.now) return setQueue(list, 0, false);
  player.manual.unshift(...list); resched();
  toast(now ? 'Playing next' : `Added ${plural(list.length, 'song')} to the queue`, 'ok');
}
function setShuffle(onoff) {
  settings.music.shuffle = onoff; save();
  if (!player.queue.length) return paint();
  const cur = player.order[player.pos], rest = player.queue.map((_, i) => i).filter((i) => i !== cur);
  if (onoff) for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
  player.order = onoff ? [cur, ...rest] : player.queue.map((_, i) => i); player.pos = player.order.indexOf(cur);
  if (player.next) { try { player.next.src.onended = null; player.next.src.stop(); } catch {} player.next = null; queueNext(token); }
  paint();
}

// ── Plays: Jellyfin's own play count, and Catalogued (your listening history) ──
// A play counts at half the song or 4 minutes, and never under 30 seconds, like the Zenith tracker.
const scrobble = {
  t: null, since: 0,
  start(t) { this.t = t; this.since = Date.now(); heard(t); if (!t._local) inG(t, () => jf.music('/Sessions/Playing', { method: 'POST', body: { ItemId: t.Id, CanSeek: true, PlayMethod: 'DirectPlay' } })).catch(() => {}); if (account.signedIn) http(CAT + '/nowplaying', { method: 'POST', headers: { Authorization: 'Bearer ' + account.token }, body: { track: t.Name, artist: by(t), album: t.Album || '', src: 'zenith' } }).catch(() => {}); },
  done(t, dur) {
    const heard = (Date.now() - this.since) / 1000; if (this.t?.Id !== t.Id) return;
    if (!t._local) inG(t, () => jf.music('/Sessions/Playing/Stopped', { method: 'POST', body: { ItemId: t.Id, PositionTicks: Math.round(dur * 1e7) } })).catch(() => {});
    if (heard >= 30 && (heard >= dur / 2 || heard >= 240)) {
      if (!t._local) inG(t, () => jf.music(`${U()}/PlayedItems/${t.Id}`, { method: 'POST' })).catch(() => {});
      if (account.signedIn) http(CAT + '/plays', { method: 'POST', headers: { Authorization: 'Bearer ' + account.token }, body: { plays: [{ ts: Math.floor(this.since / 1000), track: t.Name, artist: by(t), album: t.Album || '', ms: Math.round(Math.max(30, heard) * 1000), src: 'zenith' }] } }).catch(() => {});
    }
    this.t = null;
  },
};

// ── The player bar ─────────────────────────────────────────────────────
function bar() {
  let b = $('#mus-bar'); if (b) return b;
  b = document.createElement('div'); b.id = 'mus-bar'; b.setAttribute('role', 'region'); b.setAttribute('aria-label', 'Music player');
  b.innerHTML = `<div class="mb-in"><div class="mb-left"><a class="mb-now" href="#/nowplaying" data-mb-album><img alt=""><span><b></b><small></small></span></a><span class="mb-like"></span></div>
    <div class="mb-center"><div class="mb-ctl"><button class="icon-btn" data-mb="shuffle" aria-label="Shuffle">${icon('shuffle')}</button><button class="icon-btn" data-mb="prev" aria-label="Previous">${icon('prev')}</button>
      <button class="icon-btn mb-play" data-mb="play" aria-label="Play"></button><button class="icon-btn" data-mb="next" aria-label="Next">${icon('nextep')}</button><button class="icon-btn" data-mb="repeat" aria-label="Repeat">${icon('refresh')}<em></em></button></div>
      <div class="mb-prog"><span class="mb-t1">0:00</span><div class="mb-seek"><input type="range" min="0" max="1000" value="0" aria-label="Seek" data-mb-seek><i></i></div><span class="mb-t2">0:00</span></div></div>
    <div class="mb-side"><span class="mb-time"></span><a class="icon-btn" href="#/nowplaying" data-mb-lyr aria-label="Lyrics" title="Lyrics">${icon('mic')}</a><button class="icon-btn" data-mb="queue" aria-label="Queue">${icon('list')}</button><span class="vol-wrap"><button class="icon-btn vol-ic" data-mb-mute aria-label="Mute">${icon(settings.music.volume ? 'volume' : 'mute')}</button><input type="range" min="0" max="100" class="mb-vol" aria-label="Volume" value="${Math.round(settings.music.volume * 100)}" style="--v:${Math.round(settings.music.volume * 100)}%"></span><button class="icon-btn" data-mb="close" aria-label="Stop and close">${icon('x')}</button></div></div>`;
  document.body.appendChild(b); return b;
}
let seeking = false;
function paint(meta = false) {
  document.body.classList.toggle('mus-playing', !!player.playing);
  // The big Play button on the page you're playing from becomes Pause; that list glows in Your Library
  { const ids = player.queue.map((x) => x?.Id).join(',');
    for (const b of document.querySelectorAll('.mus-bar [data-play-list]:not([data-shuf])')) { const on = !!ids && b.dataset.playList === ids; b.classList.toggle('is-now', on); const want = on && player.playing ? 'pause' : 'play'; if (b.dataset.ic !== want) { b.dataset.ic = want; b.innerHTML = `${icon(want)} ${want === 'pause' ? 'Pause' : 'Play'}`; } }
    for (const r of document.querySelectorAll('#mus-lib .lib-row')) r.classList.toggle('playing', !!player.fromHref && r.getAttribute('href') === player.fromHref); }
  const t = player.now, b = bar();
  b.hidden = !t; document.body.classList.toggle('has-music', !!t); if (!t) return;
  if (meta) {
    const art = artOf(t, 200); b.querySelector('.mb-now img').src = art || ''; b.querySelector('.mb-now img').hidden = !art;
    b.querySelector('.mb-now b').textContent = t.Name; b.querySelector('.mb-now small').textContent = by(t); b.querySelector('.mb-like').innerHTML = saveBtn(t);
    $$('.trk').forEach((r) => r.classList.toggle('on', r.dataset.tid === t.Id));
    if ('mediaSession' in navigator) navigator.mediaSession.metadata = new MediaMetadata({ title: t.Name, artist: by(t), album: t.Album || '', artwork: art ? [{ src: artOf(t, 512), sizes: '512x512' }] : [] });
  }
  b.querySelector('.mb-play').innerHTML = icon(player.playing ? 'pause' : 'play');
  if (meta && $('#np-view')) paintNow();
  if (meta) { document.body.classList.toggle('mus-np-on', document.body.classList.contains('mus-mode') && !!t); paintNP(); }
  $$('#np-view [data-mb="play"]').forEach((x) => (x.innerHTML = icon(player.playing ? 'pause' : 'play')));
  $$('#np-view [data-mb="shuffle"]').forEach((x) => x.classList.toggle('on', settings.music.shuffle));
  $$('#np-view [data-mb="repeat"]').forEach((x) => { x.classList.toggle('on', settings.music.repeat !== 'off'); x.querySelector('em').textContent = settings.music.repeat === 'one' ? '1' : ''; });
  b.querySelector('[data-mb="shuffle"]').classList.toggle('on', settings.music.shuffle);
  const rp = b.querySelector('[data-mb="repeat"]'); rp.classList.toggle('on', settings.music.repeat !== 'off'); rp.querySelector('em').textContent = settings.music.repeat === 'one' ? '1' : '';
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = player.playing ? 'playing' : 'paused';
  tick();
}
function tick() {
  const d = player.cur?.buf.duration || secs(player.now || {}), p = position();
  const nv = $('#np-view'); if (nv && !seeking) { nv.querySelector('.np-time').textContent = `${fmtTime(p)} / ${fmtTime(d)}`; nv.querySelector('[data-mb-seek]').value = d ? Math.round((p / d) * 1000) : 0; nv.querySelector('.np-seek i').style.width = `${d ? (p / d) * 100 : 0}%`; }
  const b = $('#mus-bar'); if (!b || b.hidden) return;
  b.querySelector('.mb-t1').textContent = fmtTime(player.cur ? p : 0); b.querySelector('.mb-t2').textContent = fmtTime(d || 0);
  b.querySelector('.mb-time').textContent = player.cur ? `${fmtTime(p)} / ${fmtTime(d)}` : player.playing ? 'Loading…' : `0:00 / ${fmtTime(d)}`;
  if (!seeking) { b.querySelector('[data-mb-seek]').value = d ? Math.round((p / d) * 1000) : 0; b.querySelector('.mb-seek i').style.width = `${d ? (p / d) * 100 : 0}%`; }
}
setInterval(() => player.playing && tick(), 500);
if ('mediaSession' in navigator) {
  const ms = navigator.mediaSession;
  ms.setActionHandler('play', () => !player.playing && toggle()); ms.setActionHandler('pause', () => player.playing && toggle());
  ms.setActionHandler('previoustrack', () => skip(-1)); ms.setActionHandler('nexttrack', () => skip(1));
  try { ms.setActionHandler('seekto', (e) => seek(e.seekTime)); } catch {}
}
// Up next, Spotify style: what you queued yourself, then the rest of what you're playing
function upcoming(n = 60) {
  const out = player.manual.slice(0, n).map((t, i) => ({ t, man: i }));
  for (let p = player.pos + 1; p < player.order.length && out.length < n; p++) out.push({ t: player.queue[player.order[p]], pos: p });
  return out;
}
const qRow = (t, attr, del) => { const a = artOf(t, 96); return `<div class="lib-row q-row" ${attr} tabindex="0">${a ? `<img class="lib-art" src="${esc(a)}" alt="" loading="lazy">` : `<span class="lib-art">${icon('music')}</span>`}<span><b>${esc(t.Name)}</b><small>${esc(by(t))}</small></span>${del ? `<button class="icon-btn small q-del" ${del} aria-label="Remove from queue" title="Remove">${icon('x')}</button>` : ''}</div>`; };
function queueHTML(view = player.view) {
  if (view === 'recent') return player.recent.length ? `<div class="q-sec">${player.recent.map((t, i) => qRow(t, `data-qrec="${i}"`)).join('')}</div>` : '<p class="hint">Songs you play show up here.</p>';
  const t = player.now; if (!t) return '<p class="hint">Nothing playing.</p>';
  const ctxUp = []; for (let p = player.pos + 1; p < player.order.length && ctxUp.length < 80; p++) ctxUp.push(p);
  return `<h4 class="q-h">Now playing</h4><div class="q-sec">${qRow(t, 'class="on"').replace('class="lib-row q-row" class="on"', 'class="lib-row q-row on"')}</div>
    ${player.manual.length ? `<h4 class="q-h">Next in queue <button class="q-clear" data-qclear>Clear queue</button></h4><div class="q-sec">${player.manual.map((m, i) => qRow(m, `data-qman="${i}"`, `data-qmdel="${i}"`)).join('')}</div>` : ''}
    ${ctxUp.length ? `<h4 class="q-h">Next from: ${esc(player.from || 'your list')}</h4><div class="q-sec">${ctxUp.map((p) => qRow(player.queue[player.order[p]], `data-qpos="${p}"`, `data-qdel="${p}"`)).join('')}</div>` : ''}`;
}
const qTabs = (v) => `<div class="q-tabs">${[['np', 'Now playing'], ['queue', 'Queue'], ['recent', 'Recently played']].map(([k, l]) => `<button class="${k === v ? 'on' : ''}" data-npv="${k}">${l}</button>`).join('')}</div>`;
function queueDialog(view = 'queue') {
  const d = modal(`<div class="q-modal">${qTabs(view).replace('<button class="" data-npv="np">Now playing</button>', '')}<div class="q-body">${queueHTML(view)}</div></div>`, { wide: true });
  d.dataset.qview = view;
  const again = () => { d.querySelector('.q-body').innerHTML = queueHTML(d.dataset.qview); d.querySelectorAll('[data-npv]').forEach((b) => b.classList.toggle('on', b.dataset.npv === d.dataset.qview)); };
  d.addEventListener('click', (e) => { const v = e.target.closest('[data-npv]'); if (v) { d.dataset.qview = v.dataset.npv; again(); return; } if (queueClick(e)) setTimeout(again, 0); });
}
// Clicks inside any queue list. True when the queue changed.
function queueClick(e) {
  const g = (k) => e.target.closest(`[${k}]`)?.getAttribute(k);
  if (g('data-qclear') != null) { player.manual = []; resched(); return true; }
  let v = g('data-qmdel'); if (v != null) { e.stopPropagation(); player.manual.splice(+v, 1); resched(); return true; }
  v = g('data-qdel'); if (v != null) { e.stopPropagation(); if (+v > player.pos) player.order.splice(+v, 1); resched(); return true; }
  v = g('data-qman'); if (v != null) { player.manual.splice(0, +v); playAt(MAN); return true; }
  v = g('data-qrec'); if (v != null) { const t = player.recent[+v]; if (t) playAt(player.pos, 0, t); return true; }
  v = g('data-qpos'); if (v != null) { playAt(+v); return true; }
  return false;
}

// ── Lyrics: from Jellyfin (it reads .lrc files and lyrics in tags), or from your own files. Timed lyrics follow the song ──
const LYR = new Map(); // track id -> [{ t: seconds or null, text }] or null
const parseLrc = (txt) => {
  const out = [];
  for (const raw of String(txt).replace(/\r/g, '').split('\n')) {
    const tags = [...raw.matchAll(/\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g)], text = raw.replace(/\[[^\]]*\]/g, '').trim();
    if (/^\[(ar|ti|al|by|offset|length|re|ve|au|la|id):/i.test(raw.trim())) continue;
    if (tags.length) for (const m of tags) out.push({ t: +m[1] * 60 + parseFloat(m[2].replace(':', '.')), text });
    else if (raw.trim()) out.push({ t: null, text: raw.trim() });
  }
  return out.some((l) => l.t != null) ? out.filter((l) => l.t != null).sort((a, b) => a.t - b.t) : out;
};
async function lyricsOf(t) {
  if (LYR.has(t.Id)) return LYR.get(t.Id);
  let lines = null;
  try {
    if (t._local) { const r = await fetch(`${LOCAL_BASE}/lyrics/${t._local.id}`); if (r.ok) lines = parseLrc(await r.text()); }
    else { const d = await jf.music(`/Audio/${t.Id}/Lyrics`); const L = d?.Lyrics || []; if (L.length) lines = L.map((l) => ({ t: l.Start != null ? l.Start / 1e7 : null, text: l.Text || '' })); if (lines && !lines.some((l) => l.t != null)) lines = lines.map((l) => ({ ...l, t: null })); }
  } catch {}
  if (lines && !lines.length) lines = null;
  LYR.set(t.Id, lines); return lines;
}
let showLyrics = settings.music.lyrics !== false;
async function paintLyrics() {
  const box = $('#np-view .np-lyrics'), t = player.now; if (!box || !t) return;
  box.dataset.for = t.Id; lastLine = -1; box.innerHTML = '<p class="hint">Looking for lyrics…</p>';
  const lines = await lyricsOf(t); if (box.dataset.for !== t.Id) return;
  $('#np-view [data-lyr]')?.toggleAttribute('hidden', !lines);
  box.hidden = !lines || !showLyrics; $('#np-view .np-next')?.toggleAttribute('hidden', !!lines && showLyrics);
  if (!lines) { box.innerHTML = ''; return; }
  const timed = lines.some((l) => l.t != null);
  box.classList.toggle('timed', timed);
  box.innerHTML = lines.map((l, i) => `<p data-li="${i}"${l.t != null ? ` data-at="${l.t}"` : ''}>${esc(l.text) || '♪'}</p>`).join('');
  lyrTick(true);
}
let lastLine = -1;
function lyrTick(force) {
  const box = $('#np-view .np-lyrics.timed'); if (!box || box.hidden) return;
  const p = position(), ps = [...box.querySelectorAll('p[data-at]')];
  let i = -1; for (let k = 0; k < ps.length; k++) { if (+ps[k].dataset.at <= p + 0.25) i = k; else break; }
  if (i === lastLine && !force) return; lastLine = i;
  ps.forEach((x, k) => { x.classList.toggle('on', k === i); x.classList.toggle('past', k < i); });
  if (ps[i]) box.scrollTo({ top: ps[i].offsetTop - box.clientHeight / 2 + ps[i].clientHeight / 2, behavior: force ? 'auto' : 'smooth' }); // only the lyrics scroll, never the page
}
setInterval(() => player.playing && lyrTick(), 250);
document.addEventListener('click', (e) => {
  const l = e.target.closest('#np-view .np-lyrics p[data-at]'); if (l) { seek(+l.dataset.at); return; }
  if (e.target.closest('#np-view [data-lyr]')) { showLyrics = !showLyrics; settings.music.lyrics = showLyrics; save(); paintLyrics(); }
});

// ── Liked Songs: Jellyfin favourites plus liked files on this computer ──
async function toggleLike(id) {
  const t = known.get(id) || (player.now?.Id === id ? player.now : null); if (!t) return;
  const on = !isLiked(t);
  if (t._local) { settings.music.liked = on ? [...settings.music.liked, id] : settings.music.liked.filter((x) => x !== id); save(); }
  else { try { await inG(t, () => jf.setFavorite(id, on)); t.UserData = { ...(t.UserData || {}), IsFavorite: on }; } catch (x) { toast(x.message, 'err'); return; } }
  $$(`[data-save="${CSS.escape(id)}"]`).forEach((b) => { b.classList.toggle('on', on); b.innerHTML = on ? SAVE_ON : SAVE_ADD; b.title = on ? 'Saved. Add to playlists' : 'Save to Liked Songs'; b.setAttribute('aria-label', b.title); });
  if (player.now?.Id === id) { const m = $('#mus-bar .mb-like'); if (m) m.innerHTML = saveBtn(player.now); }
  toast(on ? 'Added to Liked Songs' : 'Removed from Liked Songs', 'ok'); paintSide();
}
async function likedList() {
  const server = jf.ready() ? (await q({ IncludeItemTypes: AUDIO, Filters: 'IsFavorite', SortBy: 'DateCreated', SortOrder: 'Descending', Limit: '2000' }).catch(() => ({ Items: [] }))).Items || [] : [];
  await library(); const local = settings.music.liked.map((id) => LIB?.entries.find((e) => 'local:' + e.id === id)).filter(Boolean).map(asTrack);
  return keep([...server, ...local]);
}
route('liked', async () => {
  const list = await likedList(), ids = list.map((t) => t.Id).join(','), total = list.reduce((a, t) => a + secs(t), 0);
  return `<div class="mus-hero"><div class="mus-cover liked">${icon('heart')}</div><div><span class="kicker">Playlist</span><h1>Liked Songs</h1><p>${plural(list.length, 'song')}${total ? ` · ${fmtTime(total)}` : ''}</p>
    <div class="acts">${list.length ? `<button class="btn gold" data-play-list="${ids}">${icon('play')} Play</button><button class="btn" data-play-list="${ids}" data-shuf>${icon('shuffle')} Shuffle</button>` : ''}</div></div></div>
    ${list.length ? trackRows(list) : '<div class="empty"><h2>Songs you like show up here</h2><p>Tap the heart on any song.</p></div>'}`;
});

// ── Spotify-style layout on music pages: your library on the left, what's playing on the right ──
const MUSIC_ROUTES = new Set(['music', 'album', 'artist', 'playlist', 'zlist', 'lalbum', 'liked']);
const inMusic = () => { const n = location.hash.replace(/^#\/?/, '').split(/[/?]/)[0]; return MUSIC_ROUTES.has(n) || (n === 'local' && /^#\/local\/music/.test(location.hash)); };
let libFilter = settings.music.libFilter || 'all', libQ = '', sideRows = [];
// When each album and playlist was last played here, so Your Library can sort by it
settings.music.recent = settings.music.recent || {}; settings.music.pins = settings.music.pins || [];
function heard(t) {
  const r = settings.music.recent, now = Date.now();
  const al = t._local ? `#/lalbum/${encodeURIComponent(albumKey(t._local))}` : t.AlbumId ? `#/album/${t.AlbumId}${gsuf(t)}` : '';
  if (al) r[al] = now; if (player.fromHref && /^#\/(playlist|zlist|liked)/.test(player.fromHref)) r[player.fromHref] = now;
  const keys = Object.keys(r); if (keys.length > 400) keys.sort((a, b) => r[a] - r[b]).slice(0, keys.length - 400).forEach((k) => delete r[k]);
  save();
}
// Every album and playlist on every server, fetched in full and kept for a few minutes
let sideCache = null, sideAt = 0;
const sideLists = async () => {
  if (sideCache && Date.now() - sideAt < 300000) return sideCache;
  const [al, pl] = await Promise.all([everywhere(() => albums({ SortBy: 'SortName', Limit: '100000' })), everywhere(() => playlists())]);
  sideAt = Date.now(); return (sideCache = { al, pl });
};
async function paintSide() {
  const wide = !document.body.classList.contains('phone') && !document.body.classList.contains('tv');
  document.body.classList.toggle('mus-mode', wide && inMusic());
  document.body.classList.toggle('mus-np-on', wide && inMusic() && !!player.now);
  if (!wide || !inMusic()) return;
  let side = $('#mus-lib');
  if (!side) { side = document.createElement('aside'); side.id = 'mus-lib'; document.body.append(side); }
  const rows = [], img = (u, ic) => (u ? `<img class="lib-art" loading="lazy" src="${esc(u)}" alt="">` : `<span class="lib-art">${icon(ic)}</span>`);
  const liked = settings.music.liked.length + (jf.ready() ? (await q({ IncludeItemTypes: AUDIO, Filters: 'IsFavorite', Limit: '0' }).catch(() => ({})))?.TotalRecordCount || 0 : 0);
  rows.push({ f: 'playlists', href: '#/liked', art: `<span class="lib-art liked">${icon('heart')}</span>`, t: 'Liked Songs', s: `Playlist · ${plural(liked, 'song')}`, fixed: true });
  for (const l of settings.music.lists) rows.push({ f: 'playlists', href: `#/zlist/${l.id}`, art: `<span class="lib-art">${icon('list')}</span>`, t: l.name, s: `Playlist · ${plural(l.items.length, 'song')}` });
  const jl = jf.ready() ? await sideLists().catch(() => ({ al: [], pl: [] })) : { al: [], pl: [] };
  for (const p of jl.pl) rows.push({ f: 'playlists', href: `#/playlist/${p.Id}${gsuf(p)}`, art: img(artOf(p, 96), 'list'), t: p.Name, s: 'Playlist · Jellyfin', at: Date.parse(p.UserData?.LastPlayedDate || '') || 0 });
  if (desktop?.libraryGet) { await library(); const n = (LIB?.entries || []).filter((e) => e.kind === 'audio').length; if (n) rows.push({ f: 'local', href: '#/local/music', art: `<span class="lib-art local">${icon('stack')}</span>`, t: 'Local Files', s: `On this computer · ${plural(n, 'song')}` });
    for (const a of localAlbums()) rows.push({ f: 'albums', href: `#/lalbum/${encodeURIComponent(a.key)}`, art: img(artLocal(a.first), 'music'), t: a.name, s: `Album · ${a.artist || 'On this computer'}` }); }
  for (const a of jl.al) rows.push({ f: 'albums', href: `#/album/${a.Id}${gsuf(a)}`, art: img(artOf(a, 96), 'music'), t: a.Name, s: `Album · ${a.AlbumArtist || ''}`, at: Date.parse(a.UserData?.LastPlayedDate || '') || 0 });
  sideRows = rows;
  if (!side.querySelector('.lib-list')) side.innerHTML = `<div class="lib-head"><b>Your Library</b><button class="btn small" data-mus-newpl>${icon('plus')} Create</button></div>
    <div class="lib-chips">${[['all', 'All'], ['playlists', 'Playlists'], ['albums', 'Albums'], ['local', 'Local']].map(([k, l]) => `<button class="chip${k === libFilter ? ' on' : ''}" data-libf="${k}">${l}</button>`).join('')}</div>
    <label class="lib-find">${icon('search')}<input id="lib-q" placeholder="Search your library" autocomplete="off"></label>
    <div class="lib-list"></div>`;
  side.querySelectorAll('[data-libf]').forEach((b) => b.classList.toggle('on', b.dataset.libf === libFilter));
  paintLib();
  paintNP();
}
// Liked Songs first (always pinned), then up to 5 pins, then everything else by when it was last played
function paintLib() {
  const box = $('#mus-lib .lib-list'); if (!box) return;
  const pins = settings.music.pins, rec = settings.music.recent, here = location.hash.split('?')[0], term = libQ.toLowerCase();
  const when = (r) => Math.max(rec[r.href] || 0, r.at || 0);
  const show = sideRows.filter((r) => (libFilter === 'all' || r.f === libFilter || (libFilter === 'local' && r.href.startsWith('#/lalbum'))) && (!term || `${r.t} ${r.s}`.toLowerCase().includes(term)));
  const top = show.filter((r) => r.fixed), pinned = pins.map((h) => show.find((r) => r.href === h)).filter(Boolean);
  const rest = show.filter((r) => !r.fixed && !pins.includes(r.href)).sort((a, b) => when(b) - when(a) || a.t.localeCompare(b.t));
  const row = (r) => `<a class="lib-row${r.href === here ? ' on' : ''}" href="${r.href}">${r.art}<span><b>${esc(r.t)}</b><small>${esc(r.s)}</small></span>${r.fixed ? `<i class="lib-pin on fixed" title="Always pinned">${icon('pin')}</i>` : `<button class="lib-pin${pins.includes(r.href) ? ' on' : ''}" data-pin="${esc(r.href)}" title="${pins.includes(r.href) ? 'Unpin' : 'Pin to the top'}" aria-label="${pins.includes(r.href) ? 'Unpin' : 'Pin to the top'}">${icon('pin')}</button>`}</a>`;
  box.innerHTML = [...top, ...pinned, ...rest].map(row).join('') || `<div class="lib-none">${term ? 'Nothing matches' : 'Nothing here yet'}</div>`;
  for (const r of box.querySelectorAll('.lib-row')) r.classList.toggle('playing', !!player.fromHref && r.getAttribute('href') === player.fromHref);
}
document.addEventListener('input', (e) => { if (e.target.id === 'lib-q') { libQ = e.target.value.trim(); paintLib(); } });
document.addEventListener('click', (e) => {
  const b = e.target.closest('#mus-lib [data-pin]'); if (!b) return;
  e.preventDefault(); e.stopPropagation();
  const pins = settings.music.pins, h = b.dataset.pin, i = pins.indexOf(h);
  if (i >= 0) pins.splice(i, 1); else if (pins.length >= 5) return toast('You can pin 5. Unpin one first.', 'bad'); else pins.push(h);
  save(); paintLib();
}, true);
function paintNP() {
  let np = $('#mus-np'); const t = player.now;
  if (!document.body.classList.contains('mus-np-on') || !t) { np?.remove(); return; }
  if (!np) { np = document.createElement('aside'); np.id = 'mus-np'; document.body.append(np); }
  if (player.view !== 'np') { np.dataset.for = ''; delete np.dataset.lyr; const sc = np.querySelector('.q-body')?.scrollTop || 0; np.innerHTML = `<div class="np-top">${qTabs(player.view).replace(/<button class="[^"]*" data-npv="np">Now playing<\/button>/, '')}<button class="icon-btn small" data-npv="np" aria-label="Close queue" title="Close">${icon('x')}</button></div><div class="q-body">${queueHTML()}</div>`; np.querySelector('.q-body').scrollTop = sc; return; }
  if (np.dataset.for !== t.Id) {
    np.dataset.for = t.Id; const art = artOf(t, 600);
    np.innerHTML = `<div class="np-top"><b class="np-ctx">${esc(player.from || t.Album || 'Now playing')}</b><button class="icon-btn small" data-npv="queue" aria-label="Open queue" title="Queue">${icon('list')}</button></div><div class="np-scroll">${art ? `<img class="np-big" src="${esc(art)}" alt="">` : `<div class="np-big ph">${icon('music')}</div>`}
      <div class="np-row"><span><b>${esc(t.Name)}</b><small>${esc(by(t))}</small></span>${heart(t)}</div>
      <a class="np-card np-lyr" href="#/nowplaying" hidden><b>Lyrics</b><div></div></a>
      ${t.Album ? `<a class="np-card np-alb" href="${t._local ? `#/lalbum/${encodeURIComponent(albumKey(t._local))}` : t.AlbumId ? `#/album/${t.AlbumId}${gsuf(t)}` : '#/nowplaying'}"><small>From the album</small><b>${esc(t.Album)}</b>${t.ProductionYear ? `<small>${t.ProductionYear}</small>` : ''}</a>` : ''}
      <div class="np-card"><div class="np-card-h"><b>Credits</b></div>${(t.ArtistItems?.length ? t.ArtistItems : by(t).split(/,\s*/).filter(Boolean).map((n) => ({ Name: n }))).map((a, i) => `<div class="np-credit">${a.Id ? `<a href="#/artist/${a.Id}"><b>${esc(a.Name)}</b></a>` : `<b>${esc(a.Name)}</b>`}<small>${i ? 'Featured artist' : 'Main artist'}</small></div>`).join('')}</div>
      <div class="np-card np-up"></div></div>`;
    lyricsOf(t).then((l) => { if (np.dataset.for !== t.Id || !l) return; np.querySelector('.np-lyr').hidden = false; np.dataset.lyr = 1; sideLyr(); });
  }
  const up = upcoming(3);
  np.querySelector('.np-up').hidden = !up.length;
  np.querySelector('.np-up').innerHTML = up.length ? `<div class="np-card-h"><b>${player.manual.length ? 'Next in queue' : `Next from: ${esc(player.from || 'your list')}`}</b><button class="np-link" data-npv="queue">Open queue</button></div>${up.slice(0, 1).map(({ t: u, man, pos }) => `<div class="lib-row" ${man != null ? `data-qman="${man}"` : `data-qpos="${pos}"`}>${artOf(u, 96) ? `<img class="lib-art" src="${esc(artOf(u, 96))}" alt="">` : `<span class="lib-art">${icon('music')}</span>`}<span><b>${esc(u.Name)}</b><small>${esc(by(u))}</small></span></div>`).join('')}` : '';
}
// The lyrics preview on the right shows the current line and the two after it
function sideLyr() {
  const np = $('#mus-np'); if (!np?.dataset.lyr || !player.now) return;
  const lines = LYR.get(player.now.Id); if (!lines) return;
  const p = position(); let i = 0; if (lines.some((l) => l.t != null)) { i = -1; lines.forEach((l, k) => { if (l.t != null && l.t <= p + 0.25) i = k; }); i = Math.max(0, i); }
  np.querySelector('.np-lyr div').innerHTML = lines.slice(i, i + 3).map((l, k) => `<p${k === 0 ? ' class="on"' : ''}>${esc(l.text) || '♪'}</p>`).join('');
}
setInterval(() => { if (player.playing) sideLyr(); }, 500);
addEventListener('hashchange', () => setTimeout(paintSide, 0));
document.addEventListener('click', (e) => { const f = e.target.closest('[data-libf]'); if (f) { libFilter = f.dataset.libf; settings.music.libFilter = libFilter; save(); paintSide(); } const v = e.target.closest('#mus-np [data-npv]'); if (v) { player.view = v.dataset.npv; paintNP(); return; } if (e.target.closest('#mus-np') && queueClick(e) && player.view !== 'np') paintNP(); });
setTimeout(paintSide, 500);

// ── Now playing: the full-screen view (phones tap the bar; TVs get here from the Music page) ──
const ctl = () => `<div class="np-ctl"><button class="icon-btn" data-mb="shuffle" aria-label="Shuffle">${icon('shuffle')}</button><button class="icon-btn" data-mb="prev" aria-label="Previous">${icon('prev')}</button>
  <button class="icon-btn mb-play big" data-mb="play" aria-label="Play or pause">${icon(player.playing ? 'pause' : 'play')}</button><button class="icon-btn" data-mb="next" aria-label="Next">${icon('nextep')}</button><button class="icon-btn" data-mb="repeat" aria-label="Repeat">${icon('refresh')}<em></em></button></div>`;
function paintNow() {
  const v = $('#np-view'), t = player.now; if (!v || !t) return;
  const art = artOf(t, 900);
  v.querySelector('.np-art').innerHTML = art ? `<img src="${esc(art)}" alt="">` : icon('music');
  v.querySelector('.np-bg').style.backgroundImage = art ? `url("${art.replace(/"/g, '')}")` : '';
  v.querySelector('h1').textContent = t.Name;
  v.querySelector('.np-by').innerHTML = `${t.ArtistItems?.[0] ? `<a href="#/artist/${t.ArtistItems[0].Id}${gsuf(t)}">${esc(by(t))}</a>` : esc(by(t))}${t.Album ? ` · ${t.AlbumId ? `<a href="#/album/${t.AlbumId}${gsuf(t)}">${esc(t.Album)}</a>` : esc(t.Album)}` : ''}`;
  const up = upcoming(5);
  paintLyrics();
  v.querySelector('.np-next').innerHTML = up.length ? `<h3>Up next</h3>${up.map(({ t: u, man, pos }, i) => `<div class="trk" ${man != null ? `data-qman="${man}"` : `data-qpos="${pos}"`} tabindex="0"><span class="trk-n">${i + 1}</span><span class="trk-t"><b>${esc(u.Name)}</b><small>${esc(by(u))}</small></span><span class="trk-d">${fmtTime(secs(u))}</span><span></span></div>`).join('')}` : '';
}
route('nowplaying', () => {
  if (!player.now) return `<div class="empty"><h2>Nothing playing</h2><p>Pick an album, a playlist or shuffle everything.</p><a class="btn gold" href="#/music">Open Music</a></div>`;
  setTimeout(() => { paintNow(); paint(); tick(); $('#np-view [data-mb="play"]')?.focus({ preventScroll: true }); }, 0);
  return `<div id="np-view"><div class="np-bg"></div><div class="np-art"></div><div class="np-info"><span class="kicker">Now playing</span><h1></h1><p class="np-by"></p>
    <div class="np-seek"><input type="range" min="0" max="1000" value="0" aria-label="Seek" data-mb-seek><i></i></div><span class="np-time"></span>${ctl()}
    <div class="np-more"><button class="btn" data-mb="queue">${icon('list')} Queue</button><button class="btn" data-lyr hidden>${icon('mic')} Lyrics</button></div><div class="np-next"></div><div class="np-lyrics" hidden></div></div></div>`;
});
document.addEventListener('click', (e) => { if (e.target.closest('#np-view .np-next')) queueClick(e); }, true);

// ── Playlists (kept on your Jellyfin server, so they show up in every app) ──
// Jellyfin playlists live on the server; Zenith playlists live in the app (synced with your Zenith account) and can mix server songs with files on this computer
async function pickPlaylist(ids) {
  const hasLocal = ids.split(',').some((x) => x.startsWith('local:'));
  const lists = hasLocal || !jf.ready() ? [] : await playlists().catch(() => []);
  const d = modal(`<h2>Add to playlist</h2><div class="pl-pick">${settings.music.lists.map((l) => `<button class="acc-row" data-pick="z${l.id}">${icon('list')}<span><b>${esc(l.name)}</b><small>Zenith playlist · ${plural(l.items.length, 'song')}</small></span></button>`).join('')}${lists.map((p) => `<button class="acc-row" data-pick="${p.Id}">${icon('list')}<span><b>${esc(p.Name)}</b><small>On Jellyfin${p.ChildCount ? ' · ' + plural(p.ChildCount, 'song') : ''}</small></span></button>`).join('')}<button class="acc-row" data-pick="new">${icon('plus')}<span><b>New playlist</b></span></button></div>`);
  d.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-pick]'); if (!b) return; d.close();
    if (b.dataset.pick === 'new') return newPlaylist(ids);
    if (b.dataset.pick.startsWith('z')) { const l = settings.music.lists.find((x) => 'z' + x.id === b.dataset.pick); if (l) { l.items.push(...ids.split(',').map(ref)); save(); toast('Added to the playlist', 'ok'); } return; }
    try { await jf.music(`/Playlists/${b.dataset.pick}/Items?Ids=${ids}&UserId=${jf.userId()}`, { method: 'POST' }); toast('Added to the playlist', 'ok'); } catch (x) { toast(x.message, 'err'); }
  });
}
// The + beside the song playing: the first click saves it to Liked Songs, after that it opens the playlist picker
const SAVE_ADD = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 8v8M8 12h8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
const SAVE_ON = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="currentColor"/><path d="M7.5 12.3l3 3 6-6.3" fill="none" stroke="#14110c" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const saveBtn = (t, cls = 'mb-save') => { const on = isLiked(t); return `<button class="${cls} mb-save${on ? ' on' : ''}" data-save="${esc(t.Id)}" aria-label="${on ? 'Saved. Add to playlists' : 'Save to Liked Songs'}" title="${on ? 'Saved. Add to playlists' : 'Save to Liked Songs'}">${on ? SAVE_ON : SAVE_ADD}</button>`; };
async function savePanel(id) {
  const t = known.get(id) || (player.now?.Id === id ? player.now : null); if (!t) return;
  if (!known.get(id)) keep([t]);
  const loc = !!t._local, lid = t._local?.id;
  const rows = [{ key: 'liked', name: 'Liked Songs', sub: 'Playlist', art: `<span class="lib-art liked">${icon('heart')}</span>`, was: isLiked(t) }];
  for (const l of settings.music.lists) rows.push({ key: 'z' + l.id, name: l.name, sub: `Zenith playlist · ${plural(l.items.length, 'song')}`, art: `<span class="lib-art">${icon('list')}</span>`, was: l.items.some((x) => (loc ? x.local === lid : x.jf === id)), l });
  if (!loc && jf.ready()) {
    const lists = await inG(t, () => playlists()).catch(() => []);
    const got = await Promise.all(lists.map(async (p) => { const items = await inG(t, () => playlistItems_(p.Id)).catch(() => []); return { p, n: items.length, entry: items.find((x) => x.Id === id)?.PlaylistItemId || null }; }));
    for (const g of got) rows.push({ key: 'j' + g.p.Id, name: g.p.Name, sub: plural(g.n, 'song'), art: artOf(g.p, 96) ? `<img class="lib-art" src="${esc(artOf(g.p, 96))}" alt="">` : `<span class="lib-art">${icon('list')}</span>`, was: !!g.entry, p: g.p, entry: g.entry });
  }
  rows.forEach((r) => (r.now = r.was));
  const d = modal(`<div class="save-pick"><h2>Add to playlist</h2><label class="sp-find">${icon('search')}<input placeholder="Find a playlist" autocomplete="off"></label>
    <button class="sp-row sp-new" data-sp-new><span class="lib-art">${icon('plus')}</span><span><b>New playlist</b></span></button><div class="sp-list"></div>
    <div class="sp-foot"><button class="btn" data-close>Cancel</button><button class="btn gold" data-sp-done>Done</button></div></div>`);
  const draw = () => {
    const term = d.querySelector('.sp-find input').value.trim().toLowerCase();
    const show = rows.filter((r) => !term || r.name.toLowerCase().includes(term));
    const row = (r) => `<button class="sp-row" data-sp="${esc(r.key)}">${r.art}<span><b>${esc(r.name)}</b><small>${r.key === 'liked' ? `${icon('pin')} ` : ''}${esc(r.sub)}</small></span><i class="sp-tick${r.now ? ' on' : ''}">${r.now ? SAVE_ON : ''}</i></button>`;
    const saved = show.filter((r) => r.was), other = show.filter((r) => !r.was);
    d.querySelector('.sp-list').innerHTML = (saved.length ? `<h4>Saved in</h4>${saved.map(row).join('')}` : '') + (other.length ? `<h4>${saved.length ? 'Other playlists' : 'Your playlists'}</h4>${other.map(row).join('')}` : '') || '<p class="hint">No playlist by that name.</p>';
  };
  draw(); d.querySelector('.sp-find input').addEventListener('input', draw); setTimeout(() => d.querySelector('.sp-find input')?.focus(), 30);
  d.addEventListener('click', async (e) => {
    if (e.target.closest('[data-sp-new]')) { d.close(); return newPlaylist(id); }
    const b = e.target.closest('[data-sp]'); if (b) { const r = rows.find((x) => x.key === b.dataset.sp); r.now = !r.now; draw(); return; }
    if (!e.target.closest('[data-sp-done]')) return;
    d.close();
    let n = 0;
    for (const r of rows.filter((x) => x.now !== x.was)) {
      try {
        if (r.key === 'liked') await toggleLike(id);
        else if (r.l) { r.l.items = r.now ? [...r.l.items, ref(id)] : r.l.items.filter((x) => !(loc ? x.local === lid : x.jf === id)); save(); }
        else if (r.now) await inG(t, () => jf.music(`/Playlists/${r.p.Id}/Items?Ids=${id}&UserId=${jf.userId()}`, { method: 'POST' }));
        else if (r.entry) await inG(t, () => jf.music(`/Playlists/${r.p.Id}/Items?EntryIds=${r.entry}`, { method: 'DELETE' }));
        n++;
      } catch (x) { toast(`Couldn't change ${r.name}: ${x.message}`, 'err'); }
    }
    if (n) { sideCache = null; paintSide(); if (!rows.every((r) => r.key === 'liked' || r.now === r.was)) toast('Playlists updated', 'ok'); }
  });
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-save]'); if (!b) return;
  e.preventDefault(); const id = b.dataset.save, t = known.get(id) || player.now;
  if (t && !isLiked(t)) toggleLike(id); else savePanel(id);
});
function newPlaylist(ids = '') {
  const mixed = !jf.ready() || ids.split(',').some((x) => x.startsWith('local:'));
  const d = modal(`<h2>New playlist</h2><form style="display:grid;gap:12px"><label class="lab">Name<div class="field">${icon('list')}<input name="n" required maxlength="80" autocomplete="off"></div></label>
    ${mixed ? '<p class="hint">This one is a Zenithfin playlist, so it can hold songs from your server and files on this computer.</p>' : `<label class="chk"><input type="checkbox" name="z"> Zenith playlist (can mix server songs and files on this computer; otherwise it's saved on Jellyfin)</label>`}<button class="btn gold">Make it</button></form>`);
  d.querySelector('form').onsubmit = async (e) => {
    e.preventDefault(); const name = e.target.n.value.trim(); if (!name) return;
    if (mixed || e.target.z?.checked) { const id = Date.now().toString(36); settings.music.lists.push({ id, name, items: ids ? ids.split(',').map(ref) : [] }); save(); d.close(); toast('Playlist made', 'ok'); location.hash = `#/zlist/${id}`; return; }
    try { const r = await jf.music('/Playlists', { method: 'POST', body: { Name: name, Ids: ids ? ids.split(',') : [], UserId: jf.userId(), MediaType: AUDIO } }); d.close(); toast(ids ? 'Playlist made with your songs' : 'Playlist made', 'ok'); if (r?.Id) location.hash = `#/playlist/${r.Id}`; } catch (x) { toast(x.message, 'err'); }
  };
  setTimeout(() => d.querySelector('input')?.focus(), 30);
}
// ── Right-click menus, like Spotify: on a song, an album, or the ⋯ button ──
// Items: [label, icon, fn] or [label, icon, null, submenuItems]; '-' is a divider
function popMenu(x, y, items) {
  $$('.ctx-menu').forEach((m) => m.remove());
  const el = document.createElement('div'); el.className = 'ctx-menu'; el.setAttribute('role', 'menu');
  const build = (list) => list.map((it, i) => it === '-' ? '<hr>' : `<button role="menuitem" data-ci="${i}"${it[3] ? ' class="has-sub"' : ''}>${icon(it[1])}<span>${esc(it[0])}</span>${it[3] ? '<em>›</em>' : ''}</button>`).join('');
  el.innerHTML = build(items); document.body.append(el);
  const place = (m, px, py) => { const r = m.getBoundingClientRect(); m.style.left = `${Math.max(6, Math.min(px, innerWidth - r.width - 6))}px`; m.style.top = `${Math.max(6, Math.min(py, innerHeight - r.height - 6))}px`; };
  place(el, x, y);
  const close = () => { $$('.ctx-menu').forEach((m) => m.remove()); removeEventListener('pointerdown', away, true); removeEventListener('keydown', esc_, true); };
  const away = (e) => { if (!e.target.closest('.ctx-menu')) close(); };
  const esc_ = (e) => { if (e.key === 'Escape') close(); };
  setTimeout(() => { addEventListener('pointerdown', away, true); addEventListener('keydown', esc_, true); }, 0);
  const wire = (m, list) => m.addEventListener('click', (e) => {
    const b = e.target.closest('[data-ci]'); if (!b) return; const it = list[+b.dataset.ci];
    if (it[3]) { $$('.ctx-menu.sub').forEach((x) => x.remove()); const sub = document.createElement('div'); sub.className = 'ctx-menu sub'; sub.innerHTML = build(it[3]); document.body.append(sub); const r = b.getBoundingClientRect(); place(sub, r.right + 4, r.top); wire(sub, it[3]); return; }
    close(); it[2]?.();
  });
  wire(el, items);
  el.querySelector('button')?.focus({ preventScroll: true });
}
function playlistItems(ids) {
  const hasLocal = ids.some((x) => x.startsWith('local:'));
  const add = async (pl) => {
    if (pl.startsWith('z')) { const l = settings.music.lists.find((x) => 'z' + x.id === pl); if (l) { l.items.push(...ids.map(ref)); save(); toast(`Added to ${l.name}`, 'ok'); } return; }
    try { await jf.music(`/Playlists/${pl}/Items?Ids=${ids.join(',')}&UserId=${jf.userId()}`, { method: 'POST' }); toast('Added to the playlist', 'ok'); } catch (x) { toast(x.message, 'err'); }
  };
  const out = [['New playlist', 'plus', () => newPlaylist(ids.join(','))], '-', ...settings.music.lists.map((l) => [l.name, 'list', () => add('z' + l.id)])];
  if (!hasLocal && jf.ready()) (playlistCache || []).forEach((p) => out.push([p.Name, 'list', () => add(p.Id)]));
  return out;
}
let playlistCache = null;
const refreshPlaylists = () => (jf.ready() ? playlists().then((l) => (playlistCache = l)).catch(() => {}) : null);
function queueAdd(list) { if (!player.now) return setQueue(list, 0, false); player.manual.push(...list); resched(); toast(list.length > 1 ? `Added ${plural(list.length, 'song')} to the queue` : 'Added to the queue', 'ok'); }
function songMenu(x, y, t, row) {
  refreshPlaylists();
  const items = [['Play next', 'nextep', () => addNext([t], true)], ['Add to queue', 'list', () => queueAdd([t])], ['Add to playlist', 'plus', null, playlistItems([t.Id])], '-'];
  if (t._local) items.push(['Go to album', 'music', () => (location.hash = `#/lalbum/${encodeURIComponent(albumKey(t._local))}`)]);
  else if (t.AlbumId) items.push(['Go to album', 'music', () => (location.hash = `#/album/${t.AlbumId}${gsuf(t)}`)]);
  if (t.ArtistItems?.[0]) items.push(['Go to artist', 'mic', () => (location.hash = `#/artist/${t.ArtistItems[0].Id}${gsuf(t)}`)]);
  const btn = row?.querySelector('[data-trk-menu]');
  if (btn?.dataset.pl) items.push('-', ['Remove from this playlist', 'x', async () => {
    if (btn.dataset.pl.startsWith('z')) { const l = settings.music.lists.find((z) => z.id === btn.dataset.pl.slice(1)); if (l) { l.items.splice(+btn.dataset.entry, 1); save(); toast('Removed', 'ok'); location.hash = `#/zlist/${l.id}?${Date.now()}`; } return; }
    try { await jf.music(`/Playlists/${btn.dataset.pl}/Items?EntryIds=${btn.dataset.entry}`, { method: 'DELETE' }); toast('Removed', 'ok'); location.hash = `#/playlist/${btn.dataset.pl}?${Date.now()}`; } catch (x) { toast(x.message, 'err'); }
  }]);
  setTimeout(() => popMenu(x, y, items), playlistCache ? 0 : 150);
}
async function albumMenu(x, y, href) {
  refreshPlaylists();
  let list = [];
  if (href.startsWith('#/lalbum/')) { await library(); const k = decodeURIComponent(href.slice(9)); list = keep((LIB?.entries || []).filter((e) => e.kind === 'audio' && albumKey(e) === k).map(asTrack)); }
  else if (href.startsWith('#/album/')) list = keep(await tracksOf(splitId(href.slice(8))).catch(() => []));
  else if (href.startsWith('#/playlist/')) list = keep(await playlistItems_(splitId(href.slice(11))).catch(() => []));
  if (!list.length) return;
  popMenu(x, y, [['Play', 'play', () => setQueue(list, 0, false)], ['Shuffle', 'shuffle', () => setQueue(list, 0, true)], ['Play next', 'nextep', () => addNext(list, true)], ['Add to queue', 'list', () => queueAdd(list)], ['Add to playlist', 'plus', null, playlistItems(list.map((t) => t.Id))]]);
}
function trackMenu(btn) { const r = btn.getBoundingClientRect(), t = known.get(btn.dataset.trkMenu); if (t) songMenu(r.left - 180, r.bottom + 4, t, btn.closest('.trk')); }
document.addEventListener('contextmenu', (e) => {
  // Queue rows: remove, play now, add to a playlist, go to the album
  const q = e.target.closest('[data-qman],[data-qpos],[data-qrec]');
  if (q && q.closest('#mus-np,.q-modal,#np-view')) {
    e.preventDefault();
    const man = q.dataset.qman, pos = q.dataset.qpos, rec = q.dataset.qrec;
    const t = man != null ? player.manual[+man] : pos != null ? player.queue[player.order[+pos]] : player.recent[+rec]; if (!t) return;
    known.set(t.Id, t); refreshPlaylists();
    const items = [['Play now', 'play', () => queueClick({ target: q, stopPropagation() {} })]];
    if (man != null) items.push(['Remove from queue', 'x', () => { player.manual.splice(+man, 1); resched(); }]);
    else if (pos != null) items.push(['Remove from queue', 'x', () => { if (+pos > player.pos) player.order.splice(+pos, 1); resched(); }], ['Play next', 'nextep', () => { if (+pos > player.pos) player.order.splice(+pos, 1); addNext([t], true); }]);
    else items.push(['Add to queue', 'list', () => queueAdd([t])]);
    items.push(['Add to playlist', 'plus', null, playlistItems([t.Id])]);
    if (t.AlbumId && !t._local) items.push('-', ['Go to album', 'music', () => (location.hash = `#/album/${t.AlbumId}${gsuf(t)}`)]);
    popMenu(e.clientX, e.clientY, items); return;
  }
  const row = e.target.closest('.trk[data-tid]');
  if (row) { const t = known.get(row.dataset.tid); if (t) { e.preventDefault(); songMenu(e.clientX, e.clientY, t, row); } return; }
  const card = e.target.closest('a.card[href^="#/album/"], a.card[href^="#/lalbum/"], a.card[href^="#/playlist/"]');
  if (card) { e.preventDefault(); albumMenu(e.clientX, e.clientY, card.getAttribute('href')); }
});

// ── Clicks ─────────────────────────────────────────────────────────────
document.addEventListener('click', async (e) => {
  const mb = e.target.closest('[data-mb]');
  if (mb) { const a = mb.dataset.mb; if (a === 'play') toggle(); else if (a === 'prev') skip(-1); else if (a === 'next') skip(1); else if (a === 'shuffle') setShuffle(!settings.music.shuffle); else if (a === 'repeat') { settings.music.repeat = { off: 'all', all: 'one', one: 'off' }[settings.music.repeat]; save(); paint(); if (player.next) { try { player.next.src.onended = null; player.next.src.stop(); } catch {} player.next = null; } queueNext(token); } else if (a === 'queue') { if (document.body.classList.contains('mus-np-on')) { player.view = player.view === 'queue' ? 'np' : 'queue'; paintNP(); } else queueDialog(); } else if (a === 'close') { stop(); player.now = null; player.queue = []; player.order = []; player.manual = []; paint(); } return; }
  const menu = e.target.closest('[data-trk-menu]'); if (menu) { trackMenu(menu); return; }
  const lk = e.target.closest('[data-like]'); if (lk) { toggleLike(lk.dataset.like); return; }
  if (e.target.closest('.trk a')) return; // album and artist links inside a row just go there
  const row = e.target.closest('.trk[data-tid]'); if (row && !row.closest('dialog') && row.classList.contains('on') && player.now?.Id === row.dataset.tid) { toggle(); return; }
  if (row && !row.closest('dialog')) { const ids = row.closest('[data-ids]').dataset.ids.split(','); setQueue(ids.map((x) => known.get(x)), +row.dataset.i, false); return; }
  const pl = e.target.closest('[data-play-list]'); if (pl && !('shuf' in pl.dataset) && pl.classList.contains('is-now')) { toggle(); return; }
  if (pl) { const ids = pl.dataset.playList.split(','), all = ids.map((x) => known.get(x)); setQueue(all, 0, 'shuf' in pl.dataset); player.fromHref = location.hash.split('?')[0]; return; }
  const ar = e.target.closest('[data-play-artist]'); if (ar) { const r = await q({ ArtistIds: ar.dataset.playArtist, IncludeItemTypes: AUDIO, SortBy: 'Album,ParentIndexNumber,IndexNumber', Limit: '1000' }); setQueue(keep(r.Items || []), 0, 'shuf' in ar.dataset); return; }
  if (e.target.closest('[data-mus-shuffle-all]')) { const r = await q({ IncludeItemTypes: AUDIO, SortBy: 'Random', Limit: '500' }); setQueue(keep(r.Items || []), 0, true); return; }
  if (e.target.closest('[data-mus-newpl]')) return newPlaylist();
  const add = e.target.closest('[data-add-pl]'); if (add) return pickPlaylist(add.dataset.addPl);
  const del = e.target.closest('[data-pl-delete]'); if (del && await confirmBox('Delete this playlist? The songs stay in your library.', 'Delete')) { try { await jf.music(`/Items/${del.dataset.plDelete}`, { method: 'DELETE' }); toast('Playlist deleted', 'ok'); location.hash = '#/music/playlists'; } catch (x) { toast(x.message, 'err'); } }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches?.('.trk[data-tid],.trk[data-qpos],.trk[data-qman],.q-row')) e.target.click(); });
document.addEventListener('input', (e) => {
  if (e.target.matches('[data-mb-seek]')) { seeking = true; const d = player.cur?.buf.duration || 0, txt = `${fmtTime((e.target.value / 1000) * d)} / ${fmtTime(d)}`; $$('#mus-bar .mb-time,#np-view .np-time').forEach((x) => (x.textContent = txt)); e.target.nextElementSibling && (e.target.nextElementSibling.style.width = `${e.target.value / 10}%`); }
  if (e.target.matches('.mb-vol')) setVol(e.target.value / 100, false);
});
document.addEventListener('change', (e) => {
  if (e.target.matches('[data-mb-seek]')) { seeking = false; seek((e.target.value / 1000) * (player.cur?.buf.duration || 0)); }
  if (e.target.matches('.mb-vol')) save();
});
// Video takes over the speakers: music pauses when a film or episode starts
window.zenithMusicPause = () => { if (player.playing) toggle(); };
export const musicPlayer = { toggle, get playing() { return player.playing; } };
// The side panels start just under the top bar, wherever it ends up (title bar, wrapped nav, zoom)
{ const fit = () => { const t = document.querySelector('.top'); if (t) document.body.style.setProperty('--mus-top', Math.round(t.getBoundingClientRect().bottom + 8) + 'px'); const mb = document.getElementById('mus-bar'); if (mb && !mb.hidden && mb.offsetHeight) document.body.style.setProperty('--bar-h', mb.offsetHeight + 'px'); };
  addEventListener('resize', fit); setTimeout(fit, 0); new MutationObserver(fit).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  if (window.ResizeObserver) setTimeout(() => { const t = document.querySelector('.top'); if (t) new ResizeObserver(fit).observe(t); }, 0); }
// Album, artist and playlist pages: the header sits on its own band tinted by the cover, and the
// Play / Shuffle buttons get a strip of their own under it, like Spotify
{ const band = () => {
    const h = document.querySelector('#view .mus-hero:not(.banded)'); if (!h) return; h.classList.add('banded');
    const img = h.querySelector('img.mus-cover'); if (img) h.style.setProperty('--hero-img', `url("${img.src.replace(/"/g, '%22')}")`);
    if (h.querySelector('.mus-cover.liked')) h.classList.add('liked');
    const h1 = h.querySelector('h1'), n = h1?.textContent.length || 0; if (h1) h1.style.fontSize = n > 44 ? 'clamp(28px,3vw,40px)' : n > 24 ? 'clamp(34px,4vw,56px)' : '';
    const acts = h.querySelector('.acts'); if (acts) { const bar = document.createElement('div'); bar.className = 'mus-bar'; bar.append(acts); h.after(bar); }
  };
  const go = () => { const v = document.getElementById('view'); if (!v) return setTimeout(go, 200); let last = location.hash; new MutationObserver(() => { if (location.hash !== last) { last = location.hash; v.scrollTop = 0; } band(); }).observe(v, { childList: true }); band(); }; go(); }
// Volume: the bar fills with the Zenith gradient; the speaker mutes and brings it back
function setVol(v, saveIt = true) {
  if (v > 0) settings.music.lastVol = v;
  settings.music.volume = v; if (player.gain) player.gain.gain.value = v;
  for (const s of [player.cur, player.next]) if (s?.buf?.el?._direct) s.buf.el.volume = v;
  for (const r of document.querySelectorAll('.mb-vol')) { r.value = Math.round(v * 100); r.style.setProperty('--v', Math.round(v * 100) + '%'); }
  for (const b of document.querySelectorAll('[data-mb-mute]')) { b.innerHTML = icon(v ? 'volume' : 'mute'); b.setAttribute('aria-label', v ? 'Mute' : 'Unmute'); }
  if (saveIt) save();
}
document.addEventListener('click', (e) => { if (e.target.closest('[data-mb-mute]')) setVol(settings.music.volume ? 0 : settings.music.lastVol || 0.7); });
document.addEventListener('wheel', (e) => { if (!e.target.closest('.vol-wrap')) return; e.preventDefault(); setVol(Math.max(0, Math.min(1, Math.round((settings.music.volume - Math.sign(e.deltaY) * 0.05) * 100) / 100))); }, { passive: false });
