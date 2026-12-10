// Zenith account: the same profiles, servers and settings on every device. Everything is encrypted here,
// on the device, before upload; the account service only sees your email address and scrambled data.
// Each profile belongs to at most one account, and an account only syncs its own profiles. Several accounts
// can be signed in on one device (one per person), each bringing its own profiles.
import { http, settings, save, modal, esc, icon, toast, render, emit, $, desktop } from './core.js';
import { profiles } from './profiles.js';
import { avatarKey, getAvatar, putAvatar } from './avatar.js';

const API = 'https://accounts.glitchthekillah.com/v1';
const STATE = 'zenith-account';
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = (buf) => { let s = ''; for (const b of new Uint8Array(buf)) s += String.fromCharCode(b); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const rand = (n) => crypto.getRandomValues(new Uint8Array(n));
const sha = async (text) => b64(await crypto.subtle.digest('SHA-256', enc.encode(text)));
const device = () => (document.body.classList.contains('tv') ? 'TV' : document.body.classList.contains('phone') ? 'Phone' : 'Computer') + ' · ' + (navigator.userAgentData?.platform || navigator.platform || '').slice(0, 30);
const newId = () => 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);

// Saved sign-ins, one per account: { accounts: { email: { email, token, vaultKey, version, prints, removed, ids } } }
// ids maps the account's profile ids to this device's profile ids (two accounts can both have a "p1").
let db = { accounts: {} };
try {
  const raw = JSON.parse(localStorage.getItem(STATE) || 'null');
  if (raw?.accounts) db = raw;
  else if (raw?.token) {
    // Before 0.2.29 one account owned every profile on the device: keep it that way for those profiles
    db.accounts[raw.email] = { ...raw, ids: {} };
    for (const p of profiles.list()) if (!p.account) { profiles.setOwner(p.id, raw.email); db.accounts[raw.email].ids[p.id] = p.id; }
  }
} catch {}
const keep = () => { try { localStorage.setItem(STATE, JSON.stringify(db)); } catch {} };
keep();
const accounts = () => Object.values(db.accounts).filter((a) => a?.token);
const accountOf = (profileId) => { const a = db.accounts[profiles.owner(profileId)]; return a?.token ? a : null; };
const current = () => accountOf(profiles.active());
export const account = { get signedIn() { return !!current()?.token; }, get email() { return current()?.email || ''; }, get token() { return current()?.token || ''; } };

const call = (acc, path, { method = 'GET', body } = {}) =>
  http(API + path, { method, body, headers: acc?.token ? { Authorization: 'Bearer ' + acc.token } : {} });

// Password -> a sign-in proof (sent) and a key that only unlocks the data key (never sent)
async function derive(secret, saltB64, iterations = 310000) {
  const base = await crypto.subtle.importKey('raw', enc.encode(secret.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(saltB64), iterations }, base, 512));
  const key = await crypto.subtle.importKey('raw', bits.slice(32), 'AES-GCM', false, ['encrypt', 'decrypt']);
  return { auth: b64(bits.slice(0, 32)), key };
}
async function seal(key, bytes) { const iv = rand(12); const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes); return b64([...iv, ...new Uint8Array(ct)]); }
async function open(key, b) { const all = unb64(b); return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12) }, key, all.slice(12))); }
const dataKey = (acc) => crypto.subtle.importKey('raw', unb64(acc.vaultKey), 'AES-GCM', false, ['encrypt', 'decrypt']);
const recoveryCode = () => { const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; const r = rand(24); return [...r].map((x) => A[x % A.length]).join('').match(/.{4}/g).join('-'); };
const cleanCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').match(/.{1,4}/g)?.join('-') || '';

