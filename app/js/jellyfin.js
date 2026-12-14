// Jellyfin: sign-in, libraries, items, playback info and progress reports.
import { http, settings, save, deviceId, VERSION, desktop } from './core.js';
import { collect } from './blurhash.js';

import { groups } from './core.js';
const S = () => groups.srv('jellyfin');
// The server an item came from (lists from every server are tagged with their group)
const SI = (it) => (it?._g && groups.byId(it._g)?.servers?.jellyfin) || S();
const CLIENT = desktop ? 'Zenithfin Desktop' : 'Zenithfin Web';
const DEVICE = desktop ? (navigator.userAgentData?.platform || 'Desktop') : 'Browser';
// One Jellyfin device per server sign-in, shared by every device on the same Zenith account: the id is saved with
// the server (which syncs), so signing in with Zenith on a new phone or PC reuses it instead of adding a device
const did = () => { const s = S(); if (!s) return deviceId; if (!s.deviceId) { s.deviceId = deviceId; try { save(); } catch {} } return s.deviceId; };
export const authHeader = (token) => `MediaBrowser Client="${CLIENT}", Device="${DEVICE}", DeviceId="${did()}", Version="${VERSION}"${token ? `, Token="${token}"` : ''}`;
const recentRequests = new Map();
function api(path, opts = {}) {
  const server = S(), url = server.url + path;
  const headers = { Authorization: authHeader(server.token), ...(opts.headers || {}) };
  const get = !opts.method || opts.method === 'GET';
  // Tabs and play buttons often ask for the same item at once. Coalesce those
  // requests and keep successful reads briefly; writes always invalidate them.
  const key = JSON.stringify([url, headers]);
  if (!get) recentRequests.clear();
  let entry = get && recentRequests.get(key);
  if (!entry || entry.expires < Date.now()) {
    entry = { expires: Infinity };
    entry.promise = http(url, { ...opts, headers }).then((d) => {
      collect(d); entry.expires = Date.now() + 5000; return d;
    }, (e) => { if (recentRequests.get(key) === entry) recentRequests.delete(key); throw e; });
    if (get) {
      for (const [k, v] of recentRequests) if (v.expires < Date.now()) recentRequests.delete(k);
      if (recentRequests.size >= 100) recentRequests.delete(recentRequests.keys().next().value);
      recentRequests.set(key, entry);
    }
  }
  // Lists are tagged with their source group; never share mutable objects across
  // two groups that happen to use the same server and account.
  return entry.promise.then((d) => d && typeof d === 'object' ? JSON.parse(JSON.stringify(d)) : d);
}
export const ready = () => !!S()?.token;

export async function publicInfo(url) { return http(url + '/System/Info/Public'); }
export async function signIn(url, username, password) {
  // Other sites (the request site, Seerr) can answer this path with a web page, so check it's really Jellyfin
  const info = await publicInfo(url).catch(() => null);
  if (!info || typeof info !== 'object' || !(info.Id || info.ServerName)) throw new Error("That address isn't a Jellyfin server. It's a different site, so check you're using your Jellyfin address.");
  const r = await http(url + '/Users/AuthenticateByName', { method: 'POST', headers: { Authorization: authHeader() }, body: { Username: username, Pw: password } }).catch((error) => { if (error.status === 401) error.message = 'Jellyfin did not accept that username or password.'; throw error; });
  settings.servers.jellyfin = { url, token: r.AccessToken, userId: r.User.Id, name: r.User.Name, server: info.ServerName, admin: !!r.User.Policy?.IsAdministrator, serverId: info.Id, deviceId };
  save();
  return settings.servers.jellyfin;
}
// Quick Connect: show a code, the user approves it from another signed-in device
export async function quickConnectStart(url) {
  const ok = await http(url + '/QuickConnect/Enabled').catch(() => false);
  if (!ok) throw new Error('Quick Connect is turned off on this server.');
  return http(url + '/QuickConnect/Initiate', { method: 'POST', headers: { Authorization: authHeader() } });
}
export async function quickConnectPoll(url, secret) {
  const s = await http(`${url}/QuickConnect/Connect?Secret=${encodeURIComponent(secret)}`);
  if (!s.Authenticated) return null;
  const info = await publicInfo(url);
  const r = await http(url + '/Users/AuthenticateWithQuickConnect', { method: 'POST', headers: { Authorization: authHeader() }, body: { Secret: secret } });
  settings.servers.jellyfin = { url, token: r.AccessToken, userId: r.User.Id, name: r.User.Name, server: info.ServerName, admin: !!r.User.Policy?.IsAdministrator, serverId: info.Id, deviceId };
  save();
  return settings.servers.jellyfin;
}
export async function signOut() { try { await api('/Sessions/Logout', { method: 'POST' }); } catch {} settings.servers.jellyfin = null; save(); }

