// Zenith account: the same profiles, servers and settings on every device. Everything is encrypted here,
// on the device, before upload; the account service only sees your email address and scrambled data.
import { http, settings, save, modal, esc, icon, toast, render, emit, $ } from './core.js';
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

let state = null;
try { state = JSON.parse(localStorage.getItem(STATE) || 'null'); } catch {}
const keep = () => { try { state ? localStorage.setItem(STATE, JSON.stringify(state)) : localStorage.removeItem(STATE); } catch {} };
export const account = { get signedIn() { return !!state?.token; }, get email() { return state?.email || ''; } };

const call = (path, { method = 'GET', body, auth = true } = {}) =>
  http(API + path, { method, body, headers: auth && state?.token ? { Authorization: 'Bearer ' + state.token } : {} });

// Password -> a sign-in proof (sent) and a key that only unlocks the data key (never sent)
async function derive(secret, saltB64, iterations = 310000) {
  const base = await crypto.subtle.importKey('raw', enc.encode(secret.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(saltB64), iterations }, base, 512));
  const key = await crypto.subtle.importKey('raw', bits.slice(32), 'AES-GCM', false, ['encrypt', 'decrypt']);
  return { auth: b64(bits.slice(0, 32)), key };
}
async function seal(key, bytes) { const iv = rand(12); const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes); return b64([...iv, ...new Uint8Array(ct)]); }
async function open(key, b) { const all = unb64(b); return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12) }, key, all.slice(12))); }
const dataKey = () => crypto.subtle.importKey('raw', unb64(state.vaultKey), 'AES-GCM', false, ['encrypt', 'decrypt']);
const recoveryCode = () => { const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; const r = rand(24); return [...r].map((x) => A[x % A.length]).join('').match(/.{4}/g).join('-'); };
const cleanCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').match(/.{1,4}/g)?.join('-') || '';

// ── What syncs: every profile's settings (servers, sign-ins, playback, look) and its picture ──
const fingerprint = (o) => JSON.stringify(o);
async function snapshot() {
  save();
  const list = [];
  for (const p of profiles.list()) {
    const data = profiles.data(p.id);
    let avatar = '';
    try { const blob = await getAvatar(avatarKey(p.id)); if (blob && blob.size < 400_000) avatar = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(blob); }); } catch {}
    list.push({ id: p.id, name: p.name, updated: p.updated || 0, data, avatar });
  }
  return { v: 1, profiles: list, removed: state.removed || [] };
}
async function push() {
  if (!state?.token || pushing) return;
  pushing = true;
  try {
    const snap = await snapshot();
    const print = fingerprint(snap.profiles.map((p) => [p.id, p.name, p.data, p.avatar.length]));
    if (print === state.print) return;
    const data = await seal(await dataKey(), enc.encode(JSON.stringify(snap)));
    try { const r = await call('/vault', { method: 'PUT', body: { data, version: state.version || 0 } }); state.version = r.version; }
    catch (e) { if (e.status === 409) { if (await pull()) reloadSoon(); return; } throw e; }
    state.print = print; state.synced = Date.now();
    state.prints = Object.fromEntries(snap.profiles.map((p) => [p.id, fingerprint(p.data)]));
    keep();
  } catch (e) { if (e.status === 401) signedOutRemotely(); }
  finally { pushing = false; }
}
let pushing = false;