// ── What syncs: each of the account's profiles (servers, sign-ins, playback, look) and its picture ──
const fingerprint = (o) => JSON.stringify(o);
const owned = (acc) => profiles.list().filter((p) => p.account === acc.email);
// The account's id for one of this device's profiles
function remoteId(acc, localId) {
  acc.ids ||= {};
  const hit = Object.keys(acc.ids).find((r) => acc.ids[r] === localId);
  if (hit) return hit;
  acc.ids[localId in acc.ids ? newId() : localId] = localId;
  return Object.keys(acc.ids).find((r) => acc.ids[r] === localId);
}
// The account's copy of each picture, from the last pull (kept in memory only)
const remotePics = new Map();
// A picture that came down as a data: URL (fetch() can't read those here: the app's security policy blocks it)
const dataUrlBlob = (u) => { const [head, body] = u.split(','); return new Blob([unb64(body)], { type: (head.match(/data:([^;]+)/) || [])[1] || 'image/webp' }); };
// The first frame, at most 512 px on its long side. The crop is stored as fractions, so it still fits.
const stillCache = new Map();
async function stillFrame(blob) {
  const key = blob.size + ':' + blob.type;
  if (stillCache.has(key)) return stillCache.get(key);
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image(); img.src = url; await img.decode();
    let out = null;
    // Step down until it fits: most pictures are well under the limit at the first size
    for (const [side, q] of [[512, 0.85], [384, 0.75], [256, 0.65], [160, 0.6]]) {
      const s = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      out = await new Promise((r) => c.toBlob(r, 'image/webp', q));
      if (out && out.size < 300_000) break;
    }
    stillCache.set(key, out); return out;
  } catch { return null; } finally { URL.revokeObjectURL(url); }
}
async function snapshot(acc) {
  save();
  const list = [];
  for (const p of owned(acc)) {
    const data = profiles.data(p.id);
    let avatar = '';
    try {
      let blob = await getAvatar(avatarKey(p.id));
      if (blob && blob.size >= 400_000) blob = await stillFrame(blob); // too big to sync (big GIFs): send a still of it
      if (blob && blob.size < 400_000) avatar = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(blob); });
    } catch {}
    // No picture here but the profile has one: keep the account's copy instead of wiping it
    if (!avatar && data.profile?.avatar) avatar = remotePics.get(acc.email + ':' + remoteId(acc, p.id)) || '';
    list.push({ id: remoteId(acc, p.id), name: p.name, updated: p.updated || 0, data, avatar });
  }
  // Sending a profile means it isn't removed (it may have been marked removed elsewhere, then kept here)
  const sent = new Set(list.map((p) => p.id));
  acc.removed = (acc.removed || []).filter((id) => !sent.has(id));
  return { v: 1, profiles: list, removed: acc.removed };
}
const pushing = new Set();
async function push(acc = current()) {
  // Never while a restart is pending: the settings in memory are older than what's saved
  if (!acc?.token || pushing.has(acc.email) || reloading) return;
  pushing.add(acc.email);
  try {
    const snap = await snapshot(acc);
    // A device with none of the account's profiles has nothing to say about them: never send an empty list
    // (that would empty the account for every other device)
    if (!snap.profiles.length) return;
    const print = fingerprint(snap.profiles.map((p) => [p.id, p.name, p.data, p.avatar.length]).concat(snap.removed));
    if (print === acc.print) return;
    const data = await seal(await dataKey(acc), enc.encode(JSON.stringify(snap)));
    try { const r = await call(acc, '/vault', { method: 'PUT', body: { data, version: acc.version || 0 } }); acc.version = r.version; }
    catch (e) { if (e.status === 409) { if ((await pull(acc)).activeChanged) reloadSoon(); return; } throw e; }
    acc.print = print; acc.synced = Date.now();
    acc.prints = Object.fromEntries(snap.profiles.map((p) => [p.id, fingerprint(p.data)]));
    // What this device sent is already here (a big GIF stays animated here even though a still went up)
    acc.pics = Object.fromEntries(snap.profiles.filter((p) => p.avatar).map((p) => [p.id, p.avatar.length + ':' + p.avatar.slice(-40)]));
    keep();
  } catch (e) { if (e.status === 401) signedOutRemotely(acc); }
  finally { pushing.delete(acc.email); }
}