const FIELDS = 'PrimaryImageAspectRatio,Overview,Genres,CommunityRating,OfficialRating,ProductionYear,RunTimeTicks,UserData,ChildCount,SeriesInfo,ParentId,ImageTags,BackdropImageTags,ParentBackdropImageTags,SeriesPrimaryImageTag,EndDate,Status,ProviderIds,ProductionLocations,Tags';
const U = () => `/Users/${S().userId}`;
export const views = () => api(`${U()}/Views`).then((r) => r.Items || []);
// Put a saved position back (used by Undo after removing something from Continue watching)
export const setPosition = (id, ticks) => api(`/UserItems/${id}/UserData?userId=${S().userId}`, { method: 'POST', body: { PlaybackPositionTicks: ticks, Played: false } });
// Find a title on this server by its TMDB id (falls back to name + year)
export async function findTmdb(type, tmdb, title, year) {
  const r = await api(`${U()}/Items?searchTerm=${encodeURIComponent(title)}&IncludeItemTypes=${type === 'movie' ? 'Movie' : 'Series'}&Recursive=true&Fields=ProviderIds,ProductionYear&Limit=20`);
  const list = r.Items || [];
  return list.find((x) => String(x.ProviderIds?.Tmdb || '') === String(tmdb)) || list.find((x) => x.Name?.toLowerCase() === String(title).toLowerCase() && (!year || String(x.ProductionYear) === String(year))) || null;
}
export const upcoming = (limit = 20) => api(`/Shows/Upcoming?UserId=${S().userId}&Limit=${limit}&Fields=${FIELDS}&EnableImageTypes=Primary,Backdrop,Thumb`).then((r) => r.Items || []);
export const resume = (limit = 16) => api(`${U()}/Items/Resume?Limit=${limit}&MediaTypes=Video&Fields=${FIELDS}&EnableImageTypes=Primary,Backdrop,Thumb`).then((r) => r.Items || []);
// Episodes you finished most recently (used to date the shows in Next up)
export const recentlyPlayed = (limit = 60) => api(`${U()}/Items?SortBy=DatePlayed&SortOrder=Descending&IncludeItemTypes=Episode&Filters=IsPlayed&Recursive=true&Limit=${limit}&Fields=SeriesId&EnableUserData=true&EnableImages=false`).then((r) => r.Items || []);
export const nextUp = (limit = 16, seriesId = '') => api(`/Shows/NextUp?UserId=${S().userId}&Limit=${limit}&Fields=${FIELDS}${seriesId ? `&SeriesId=${seriesId}` : ''}&EnableResumable=false&EnableRewatching=${settings.app.rewatch !== false}`).then((r) => r.Items || []);
export const latest = (parentId, limit = 18) => api(`${U()}/Items/Latest?ParentId=${parentId}&Limit=${limit}&Fields=${FIELDS}&GroupItems=true`);
export const item = (id) => api(`${U()}/Items/${id}?Fields=${FIELDS},People,MediaSources,MediaStreams,Chapters,Studios,Taglines,ExternalUrls,RemoteTrailers,Trickplay`);
export const similar = (id) => api(`/Items/${id}/Similar?UserId=${S().userId}&Limit=12&Fields=${FIELDS}`).then((r) => r.Items || []);
export const seasons = (seriesId) => api(`/Shows/${seriesId}/Seasons?UserId=${S().userId}&Fields=${FIELDS}`).then((r) => r.Items || []);
export const episodes = (seriesId, seasonId) => api(`/Shows/${seriesId}/Episodes?UserId=${S().userId}${seasonId ? `&SeasonId=${seasonId}` : ''}&Fields=${FIELDS},MediaSources,Trickplay`).then((r) => r.Items || []);
export const allEpisodes = (seriesId) => api(`/Shows/${seriesId}/Episodes?UserId=${S().userId}&Fields=${FIELDS}`).then((r) => r.Items || []);
export function items({ parentId = '', types = '', sort = 'SortName', order = 'Ascending', start = 0, limit = 60, filters = '', genres = '', search = '', recursive = true, years = '', provider = '' } = {}) {
  const q = new URLSearchParams({ Recursive: recursive, Fields: FIELDS, SortBy: sort, SortOrder: order, StartIndex: start, Limit: limit, EnableImageTypes: 'Primary,Backdrop,Thumb', ImageTypeLimit: 1 });
  if (parentId) q.set('ParentId', parentId);
  if (types) q.set('IncludeItemTypes', types);
  if (filters) q.set('Filters', filters);
  if (genres) q.set('Genres', genres);
  if (years) q.set('Years', years);
  if (search) q.set('SearchTerm', search);
  if (provider) q.set('AnyProviderIdEquals', provider);
  return api(`${U()}/Items?${q}`);
}
export const byPerson = (personId) => api(`${U()}/Items?PersonIds=${personId}&Recursive=true&IncludeItemTypes=Movie,Series&SortBy=PremiereDate&SortOrder=Descending&Fields=${FIELDS}`);
export const genres = (parentId) => api(`/Genres?UserId=${S().userId}&ParentId=${parentId}&SortBy=SortName`).then((r) => r.Items || []);
export const search = (term, types = 'Movie,Series,Episode,BoxSet,Person') => items({ search: term, types, limit: 40, sort: 'SortName' });
export const setWatched = (id, on) => api(`${U()}/PlayedItems/${id}`, { method: on ? 'POST' : 'DELETE' });
export const setFavorite = (id, on) => api(`${U()}/FavoriteItems/${id}`, { method: on ? 'POST' : 'DELETE' });
export const intro = (id) => api(`/Episode/${id}/IntroTimestamps`).catch(() => null); // Intro Skipper plugin, if installed
export const segments = (id) => api(`/MediaSegments/${id}`).then((r) => r.Items || []).catch(() => []); // Jellyfin 10.10+