// Bring the account's profiles onto this device. A profile changed here since the last sync wins over the copy
// online (it goes up next); otherwise the online copy replaces this one. Returns true if the profile in use changed.
async function pull() {
  if (!state?.token) return false;
  let r;
  try { r = await call('/vault'); } catch (e) { if (e.status === 401) signedOutRemotely(); return false; }
  if (!r.data) { state.version = r.version || 0; keep(); return false; }
  const snap = JSON.parse(dec.decode(await open(await dataKey(), r.data)));
  const removed = new Set([...(state.removed || []), ...(snap.removed || [])]);
  state.removed = [...removed];
  const synced = state.prints || {};
  const firstSync = !Object.keys(synced).length;
  let activeChanged = false;
  for (const p of snap.profiles || []) {
    if (removed.has(p.id)) { if (profiles.byId(p.id) && p.id !== profiles.active()) profiles.remove(p.id); continue; }
    // First sign-in on a device that was already set up: its own profile keeps its servers under a new id
    // instead of being replaced by the account's profile of the same id (every install starts with "p1").
    const clash = profiles.byId(p.id);
    if (firstSync && clash && fingerprint(profiles.data(p.id)) !== fingerprint(p.data) && hasServers(profiles.data(p.id))) await profiles.rename(p.id, 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5));
    const local = profiles.byId(p.id);
    const localPrint = local ? fingerprint(profiles.data(p.id)) : null;
    const changedHere = local && synced[p.id] && localPrint !== synced[p.id];
    if (!local || (!changedHere && localPrint !== fingerprint(p.data))) {
      profiles.upsert({ id: p.id, name: p.name, updated: p.updated });
      profiles.setData(p.id, p.data);
      if (p.id === profiles.active()) activeChanged = true;
      if (p.avatar) { try { await putAvatar(await (await fetch(p.avatar)).blob(), avatarKey(p.id)); } catch {} }
    }
    synced[p.id] = fingerprint(profiles.data(p.id));
  }
  state.prints = synced; state.version = r.version; state.print = null; keep();
  return activeChanged;
}
const hasServers = (data) => (data.groups || []).some((g) => Object.values(g.servers || {}).some((s) => s?.url));
// After a pull changed the profile in use, the copy in memory is stale: restart into the new one
// (nothing is pushed in between, so the stale copy can't overwrite it).
let reloading = false;
function reloadSoon() { if (reloading) return; reloading = true; setTimeout(() => location.reload(), 300); }
function signedOutRemotely() { state = null; keep(); toast('Your Zenith account was signed out on this device.'); emit('servers'); }

// ── Sign up, sign in, recover ──
async function signUp(email, password) {
  if (password.length < 8) throw new Error('Use at least 8 characters for the password.');
  const salt = b64(rand(16)), k = await derive(password, salt), vault = rand(32);
  const code = recoveryCode(), recSalt = b64(rand(16)), rk = await derive(code.replace(/-/g, ''), recSalt, 120000);
  const r = await call('/signup', { method: 'POST', auth: false, body: { email, salt, auth: k.auth, wrapped: await seal(k.key, vault), recoveryAuth: rk.auth, recoverySalt: recSalt, recoveryWrapped: await seal(rk.key, vault), device: device() } });
  state = { email: email.trim().toLowerCase(), token: r.token, sessionId: r.sessionId, vaultKey: b64(vault), version: 0, prints: {}, removed: [] };
  keep(); await push();
  return code;
}
async function signIn(email, password) {
  const { salt } = await call('/prelogin', { method: 'POST', auth: false, body: { email } });
  const k = await derive(password, salt);
  const r = await call('/login', { method: 'POST', auth: false, body: { email, auth: k.auth, device: device() } });
  let vault;
  try { vault = await open(k.key, r.wrapped); } catch { throw new Error("Signed in, but this account's data couldn't be unlocked."); }
  state = { email: email.trim().toLowerCase(), token: r.token, sessionId: r.sessionId, vaultKey: b64(vault), version: 0, prints: {}, removed: [] };
  keep();
  if (!(await pull())) await push();
}
async function recover(email, code, password) {
  if (password.length < 8) throw new Error('Use at least 8 characters for the new password.');
  const { salt: rsalt } = await call('/recover/prelogin', { method: 'POST', auth: false, body: { email } });
  const rk = await derive(cleanCode(code).replace(/-/g, ''), rsalt, 120000);
  const first = await call('/recover', { method: 'POST', auth: false, body: { email, recoveryAuth: rk.auth } });
  const vault = await open(rk.key, first.recoveryWrapped);
  const salt = b64(rand(16)), k = await derive(password, salt);
  const r = await call('/recover', { method: 'POST', auth: false, body: { email, recoveryAuth: rk.auth, salt, auth: k.auth, wrapped: await seal(k.key, vault), device: device() } });
  state = { email: email.trim().toLowerCase(), token: r.token, sessionId: r.sessionId, vaultKey: b64(vault), version: 0, prints: {}, removed: [] };
  keep(); if (!(await pull())) await push();
}
async function changePassword(current, next) {
  if (next.length < 8) throw new Error('Use at least 8 characters for the new password.');
  const { salt: old } = await call('/prelogin', { method: 'POST', auth: false, body: { email: state.email } });
  const ck = await derive(current, old);
  const salt = b64(rand(16)), k = await derive(next, salt);
  await call('/password', { method: 'POST', body: { currentAuth: ck.auth, salt, auth: k.auth, wrapped: await seal(k.key, unb64(state.vaultKey)) } });
}
async function signOut() { try { await call('/sessions/current', { method: 'DELETE' }); } catch {} state = null; keep(); }

