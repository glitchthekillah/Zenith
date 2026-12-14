// The video player: our own controls, subtitles, audio tracks, quality, speed,
// chapters, skip intro, next episode, picture in picture and the mini player.
import { $, esc, icon, fmtTime, settings, save, desktop, toast, emit, http, groups } from './core.js';
import * as jf from './jellyfin.js';
import {attachNativeAudio, audioMuted, setAudioMuted} from './native-audio.js';
import {playbackFailure} from './playback-errors.js';
import {openNativeVideo, nativeTrackId, waitNativeVideo, parseNativeCues, cleanVtt, nativeCueText} from './native-video.js';
import { pickAudio, pickSub, applySubStyle, cueHtml } from './tracks.js';
import * as pausefx from './pausefx.js';
import { continueElsewhere } from './crossserver.js';

// Electron can switch audio tracks inside the original file (no server work needed)
const canSwitchAudio = typeof HTMLMediaElement !== 'undefined' && 'audioTracks' in HTMLMediaElement.prototype;
// Tracks as listed in the item, before asking the server for a stream
function listTracks(item) {
  const st = item.MediaSources?.[0]?.MediaStreams || [];
  return {
    audio: st.filter((s) => s.Type === 'Audio').map((s) => ({ index: s.Index, label: s.DisplayTitle || s.Language || '', lang: s.Language || '', isDefault: !!s.IsDefault })),
    subs: st.filter((s) => s.Type === 'Subtitle').map((s) => ({ index: s.Index, label: s.DisplayTitle || s.Language || '', lang: s.Language || '', forced: !!s.IsForced, isDefault: !!s.IsDefault, textBased: !!s.IsTextSubtitleStream })),
    defaultAudio: item.MediaSources?.[0]?.DefaultAudioStreamIndex,
  };
}

const root = () => $('#player');
let S = null; // the current session
const endsAt = (secs) => new Date(Date.now() + secs * 1000 / (S?.v?.playbackRate || 1)).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
// Skip back / forward amounts (Settings > Playback), 1 to 60 seconds
const clampSkip = (n, d) => Math.min(60, Math.max(1, Math.round(Number(n)) || d));
const skipB = () => clampSkip(settings.playback.skipBack, 10), skipF = () => clampSkip(settings.playback.skipFwd, 10);
// Sleep timer (outlives a single episode) and the "still watching?" check after a run of autoplays
const sleep = { mode: '', t: 0, until: 0 };
let autoChain = 0;
const STILL_AFTER = 3;
function setSleep(mode) {
  clearTimeout(sleep.t); sleep.mode = mode; sleep.until = 0;
  if (/^\d+$/.test(mode)) { sleep.until = Date.now() + mode * 60000; sleep.t = setTimeout(() => { sleep.mode = ''; if (S && !S.v.paused) { S.v.pause(); flash('Sleep timer: paused'); } }, mode * 60000); }
  flash(!mode ? 'Sleep timer off' : mode === 'end' ? 'Stops after this episode' : `Pausing in ${mode} min`);
}
const sleepLabel = () => sleep.mode === 'end' ? 'End of episode' : sleep.until ? `${Math.max(1, Math.round((sleep.until - Date.now()) / 60000))} min left` : 'Off';

const SPEEDS = [0.5, 0.75, 1, 1.1, 1.25, 1.5, 1.75, 2];
const QUALITIES = [[0, 'Original file · direct play']];

export const isOpen = () => !!S;