// Bring the account's profiles onto this device. A profile changed here since the last sync wins over the copy
// online (it goes up next); otherwise the online copy replaces this one.
async function pull(acc) {
  const out = { activeChanged: false, ids: [] };
  if (!acc?.token) return out;
  let r;
  try { r = await call(acc, '/vault'); } catch (e) { if (e.status === 401) signedOutRemotely(acc); return out; }
  if (!r.data) { acc.version = r.version || 0; keep(); return out; }
  const snap = JSON.parse(dec.decode(await open(await dataKey(acc), r.data)));
  acc.ids ||= {};
  // A profile the account still has beats an old "removed" mark for it (a device put it back)
  const live = new Set((snap.profiles || []).map((p) => p.id));
  const removed = new Set([...(acc.removed || []), ...(snap.removed || [])].filter((id) => !live.has(id)));
  acc.removed = [...removed];
  const synced = acc.prints || {};
  for (const p of snap.profiles || []) {
    if (removed.has(p.id)) {
      const gone = acc.ids[p.id];
      if (gone && profiles.owner(gone) === acc.email && gone !== profiles.active()) removeProfile(gone);
      delete acc.ids[p.id]; continue;
    }
    // This device's copy: the one already linked, else the same id if that's free, else a fresh id
    let id = acc.ids[p.id];
    if (!id || !profiles.byId(id)) {
      const taken = profiles.byId(p.id) && remoteIdIfLinked(acc, p.id) !== p.id;
      id = taken ? newId() : p.id;
      acc.ids[p.id] = id;
    }
    const local = profiles.byId(id);
    const localPrint = local ? fingerprint(profiles.data(id)) : null;
    const changedHere = local && synced[p.id] && localPrint !== synced[p.id];
    if (!local || (!changedHere && localPrint !== fingerprint(p.data))) {
      // The account's copy wins, but a server sign-in only this device has is never dropped
      const here = local ? profiles.data(id) : null;
      const data = local ? { ...p.data, groups: mergeGroups(p.data.groups, here.groups) } : p.data;
      // Same for the picture: a profile that has one here keeps it if the account's copy says none
      if (local && !p.data.profile?.avatar && here.profile?.avatar) data.profile = { ...(p.data.profile || {}), avatar: here.profile.avatar, crop: here.profile.crop ?? null };
      profiles.upsert({ id, name: p.name, updated: p.updated, account: acc.email });
      // Merged back to exactly what's here already: nothing to load (the merged copy goes up on the next push)
      if (fingerprint(data) !== localPrint) { profiles.setData(id, data); if (id === profiles.active()) out.activeChanged = true; }
    } else {
      if (local.account !== acc.email) profiles.setOwner(id, acc.email);
      // Changed here too: this device's copy wins, plus any server sign-ins only the account's copy has
      const mine = profiles.data(id), groups = mergeGroups(mine.groups, p.data.groups);
      if (fingerprint(groups) !== fingerprint(mine.groups || [])) { profiles.setData(id, { ...mine, groups }); if (id === profiles.active()) out.activeChanged = true; }
    }
    // The picture syncs on its own: a new one comes down even when nothing else in the profile changed
    const sig = p.avatar ? p.avatar.length + ':' + p.avatar.slice(-40) : '';
    if (p.avatar) remotePics.set(acc.email + ':' + p.id, p.avatar);
    acc.pics ||= {};
    if (sig && acc.pics[p.id] !== sig && (!local || !changedHere)) {
      try { await putAvatar(dataUrlBlob(p.avatar), avatarKey(id)); acc.pics[p.id] = sig; if (id === profiles.active()) out.activeChanged = true; } catch {}
    }
    synced[p.id] = fingerprint(profiles.data(id));
    out.ids.push(id);
  }
  acc.prints = synced; acc.version = r.version; acc.print = null; keep();
  return out;
}
// Server cards from two copies of a profile: start from `base`, add cards and sign-ins only `extra` has.
// Cards are matched by their servers' addresses (ids like "g1" mean different things on different devices).
const hostOf = (s) => { try { return new URL(s.url).host.toLowerCase(); } catch { return ''; } };
const groupHosts = (g) => Object.values(g?.servers || {}).filter((s) => s?.url).map(hostOf).filter(Boolean);
function mergeGroups(base = [], extra = []) {
  const out = JSON.parse(JSON.stringify(base || []));
  for (const g of extra || []) {
    const hosts = groupHosts(g); if (!hosts.length) continue;
    const match = out.find((o) => groupHosts(o).some((h) => hosts.includes(h)));
    if (!match) { const copy = JSON.parse(JSON.stringify(g)); if (out.some((o) => o.id === copy.id)) copy.id = 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5); out.push(copy); continue; }
    match.servers ||= {};
    for (const [k, s] of Object.entries(g.servers || {})) if (s?.url && !match.servers[k]?.url) match.servers[k] = JSON.parse(JSON.stringify(s));
  }
  // An empty starter card isn't worth keeping once there are real ones
  const real = out.filter((g) => groupHosts(g).length);
  return real.length ? real : out;
}
const remoteIdIfLinked = (acc, localId) => Object.keys(acc.ids || {}).find((r) => acc.ids[r] === localId);
const hasServers = (data) => (data.groups || []).some((g) => Object.values(g.servers || {}).some((s) => s?.url));
// After a pull changed the profile in use, the copy in memory is stale: restart into the new one
let reloading = false;
function reloadSoon() { if (reloading) return; reloading = true; setTimeout(() => location.reload(), 300); }
// Signed out from another device: keep its profiles here and remember how they link up, for the next sign-in
function signedOutRemotely(acc) { acc.token = null; keep(); toast(`${acc.email} was signed out on this device.`); emit('servers'); }