// ── TV sign-in with a code: the TV makes a key pair, the phone sends the data key encrypted to it ──
async function tvCode(onCode) {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveKey']);
  const pub = b64(await crypto.subtle.exportKey('raw', pair.publicKey));
  const secret = b64(rand(24));
  const { code } = await call('/pair/start', { method: 'POST', auth: false, body: { publicKey: pub, secretHash: await sha(secret) } });
  onCode(code);
  const started = Date.now();
  while (Date.now() - started < 600_000) {
    await new Promise((r) => setTimeout(r, 3000));
    if (!document.querySelector('dialog[data-tv-pair]')) return false;
    const r = await call(`/pair/${code}/poll`, { method: 'POST', auth: false, body: { secret } });
    if (r.waiting) continue;
    const box = JSON.parse(atob(r.payload));
    const phonePub = await crypto.subtle.importKey('raw', unb64(box.pub), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const shared = await crypto.subtle.deriveKey({ name: 'ECDH', public: phonePub }, pair.privateKey, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    const inner = JSON.parse(dec.decode(await open(shared, box.data)));
    state = { email: inner.email, token: r.token, vaultKey: inner.vaultKey, version: 0, prints: {}, removed: [] };
    keep(); await pull();
    return true;
  }
  throw new Error('The code expired. Start again for a new one.');
}
async function approveTv(code) {
  code = String(code).toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length !== 6) throw new Error('Enter the 6-character code shown on the TV.');
  const { publicKey } = await call(`/pair/${code}`);
  const tvPub = await crypto.subtle.importKey('raw', unb64(publicKey), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const mine = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveKey']);
  const shared = await crypto.subtle.deriveKey({ name: 'ECDH', public: tvPub }, mine.privateKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  await push();
  const data = await seal(shared, enc.encode(JSON.stringify({ email: state.email, vaultKey: state.vaultKey })));
  const payload = btoa(JSON.stringify({ pub: b64(await crypto.subtle.exportKey('raw', mine.publicKey)), data }));
  await call(`/pair/${code}`, { method: 'POST', body: { payload, device: 'TV' } });
}

// ── Screens ──
const busy = async (form, label, fn) => {
  const btn = form.querySelector('button.gold'), err = form.querySelector('.err'), was = btn?.textContent;
  if (err) err.textContent = ''; if (btn) { btn.disabled = true; btn.textContent = label; }
  try { await fn(); } catch (e) { if (err) err.textContent = e.message || String(e); } finally { if (btn?.isConnected) { btn.disabled = false; btn.textContent = was; } }
};
const finish = (message) => { toast(message, 'ok'); setTimeout(() => location.reload(), 600); };

export function accountDialog(mode = 'in') {
  const tv = document.body.classList.contains('tv');
  const email = `<label class="lab">Email<div class="field">${icon('user')}<input name="email" type="email" autocomplete="email" autocapitalize="none" spellcheck="false" required></div></label>`;
  const pass = (name = 'password', label = 'Password', auto = 'current-password') => `<label class="lab">${label}<div class="field">${icon('lock')}<input name="${name}" type="password" autocomplete="${auto}" required minlength="${name === 'password' && mode === 'in' ? 1 : 8}"></div></label>`;
  const forms = {
    in: `<h2>Sign in to Zenith</h2><p class="hint">Your profiles and servers come with you to every device.</p><form data-acc="in" style="display:grid;gap:12px">${email}${pass()}<p class="err"></p><button class="btn gold big">Sign in</button></form>
      <div class="acc-links">${tv ? '<button class="btn" data-acc-open="tv">Sign in with your phone instead</button>' : ''}<button class="btn" data-acc-open="up">Create an account</button><button class="btn" data-acc-open="recover">Forgot password</button></div>`,
    up: `<h2>Create a Zenith account</h2><p class="hint">Free. Your server sign-ins are encrypted on this device with your password before they're saved, so not even Zenith can read them.</p><form data-acc="up" style="display:grid;gap:12px">${email}${pass('password', 'Password (8 or more characters)', 'new-password')}<p class="err"></p><button class="btn gold big">Create account</button></form><div class="acc-links"><button class="btn" data-acc-open="in">I already have an account</button></div>`,
    recover: `<h2>Reset your password</h2><p class="hint">Use the recovery code you saved when you made the account.</p><form data-acc="recover" style="display:grid;gap:12px">${email}<label class="lab">Recovery code<div class="field">${icon('lock')}<input name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" required></div></label>${pass('password', 'New password', 'new-password')}<p class="err"></p><button class="btn gold big">Reset password</button></form>`,
  };
  if (mode === 'tv') return tvDialog();
  const d = modal(forms[mode]);
  d.addEventListener('click', (e) => { const b = e.target.closest('[data-acc-open]'); if (b) { d.close(); accountDialog(b.dataset.accOpen); } });
  d.querySelector('form').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target, em = f.email.value.trim();
    if (mode === 'in') busy(f, 'Signing in...', async () => { await signIn(em, f.password.value); d.close(); finish('Signed in. Your profiles are here.'); });
    if (mode === 'recover') busy(f, 'Resetting...', async () => { await recover(em, f.code.value, f.password.value); d.close(); finish('Password changed and signed in.'); });
    if (mode === 'up') busy(f, 'Creating...', async () => { const code = await signUp(em, f.password.value); d.close(); showRecovery(code); });
  });
  return d;
}
function showRecovery(code) {
  const d = modal(`<h2>Save your recovery code</h2><p>If you forget your password, this code is the only way back into your account. Write it down or keep it in a password manager. It won't be shown again.</p>
    <p class="recovery-code">${esc(code)}</p><div class="modal-actions"><button class="btn" data-copy>Copy</button><button class="btn gold" data-close>I saved it</button></div>`, { onClose: () => { emit('servers'); render(); } });
  d.querySelector('[data-copy]').onclick = () => navigator.clipboard?.writeText(code).then(() => toast('Copied', 'ok'));
}
function tvDialog() {
  const d = modal(`<h2>Sign in with your phone</h2><p>On a phone or computer signed in to Zenith, open <b>Settings, Profile, Sign in a TV</b> and enter this code:</p><p class="pair-code">······</p><p class="err"></p>`);
  d.dataset.tvPair = '1';
  tvCode((code) => { d.querySelector('.pair-code').textContent = code; })
    .then((ok) => { if (ok) { d.close(); finish('Signed in. Your profiles are here.'); } })
    .catch((e) => { const err = d.querySelector('.err'); if (err) err.textContent = e.message; });
}
function approveDialog() {
  const d = modal(`<h2>Sign in a TV</h2><p class="hint">On the TV, choose <b>Sign in with your phone</b>, then type the code it shows.</p><form style="display:grid;gap:12px"><label class="lab">Code from the TV<div class="field">${icon('tv')}<input name="code" maxlength="7" autocomplete="off" autocapitalize="characters" spellcheck="false" required></div></label><p class="err"></p><button class="btn gold big">Sign in the TV</button></form>`);
  d.querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); busy(e.target, 'Sending...', async () => { await approveTv(e.target.code.value); d.close(); toast('The TV is signing in now.', 'ok'); }); });
}
async function devicesDialog() {
  const d = modal('<h2>Signed-in devices</h2><div class="stack" data-dev>Loading...</div>');
  const paint = async () => {
    try {
      const r = await call('/sessions');
      d.querySelector('[data-dev]').innerHTML = r.sessions.map((s) => `<div class="set-row"><div><b>${esc(s.device)}${s.id === r.current ? ' (this device)' : ''}</b><small>Last used ${new Date(s.seen * 1000).toLocaleDateString()}</small></div>${s.id === r.current ? '' : `<button class="btn small danger" data-revoke="${s.id}">Sign out</button>`}</div>`).join('');
    } catch (e) { d.querySelector('[data-dev]').textContent = e.message; }
  };
  d.addEventListener('click', async (e) => { const b = e.target.closest('[data-revoke]'); if (b) { b.disabled = true; try { await call('/sessions/' + b.dataset.revoke, { method: 'DELETE' }); } catch (ex) { toast(ex.message, 'bad'); } paint(); } });
  paint();
}
function passwordDialog() {
  const d = modal(`<h2>Change password</h2><form style="display:grid;gap:12px"><label class="lab">Current password<div class="field">${icon('lock')}<input name="cur" type="password" autocomplete="current-password" required></div></label><label class="lab">New password<div class="field">${icon('lock')}<input name="next" type="password" autocomplete="new-password" minlength="8" required></div></label><p class="err"></p><button class="btn gold big">Change password</button></form>`);
  d.querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); busy(e.target, 'Changing...', async () => { await changePassword(e.target.cur.value, e.target.next.value); d.close(); toast('Password changed. Other devices were signed out.', 'ok'); }); });
}