// Video files on this computer (desktop app): the same player, fed straight from the file. Subtitle files
// beside the video are offered as subtitles; resume points are kept on this device.
const LOCAL_BASE = /Windows|Android/i.test(navigator.userAgent) ? 'http://zlocal.localhost' : 'zlocal://localhost';
function localPlayback(e) {
  // Linux plays through GStreamer, which reads the file itself; elsewhere the app's own file protocol serves it
  if (e._convert) return { url: `http://127.0.0.1:${e._convert.port}/convert/${e.id}?t=`, hls: false, stream: true, method: 'DirectPlay', source: { Id: e.id, Container: 'mp4', MediaStreams: [] }, playSessionId: '', subtitles: [], audio: [], video: null, defaultAudio: undefined, defaultSub: -1 };
  const url = desktop?.nativeVideo ? 'file://' + encodeURI(e.path.replace(/\\/g, '/')).replace(/#/g, '%23').replace(/\?/g, '%3F') : `${LOCAL_BASE}/file/${e.id}`;
  const subtitles = (e.subs || []).map((x, i) => ({ index: 1000 + i, label: x.label || 'Subtitles', lang: x.lang || '', forced: /forced/i.test(x.label), isDefault: false, external: true, textBased: true, url: `${LOCAL_BASE}/sub/${e.id}.${i}`, local: true }));
  return { url, hls: false, method: 'DirectPlay', source: { Id: e.id, Container: (e.path.split('.').pop() || '').toLowerCase(), MediaStreams: [] }, playSessionId: '', subtitles, audio: [], video: null, defaultAudio: undefined, defaultSub: -1 };
}
function saveLocal(it, at) {
  const r = settings.localResume || (settings.localResume = {}), d = (it.RunTimeTicks || 0) / 1e7 || (S?.item === it && isFinite(S.v?.duration) ? S.v.duration : 0);
  // Near the end counts as watched: start from the top next time
  if (d && at > d - Math.min(60, d * 0.1)) { delete r[it._local.id]; if (!it._sent) { it._sent = true; window.zenithLocalWatched?.(it._local); } }
  else if (!at) delete r[it._local.id]; else r[it._local.id] = Math.floor(at);
  save();
}
const subText = (s) => (s.local ? fetch(s.url).then((r) => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`)))) : null);

// Open an item. queue: episodes that follow (for next episode and the episode list)
export async function play(item, { start, queue = [] } = {}) {
  window.zenithMusicPause?.();
  if (S) await close(true, { switchingItem: true });
  // Play from the server the item lives on, and keep talking to that one
  if (item?._g) groups.use(item._g);
  const gid = groups.active().id;
  const full = item._local || item.MediaSources ? item : await jf.item(item.Id);
  const localAt = item._local ? (settings.localResume || {})[item._local.id] || 0 : 0;
  const resumeAt = start ?? (item._local ? localAt : full.UserData?.PlaybackPositionTicks ? full.UserData.PlaybackPositionTicks / 1e7 : 0);
  S = { g: gid, item: full, queue, pb: null, hls: null, sub: null, audio: null, quality: 0, offset: 0, reported: 0, menu: null, segments: [], introShown: false, nextShown: false, startedAt: Date.now() };
  // Your languages first: English audio when there is any, otherwise English subtitles (Settings > Playback)
  const tr = listTracks(full);
  S.audio = pickAudio(tr.audio, tr.defaultAudio);
  // Picked on the info page just before pressing play
  const pre = (await import('./watch.js')).prePick;
  if (pre && pre.group === gid && (pre.for === full.Id || pre.for === full.SeriesId)) {
    // Direct play always keeps the original file quality.
    if (pre.audio != null && pre.audio !== '') {
      const byIndex = tr.audio.find((a) => String(a.index) === String(pre.audio));
      const byLang = tr.audio.find((a) => a.lang && a.lang === pre.audio);
      if (byIndex || byLang) S.audio = (byIndex || byLang).index;
    }
  }
  S.sub = pickSub(tr.subs, tr.audio.find((a) => a.index === S.audio));
  if (pre && pre.group === gid && (pre.for === full.Id || pre.for === full.SeriesId) && pre.sub && pre.sub !== 'auto') {
    if (pre.sub === 'off') S.sub = null;
    else if (pre.sub.startsWith('lang:')) { const l = pre.sub.slice(5); const m = tr.subs.filter((x) => x.lang === l && !x.forced); S.sub = (m.find((x) => x.textBased) || m[0])?.index ?? S.sub; }
    else if (tr.subs.some((x) => String(x.index) === pre.sub)) S.sub = Number(pre.sub);
  }
  // The tracks you last picked for this show win over the defaults (picks made on the info page win over both)
  const memo = settings.playback.rememberTracks !== false && full.SeriesId && settings.playback.showTracks?.[gid + ':' + full.SeriesId];
  if (memo && !(pre && pre.group === gid && (pre.for === full.Id || pre.for === full.SeriesId))) {
    const a = memo.audio && tr.audio.find((x) => x.lang === memo.audio); if (a) S.audio = a.index;
    if (memo.sub === 'off') S.sub = null;
    else if (memo.sub) { const [l, f] = memo.sub.split(':'); const m = tr.subs.filter((x) => x.lang === l && !!x.forced === (f === 'forced')); const pick = m.find((x) => x.textBased) || m[0]; if (pick) S.sub = pick.index; }
  }
  if (jf.linuxStream() && S.sub != null && !tr.subs.find((x) => x.index === S.sub)?.textBased) S.sub = null;
  S.subTextOk = S.sub == null || !!tr.subs.find((x) => x.index === S.sub)?.textBased;
  S.forceTranscode = false; S.nativeHls = false;
  S.trackKnown = tr.audio.length + tr.subs.length > 0;
  document.body.classList.add('playing');
  // Phones: the system back button closes the player
  if ((document.body.classList.contains('phone') || document.body.classList.contains('tv')) && !history.state?.zplayer) history.pushState({ ...(history.state || {}), zplayer: 1 }, '');
  build();
  if (!queue.length && full.Type === 'Episode') jf.allEpisodes(full.SeriesId).then((eps) => { if (S?.item.Id === full.Id) { const i = eps.findIndex((e) => e.Id === full.Id); S.queue = eps.slice(i + 1); S.list = eps; } }).catch(() => {}).then(() => {
    // Last episode this server has: carry on from another connected server that has the rest of the show
    if (S?.item.Id === full.Id && !S.queue.length) continueElsewhere({ ...full, _g: gid }, groups.byId(gid)).then((r) => { if (r && S?.item.Id === full.Id && !S.queue.length) S.queue = [r.next, ...r.rest]; });
  });
  if (!full._local) loadSegments(full);
  await load(resumeAt);
}

function build() {
  const el = root();
  const it = S.item;
  const title = it.Type === 'Episode' ? it.SeriesName : it.Name;
  const sub = it.Type === 'Episode' ? `S${it.ParentIndexNumber ?? '?'} E${it.IndexNumber ?? '?'} · ${it.Name}` : [it.ProductionYear, it.OfficialRating].filter(Boolean).join(' · ');
  el.hidden = false;
  if (document.body.classList.contains('tv')) { el.tabIndex = -1; el.focus({preventScroll:true}); }
  el.innerHTML = `<video playsinline preload="auto"></video>
  <div class="pl-subs"><div class="pl-subs-in"></div></div>
  <div class="pl-center"><div class="spinner"></div></div>
  <button class="pl-resume" data-p="toggle" aria-label="Resume playback" title="Resume playback (Space)" hidden>${icon('play')}<span>Paused</span></button>
  <div class="pl-flash"></div>
  <div class="pl-ui">
    <div class="pl-top">
      <button class="pl-btn" data-p="close" title="Back (Esc)">${icon('back')}</button>
      <div class="pl-title"><b>${esc(title)}</b><small>${esc(sub)}</small></div>
      ${desktop ? `<button class="pl-btn" data-p="mini" title="Mini player, always on top (M)">${icon('pin')}</button>` : ''}
    </div>
    <div class="pl-bottom">
      <div class="pl-seek"><div class="track"><div class="buf"></div><div class="done"></div><div class="knob"></div></div><div class="pl-segments" aria-hidden="true"></div></div>
      <div class="pl-row">
        <button class="pl-btn hide-mini" data-p="prev" title="Previous episode" hidden>${icon('prev')}</button>
        <button class="pl-btn hide-mini" data-p="back10" title="Back ${skipB()} seconds (Left)">${icon('skipb')}<span class="tag">${skipB()}</span></button>
        <button class="pl-btn play" data-p="toggle" title="Play / pause (Space)">${icon('play')}</button>
        <button class="pl-btn hide-mini" data-p="fwd30" title="Forward ${skipF()} seconds (Right)">${icon('skipf')}<span class="tag">${skipF()}</span></button>
        <button class="pl-btn hide-mini" data-p="section" title="Next section (S)" hidden>${icon('section')}</button>
        <button class="pl-btn" data-p="next" title="Next episode (N)" hidden>${icon('nextep')}</button>
        <div class="pl-vol"><button class="pl-btn" data-p="mute" title="Mute (M)">${icon('volume')}</button><input type="range" min="0" max="1" step="0.02" aria-label="Volume"></div>
        <span class="pl-time">0:00 / 0:00</span>
        <span class="spacer"></span>
        <button class="pl-btn hide-mini" data-p="episodes" title="Episodes" hidden>${icon('list')}</button>
        <button class="pl-btn" data-p="subs" title="Subtitles (C)">${icon('subs')}</button>
        <button class="pl-btn" data-p="settings" title="Audio, quality and speed">${icon('settings')}</button>
        <button class="pl-btn" data-p="pip" title="Picture in picture (P)">${icon('pip')}</button>
        <button class="pl-btn hide-mini" data-p="fullscreen" title="Full screen (F)">${icon('expand')}</button>
      </div>
    </div>
  </div>`;
  const v = $('video', el);
  S.nativeAudioWanted = !!desktop && /Win/i.test(navigator.platform) && settings.playback.nativeAudio !== false;
  if (S.nativeAudioWanted) v.crossOrigin = 'anonymous';
  v.volume = settings.playback.volume; v.playbackRate = settings.playback.rate;
  applySubStyle(el);
  S.v = v;
  // Events
  v.addEventListener('timeupdate', tick);
  v.addEventListener('progress', paintBuffer);
  v.addEventListener('waiting', () => spin(true));
  v.addEventListener('playing', () => {
    if (!S || S.v !== v) return;
    S.hasPlayed = true;
    S.playingEpoch = S.loadEpoch;
    spin(false); paintPlay();
    // Android TV WebViews can leave the video white until something repaints (a key press did it). Nudge the layer.
    if (/Android/i.test(navigator.userAgent)) [60, 400, 1200].forEach((t) => setTimeout(() => {
      if (S?.v !== v) return; v.style.opacity = '0.99'; requestAnimationFrame(() => requestAnimationFrame(() => { v.style.opacity = ''; }));
    }, t));
  });
  v.addEventListener('canplay', () => spin(false));
  v.addEventListener('pause', () => { paintPlay(); report(true); discord(); });
  v.addEventListener('play', () => { paintPlay(); discord(); });
  v.addEventListener('ended', ended);
  v.addEventListener('volumechange', () => { settings.playback.volume = v.volume; save(); paintVolume(); });
  v.addEventListener('error', () => {
    if (!S || S.v !== v) return;
    // A server without CORS can still direct play normally; skip only native audio.
    if (v.crossOrigin && !S.audioCorsRetried) {
      S.audioCorsRetried = true; S.nativeAudioWanted = false;
      S.audioOut?.stop(); v.removeAttribute('crossorigin');
      toast('Retrying the original file with standard audio.');
      return load(pos());
    }
    if (!S.hls) fail(v.error);
  });
  v.addEventListener('enterpictureinpicture', () => $('[data-p=pip]', el).classList.add('on'));
  v.addEventListener('leavepictureinpicture', () => $('[data-p=pip]', el).classList.remove('on'));
  const phone = document.body.classList.contains('phone');
  el.ondblclick = phone ? null : (e) => { if (!e.target.closest('.pl-top,.pl-bottom,.pl-menu,.pl-next,.pl-skip,.pl-error,.pl-still,input,a')) fullscreen(); };
  el.onclick = onClick;
  // Phones fire a mouse move on every tap, which would show the controls before the tap decides
  el.onmousemove = phone ? null : wake;
  // Phones: touching the controls keeps them up; taps on the picture are handled in phoneTap
  el.ontouchstart = phone ? (e) => { if (e.target.closest('.pl-top,.pl-bottom,.pl-menu')) wake(); } : wake;
  $('.pl-vol input', el).oninput = (e) => { v.volume = Number(e.target.value); setAudioMuted(v, false); paintVolume(); };
  setupSeek();
  paintVolume();
  wake();
  // Media Session: OS media controls, lock screen, headset buttons
  if ('mediaSession' in navigator) {
    const it = S.item;
    navigator.mediaSession.metadata = new MediaMetadata({ title: it.Name, artist: it.SeriesName || '', album: it.SeasonName || '', artwork: [{ src: jf.img(it, 'Primary', 512), sizes: '512x512' }].filter((a) => a.src) });
    const h = { play: () => v.play().catch(quietAbort), pause: () => v.pause(), seekbackward: () => seekBy(-skipB()), seekforward: () => seekBy(skipF()), nexttrack: () => nextEpisode(), previoustrack: () => prevEpisode(), seekto: (d) => seekTo(d.seekTime) };
    for (const [k, fn] of Object.entries(h)) { try { navigator.mediaSession.setActionHandler(k, fn); } catch {} }
  }
}

// Load (or reload) the stream at a position, with the current track and quality choices
async function load(at = 0) {
  const session = S;
  if (!session) return;
  const epoch = session.loadEpoch = (session.loadEpoch || 0) + 1;
  session.nativeAbort?.abort();
  const previousNative = session.native;
  session.native = null;
  if (previousNative) await previousNative.destroy();
  if (S !== session || session.loadEpoch !== epoch) return;
  const nativeAbort = session.nativeAbort = desktop?.nativeVideo ? new AbortController() : null;
  groups.use(S.g);
  S.audioOut?.stop();
  const v = S.v;
  spin(true);
  if (S.hls) { S.hls.destroy(); S.hls = null; }
  if (S.pb?.hls) jf.stopTranscode(S.pb);
  let pb;
  try {
    pb = S.item._local ? localPlayback(S.item._local) : await jf.playback(S.item.Id, { audioIndex: S.audio, subIndex: S.sub ?? undefined, burnSub: !desktop?.nativeVideo && S.sub != null && !S.subTextOk, clientAudio: canSwitchAudio || !!desktop?.nativeVideo, start: at, stream: !!S.useStream, maxBitrate: S.quality, forceTranscode: S.forceTranscode });
  } catch (e) {
    if (S !== session || session.loadEpoch !== epoch) return;
    // Picture subtitles (PGS) can't be shown without the server converting the video, which is off:
    // play without them instead of stopping on an error the viewer can't get past
    if (/image subtitles/i.test(e?.message || '') && S.sub != null) { S.sub = null; S.subTextOk = true; S.subOffNote = true; return load(at); }
    return fail(e);
  }
  if (S.subOffNote) { S.subOffNote = false; setTimeout(() => S && flash('Subtitles off: this track is a picture format the app can\'t show'), 600); }
  if (S !== session || session.loadEpoch !== epoch) return;
  S.pb = pb;
  // The item didn't list its tracks: choose now from what the server sent
  if (!S.trackKnown) {
    S.trackKnown = true;
    const a = pickAudio(pb.audio, pb.defaultAudio);
    S.sub = pickSub(pb.subtitles, pb.audio.find((x) => x.index === a));
    // Linux streams can't carry picture subtitles (PGS/VOBSUB) without re-encoding: skip them
    if (jf.linuxStream() && S.sub != null && !pb.subtitles.find((x) => x.index === S.sub)?.textBased) S.sub = null;
    S.subTextOk = S.sub == null || !!pb.subtitles.find((x) => x.index === S.sub)?.textBased;
    const was = S.audio; S.audio = a;
    if ((a !== (was ?? pb.defaultAudio) && (pb.hls || (!canSwitchAudio && !desktop?.nativeVideo))) || (!S.subTextOk && !desktop?.nativeVideo)) return load(at);
  }
  // A converted stream starts at the requested time; a direct file starts at 0
  S.offset = pb.hls || pb.stream ? at : 0;
  if (S.audio == null) S.audio = pb.defaultAudio ?? pb.audio[0]?.index ?? null;
  if (desktop?.nativeVideo) {
    try {
      const controller = await openNativeVideo(v, {url:pb.url, signal:nativeAbort.signal,
        controls:[...root().children, document.getElementById('toasts')].filter(e=>e && e!==v)});
      if (S !== session || session.loadEpoch !== epoch) { await controller.destroy(); return; }
      session.native = controller;
      controller.on('error', e => { if (S === session && session.loadEpoch === epoch) fail(e.detail); });
      spin(true);
      await waitNativeVideo(v, nativeAbort.signal);
      if (S !== session || session.loadEpoch !== epoch) return;
      if (at) await controller.seek(at);
      if (settings.playback.rate !== 1) await controller.setPlaybackRate(settings.playback.rate);
      await pickNativeAudio();
    } catch (e) { if (S === session && session.loadEpoch === epoch && !nativeAbort.signal.aborted) return fail(e); return; }
  } else if (pb.hls) {
    // S.nativeHls: the player's own streaming (GStreamer on Linux) after the usual path couldn't decode it
    if (window.Hls?.isSupported() && !S.nativeHls) {
      const hls = new window.Hls({ maxBufferLength: 60, backBufferLength: 60, startPosition: 0 });
      S.hls = hls;
      // Recover from a hiccup a couple of times, then say what went wrong instead of spinning forever
      const tries = { net: 0, media: 0 };
      const isCurrent = () => S === session && session.loadEpoch === epoch && session.hls === hls;
      hls.on(window.Hls.Events.ERROR, (e, d) => {
        if (!isCurrent() || !d.fatal) return;
        if (d.type === 'networkError' && tries.net++ < 3) return void setTimeout(() => { if (isCurrent()) hls.startLoad(); }, 800 * tries.net);
        if (d.type === 'mediaError' && tries.media++ < 2) return void hls.recoverMediaError();
        // A stream that already played can be reopened once at the stalled position.
        if (d.type === 'mediaError' && session.hasPlayed && !session.reopenedStream) {
          session.reopenedStream = true;
          return void load(pos());
        }
        // An HLS decoder that never got started may need a compatible codec.
        if (d.type === 'mediaError' && !session.hasPlayed && !session.forceTranscode) {
          session.forceTranscode = true;
          toast('Converting this video so it can play here...');
          return void load(pos());
        }
        // Still failing: on Linux, skip the in-page stream handling and let the system's own player stream it
        if (d.type === 'mediaError' && desktop?.linuxStream && !S.nativeHls) { S.nativeHls = true; return void load(pos()); }
        fail(new Error(d.type === 'mediaError' ? `This device couldn't decode the stream (${d.details}).` : d.type === 'networkError' ? `The server stopped sending the stream (${d.details}${d.response?.code ? ` ${d.response.code}` : ''}).` : `The stream stopped (${d.details}).`));
      });
      // Nothing playing after a while: stop the endless spinner and explain
      setTimeout(() => {
        if (!isCurrent() || session.playingEpoch === epoch || v.readyState >= 2 || v.error) return;
        // No picture and no error usually means the decoder silently can't handle the video: convert it once before giving up
        if (!session.hasPlayed && !session.forceTranscode && !S.item._local) { session.forceTranscode = true; toast('Converting this video so it can play here...'); return void load(pos()); }
        fail(new Error('The server took too long to start this stream. It may still be preparing the file; try again in a moment.')); }, 45000);
      // Most servers send the whole episode in the playlist (it starts at 0, not at the resume point):
      // then jump to the resume point ourselves, or it starts from the beginning while the bar says otherwise
      hls.once(window.Hls.Events.LEVEL_LOADED, (e, d) => {
        if (!S || S.hls !== hls || !at) return;
        const total = d.details?.totalduration || 0, full = S.item.RunTimeTicks ? S.item.RunTimeTicks / 1e7 : 0;
        if (full && total > full - at + 30) { S.offset = 0; v.currentTime = at; applySubtitles(); }
      });
      hls.loadSource(pb.url); hls.attachMedia(v);
    } else { v.src = pb.url; v.addEventListener('loadedmetadata', () => { if (at && S?.item.RunTimeTicks && v.duration > S.item.RunTimeTicks / 1e7 - at + 30) { S.offset = 0; v.currentTime = at; applySubtitles(); } }, { once: true }); } // Safari plays HLS natively
  } else {
    v.src = pb.stream ? pb.url + (at || 0).toFixed(1) : pb.url;
    v.addEventListener('loadedmetadata', () => { if (at && !pb.stream && !(S.item._local && isFinite(v.duration) && at > v.duration - Math.min(10, v.duration * 0.05))) v.currentTime = at; pickFileAudio(); }, { once: true });
  }
  S.audioOut = attachNativeAudio(v, desktop, S.nativeAudioWanted);
  v.play().catch(() => paintPlay());
  applySubtitles();
  paintButtons();
  if (!S.item._local) jf.reportStart(S.item, pb, at);
  emit('player', { open: true, item: S.item });
  discord();
}