// Images
export function img(it, type = 'Primary', w = 400) {
  if (!it || it._local) return '';
  const base = SI(it)?.url; if (!base) return '';
  if (type === 'Backdrop') {
    if (it.BackdropImageTags?.length) return `${base}/Items/${it.Id}/Images/Backdrop?tag=${it.BackdropImageTags[0]}&maxWidth=${w}&quality=85`;
    if (it.ParentBackdropImageTags?.length) return `${base}/Items/${it.ParentBackdropItemId}/Images/Backdrop?tag=${it.ParentBackdropImageTags[0]}&maxWidth=${w}&quality=85`;
    return '';
  }
  if (type === 'Logo') {
    if (it.ImageTags?.Logo) return `${base}/Items/${it.Id}/Images/Logo?tag=${it.ImageTags.Logo}&maxWidth=${w}&quality=90`;
    if (it.ParentLogoImageTag && it.ParentLogoItemId) return `${base}/Items/${it.ParentLogoItemId}/Images/Logo?tag=${it.ParentLogoImageTag}&maxWidth=${w}&quality=90`;
    return '';
  }
  if (type === 'Thumb') {
    if (it.ImageTags?.Thumb) return `${base}/Items/${it.Id}/Images/Thumb?tag=${it.ImageTags.Thumb}&maxWidth=${w}&quality=85`;
    if (it.Type === 'Episode' && it.ImageTags?.Primary) return `${base}/Items/${it.Id}/Images/Primary?tag=${it.ImageTags.Primary}&maxWidth=${w}&quality=85`;
    return img(it, 'Backdrop', w);
  }
  if (it.ImageTags?.Primary) return `${base}/Items/${it.Id}/Images/Primary?tag=${it.ImageTags.Primary}&maxWidth=${w}&quality=88`;
  if (it.SeriesPrimaryImageTag) return `${base}/Items/${it.SeriesId}/Images/Primary?tag=${it.SeriesPrimaryImageTag}&maxWidth=${w}&quality=88`;
  if (it.AlbumPrimaryImageTag) return `${base}/Items/${it.AlbumId}/Images/Primary?tag=${it.AlbumPrimaryImageTag}&maxWidth=${w}`;
  return '';
}
export const personImg = (p, w = 200) => p.PrimaryImageTag ? `${SI(p).url}/Items/${p.Id}/Images/Primary?tag=${p.PrimaryImageTag}&maxWidth=${w}&quality=85` : '';
export const trickplayUrl = (id, width, index, sourceId) => `${S().url}/Videos/${id}/Trickplay/${width}/${index}.jpg?ApiKey=${S().token}&MediaSourceId=${sourceId}`;