// The Account card in Settings, Profile
export function accountPanel() {
  const tv = document.body.classList.contains('tv');
  if (!account.signedIn) return `<div class="set-group"><h3>Zenith account</h3><div class="set-card"><div class="set-row"><div><b>Use Zenith on all your devices</b><small>Sign in once and your profiles, pictures, servers and settings show up on your phone, TV and computer. Server sign-ins are encrypted on your device first.</small></div></div>
    <div class="set-row" style="gap:8px;flex-wrap:wrap"><button class="btn gold" data-acc-open="in">Sign in</button><button class="btn" data-acc-open="up">Create account</button>${tv ? '<button class="btn" data-acc-open="tv">Sign in with your phone</button>' : ''}</div></div></div>`;
  return `<div class="set-group"><h3>Zenith account</h3><div class="set-card"><div class="set-row"><div><b>${esc(state.email)}</b><small>${state.synced ? `Synced ${new Date(state.synced).toLocaleString()}` : 'Syncing...'}</small></div><button class="btn small" data-acc-sync>${icon('refresh')} Sync now</button></div>
    <div class="set-row" style="gap:8px;flex-wrap:wrap"><button class="btn" data-acc-approve>${icon('tv')} Sign in a TV</button><button class="btn" data-acc-devices>Devices</button><button class="btn" data-acc-password>Change password</button><button class="btn danger" data-acc-signout>Sign out</button></div></div></div>`;
}
document.addEventListener('click', async (e) => {
  const t = e.target.closest('[data-acc-open],[data-acc-sync],[data-acc-approve],[data-acc-devices],[data-acc-password],[data-acc-signout]');
  if (!t || t.closest('dialog')) return;
  if (t.dataset.accOpen) accountDialog(t.dataset.accOpen);
  else if ('accSync' in t.dataset) { t.disabled = true; if (await pull()) { reloadSoon(); return; } await push(); toast('Synced', 'ok'); render(); }
  else if ('accApprove' in t.dataset) approveDialog();
  else if ('accDevices' in t.dataset) devicesDialog();
  else if ('accPassword' in t.dataset) passwordDialog();
  else if ('accSignout' in t.dataset) { await signOut(); toast('Signed out of your Zenith account. Your profiles stay on this device.'); render(); }
});

// Keep removed profiles removed everywhere
const removeProfile = profiles.remove;
profiles.remove = (id) => { removeProfile(id); if (state) { state.removed = [...new Set([...(state.removed || []), id])]; keep(); } };

// Background sync: pull on start (restart into fresh settings if they changed), push changes every half minute
if (state?.token) {
  setTimeout(async () => {
    if (document.body.classList.contains('playing')) return; // checked again on the next start
    if (await pull().catch(() => false)) reloadSoon(); else push();
  }, 1500);
  setInterval(() => { if (!document.body.classList.contains('playing')) push(); }, 30_000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') push(); });
}