// Original file playing: turn on the chosen audio track inside it
function pickFileAudio() {
  const v = S?.v; if (!v?.audioTracks || !S.pb || S.pb.hls) return;
  const k = S.pb.audio.findIndex((a) => a.index === S.audio);
  if (k < 0 || k >= v.audioTracks.length) return;
  for (let i = 0; i < v.audioTracks.length; i++) v.audioTracks[i].enabled = i === k;
}
async function pickNativeAudio() {
  const session = S; if (!session?.native || !session.pb) return;
  const id = nativeTrackId(session.native, 'audio', session.audio, session.pb.audio);
  if (id) await session.native.selectTrack('audio', id);
}
// Subtitles: text tracks load as <track> and are drawn by us (so they can be styled);
// image subtitles need the server to burn them in
function applySubtitles() {
  const v = S.v;
  for (const t of [...v.querySelectorAll('track')]) t.remove();
  const box = $('.pl-subs-in', root()); if (box) box.innerHTML = '';
  S.nativeCues = [];
  const pb = S.pb;
  if (S.sub === undefined) {
    // First load: pick from settings (auto = server default, or forced tracks)
    const pref = settings.playback.subtitles;
    const byLang = settings.playback.subLang ? pb.subtitles.find((s) => s.lang === settings.playback.subLang) : null;
    S.sub = pref === 'off' ? null : pref === 'always' ? (byLang || pb.subtitles[0])?.index ?? null : pb.defaultSub >= 0 ? pb.defaultSub : pb.subtitles.find((s) => s.forced)?.index ?? null;
  }
  const s = pb.subtitles.find((x) => x.index === S.sub);
  if (S.native) {
    const id = s && !s.textBased ? nativeTrackId(S.native, 'subtitle', S.sub, pb.subtitles) : undefined;
    S.native.selectTrack('subtitle', id).catch(() => toast("Couldn't select those subtitles.", 'bad'));
    if (s?.textBased && s.url) {
      const session = S, want = S.sub, epoch = S.loadEpoch;
      (subText(s) || http(s.url, {headers:{Accept:'text/vtt,*/*'}})).then(text => {
        if (S !== session || S.sub !== want || S.loadEpoch !== epoch || typeof text !== 'string') return;
        S.nativeCues = parseNativeCues(cleanVtt(text));
        paintNativeSubtitles();
      }).catch(() => { if (S === session) toast("Couldn't load those subtitles.", 'bad'); });
    }
    return;
  }
  if (!s) return;
  if (!s.textBased) { if (!S.subTextOk) { S.subTextOk = false; } return; }
  const tr = document.createElement('track');
  tr.kind = 'subtitles'; tr.label = s.label; tr.srclang = s.lang || 'en'; tr.default = true;
  // Fetched through the app (servers rarely allow cross-site subtitle loads), then handed to the video
  const want = S.sub;
  (subText(s) || http(s.url + (S.offset ? `&StartPositionTicks=${Math.round(S.offset * 1e7)}` : ''), { headers: { Accept: 'text/vtt,*/*' } })).then((text) => {
    if (!S || S.sub !== want || typeof text !== 'string') return;
    if (S.subUrl) URL.revokeObjectURL(S.subUrl);
    S.subUrl = URL.createObjectURL(new Blob([cleanVtt(text)], { type: 'text/vtt' }));
    tr.src = S.subUrl;
  }).catch(() => toast("Couldn't load those subtitles.", 'bad'));
  v.append(tr);
  const paint = () => { const cues = [...(tr.track.activeCues || [])]; box.innerHTML = cues.map((c) => `<span>${cueHtml(c.text)}</span>`).join('<br>'); };
  const hide = () => { tr.track.mode = 'hidden'; };
  tr.addEventListener('load', hide); setTimeout(hide, 50);
  tr.track.addEventListener('cuechange', paint);
}