// ── Playback ───────────────────────────────────────────────────────────
// Advertise local decoding capabilities only. Server conversion is never permitted.
function deviceProfile() {
  const v = document.createElement('video');
  const native = !!desktop?.nativeVideo;
  const can = (mime) => native || !!v.canPlayType(mime).replace('no', '');
  const video = [['h264','video/mp4; codecs="avc1.42E01E"'],['hevc','video/mp4; codecs="hvc1.1.6.L93.B0"'],['vp9','video/webm; codecs="vp9"'],['av1','video/mp4; codecs="av01.0.05M.08"'],['vp8','video/webm; codecs="vp8"']].filter(([,mime])=>can(mime)).map(([codec])=>codec);
  const audio = [['aac','audio/mp4; codecs="mp4a.40.2"'],['mp3','audio/mpeg'],['opus','audio/ogg; codecs="opus"'],['flac','audio/flac'],['vorbis','audio/ogg; codecs="vorbis"'],['ac3','audio/mp4; codecs="ac-3"'],['eac3','audio/mp4; codecs="ec-3"']].filter(([,mime])=>can(mime)).map(([codec])=>codec);
  return {
    MaxStreamingBitrate: 2_000_000_000, MaxStaticBitrate: 2_000_000_000,
    DirectPlayProfiles: [
      ...(can('video/mp4') ? [{Container:'mp4,m4v,mov',Type:'Video',VideoCodec:video.join(','),AudioCodec:audio.join(',')}] : []),
      ...(can('video/x-matroska') ? [{Container:'mkv',Type:'Video',VideoCodec:video.join(','),AudioCodec:audio.join(',')}] : []),
      ...(can('video/webm') ? [{Container:'webm',Type:'Video',VideoCodec:video.filter(c=>['vp8','vp9','av1'].includes(c)).join(','),AudioCodec:audio.filter(c=>['vorbis','opus'].includes(c)).join(',')}] : []),
    ],
    TranscodingProfiles: [], ContainerProfiles: [], CodecProfiles: [],
    SubtitleProfiles: [...['vtt','srt','ass','ssa'].map(Format=>({Format,Method:'External'})),
      ...(native ? ['pgssub','dvdsub','dvbsub','srt','ass','ssa'].map(Format=>({Format,Method:'Embed'})) : [])],
  };
}
// Returns { url, hls, source, playSessionId, method, subtitles[], audio[] }
// clientAudio: the player can switch audio tracks itself, so a non-default track can still play the original file
// Linux (WebKitGTK) plays original MKV files badly, so there the server repackages the file into
// an HLS stream. The video is copied as is (never re-encoded); audio is copied when this engine can
// decode it, otherwise converted to AAC. Playback stays inside the app window.
export const linuxStream = () => !!globalThis.zenithDesktop?.linuxStream;
// full: the last resort when nothing else plays, H.264 picture and AAC sound in plain TS segments,
// the most widely playable thing the server can make (the same fallback Jellyfin's own apps use)
function streamProfile(full = false) {
  const ok = (m) => { try { return MediaSource.isTypeSupported(m); } catch { return false; } };
  const video = [['h264','video/mp4; codecs="avc1.640028"'],['hevc','video/mp4; codecs="hvc1.2.4.L120.90"'],['av1','video/mp4; codecs="av01.0.08M.10"']].filter(([,m])=>ok(m)).map(([c])=>c);
  const audio = [['aac','audio/mp4; codecs="mp4a.40.2"'],['ac3','audio/mp4; codecs="ac-3"'],['eac3','audio/mp4; codecs="ec-3"'],['mp3','audio/mp4; codecs="mp3"'],['opus','audio/mp4; codecs="opus"'],['flac','audio/mp4; codecs="flac"']].filter(([,m])=>ok(m)).map(([c])=>c);
  // Linux's engine says yes to AC3/EAC3/Opus/FLAC in streams but often can't actually play them: AAC only there
  const safeAudio = linuxStream() ? audio.filter((c) => c === 'aac' || c === 'mp3') : audio;
  // Same for HEVC and AV1: it says yes, then never shows a frame (and never reports an error). H.264 only there.
  if (linuxStream()) video.splice(0, video.length, ...video.filter((c) => c === 'h264'));
  return {
    MaxStreamingBitrate: 2_000_000_000, MaxStaticBitrate: 2_000_000_000, DirectPlayProfiles: [], ContainerProfiles: [], CodecProfiles: [],
    TranscodingProfiles: [{Container:full ? 'ts' : 'mp4',Type:'Video',Protocol:'hls',VideoCodec:(full ? ['h264'] : video).join(','),AudioCodec:full ? 'aac' : safeAudio.join(',')||'aac',Context:'Streaming',MinSegments:1,BreakOnNonKeyFrames:true,MaxAudioChannels:'6'}],
    SubtitleProfiles: ['vtt','srt','ass','ssa','subrip'].map(Format=>({Format,Method:'External'})),
  };
}
const VIDEO_REASONS = /Video|Resolution|Bitrate|Framerate|Level|Profile|RefFrames|Anamorphic|Interlaced|BitDepth|Range/i;
async function streamPlayback(id, { audioIndex, start = 0, sourceId, full = false, maxBitrate } = {}) {
  const body = { UserId: S().userId, DeviceProfile: streamProfile(full), StartTimeTicks: Math.round(start * 1e7), AutoOpenLiveStream: false, MediaSourceId: sourceId || undefined,
    EnableDirectPlay: false, EnableDirectStream: false, EnableTranscoding: true, AllowVideoStreamCopy: !full, AllowAudioStreamCopy: !full,
    ...(full ? { MaxStreamingBitrate: maxBitrate || 20_000_000 } : {}), ...(audioIndex != null ? {AudioStreamIndex:audioIndex} : {}) };
  const info = await api(`/Items/${id}/PlaybackInfo?UserId=${S().userId}`, { method: 'POST', body });
  if (info.ErrorCode) throw new Error(info.ErrorCode === 'NotAllowed' ? "You're not allowed to play this." : `The server can't play this (${info.ErrorCode}).`);
  const src = info.MediaSources?.[0];
  if (!src) throw new Error('This item has no playable file.');
  const reasons = (src.TranscodeReasons || []).filter((r) => VIDEO_REASONS.test(r) && !/Audio/i.test(r));
  // Linux can't play this video as is: have the server convert it rather than stop here
  if (reasons.length && !full && linuxStream()) return streamPlayback(id, { audioIndex, start, sourceId, full: true, maxBitrate });
  if (!src.TranscodingUrl || (reasons.length && !full)) {
    const v = (src.MediaStreams || []).find((s) => s.Type === 'Video');
    throw new Error(full ? `The server wouldn't convert this file (${v?.Codec || 'unknown'}). Its owner may have conversion turned off for your account.` : `This file's video (${v?.Codec || 'unknown'}) can't play here without the server re-encoding it.`);
  }
  // Say what the server is actually doing: repackaging only, converting the sound, or converting everything
  const all = src.TranscodeReasons || [], audioConv = all.some((r) => /Audio/i.test(r));
  const method = full || reasons.length ? 'Transcoding (video and audio)' : audioConv ? 'Transcoding (audio only)' : 'Direct stream';
  return finish(id, info, src, S().url + src.TranscodingUrl, true, method);
}