// ── Signing in ──
// add: true when signing in from "Add profile": the account's profiles join this device and nothing here joins
// the account. Otherwise (Settings) the profile in use joins the account if it has servers set up; a blank one
// is replaced by the account's profiles.
async function attach(acc, { add = false, fresh = false } = {}) {
  const prev = db.accounts[acc.email];
  // Signing in again keeps how profiles link up, but forgets what was last synced: the account's copy is
  // taken first (leftovers from an old or deleted account must not win over it)
  db.accounts[acc.email] = { ...acc, ...(prev ? { ids: prev.ids || {}, removed: prev.removed || [] } : {}) };
  acc = db.accounts[acc.email];
  keep();
  const me = profiles.active();
  // Signing in (not adding): the profile in use becomes the account's main profile, with this device's own
  // servers and picture merged into it, so you end up with one profile that has everything
  if (!add && !fresh && !profiles.owner(me)) {
    const got = await pull(acc);
    const main = got.ids[0];
    if (main && main !== me) {
      const mine = profiles.data(me), theirs = profiles.data(main);
      const groups = mergeGroups(theirs.groups, mine.groups);
      const merged = { ...theirs, groups };
      if (!theirs.profile?.avatar && mine.profile?.avatar) {
        try { const pic = await getAvatar(avatarKey(me)); if (pic) { await putAvatar(pic, avatarKey(main)); merged.profile = { ...(theirs.profile || {}), avatar: mine.profile.avatar, crop: mine.profile.crop ?? null }; } } catch {}
      }
      profiles.setData(main, merged); keep();
      reloading = true;
      removeProfile(me, main); // switches to the account's profile and restarts; the merged copy goes up from there
      return true;
    }
    if (main === me || got.activeChanged) { reloading = true; return true; }
  }
  const linkMe = !add && !profiles.owner(me) && (fresh || hasServers(profiles.data(me)));
  if (linkMe) { profiles.setOwner(me, acc.email); acc.ids ||= {}; acc.ids[me in acc.ids ? newId() : me] = me; keep(); }
  const got = fresh ? { ids: [] } : await pull(acc);
  // If the profile in use just changed, the settings in memory are stale: pushing now would save them over the
  // account's copy. The restart after signing in loads the new copy, and the next sync pushes from there.
  if (got.activeChanged) { reloading = true; return true; }
  await push(acc);
  // Where to land: the account's first profile, unless the profile in use just joined it
  const target = linkMe ? me : got.ids[0];
  if (!target || target === me) return got.activeChanged;
  const blank = !add && !profiles.owner(me) && !hasServers(profiles.data(me));
  if (blank) removeProfile(me, target); else profiles.switchTo(target);
  return true;
}
async function signUp(email, password) {
  if (password.length < 8) throw new Error('Use at least 8 characters for the password.');
  const salt = b64(rand(16)), k = await derive(password, salt), vault = rand(32);
  const code = recoveryCode(), recSalt = b64(rand(16)), rk = await derive(code.replace(/-/g, ''), recSalt, 120000);
  const r = await call(null, '/signup', { method: 'POST', body: { email, salt, auth: k.auth, wrapped: await seal(k.key, vault), recoveryAuth: rk.auth, recoverySalt: recSalt, recoveryWrapped: await seal(rk.key, vault), device: device() } });
  await attach({ email: email.trim().toLowerCase(), token: r.token, sessionId: r.sessionId, vaultKey: b64(vault), version: 0, prints: {}, removed: [], ids: {} }, { fresh: true });
  return code;
}
async function signIn(email, password, opts) {
  const { salt } = await call(null, '/prelogin', { method: 'POST', body: { email } });
  const k = await derive(password, salt);
  const r = await call(null, '/login', { method: 'POST', body: { email, auth: k.auth, device: device() } });
  let vault;
  try { vault = await open(k.key, r.wrapped); } catch { throw new Error("Signed in, but this account's data couldn't be unlocked."); }
  return attach({ email: (r.email || email).trim().toLowerCase(), token: r.token, sessionId: r.sessionId, vaultKey: b64(vault), version: 0, prints: {}, removed: [], ids: {} }, opts);
}
async function recover(email, code, password) {
  if (password.length < 8) throw new Error('Use at least 8 characters for the new password.');
  const { salt: rsalt } = await call(null, '/recover/prelogin', { method: 'POST', body: { email } });
  const rk = await derive(cleanCode(code).replace(/-/g, ''), rsalt, 120000);
  const first = await call(null, '/recover', { method: 'POST', body: { email, recoveryAuth: rk.auth } });
  const vault = await open(rk.key, first.recoveryWrapped);
  const salt = b64(rand(16)), k = await derive(password, salt);
  const r = await call(null, '/recover', { method: 'POST', body: { email, recoveryAuth: rk.auth, salt, auth: k.auth, wrapped: await seal(k.key, vault), device: device() } });
  return attach({ email: (r.email || email).trim().toLowerCase(), token: r.token, sessionId: r.sessionId, vaultKey: b64(vault), version: 0, prints: {}, removed: [], ids: {} });
}
async function changePassword(acc, cur, next) {
  if (next.length < 8) throw new Error('Use at least 8 characters for the new password.');
  const { salt: old } = await call(null, '/prelogin', { method: 'POST', body: { email: acc.email } });
  const ck = await derive(cur, old);
  const salt = b64(rand(16)), k = await derive(next, salt);
  await call(acc, '/password', { method: 'POST', body: { currentAuth: ck.auth, salt, auth: k.auth, wrapped: await seal(k.key, unb64(acc.vaultKey)) } });
}
// A fresh recovery code: needs the password, and the old code stops working
async function newRecovery(acc, password) {
  const { salt } = await call(null, '/prelogin', { method: 'POST', body: { email: acc.email } });
  const ck = await derive(password, salt);
  const code = recoveryCode(), recSalt = b64(rand(16)), rk = await derive(code.replace(/-/g, ''), recSalt, 120000);
  await call(acc, '/recovery', { method: 'POST', body: { currentAuth: ck.auth, recoveryAuth: rk.auth, recoverySalt: recSalt, recoveryWrapped: await seal(rk.key, unb64(acc.vaultKey)) } });
  return code;
}
// Signing out takes the account's profiles off this device (they stay safe in the account)
async function signOut(acc) {
  await push(acc).catch(() => {});
  try { await call(acc, '/sessions/current', { method: 'DELETE' }); } catch {}
  delete db.accounts[acc.email]; keep();
  const mine = profiles.list().filter((p) => p.account === acc.email).map((p) => p.id);
  if (profiles.list().length === mine.length) profiles.create('', { account: '' });
  const stay = profiles.list().find((p) => !mine.includes(p.id)).id;
  for (const id of mine) if (id !== profiles.active()) removeProfile(id);
  if (mine.includes(profiles.active())) removeProfile(profiles.active(), stay);
}