const pos = () => (S ? S.offset + (S.v.currentTime || 0) : 0);
const duration = () => (S?.item.RunTimeTicks ? S.item.RunTimeTicks / 1e7 : (S?.v.duration || 0) + (S?.offset || 0));
function paintNativeSubtitles() {
  if (!S?.native) return;
  const box = $('.pl-subs-in', root());
  if (box) box.innerHTML = nativeCueText(S.nativeCues || [], pos()).map(text=>`<span>${cueHtml(text)}</span>`).join('<br>');
}

function tick() {
  if (!S) return;
  paintNativeSubtitles();
  const p = pos(), d = duration();
  $('.pl-time', root()).innerHTML = `${fmtTime(p)} / ${fmtTime(d)}${d > 60 && d - p > 30 ? `<em class="pl-ends">Ends ${endsAt(d - p)}</em>` : ''}`;
  $('.done', root()).style.width = d ? `${(p / d) * 100}%` : '0';
  $('.knob', root()).style.left = d ? `${(p / d) * 100}%` : '0';
  if (Date.now() - S.reported > 10000) report(false);
  // Skip intro / credits buttons
  const seg = S.segments.find((s) => p >= s.start && p < s.end - 1);
  const skip = $('.pl-skip', root());
  if (seg && !skip) {
    if (settings.playback.skipIntro && seg.type === 'Intro' && !S.introShown) { S.introShown = true; seekTo(seg.end); flash('Skipped the intro'); }
    else {
      // Movies tagged with a scene during or after the credits: skip straight to the scene when we know where it is, and say so either way
      const stinger = seg.type === 'Outro' && (S.item.Tags || []).some((t) => /(after|during)\s*credits?\s*stinger/i.test(t));
      const toScene = stinger && d && seg.end < d - 15;
      if (stinger && !S.stingerNoted) { S.stingerNoted = true; flash(toScene ? 'There\'s a scene after the credits' : 'Stay tuned: there\'s a scene after the credits'); }
      root().insertAdjacentHTML('beforeend', `<button data-air-video-controls class="btn gold pl-skip" data-p="skipseg">${toScene ? 'Skip to the scene' : `Skip ${seg.type === 'Outro' ? 'credits' : seg.type === 'Recap' ? 'recap' : 'intro'}`}</button>`);
    }
  } else if (!seg && skip) skip.remove();
  // When the Up next card is showing, the skip button sits on top of it instead of overlapping
  { const sk = $('.pl-skip', root()), nx = $('.pl-next', root()); if (sk) sk.style.bottom = nx ? `${120 + nx.offsetHeight + 12}px` : ''; }
  // Up next, 30 seconds before the end (or at the credits)
  const next = S.queue[0];
  const credits = S.segments.find((s) => s.type === 'Outro');
  if (next && !S.nextShown && d && (p > d - 30 || (credits && p >= credits.start))) { S.nextShown = true; S.nextFrom = p; showNext(next); }
  // Countdown to the next episode while the card is up
  const card = S.nextShown && $('.pl-next', root());
  if (card && d) {
    // At the credits the countdown is 10 seconds, then the next episode starts and the credits are skipped
    const skipCr = credits && credits.end >= d - 15 && settings.playback.skipCredits !== false && settings.playback.autoplayNext && S.nextFrom >= credits.start - 1;
    const end = skipCr ? Math.min(d, S.nextFrom + 10) : d;
    if (skipCr && p >= end && !S.advanced && !S.v.paused) { S.advanced = true; return ended(); }
    const left = Math.max(0, Math.ceil(end - p)), span = Math.max(1, end - (S.nextFrom ?? d - 30));
    const c = $('[data-next-count]', card); if (c) c.textContent = left ? `starts in ${left}s` : 'starting';
    const bar = $('.pl-next-bar i', card); if (bar) bar.style.transform = `scaleX(${Math.min(1, (p - (S.nextFrom ?? p)) / span)})`;
  }
  if ('mediaSession' in navigator && d && Number.isFinite(d)) { try { navigator.mediaSession.setPositionState({ duration: d, position: Math.min(p, d), playbackRate: S.v.playbackRate }); } catch {} }
}
function paintBuffer() {
  const v = S?.v; if (!v?.buffered.length) return;
  const end = S.offset + v.buffered.end(v.buffered.length - 1), d = duration();
  $('.buf', root()).style.width = d ? `${Math.min(100, (end / d) * 100)}%` : '0';
}
function paintPlay() {
  if (!S) return;
  const el = root(), paused = S.v.paused;
  const b = $('.pl-btn.play', el);
  if (b) { b.innerHTML = icon(paused ? 'play' : 'pause'); b.setAttribute('aria-label', paused ? 'Play' : 'Pause'); }
  const resume = $('.pl-resume', el);
  if (resume) pausefx.set(resume, paused && !S.loading && !$('.pl-error', el) && !S.menu && !S.v.ended);
  el.classList.toggle('paused', paused);
  if (paused) el.classList.remove('idle');
}
function paintVolume() { const v = S?.v; if (!v) return; const vi = $('.pl-vol input', root()); vi.value = audioMuted(v) ? 0 : v.volume; vi.style.setProperty('--v', `${vi.value * 100}%`); $('[data-p=mute]', root()).innerHTML = icon(audioMuted(v) || v.volume === 0 ? 'mute' : 'volume'); }
function paintButtons() {
  const el = root(), it = S.item;
  const ep = it.Type === 'Episode';
  $('[data-p=next]', el).hidden = !ep || !S.queue.length;
  $('[data-p=prev]', el).hidden = !ep;
  $('[data-p=episodes]', el).hidden = !ep;
  $('[data-p=section]', el).hidden = !sections().length;
  $('[data-p=subs]', el).classList.toggle('on', S.sub != null);
  $('[data-p=pip]', el).hidden = !document.pictureInPictureEnabled;
  // Chapter marks on the seek bar
  const d = duration(), track = $('.track', el);
  track.querySelectorAll('.chap,.seg').forEach((x) => x.remove());
  for (const c of it.Chapters || []) { const t = c.StartPositionTicks / 1e7; if (t > 1 && d) track.insertAdjacentHTML('beforeend', `<i class="chap" style="left:${(t / d) * 100}%"></i>`); }
  paintPlay();
  const markers = $('.pl-segments', el);
  markers.replaceChildren();
  for (const segment of S.segments) {
    const start = Math.max(0, Math.min(d, segment.start)), end = Math.max(start, Math.min(d, segment.end));
    if (d > 0 && end > start) markers.insertAdjacentHTML('beforeend', `<i class="seg" style="left:${(start / d) * 100}%;width:${((end - start) / d) * 100}%" title="${esc(segment.type)}"></i>`);
  }
}
const spin = (on) => { if (S) S.loading = on; const c = $('.pl-center', root()); if (c) c.hidden = !on; paintPlay(); };
let flashT;
// Section jumps: every intro, recap and credits start and end the server knows about, plus the
// chapter starts. The button (S) goes to the next one, Shift+S back to the previous one.
function sections() {
  const d = duration(), out = [];
  const name = { Intro: 'intro', Outro: 'credits', Recap: 'recap', Preview: 'preview', Commercial: 'break' };
  for (const s of S?.segments || []) {
    const n = name[s.type] || 'section';
    out.push({ t: s.start, label: n[0].toUpperCase() + n.slice(1) }, { t: s.end, label: `After the ${n}` });
  }
  for (const c of S?.item?.Chapters || []) out.push({ t: c.StartPositionTicks / 1e7, label: /^chapter \d+$/i.test(c.Name || '') || !c.Name ? 'Next chapter' : c.Name });
  return out.filter((x) => x.t > 1 && (!d || x.t < d - 1)).sort((a, b) => a.t - b.t)
    .filter((x, i, all) => i === 0 || x.t - all[i - 1].t > 1.5);
}
function jumpSection(dir = 1) {
  const p = pos(), list = sections();
  const to = dir > 0 ? list.find((x) => x.t > p + 1) : [...list].reverse().find((x) => x.t < p - 3);
  if (!to) return flash(dir > 0 ? 'No more sections' : 'Already at the first section');
  seekTo(to.t); flash(to.label);
}
function flash(text) { const f = $('.pl-flash', root()); if (!f) return; f.textContent = text; f.classList.add('show'); clearTimeout(flashT); flashT = setTimeout(() => f.classList.remove('show'), 900); }
let idleT;
function wake() { const el = root(); el.classList.remove('idle'); clearTimeout(idleT); idleT = setTimeout(() => { if (S && !S.v.paused && !S.menu) el.classList.add('idle'); }, 2600); }