export async function playback(id, { audioIndex, subIndex, start = 0, maxBitrate, forceTranscode = false, sourceId, clientAudio = false, burnSub = false, stream = false } = {}) {
  if (forceTranscode) return streamPlayback(id, { audioIndex, start, sourceId, full: true, maxBitrate });
  if (linuxStream() || stream) {
    return streamPlayback(id, { audioIndex, start, sourceId });
  }
  if (burnSub) throw new Error('These image subtitles require server conversion. Choose text subtitles or turn subtitles off for direct play.');
  const body = {
    UserId: S().userId, DeviceProfile: deviceProfile(), StartTimeTicks: Math.round(start * 1e7), AutoOpenLiveStream: false, MediaSourceId: sourceId || undefined,
    EnableDirectPlay: true, EnableDirectStream: false, EnableTranscoding: false, AllowVideoStreamCopy: true, AllowAudioStreamCopy: true,
    ...(audioIndex != null ? {AudioStreamIndex:audioIndex} : {}),
  };
  const info = await api(`/Items/${id}/PlaybackInfo?UserId=${S().userId}`, { method: 'POST', body });
  if (info.ErrorCode) throw new Error(info.ErrorCode === 'NotAllowed' ? "You're not allowed to play this." : `The server can't play this (${info.ErrorCode}).`);
  const src = info.MediaSources?.[0];
  if (!src) throw new Error('This item has no playable file.');
  const base = S().url, token = S().token;
  // Not playable as is (often the audio, like EAC3/DTS/TrueHD): let the server repackage it.
  // The picture is copied untouched; only audio this app can't decode is converted.
  if (!src.SupportsDirectPlay) return streamPlayback(id, { audioIndex, start, sourceId });
  if (false) {
    const formats = [src.Container, ...(src.MediaStreams || []).filter(s=>s.Type==='Video'||s.Type==='Audio').map(s=>s.Codec)].filter(Boolean).join(' / ');
    throw new Error(`This original file cannot direct play on this device${formats ? ` (${formats})` : ''}. Server transcoding is disabled.`);
  }
  if (audioIndex != null && !clientAudio && audioIndex !== src.DefaultAudioStreamIndex) return streamPlayback(id, { audioIndex, start, sourceId: src.Id });
  return finish(id, info, src, `${base}/Videos/${id}/stream?static=true&MediaSourceId=${src.Id}&PlaySessionId=${info.PlaySessionId}&ApiKey=${token}&DeviceId=${did()}`, false, 'Direct play');
}
function finish(id, info, src, url, hls, method) {
  const base = S().url, token = S().token;
  const streams = src.MediaStreams || [];
  const subtitles = streams.filter((s) => s.Type === 'Subtitle').map((s) => ({
    index: s.Index, label: s.DisplayTitle || s.Language || `Track ${s.Index}`, lang: s.Language || '', forced: !!s.IsForced, isDefault: !!s.IsDefault, external: !!s.IsExternal,
    textBased: s.IsTextSubtitleStream, url: s.IsTextSubtitleStream ? `${base}/Videos/${id}/${src.Id}/Subtitles/${s.Index}/0/Stream.vtt?ApiKey=${token}` : '',
  }));
  const audio = streams.filter((s) => s.Type === 'Audio').map((s) => ({ index: s.Index, label: s.DisplayTitle || s.Language || `Track ${s.Index}`, lang: s.Language || '', isDefault: !!s.IsDefault }));
  const video = streams.find((s) => s.Type === 'Video');
  return { url, hls, method, source: src, playSessionId: info.PlaySessionId, subtitles, audio, video, defaultAudio: src.DefaultAudioStreamIndex, defaultSub: src.DefaultSubtitleStreamIndex };
}
const ticks = (s) => Math.round((s || 0) * 1e7);
export const reportStart = (it, pb, pos) => api('/Sessions/Playing', { method: 'POST', body: { ItemId: it.Id, MediaSourceId: pb.source.Id, PlaySessionId: pb.playSessionId, PositionTicks: ticks(pos), CanSeek: true, PlayMethod: pb.method === 'Direct play' ? 'DirectPlay' : pb.method === 'Direct stream' ? 'DirectStream' : 'Transcode' } }).catch(() => {});
export const reportProgress = (it, pb, pos, paused) => api('/Sessions/Playing/Progress', { method: 'POST', body: { ItemId: it.Id, MediaSourceId: pb.source.Id, PlaySessionId: pb.playSessionId, PositionTicks: ticks(pos), IsPaused: !!paused, CanSeek: true, EventName: 'timeupdate' } }).catch(() => {});
export const reportStop = (it, pb, pos) => api('/Sessions/Playing/Stopped', { method: 'POST', body: { ItemId: it.Id, MediaSourceId: pb.source.Id, PlaySessionId: pb.playSessionId, PositionTicks: ticks(pos) } }).catch(() => {});
export const stopTranscode = (pb) => api(`/Videos/ActiveEncodings?DeviceId=${did()}&PlaySessionId=${pb.playSessionId}`, { method: 'DELETE' }).catch(() => {});
export const downloadUrl = (id) => `${S().url}/Items/${id}/Download?ApiKey=${S().token}`;

// ── Music ──────────────────────────────────────────────────────────────
export const music = (path, opts) => api(path, opts);
export const userId = () => S().userId;
// The original file, untouched, so the player can join songs with no gap; the fallback is a plain transcode
export const audioFile = (id) => `${S().url}/Audio/${id}/stream?static=true&ApiKey=${S().token}`;
export const audioTranscode = (id) => `${S().url}/Audio/${id}/universal?UserId=${S().userId}&DeviceId=${did()}&ApiKey=${S().token}&Container=mp3&AudioCodec=mp3&TranscodingContainer=mp3&TranscodingProtocol=http&MaxStreamingBitrate=320000`;