// ── TV sign-in with a code: the TV makes a key pair, the phone sends the data key encrypted to it ──
async function tvCode(onCode, opts) {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveKey']);
  const pub = b64(await crypto.subtle.exportKey('raw', pair.publicKey));
  const secret = b64(rand(24));
  const { code } = await call(null, '/pair/start', { method: 'POST', body: { publicKey: pub, secretHash: await sha(secret) } });
  onCode(code);
  const started = Date.now();
  while (Date.now() - started < 600_000) {
    await new Promise((r) => setTimeout(r, 3000));
    if (!document.querySelector('dialog[data-tv-pair]')) return false;
    const r = await call(null, `/pair/${code}/poll`, { method: 'POST', body: { secret } });
    if (r.waiting) continue;
    const box = JSON.parse(atob(r.payload));
    const phonePub = await crypto.subtle.importKey('raw', unb64(box.pub), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const shared = await crypto.subtle.deriveKey({ name: 'ECDH', public: phonePub }, pair.privateKey, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    const inner = JSON.parse(dec.decode(await open(shared, box.data)));
    await attach({ email: inner.email, token: r.token, vaultKey: inner.vaultKey, version: 0, prints: {}, removed: [], ids: {} }, opts);
    return true;
  }
  throw new Error('The code expired. Start again for a new one.');
}
async function approveTv(code) {
  const acc = current(); if (!acc) throw new Error('Sign in to Zenith on this profile first.');
  code = String(code).toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length !== 6) throw new Error('Enter the 6-character code shown on the TV.');
  const { publicKey } = await call(acc, `/pair/${code}`);
  const tvPub = await crypto.subtle.importKey('raw', unb64(publicKey), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const mine = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveKey']);
  const shared = await crypto.subtle.deriveKey({ name: 'ECDH', public: tvPub }, mine.privateKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  await push(acc);
  const data = await seal(shared, enc.encode(JSON.stringify({ email: acc.email, vaultKey: acc.vaultKey })));
  const payload = btoa(JSON.stringify({ pub: b64(await crypto.subtle.exportKey('raw', mine.publicKey)), data }));
  await call(acc, `/pair/${code}`, { method: 'POST', body: { payload, device: 'TV' } });
}

// ── QR sign-in for a phone: this signed-in device approves a one-time pairing right away and shows it as a
// link. The part after # (code, secret, key) never reaches the server; the link works once, for 10 minutes. ──
const PAIR_URL = 'https://accounts.glitchthekillah.com/pair';
async function qrLink(acc) {
  const secret = b64(rand(24)), raw = rand(32);
  const { code } = await call(null, '/pair/start', { method: 'POST', body: { publicKey: b64(rand(65)), secretHash: await sha(secret) } });
  await push(acc);
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
  const payload = btoa(JSON.stringify({ qr: 1, data: await seal(key, enc.encode(JSON.stringify({ email: acc.email, vaultKey: acc.vaultKey }))) }));
  await call(acc, `/pair/${code}`, { method: 'POST', body: { payload, device: 'Phone (QR)' } });
  return `${PAIR_URL}#c=${code}&s=${encodeURIComponent(secret)}&k=${encodeURIComponent(b64(raw))}`;
}
async function qrRedeem(link) {
  const u = new URL(link), q = new URLSearchParams(u.hash.slice(1) || u.search.slice(1));
  const code = q.get('c'), secret = q.get('s'), k = q.get('k');
  if (!code || !secret || !k) throw new Error("That QR code isn't a Zenith sign-in code.");
  const r = await call(null, `/pair/${code}/poll`, { method: 'POST', body: { secret } });
  if (r.waiting) throw new Error('That QR code was not approved. Make a new one on your computer.');
  const box = JSON.parse(atob(r.payload));
  const key = await crypto.subtle.importKey('raw', unb64(k), 'AES-GCM', false, ['decrypt']);
  const inner = JSON.parse(dec.decode(await open(key, box.data)));
  await attach({ email: inner.email, token: r.token, vaultKey: inner.vaultKey, version: 0, prints: {}, removed: [], ids: {} });
}
const loadQr = () => (window.qrcode ? Promise.resolve() : new Promise((ok, bad) => { const s = document.createElement('script'); s.src = 'vendor/qrcode.js'; s.onload = ok; s.onerror = () => bad(new Error("Couldn't load the QR code maker.")); document.head.append(s); }));
function qrDialog() {
  const acc = current();
  const d = modal(`<h2>Sign in a phone</h2><p class="hint">Open your phone's camera and point it at this code. Zenithfin opens and signs in to <b>${esc(acc.email)}</b>. The code works once, for 10 minutes.</p><div class="qr-box" style="display:grid;place-items:center;min-height:260px"><span class="hint">Making a code...</span></div><p class="err"></p><div class="modal-actions"><button class="btn" data-qr-new>${icon('refresh')} New code</button><button class="btn gold" data-close>Done</button></div>`);
  let timer;
  const make = async () => {
    clearTimeout(timer); d.querySelector('.err').textContent = '';
    const box = d.querySelector('.qr-box'); box.innerHTML = '<span class="hint">Making a code...</span>';
    try {
      const [link] = await Promise.all([qrLink(acc), loadQr()]);
      const qr = window.qrcode(0, 'M'); qr.addData(link); qr.make();
      box.innerHTML = `<div style="background:#fff;padding:14px;border-radius:14px;width:min(300px,70vw)">${qr.createSvgTag({ cellSize: 6, margin: 0, scalable: true })}</div>`;
      timer = setTimeout(() => { if (d.isConnected) box.innerHTML = '<span class="hint">This code expired. Press New code.</span>'; }, 590_000);
    } catch (e) { box.innerHTML = ''; d.querySelector('.err').textContent = e.message; }
  };
  d.querySelector('[data-qr-new]').onclick = make;
  d.addEventListener('close', () => clearTimeout(timer));
  make();
}
// A scanned QR link opened the app (Android): sign in with it
window.__zenithPairLink = async () => {
  const link = globalThis.ZenithAndroid?.takeLink?.(); if (!link) return;
  const d = modal('<h2>Signing in...</h2><p class="hint">Using the code from your computer.</p><p class="err"></p>');
  try { await qrRedeem(link); d.close(); finish('Signed in. Your profiles are here.'); }
  catch (e) { d.querySelector('h2').textContent = "Couldn't sign in"; d.querySelector('.err').textContent = e.message; }
};
setTimeout(() => window.__zenithPairLink(), 900);

// ── Screens ──
const busy = async (form, label, fn) => {
  const btn = form.querySelector('button.gold'), err = form.querySelector('.err'), was = btn?.textContent;
  if (err) err.textContent = ''; if (btn) { btn.disabled = true; btn.textContent = label; }
  try { await fn(); } catch (e) { if (err) err.textContent = e.message || String(e); } finally { if (btn?.isConnected) { btn.disabled = false; btn.textContent = was; } }
};
const finish = (message) => { toast(message, 'ok'); setTimeout(() => location.reload(), 600); };

// add: signing in from "Add profile" (brings the account's profiles here as extra profiles)
export function accountDialog(mode = 'in', { add = false } = {}) {
  const tv = document.body.classList.contains('tv');
  const email = `<label class="lab">Email<div class="field">${icon('user')}<input name="email" type="email" autocomplete="email" autocapitalize="none" spellcheck="false" required></div></label>`;
  // Signing in takes your email or your username
  const who = `<label class="lab">Email or username<div class="field">${icon('user')}<input name="email" type="text" autocomplete="username" autocapitalize="none" spellcheck="false" required></div></label>`;
  const pass = (name = 'password', label = 'Password', auto = 'current-password') => `<label class="lab">${label}<div class="field">${icon('lock')}<input name="${name}" type="password" autocomplete="${auto}" required minlength="${name === 'password' && mode === 'in' ? 1 : 8}"></div></label>`;
  const intro = add ? "Adds this account's profiles to this device, with their servers already set up." : 'Links this profile to your account, so it shows up on your other devices.';
  const forms = {
    in: `<h2>${add ? 'Add profiles from an account' : 'Sign in to Zenith'}</h2><p class="hint">${intro}</p><form data-acc="in" style="display:grid;gap:12px">${who}${pass()}<p class="err"></p><button class="btn gold big">Sign in</button></form>
      <div class="acc-links">${tv ? '<button class="btn" data-acc-open="tv">Sign in with your phone instead</button>' : ''}${add ? '' : '<button class="btn" data-acc-open="up">Create an account</button>'}<button class="btn" data-acc-open="recover">Forgot password</button></div>`,
    up: `<h2>Create a Zenith account</h2><p class="hint">Free. This profile joins the account. Your server sign-ins are encrypted on this device with your password before they're saved, so not even Zenith can read them.</p><form data-acc="up" style="display:grid;gap:12px">${email}${pass('password', 'Password (8 or more characters)', 'new-password')}<p class="err"></p><button class="btn gold big">Create account</button></form><div class="acc-links"><button class="btn" data-acc-open="in">I already have an account</button></div>`,
    recover: `<h2>Reset your password</h2><p class="hint">Use the recovery code you saved when you made the account.</p><form data-acc="recover" style="display:grid;gap:12px">${email}<label class="lab">Recovery code<div class="field">${icon('lock')}<input name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" required></div></label>${pass('password', 'New password', 'new-password')}<p class="err"></p><button class="btn gold big">Reset password</button></form>`,
  };
  if (mode === 'tv') return tvDialog({ add });
  const d = modal(forms[mode]);
  d.addEventListener('click', (e) => { const b = e.target.closest('[data-acc-open]'); if (b) { d.close(); accountDialog(b.dataset.accOpen, { add }); } });
  d.querySelector('form').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target, em = f.email.value.trim();
    if (mode === 'in') busy(f, 'Signing in...', async () => { await signIn(em, f.password.value, { add }); d.close(); finish(add ? 'Profiles added.' : 'Signed in. Your profiles are here.'); });
    if (mode === 'recover') busy(f, 'Resetting...', async () => { await recover(em, f.code.value, f.password.value); d.close(); finish('Password changed and signed in.'); });
    if (mode === 'up') busy(f, 'Creating...', async () => { const code = await signUp(em, f.password.value); d.close(); showRecovery(code); });
  });
  return d;
}
function showRecovery(code) {
  const d = modal(`<h2>Save your recovery code</h2><p>If you forget your password, this code is the only way back into your account. Write it down or keep it in a password manager. It won't be shown again.</p>
    <p class="recovery-code">${esc(code)}</p><div class="modal-actions"><button class="btn" data-copy>Copy</button><button class="btn" data-download>${icon('download')} Download</button><button class="btn gold" data-close>I saved it</button></div><p class="dl-status hint" role="status" style="margin:10px 0 0"></p>`, { onClose: () => { emit('servers'); render(); } });
  d.querySelector('[data-copy]').onclick = () => navigator.clipboard?.writeText(code).then(() => toast('Copied', 'ok'));
  d.querySelector('[data-download]').onclick = () => downloadRecovery(code, d);
}
// Save the code as a small text file: Downloads on Android, the browser's or app's save on computers
// The result shows inside the code's own window (a toast would sit behind it)
async function downloadRecovery(code, d) {
  const email = current()?.email || Object.keys(db.accounts).at(-1) || '';
  const text = `Zenith account recovery code\n\nAccount: ${email}\nRecovery code: ${code}\nMade: ${new Date().toLocaleString()}\n\nKeep this somewhere safe. It resets your password if you forget it.\nMaking a new code in Settings, Profile stops this one working.\n`;
  const name = 'Zenith recovery code.txt';
  const status = d.querySelector('.dl-status');
  const say = (html, ok = true) => { status.innerHTML = html; status.style.color = ok ? 'var(--green, #4ade80)' : 'var(--red, #f87171)'; };
  const android = globalThis.ZenithAndroid;
  if (android?.saveText) {
    const r = android.saveText(name, text);
    return say(r === 'saved' ? `${icon('check')} Saved to your phone's <b>Downloads</b> folder as <b>${name}</b>.` : r === 'shared' ? 'Pick where to save it in the menu that opened.' : "Couldn't save it. Use Copy instead.", r !== 'failed');
  }
  if (desktop?.saveText) {
    try {
      const path = await desktop.saveText(name, text);
      say(`${icon('check')} Saved to <b>${esc(path)}</b> <button class="btn small" data-show-file>Show in folder</button>`);
      status.querySelector('[data-show-file]').onclick = () => desktop.showFile(path);
    } catch (e) { say(`Couldn't save it (${esc(String(e))}). Use Copy instead.`, false); }
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' })); a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  say(`${icon('check')} Downloaded as <b>${name}</b> to your browser's downloads folder.`);
}
function tvDialog(opts) {
  const d = modal(`<h2>Sign in with your phone</h2><p>On a phone or computer signed in to Zenithfin, open <b>Settings, Profile, Sign in a TV</b> and enter this code:</p><p class="pair-code">······</p><p class="err"></p>`);
  d.dataset.tvPair = '1';
  tvCode((code) => { d.querySelector('.pair-code').textContent = code; }, opts)
    .then((ok) => { if (ok) { d.close(); finish('Signed in. Your profiles are here.'); } })
    .catch((e) => { const err = d.querySelector('.err'); if (err) err.textContent = e.message; });
}
function approveDialog() {
  const d = modal(`<h2>Sign in a TV</h2><p class="hint">On the TV, choose <b>Sign in with your phone</b>, then type the code it shows.</p><form style="display:grid;gap:12px"><label class="lab">Code from the TV<div class="field">${icon('tv')}<input name="code" maxlength="7" autocomplete="off" autocapitalize="characters" spellcheck="false" required></div></label><p class="err"></p><button class="btn gold big">Sign in the TV</button></form>`);
  d.querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); busy(e.target, 'Sending...', async () => { await approveTv(e.target.code.value); d.close(); toast('The TV is signing in now.', 'ok'); }); });
}
async function devicesDialog() {
  const acc = current();
  const d = modal('<h2>Signed-in devices</h2><div class="stack" data-dev>Loading...</div>');
  const paint = async () => {
    try {
      const r = await call(acc, '/sessions');
      d.querySelector('[data-dev]').innerHTML = r.sessions.map((s) => `<div class="set-row"><div><b>${esc(s.device)}${s.id === r.current ? ' (this device)' : ''}</b><small>Last used ${new Date(s.seen * 1000).toLocaleDateString()}</small></div>${s.id === r.current ? '' : `<button class="btn small danger" data-revoke="${s.id}">Sign out</button>`}</div>`).join('');
    } catch (e) { d.querySelector('[data-dev]').textContent = e.message; }
  };
  d.addEventListener('click', async (e) => { const b = e.target.closest('[data-revoke]'); if (b) { b.disabled = true; try { await call(acc, '/sessions/' + b.dataset.revoke, { method: 'DELETE' }); } catch (ex) { toast(ex.message, 'bad'); } paint(); } });
  paint();
}
function passwordDialog() {
  const acc = current();
  const d = modal(`<h2>Change password</h2><form style="display:grid;gap:12px"><label class="lab">Current password<div class="field">${icon('lock')}<input name="cur" type="password" autocomplete="current-password" required></div></label><label class="lab">New password<div class="field">${icon('lock')}<input name="next" type="password" autocomplete="new-password" minlength="8" required></div></label><p class="err"></p><button class="btn gold big">Change password</button></form>`);
  d.querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); busy(e.target, 'Changing...', async () => { await changePassword(acc, e.target.cur.value, e.target.next.value); d.close(); toast('Password changed. Other devices were signed out.', 'ok'); }); });
}

function recoveryDialog() {
  const acc = current();
  const d = modal(`<h2>New recovery code</h2><p class="hint">Your old recovery code stops working. Enter your password to make a new one.</p><form style="display:grid;gap:12px"><label class="lab">Password<div class="field">${icon('lock')}<input name="pw" type="password" autocomplete="current-password" required></div></label><p class="err"></p><button class="btn gold big">Make new code</button></form>`);
  d.querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); busy(e.target, 'Making...', async () => { const code = await newRecovery(acc, e.target.pw.value); d.close(); showRecovery(code); }); });
}
// The Account card in Settings, Profile: the account this profile belongs to
export function accountPanel() {
  const tv = document.body.classList.contains('tv');
  const acc = current();
  const others = accounts().filter((a) => a !== acc).map((a) => esc(a.email));
  const also = others.length ? `<small>Also signed in on this device: ${others.join(', ')}</small>` : '';
  if (!acc) return `<div class="set-group"><h3>Zenith account</h3><div class="set-card"><div class="set-row"><div><b>Use this profile on all your devices</b><small>Sign in and this profile, its picture, servers and settings show up on your phone, TV and computer. Server sign-ins are encrypted on your device first. Other profiles here aren't affected.</small>${also}</div></div>
    <div class="set-row" style="gap:8px;flex-wrap:wrap"><button class="btn gold" data-acc-open="in">Sign in</button><button class="btn" data-acc-open="up">Create account</button>${tv ? '<button class="btn" data-acc-open="tv">Sign in with your phone</button>' : ''}</div></div></div>`;
  const when = acc.synced ? new Date(acc.synced) : null;
  const ago = when ? (Date.now() - when < 60_000 ? 'just now' : when.toDateString() === new Date().toDateString() ? 'at ' + when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : when.toLocaleDateString()) : '';
  const row = (attr, ic, title, sub) => `<button class="acc-row" ${attr}>${icon(ic)}<span><b>${title}</b><small>${sub}</small></span>${icon('next')}</button>`;
  return `<div class="set-group"><h3>Zenith account</h3><div class="set-card acc-card">
    <div class="acc-head"><span class="acc-badge">${esc(acc.email.slice(0, 1).toUpperCase())}</span><div><b>${esc(acc.email)}</b><small>${when ? `${icon('check')} Synced ${ago}` : 'Syncing...'}</small>${also}</div><button class="btn small" data-acc-sync aria-label="Sync now">${icon('refresh')} Sync</button></div>
    <p class="acc-label">Add a device</p>
    <div class="acc-tiles"><button class="acc-tile" data-acc-qr>${icon('phone')}<b>Phone</b><small>Scan a QR code</small></button><button class="acc-tile" data-acc-approve>${icon('tv')}<b>TV</b><small>Enter the TV's code</small></button></div>
    <p class="acc-label">Security</p>
    <div class="acc-rows">${row('data-acc-devices', 'list', 'Signed-in devices', 'See and sign out devices')}${row('data-acc-password', 'lock', 'Password', 'Change your password')}${row('data-acc-recovery', 'download', 'Recovery code', 'Make a new one if you lost it')}${row('data-open="https://account.glitchthekillah.com"', 'user', 'Manage account', 'Connections, devices, or delete everything')}</div>
    <div class="acc-foot"><button class="btn danger small" data-acc-signout>${icon('logout')} Sign out</button></div></div></div>`;
}
document.addEventListener('click', async (e) => {
  // "Sign in with a Zenith account" in Add profile
  if (e.target.closest('[data-acc-add]')) { document.querySelectorAll('dialog[open]').forEach((d) => d.close()); accountDialog('in', { add: true }); return; }
  const t = e.target.closest('[data-acc-open],[data-acc-sync],[data-acc-approve],[data-acc-devices],[data-acc-password],[data-acc-recovery],[data-acc-qr],[data-acc-signout]');
  if (!t || t.closest('dialog')) return;
  if (t.dataset.accOpen) accountDialog(t.dataset.accOpen);
  else if ('accSync' in t.dataset) { t.disabled = true; if ((await pull(current())).activeChanged) { reloadSoon(); return; } await push(current()); toast('Synced', 'ok'); render(); }
  else if ('accApprove' in t.dataset) approveDialog();
  else if ('accDevices' in t.dataset) devicesDialog();
  else if ('accPassword' in t.dataset) passwordDialog();
  else if ('accRecovery' in t.dataset) recoveryDialog();
  else if ('accQr' in t.dataset) qrDialog();
  else if ('accSignout' in t.dataset) {
    const acc = current(); if (!acc) return;
    if (!t.dataset.sure) { t.dataset.sure = '1'; t.textContent = 'Press again to sign out (removes this account\'s profiles from this device)'; return; }
    t.disabled = true; await signOut(acc); toast('Signed out. Those profiles are still in the account.'); render();
  }
});

// Keep removed profiles removed on the account's other devices
const removeProfile = profiles.remove;
profiles.remove = (id, prefer) => {
  const acc = accountOf(id), rid = acc && remoteIdIfLinked(acc, id);
  if (acc && rid) { acc.removed = [...new Set([...(acc.removed || []), rid])]; delete acc.ids[rid]; acc.print = null; keep(); }
  removeProfile(id, prefer);
  if (acc && profiles.byId(profiles.active())) push(acc);
};

// Background sync: pull on start (restart into fresh settings if the profile in use changed), push every half minute
const syncAll = async () => {
  let changed = false;
  for (const a of accounts()) { if ((await pull(a).catch(() => ({}))).activeChanged) changed = true; else push(a); }
  // Signed in but still on an empty profile (no servers, no account): move to the account's profile
  const me = profiles.active();
  const theirs = profiles.list().find((p) => p.account && db.accounts[p.account]?.token);
  if (!changed && theirs && !profiles.owner(me) && !hasServers(profiles.data(me))) { reloading = true; removeProfile(me, theirs.id); return false; }
  return changed;
};
if (accounts().length) {
  setTimeout(async () => {
    if (document.body.classList.contains('playing')) return; // checked again on the next start
    if (await syncAll()) reloadSoon();
  }, 1500);
  setInterval(() => { if (!document.body.classList.contains('playing')) accounts().forEach((a) => push(a)); }, 30_000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') accounts().forEach((a) => push(a)); });
}