// Seeking
function seekTo(t) {
  if (!S) return;
  const d = duration();
  t = Math.max(0, Math.min(d ? d - 1 : t, t));
  // In a converted stream, jumping outside what's loaded restarts the stream there
  if (S.pb?.hls || S.pb?.stream) {
    const local = t - S.offset, v = S.v;
    const inBuffer = [...Array(v.buffered.length).keys()].some((i) => local >= v.buffered.start(i) - 1 && local <= v.buffered.end(i) + 30);
    if (local >= 0 && inBuffer) v.currentTime = local; else load(t);
  } else S.v.currentTime = t;
  watchSeek();
  tick();
}
// After a seek, a converted stream can wait on segments the server hasn't made yet. If it is still stuck
// after a few seconds, restart the stream at that spot (the server then converts from there first).
function watchSeek() {
  const s = S; if (!s?.pb?.hls) return;
  clearTimeout(s.seekWatch);
  const at = s.v.currentTime;
  s.seekWatch = setTimeout(() => {
    const v = s.v; const left = (v.duration || Infinity) - v.currentTime;
    if (S === s && !v.paused && !v.ended && left > 5 && Math.abs(v.currentTime - at) < 0.5 && v.readyState < 3) load(pos());
  }, 6000);
}
const seekBy = (s) => { seekTo(pos() + s); flash(`${s > 0 ? '+' : ''}${s}s`); };
function setupSeek() {
  const bar = $('.pl-seek', root());
  let hover = null, dragging = false;
  const at = (e) => { const r = $('.track', bar).getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); };
  bar.addEventListener('pointerdown', (e) => { dragging = true; bar.setPointerCapture(e.pointerId); });
  bar.addEventListener('pointerup', (e) => { if (dragging) { dragging = false; seekTo(at(e) * duration()); } });
  bar.addEventListener('pointermove', (e) => {
    const f = at(e), t = f * duration();
    if (!hover) { hover = document.createElement('div'); hover.className = 'pl-hover'; bar.append(hover); }
    hover.style.left = `${f * 100}%`;
    hover.innerHTML = `${thumb(t)}<span>${fmtTime(t)}${chapterAt(t) ? ` · ${esc(chapterAt(t))}` : ''}</span>`;
    if (dragging) { $('.done', bar).style.width = `${f * 100}%`; $('.knob', bar).style.left = `${f * 100}%`; }
  });
  bar.addEventListener('pointerleave', () => { hover?.remove(); hover = null; });
}
const chapterAt = (t) => { const cs = S.item.Chapters || []; let name = ''; for (const c of cs) if (c.StartPositionTicks / 1e7 <= t) name = c.Name; return /^chapter \d+$/i.test(name) ? '' : name; };
// Trickplay thumbnails (Jellyfin 10.9+)
function thumb(t) {
  const tp = S.item.Trickplay?.[S.pb?.source.Id];
  if (!tp) return '';
  const w = Object.keys(tp).map(Number).sort((a, b) => a - b).find((x) => x >= 200) || Number(Object.keys(tp)[0]);
  const info = tp[w]; if (!info) return '';
  const n = Math.floor((t * 1000) / info.Interval), per = info.TileWidth * info.TileHeight;
  const sheet = Math.floor(n / per), i = n % per, x = (i % info.TileWidth) * info.Width, y = Math.floor(i / info.TileWidth) * info.Height;
  const scale = 180 / info.Width;
  return `<div class="thumb" style="background-image:url('${jf.trickplayUrl(S.item.Id, w, sheet, S.pb.source.Id)}');background-position:-${x * scale}px -${y * scale}px;background-size:${info.Width * info.TileWidth * scale}px auto"></div>`;
}
async function loadSegments(it) {
  const list = (await jf.segments(it.Id)).map((s) => ({ type: s.Type, start: s.StartTicks / 1e7, end: s.EndTicks / 1e7 }));
  if (!list.length) { const i = await jf.intro(it.Id); if (i?.Valid) list.push({ type: 'Intro', start: i.IntroStart, end: i.IntroEnd }); }
  if (S?.item.Id === it.Id) { S.segments = list; paintButtons(); }
}

// Controls
// A play() that a later pause or seek overtook rejects with AbortError: that's normal, not a playback problem.
const quietAbort = (e) => { if (e?.name !== 'AbortError') throw e; };
function toggle() { if (!S) return; if (S.v.paused) S.v.play().catch((e) => { if (e?.name !== 'AbortError') fail(e); }); else S.v.pause(); wake(); }
async function fullscreen(on) {
  if (desktop) { const r = await desktop.win('fullscreen', on); document.body.classList.toggle('fullscreen', r.fullscreen); return; }
  if (document.fullscreenElement) document.exitFullscreen(); else root().requestFullscreen?.();
}
async function pip() {
  if (S?.native) return mini();
  const v = S.v;
  try { if (document.pictureInPictureElement) await document.exitPictureInPicture(); else await v.requestPictureInPicture(); }
  catch { toast("Picture in picture isn't available here."); }
}
export async function mini(on) {
  if (!desktop || !S) return;
  const r = await desktop.win('mini', on);
  document.body.classList.toggle('mini', r.mini);
  $('[data-p=mini]', root())?.classList.toggle('on', r.mini);
}
function report(paused) { if (!S?.pb) return; S.reported = Date.now(); if (S.item._local) return saveLocal(S.item, pos()); groups.use(S.g); jf.reportProgress(S.item, S.pb, pos(), paused ?? S.v.paused); }
function discord() {
  if (!desktop || !S || !settings.app.discord) return;
  const it = S.item, ep = it.Type === 'Episode';
  if (S.v.paused) return desktop.discord({ details: ep ? it.SeriesName : it.Name, state: 'Paused', text: 'Zenithfin' });
  desktop.discord({ details: ep ? it.SeriesName : it.Name, state: ep ? `S${it.ParentIndexNumber} E${it.IndexNumber} · ${it.Name}` : String(it.ProductionYear || ''), start: Date.now() - pos() * 1000, end: Date.now() + (duration() - pos()) * 1000, text: 'Watching on Zenith' });
}
function ended() {
  report(true);
  if (sleep.mode === 'end') { sleep.mode = ''; return close(); }
  if (!(S.queue[0] && settings.playback.autoplayNext)) { paintPlay(); wake(); return; }
  if (++autoChain > STILL_AFTER) return stillWatching();
  nextEpisode();
}
function stillWatching() {
  root().insertAdjacentHTML('beforeend', `<div data-air-video-controls class="pl-still"><div class="pl-still-card"><b>Still watching?</b><small>Up next: ${esc(S.queue[0].Name || '')}</small><div class="pl-still-acts"><button class="btn gold" data-p="still-yes">${icon('play')}Keep watching</button><button class="btn" data-p="close">I'm done</button></div></div></div>`);
}
function showNext(next) {
  root().insertAdjacentHTML('beforeend', `<div data-air-video-controls class="pl-next">${jf.img(next, 'Thumb', 320) ? `<img src="${esc(jf.img(next, 'Thumb', 320))}" alt="">` : ''}<div><small>Up next</small><b>${esc(next.Name)}</b><small>${next._local ? esc(next.ProductionYear || '') : `S${next.ParentIndexNumber} E${next.IndexNumber}`}${settings.playback.autoplayNext ? ` · <span data-next-count></span>` : ''}</small><span class="pl-next-bar"><i></i></span><div class="acts" style="margin-top:8px"><button class="btn gold small" data-p="next">Play now</button><button class="btn small" data-p="hidenext">Hide</button></div></div></div>`);
}
async function nextEpisode() {
  const n = S?.queue[0]; if (!n) return;
  const rest = S.queue.slice(1), list = S.list;
  const wasMini = document.body.classList.contains('mini');
  await play(n, { start: 0, queue: rest });
  if (list) S.list = list;
  if (wasMini) document.body.classList.add('mini');
}
async function prevEpisode() {
  const list = S?.list || (S ? await jf.allEpisodes(S.item.SeriesId).catch(() => []) : []);
  const i = list.findIndex((e) => e.Id === S.item.Id);
  if (i > 0) { await play(list[i - 1], { start: 0, queue: list.slice(i) }); S.list = list; }
}

// Menus: subtitles, settings (audio, quality, speed, size), episodes
function menu(kind) {
  const el = root();
  const old = $('.pl-menu', el);
  old?.remove();
  if (S.menu === kind) { S.menu = null; paintPlay(); if (document.body.classList.contains('tv')) el.querySelector('[data-p=' + kind + ']')?.focus(); return; }
  S.menu = kind;
  paintPlay();
  const pb = S.pb;
  let html = '';
  if (kind === 'subs') {
    html = `<h4>Subtitles</h4><button data-sub="off" class="${S.sub == null ? 'on' : ''}">Off</button>` +
      pb.subtitles.map((s) => `<button data-sub="${s.index}" ${s.textBased || (S.native && !s.external) ? '' : 'disabled'} class="${S.sub === s.index ? 'on' : ''}">${esc(s.label)}${s.forced ? ' (forced)' : ''}${s.textBased || (S.native && !s.external) ? '' : ' · unavailable in direct play'}</button>`).join('') +
      `<h4>Size</h4><div class="row2"><input type="range" min="60" max="200" step="10" value="${settings.playback.subtitleSize}" data-subsize><span>${settings.playback.subtitleSize}%</span></div>`;
  } else if (kind === 'settings') {
    html = `<h4>Audio</h4>${pb.audio.map((a) => `<button data-audio="${a.index}" class="${S.audio === a.index ? 'on' : ''}">${esc(a.label)}</button>`).join('') || '<button disabled>Only one track</button>'}
      <h4>Quality</h4>${QUALITIES.map(([b, l]) => `<button data-q="${b}" class="${(S.quality || 0) === b ? 'on' : ''}">${l}</button>`).join('')}
      <h4>Speed</h4>${SPEEDS.map((r) => `<button data-rate="${r}" class="${S.v.playbackRate === r ? 'on' : ''}">${r === 1 ? 'Normal' : r + 'x'}</button>`).join('')}
      <h4>Sleep timer <span class="h4-note">${sleepLabel()}</span></h4><div class="seg">${[['', 'Off'], ['end', 'End of episode'], ['15', '15m'], ['30', '30m'], ['60', '1h']].map(([v, l]) => `<button data-sleep="${v}" class="${sleep.mode === v ? 'on' : ''}">${l}</button>`).join('')}</div>
      <h4>Picture</h4><button data-p="fill" class="${el.classList.contains('fill') ? 'on' : ''}">Fill the screen</button><button data-p="info">Playback info</button>`;
  } else if (kind === 'episodes') {
    const list = S.list || [];
    html = `<h4>${esc(S.item.SeasonName || 'Episodes')}</h4>` + list.map((e) => `<button data-ep="${e.Id}" class="${e.Id === S.item.Id ? 'on' : ''}">S${e.ParentIndexNumber}E${e.IndexNumber} · ${esc(e.Name)}</button>`).join('');
  }
  el.insertAdjacentHTML('beforeend', `<div data-air-video-controls class="pl-menu">${html}</div>`);
  const m = $('.pl-menu', el);
  if (document.body.classList.contains('tv')) (m.querySelector('button.on:not(:disabled)') || m.querySelector('button:not(:disabled)'))?.focus();
  m.querySelector('.on')?.scrollIntoView({ block: 'center' });
  const size = $('[data-subsize]', m);
  if (size) size.oninput = () => { settings.playback.subtitleSize = Number(size.value); save(); applySubStyle(root()); size.nextElementSibling.textContent = size.value + '%'; };
}
window.addEventListener('popstate', () => { if (!S || history.state?.zplayer) return; if (S.menu && document.body.classList.contains('tv')) { history.pushState({ ...history.state, zplayer: 1 }, ''); menu(S.menu); } else close(); });

// Phones: a tap shows or hides the controls, a double tap on the left or right side skips
let tapAt = 0, tapTimer;
function phoneTap(e) {
  const el = root(), now = Date.now();
  const side = e.clientX < innerWidth * 0.35 ? -1 : e.clientX > innerWidth * 0.65 ? 1 : 0;
  clearTimeout(tapTimer);
  if (side && now - tapAt < 320) {
    tapAt = 0;
    seekBy(side < 0 ? -skipB() : skipF());
    return;
  }
  tapAt = now;
  tapTimer = setTimeout(() => {
    if (el.classList.contains('idle') || S?.v.paused) wake();
    else el.classList.add('idle');
  }, side ? 320 : 0);
}

function keepTracks() {
  const it = S?.item; if (!it?.SeriesId || settings.playback.rememberTracks === false || !S.pb) return;
  const a = S.pb.audio.find((x) => x.index === S.audio), t = S.pb.subtitles.find((x) => x.index === S.sub);
  (settings.playback.showTracks ||= {})[S.g + ':' + it.SeriesId] = { audio: a?.lang || '', sub: S.sub == null ? 'off' : t?.lang ? t.lang + (t.forced ? ':forced' : '') : '' };
  save();
}
async function onClick(e) {
  if (!S) return;
  const b = e.target.closest('button');
  if (!b) {
    if (!document.body.classList.contains('mini') && !e.target.closest('.pl-top,.pl-bottom,.pl-menu,.pl-next,.pl-skip,.pl-error,.pl-still,input,a')) {
      if (document.body.classList.contains('phone')) phoneTap(e); else toggle();
    }
    return;
  }
  e.stopPropagation();
  const p = b.dataset.p;
  autoChain = 0;
  if (p === 'still-yes') { $('.pl-still', root())?.remove(); return nextEpisode(); }
  if (b.dataset.sleep != null) { setSleep(b.dataset.sleep); S.menu = null; $('.pl-menu', root())?.remove(); paintPlay(); return; }
  if (p === 'close') return close();
  if (p === 'toggle') return toggle();
  if (p === 'back10') return seekBy(-skipB());
  if (p === 'fwd30') return seekBy(skipF());
  if (p === 'section') return jumpSection(1);
  if (p === 'mute') { setAudioMuted(S.v, !audioMuted(S.v)); paintVolume(); return; }
  if (p === 'next') return nextEpisode();
  if (p === 'prev') return prevEpisode();
  if (p === 'hidenext') return b.closest('.pl-next').remove();
  if (p === 'skipseg') { const seg = S.segments.find((s) => pos() >= s.start && pos() < s.end); if (seg) seekTo(seg.end); b.remove(); return; }
  if (p === 'fullscreen') return fullscreen();
  if (p === 'pip') return pip();
  if (p === 'mini') return mini();
  if (p === 'fill') { root().classList.toggle('fill'); b.classList.toggle('on'); return; }
  if (p === 'info') { const old = $('.pl-info', root()); if (old) return old.remove(); const pb = S.pb, vs = pb.video || {}; root().insertAdjacentHTML('beforeend', `<div data-air-video-controls class="pl-info">${esc(pb.method)}<br>${esc(pb.source.Container || '')} · ${esc(vs.Codec || '')} ${vs.Width || ''}x${vs.Height || ''}<br>${pb.source.Bitrate ? Math.round(pb.source.Bitrate / 1e5) / 10 + ' Mbps' : ''}<br>${esc(pb.audio.find((a) => a.index === S.audio)?.label || '')}</div>`); return; }
  if (['subs', 'settings', 'episodes'].includes(p)) return menu(p);
  if (b.dataset.sub != null) {
    const idx = b.dataset.sub === 'off' ? null : Number(b.dataset.sub);
    const s = S.pb.subtitles.find((x) => x.index === idx);
    S.sub = idx; S.menu = null; $('.pl-menu', root())?.remove(); keepTracks();
    if (S.native) { applySubtitles(); paintButtons(); return; }
    if (s && !s.textBased) { S.subTextOk = false; return load(pos()); } // picture subtitles: the server draws them in
    if (S.pb.hls && S.subTextOk === false) { S.subTextOk = true; return load(pos()); }
    applySubtitles(); paintButtons(); return;
  }
  if (b.dataset.audio != null) {
    S.audio = Number(b.dataset.audio); S.menu = null; $('.pl-menu', root())?.remove(); keepTracks();
    if (S.native) { await pickNativeAudio(); paintButtons(); return; }
    // Original file and the player can switch tracks itself: instant, no server work
    if (!S.pb.hls && canSwitchAudio && S.v.audioTracks?.length > 1) { pickFileAudio(); paintButtons(); return; }
    return load(pos());
  }
  if (b.dataset.q != null) { S.quality = 0; S.forceTranscode = false; S.menu = null; $('.pl-menu', root())?.remove(); toast(S.quality ? 'Changing quality...' : 'Back to the original file'); return load(pos()); }
  if (b.dataset.rate) { S.v.playbackRate = Number(b.dataset.rate); settings.playback.rate = S.v.playbackRate; save(); S.menu = null; $('.pl-menu', root())?.remove(); flash(`${S.v.playbackRate}x`); paintPlay(); return; }
  if (b.dataset.ep) { const list = S.list; const i = list.findIndex((x) => x.Id === b.dataset.ep); await play(list[i], { start: 0, queue: list.slice(i + 1) }); S.list = list; }
}
async function fail(e) {
  spin(false);
  const session = S, epoch = S?.loadEpoch;
  if (!session) return;
  const native = desktop?.info ? await desktop.info().catch(() => null) : null;
  if (S !== session || S.loadEpoch !== epoch) return;
  const source = S.pb?.source || S.item.MediaSources?.[0];
  // The original file wouldn't decode here: try once more through the server's repackaged stream
  if ((e?.code === 3 || e?.code === 4) && !S.useStream && !S.pb?.hls && !S.item._local) { S.useStream = true; return load(pos()); }
  // A file on this computer the built-in player can't decode: convert it on the fly with ffmpeg (fetched once if missing)
  if ((e?.code === 3 || e?.code === 4) && S.item._local && !S.item._local._convert && desktop?.convertPrepare) {
    const at = pos(); spin(true); flash('Converting this file so it can play here. The first time, Zenithfin downloads its video converter (about 200 MB).');
    try {
      const info = await desktop.convertPrepare(S.item._local.id);
      if (S !== session || S.loadEpoch !== epoch) return;
      S.item._local._convert = info; if (!S.item.RunTimeTicks && info.duration) S.item.RunTimeTicks = Math.round(info.duration * 1e7);
      return load(at);
    } catch (err) { if (S !== session) return; spin(false); e = new Error(String(err?.message || err)); }
  }
  const details = playbackFailure(e, native?.platform, source);
  // Keep failures local and actionable without requesting server conversion.
  const el = root();
  $('.pl-error', el)?.remove();
  const resume = $('.pl-resume', el); if (resume) resume.hidden = true;
  el.insertAdjacentHTML('beforeend', `<div data-air-video-controls class="pl-error"><div><h3>Playback problem</h3><p>${esc(details.message)}</p><div class="acts" style="justify-content:center"><button class="btn gold" data-p="retry">Try again</button><button class="btn" data-p="close">Close</button></div></div></div>`);
  $('[data-p=retry]', el).onclick = () => { $('.pl-error', el).remove(); load(pos()); };
  // Report button: the full picture of what was tried and what failed (no file names or paths)
  if (window.ZenithReport?.send) {
    $('.pl-error .acts', el)?.insertAdjacentHTML('beforeend', '<button class="btn" data-p="report">Report this problem</button>');
    const rb = $('[data-p=report]', el);
    if (rb) rb.onclick = async () => {
      rb.disabled = true; rb.textContent = 'Sending...';
      const v = S?.v, me = v?.error, pb = S?.pb, it = S?.item, src = pb?.source || it?.MediaSources?.[0];
      const streams = (src?.MediaStreams || []).filter((s) => s.Type === 'Video' || s.Type === 'Audio').map((s) => ({ type: s.Type, codec: s.Codec, profile: s.Profile, bits: s.BitDepth, range: s.VideoRange, channels: s.Channels, w: s.Width, h: s.Height }));
      const ext = it?._local ? (it._local.path || '').split('.').pop().toLowerCase() : '';
      const can = (t) => { try { return document.createElement('video').canPlayType(t) || 'no'; } catch { return '?'; } };
      const extra = { where: it?._local ? 'local file' : 'server', type: it?.Type, ext, container: src?.Container, streams, error: { code: e?.code ?? me?.code, message: String(e?.message || me?.message || '').slice(0, 400) },
        video: v ? { networkState: v.networkState, readyState: v.readyState, currentTime: v.currentTime, duration: v.duration } : null,
        playback: pb ? { method: pb.method, hls: !!pb.hls, stream: !!pb.stream, offset: S?.offset || 0, useStream: !!S?.useStream } : null,
        convert: it?._local ? { tried: !!it._local._convert, info: it._local._convert || null } : null, native: !!desktop?.nativeVideo, linuxStream: !!desktop?.linuxStream,
        platform: native?.platform, appVersion: native?.version, canPlay: { mp4h264: can('video/mp4; codecs="avc1.640028"'), hevc: can('video/mp4; codecs="hvc1.1.6.L93.B0"'), mkv: can('video/x-matroska'), ac3: can('audio/mp4; codecs="ac-3"'), eac3: can('audio/mp4; codecs="ec-3"') } };
      const ok = await window.ZenithReport.send(new Error(`Playback problem: ${details.message}`), { kind: 'playback', extra });
      rb.textContent = ok ? 'Report sent' : 'Report this problem'; rb.disabled = ok;
    };
  }
  // A file on this computer in a format the built-in player can't decode: offer the system's player
  if (S.item._local && desktop?.libraryOpen) {
    $('.pl-error .acts', el)?.insertAdjacentHTML('beforeend', '<button class="btn" data-p="sysopen">Open in your video player</button>');
    const b = $('[data-p=sysopen]', el); if (b) b.onclick = () => { desktop.libraryOpen(S.item._local.id); close(); };
  }

}

export async function close(quiet, { switchingItem = false } = {}) {
  if (!S) return;
  groups.use(S.g);
  const s = S; S = null;
  s.nativeAbort?.abort();
  try { if (document.pictureInPictureElement) await document.exitPictureInPicture(); } catch {}
  if (document.body.classList.contains('mini')) { await desktop?.win('mini', false); document.body.classList.remove('mini'); }
  if (!switchingItem && document.fullscreenElement) document.exitFullscreen().catch(() => {});
  if (!switchingItem && document.body.classList.contains('fullscreen')) { await desktop?.win('fullscreen', false); document.body.classList.remove('fullscreen'); }
  const p = s.offset + (s.v.currentTime || 0);
  if (s.pb && s.item._local) saveLocal(s.item, p);
  else if (s.pb) { jf.reportStop(s.item, s.pb, p); if (s.pb.hls) jf.stopTranscode(s.pb); const d = (s.item.RunTimeTicks || 0) / 1e7; if (d && p > d * 0.9) window.zenithCatTrack?.(s.item); }
  s.audioOut?.stop();
  await s.native?.destroy();
  s.hls?.destroy();
  s.v.removeAttribute('src'); s.v.load();
  if (!switchingItem) root().hidden = true;
  root().innerHTML = '';
  if (!switchingItem) document.body.classList.remove('playing');
  if (!switchingItem && history.state?.zplayer) history.back();
  desktop?.discord(null);
  if (!quiet) emit('player', { open: false, item: s.item });
}

// Keyboard
document.addEventListener('keydown', (e) => {
  autoChain = 0;
  if (!S) return;
  const tvRange = document.body.classList.contains('tv') && e.target.matches('input[type=range]') && ['ArrowUp','ArrowDown'].includes(e.key);
  if (!tvRange && /input|select|textarea/i.test(e.target.tagName)) return;
  const k = e.key.toLowerCase();
  if (document.body.classList.contains('tv')) {
    const el = root();
    if (e.target.closest('#update,dialog')) return;
    const overlay = el.querySelector('.pl-error,.pl-still,.pl-menu');
    if (overlay && k.startsWith('arrow')) {
      const items = [...overlay.querySelectorAll('button:not(:disabled),input')].filter(b => b.getClientRects().length);
      const i = items.indexOf(document.activeElement);
      const step = ['arrowup','arrowleft'].includes(k) ? -1 : 1;
      items[Math.max(0, Math.min(items.length - 1, i < 0 ? 0 : i + step))]?.focus();
      e.preventDefault();
      return;
    }
    const onVideo = !overlay && (el.classList.contains('idle') || !el.contains(document.activeElement) || document.activeElement === el);
    if (onVideo && ['enter','arrowleft','arrowright','arrowup','arrowdown'].includes(k)) {
      e.preventDefault();
      if (k === 'enter') { if (!e.repeat) toggle(); }
      else if (k === 'arrowleft' || k === 'arrowright') seekBy(k === 'arrowleft' ? -skipB() : skipF());
      else el.querySelector('.pl-btn[data-p=toggle]')?.focus();
      if (k === 'enter' || k === 'arrowleft' || k === 'arrowright') el.focus({preventScroll:true});
      wake();
      return;
    }
    if (k.startsWith('arrow')) { wake(); return; }
  }
  const map = {
    '?': () => shortcuts(), ' ': toggle, k: toggle, arrowleft: () => seekBy(e.shiftKey ? -skipB() * 3 : -skipB()), arrowright: () => seekBy(e.shiftKey ? skipF() * 3 : skipF()), j: () => seekBy(-10), l: () => seekBy(10),
    arrowup: () => { S.v.volume = Math.min(1, S.v.volume + 0.05); flash(`${Math.round(S.v.volume * 100)}%`); }, arrowdown: () => { S.v.volume = Math.max(0, S.v.volume - 0.05); flash(`${Math.round(S.v.volume * 100)}%`); },
    f: () => fullscreen(), m: () => (desktop ? mini() : (setAudioMuted(S.v, !audioMuted(S.v)))), p: pip, c: () => menu('subs'), n: nextEpisode, s: () => jumpSection(e.shiftKey ? -1 : 1), escape: () => (S.menu ? menu(S.menu) : document.body.classList.contains('mini') ? mini(false) : document.body.classList.contains('fullscreen') ? fullscreen(false) : close()),
    '>': () => { const i = SPEEDS.indexOf(S.v.playbackRate); S.v.playbackRate = SPEEDS[Math.min(SPEEDS.length - 1, i + 1)]; flash(`${S.v.playbackRate}x`); }, '<': () => { const i = SPEEDS.indexOf(S.v.playbackRate); S.v.playbackRate = SPEEDS[Math.max(0, i - 1)]; flash(`${S.v.playbackRate}x`); },
  };
  if (/^[0-9]$/.test(k)) { seekTo((Number(k) / 10) * duration()); e.preventDefault(); return; }
  const fn = map[k]; if (fn) { e.preventDefault(); fn(); wake(); }
});
desktop?.on((ch, data) => {
  if (ch === 'media-key' && S) ({ toggle, next: nextEpisode, previous: prevEpisode, stop: close })[data]?.();
  if (ch === 'window' && 'mini' in data) document.body.classList.toggle('mini', data.mini);
  if (ch === 'window' && 'fullscreen' in data) document.body.classList.toggle('fullscreen', data.fullscreen);
});
window.addEventListener('beforeunload', () => { if (S?.pb && S.item._local) saveLocal(S.item, pos()); else if (S?.pb) jf.reportStop(S.item, S.pb, pos()); });

// Picture-in-picture: hide the engine's plain "Playing in picture-in-picture" text and show our own card
const pipCard = () => {
  const it = S?.item; if (!it) return '';
  const art = jf.img(it, 'Backdrop', 1280) || jf.img(it, 'Thumb', 1280) || (it.SeriesId ? jf.img({ Id: it.SeriesId, ImageTags: {}, BackdropImageTags: it.ParentBackdropImageTags || [] }, 'Backdrop', 1280) : '');
  const title = it.Type === 'Episode' ? it.SeriesName : it.Name, sub = it.Type === 'Episode' ? `S${it.ParentIndexNumber} E${it.IndexNumber} · ${it.Name}` : (it.ProductionYear || '');
  return `<div class="pl-pip" data-air-video-controls>${art ? `<img class="pl-pip-bg" src="${esc(art)}" alt="">` : ''}<div class="pl-pip-card"><span class="pl-pip-ic">${icon('pip')}</span><small>Playing in a mini window</small><b>${esc(title || '')}</b>${sub ? `<span>${esc(String(sub))}</span>` : ''}<button class="btn gold" data-pip-back>${icon('expand')} Bring it back here</button></div></div>`;
};
document.addEventListener('enterpictureinpicture', () => { const el = root(); if (!el || $('.pl-pip', el)) return; el.classList.add('in-pip'); const ui = $('.pl-ui', el); (ui || el).insertAdjacentHTML(ui ? 'beforebegin' : 'beforeend', pipCard()); }, true);
document.addEventListener('leavepictureinpicture', () => { const el = root(); el?.classList.remove('in-pip'); $('.pl-pip', el || document)?.remove(); }, true);
document.addEventListener('click', (e) => { if (e.target.closest('[data-pip-back]')) { e.stopPropagation(); document.exitPictureInPicture?.().catch(() => {}); } }, true);

// Scroll on the volume control to change the volume
document.addEventListener('wheel', (e) => {
  const vol = e.target.closest?.('#player .pl-vol'); if (!vol || !S?.v) return;
  e.preventDefault();
  const v = S.v; if (audioMuted(v)) setAudioMuted(v, false);
  v.volume = Math.min(1, Math.max(0, Math.round((v.volume - Math.sign(e.deltaY) * 0.05) * 100) / 100));
  paintVolume(); flash(`Volume ${Math.round(v.volume * 100)}%`);
}, { passive: false });

// "?" in the player: every keyboard shortcut in one place
function shortcuts() {
  const el = root(); if (!el) return;
  const open = $('.pl-keys', el); if (open) return open.remove();
  const rows = [['Space / K', 'Play or pause'], ['← / →', `Back ${skipB()}s / forward ${skipF()}s`], ['Shift + ← / →', 'Jump three times as far'], ['J / L', 'Back / forward 10s'], ['↑ / ↓', 'Volume'], ['F', 'Fullscreen'], ['M', desktop ? 'Mini player' : 'Mute'], ['P', 'Picture-in-picture'], ['C', 'Subtitles'], ['N', 'Next episode'], ['S / Shift + S', 'Next / previous section (intro, credits, chapters)'], ['< / >', 'Slower / faster'], ['Esc', 'Close menu or leave fullscreen'], ['?', 'Show or hide this list']];
  el.insertAdjacentHTML('beforeend', `<div data-air-video-controls class="pl-keys" role="dialog" aria-label="Keyboard shortcuts"><div class="pl-keys-card"><b>Keyboard shortcuts</b><dl>${rows.map(([k, d]) => `<dt>${k.split(' / ').map((x) => `<kbd>${esc(x)}</kbd>`).join(' ')}</dt><dd>${esc(d)}</dd>`).join('')}</dl><button class="btn" data-keys-close>Close</button></div></div>`);
}
document.addEventListener('click', (e) => { const k = e.target.closest('.pl-keys'); if (k && (e.target === k || e.target.closest('[data-keys-close]'))) { e.stopPropagation(); k.remove(); } }, true);
