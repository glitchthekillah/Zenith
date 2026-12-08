import PORTAL from './portal.js';
import * as hub from './hub.js';
// Zenith accounts API. Plain web standards (Request, Response, crypto.subtle) and SQLite, so it runs on
// Cloudflare Workers + D1 today and on any server with workerd/Node + SQLite later without changes.
//
// The device derives two keys from the password: one proves who you are (sent, then hashed again here),
// the other never leaves the device and unlocks your data key. Everything stored besides the email
// address is encrypted on the device, so this server can't read anyone's servers or sign-ins.

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS' };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...CORS } });
const fail = (status, error) => json({ error }, status);
const now = () => Math.floor(Date.now() / 1000);
const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const random = (n) => b64(crypto.getRandomValues(new Uint8Array(n)));
const sha = async (text) => b64(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
const same = (a, b) => { if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false; let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i); return x === 0; };
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const B64 = /^[A-Za-z0-9+/]+=*$/;
const field = (v, max = 512) => typeof v === 'string' && v.length > 0 && v.length <= max && B64.test(v);
const VAULT_MAX = 900_000;
const PAIR_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

// Simple fixed-window limit (per email and per address) against password guessing
// Workers KV backs up sign-in sessions on days D1 has used its free daily writes (KV: the "SESSIONS" binding)
let KV = null;
const KV_TTL = 60 * 86400;

async function limited(db, key, max, windowSeconds) {
  try { return await limitedD1(db, key, max, windowSeconds); } catch { return false; } // can't count tries without writes: let it through
}
async function limitedD1(db, key, max, windowSeconds) {
  const t = now();
  const row = await db.prepare('SELECT count, since FROM attempts WHERE key = ?').bind(key).first();
  if (!row || t - row.since > windowSeconds) { await db.prepare('INSERT OR REPLACE INTO attempts (key, count, since) VALUES (?, 1, ?)').bind(key, t).run(); return false; }
  if (row.count >= max) return true;
  await db.prepare('UPDATE attempts SET count = count + 1 WHERE key = ?').bind(key).run();
  return false;
}

async function session(req, db) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token || token.length > 100) return null;
  const hash = await sha(token);
  const s = await db.prepare('SELECT id, user_id, seen FROM sessions WHERE token_hash = ?').bind(hash).first();
  if (!s) { const k = KV && await KV.get('s:' + hash, 'json').catch(() => null); return k ? { id: k.id, user_id: k.user_id, seen: k.seen, kv: hash } : null; }
  if (now() - s.seen > 3600) await db.prepare('UPDATE sessions SET seen = ? WHERE id = ?').bind(now(), s.id).run().catch(() => {});
  return s;
}
async function newSession(db, userId, device) {
  const token = random(32), id = crypto.randomUUID(), hash = await sha(token), dev = String(device || 'Device').slice(0, 60);
  try {
    await db.prepare('INSERT INTO sessions (id, user_id, token_hash, device, created, seen) VALUES (?, ?, ?, ?, ?, ?)').bind(id, userId, hash, dev, now(), now()).run();
  } catch (err) {
    if (!KV) throw err;
    // D1 is out of writes for today: keep the session in KV (moved into D1 later)
    await KV.put('s:' + hash, JSON.stringify({ id, user_id: userId, device: dev, created: now(), seen: now() }), { expirationTtl: KV_TTL });
  }
  return { token, sessionId: id };
}
// The owner (set with `wrangler secret put OWNER_EMAIL`) sees crash reports in the portal
// ---- Usernames ----
const NAME = /^[A-Za-z0-9_]{3,20}$/;
const OWNER_NAMES = ['glitch', 'glitchthekillah'];
// Look-alikes of the owner's names are blocked too: case, digits, underscores and i/l/1, o/0 swaps don't make a different name
const skeleton = (n) => n.toLowerCase().replace(/1/g, 'l').replace(/0/g, 'o').replace(/[_\d]/g, '').replace(/i/g, 'l');
const ownerLike = (n) => skeleton(n).includes(skeleton('glitch'));
async function nameProblem(db, name, userId, owner) {
  if (!NAME.test(name)) return 'Use 3 to 20 letters, numbers or underscores.';
  if (!owner && ownerLike(name)) return 'That name is reserved.';
  const t = await db.prepare('SELECT user_id FROM names WHERE key = ?').bind(name.toLowerCase()).first();
  if (t && t.user_id !== userId) return 'That name is taken.';
  return null;
}
// Someone's username(s), or [] (the names table may not exist yet on an older database)
const namesOf = async (db, userId) => { try { return (await db.prepare('SELECT name FROM names WHERE user_id = ? ORDER BY created').bind(userId).all()).results.map((r) => r.name); } catch { return []; } };
// "email or username" -> the account's email ('' if there's no such username)
async function resolve(db, raw) {
  if (raw.includes('@')) return raw;
  if (!NAME.test(raw)) return '';
  try { const r = await db.prepare('SELECT u.email FROM names n JOIN users u ON u.id = n.user_id WHERE n.key = ?').bind(raw.toLowerCase()).first(); return r?.email || ''; } catch { return ''; }
}

const isOwner = (u, env) => !!(u?.email && env.OWNER_EMAIL && u.email.toLowerCase() === env.OWNER_EMAIL.toLowerCase().trim());
// Unknown emails get a stable made-up salt, so nobody can find out who has an account
const fakeSalt = async (secret, email) => (await sha(`${secret}|${email}`)).slice(0, 24);

export default {
  async fetch(req, env, ctx) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    const url = new URL(req.url), path = url.pathname.replace(/\/+$/, ''), db = env.DB;
    KV = env.SESSIONS || null;
    // account.glitchthekillah.com is the account portal: one page that talks to this API like the apps do
    if (url.hostname === 'account.glitchthekillah.com') return new Response(PORTAL, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer', 'content-security-policy': "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src https: data:; connect-src https://accounts.glitchthekillah.com https://catalogued.glitchthekillah.com; frame-ancestors 'none'" } });
    const ip = req.headers.get('cf-connecting-ip') || 'local';
    let body = {};
    if (['POST', 'PUT'].includes(req.method)) {
      const text = await req.text();
      if (text.length > VAULT_MAX + 10_000) return fail(413, 'That is too much data.');
      try { body = text ? JSON.parse(text) : {}; } catch { return fail(400, 'Bad request.'); }
    }
    // Sign-in accepts an email address or a username in the same field
    const ident = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const byName = ident && !ident.includes('@');
    const email = byName && ['/v1/prelogin', '/v1/login', '/v1/recover/prelogin', '/v1/recover'].includes(path) ? await resolve(db, ident) : ident;
    try {
      if (path === '/v1/health') return json({ ok: true });

      // ---- Zenith Hub: the store catalog (public) and "request for my device" ----
      if (path === '/v1/hub/catalog' && req.method === 'GET') return json(await hub.catalog(env, ctx));
      if (path === '/v1/hub/request' && req.method === 'POST') { const r = await hub.request(body, env, ip); return r.error ? fail(429, r.error) : json(r); }

      // ---- Crash and error reports from every Zenith app. Anonymous: no account, no address kept. ----
      if (path === '/v1/report' && req.method === 'POST') {
        const day = new Date().toISOString().slice(0, 10);
        if (await limited(db, 'rep:' + (await sha(ip + day)), 30, 3600)) return fail(429, 'Too many reports from here. Thanks, we have enough for now.');
        const t = (v, n) => (typeof v === 'string' ? v : v == null ? '' : JSON.stringify(v)).slice(0, n);
        const app = t(body.app, 40), message = t(body.message, 1000);
        if (!app || !message) return fail(400, 'Bad report.');
        const stack = t(body.stack, 12000), kind = ['error', 'crash', 'hang', 'feedback'].includes(body.kind) ? body.kind : 'error';
        // Same app + same first line of the error + top of the stack = same problem, so repeats group together
        const top = stack.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 3).join('|').replace(/\d+/g, '#');
        const sig = (await sha(`${app}|${kind}|${message.replace(/\d+/g, '#').slice(0, 200)}|${top}`)).replace(/[^A-Za-z0-9]/g, '').slice(0, 16);
        const sp = body.specs || {};
        await db.prepare('INSERT INTO reports (at, app, version, kind, message, stack, log, os, arch, cpu, cores, ram_mb, gpu, screen, extra, sig) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
          .bind(now(), app, t(body.version, 30), kind, message, stack, t(body.log, 20000), t(sp.os, 120), t(sp.arch, 20), t(sp.cpu, 120), Math.min(+sp.cores || 0, 4096), Math.min(+sp.ramMB || 0, 1e7), t(sp.gpu, 200), t(sp.screen, 60), t(body.extra, 4000), sig).run();
        await db.prepare("INSERT INTO report_groups (sig, app, kind, message, first, last, count, status) VALUES (?,?,?,?,?,?,1,'new') ON CONFLICT(sig) DO UPDATE SET last = excluded.last, count = count + 1, status = CASE WHEN status = 'fixed' THEN 'back' ELSE status END")
          .bind(sig, app, kind, message.slice(0, 300), now(), now()).run();
        return json({ ok: true, id: sig });
      }
      // Lets Android open QR sign-in links (https://accounts.../pair#...) straight in the Zenith app
      if (path === '/.well-known/assetlinks.json') return new Response(JSON.stringify([{ relation: ['delegate_permission/common.handle_all_urls'], target: { namespace: 'android_app', package_name: 'com.glitch.zenith', sha256_cert_fingerprints: ['59:C8:18:9C:A5:5A:7E:93:FC:EB:44:8C:E0:78:A9:60:D9:F7:24:09:6A:FF:16:58:A2:15:98:FE:CA:FE:42:00'] } }]), { headers: { 'content-type': 'application/json' } });
      // A QR link opened in a browser instead of the app (the sign-in details after # never reach this server)
      if (path === '/pair') return new Response(`<!doctype html><meta name="viewport" content="width=device-width"><title>Zenith sign-in</title><body style="font:16px system-ui;background:#0b0b12;color:#eee;padding:28px;max-width:440px;margin:auto"><h2>Open this in Zenith</h2><p>Install or update the Zenith app (0.2.30 or newer), then scan the code again with your camera.</p><p><a id="o" style="color:#f5b041" href="#">Open in Zenith</a></p><script>document.getElementById('o').href='intent://accounts.glitchthekillah.com/pair?'+location.hash.slice(1)+'#Intent;scheme=https;package=com.glitch.zenith;end';</script>`, { headers: { 'content-type': 'text/html; charset=utf-8' } });

      // Step 1 of signing in: the salt for this email (or a convincing fake one)
      if (path === '/v1/prelogin' && req.method === 'POST') {
        if (!EMAIL.test(email) && !(byName && NAME.test(ident))) return fail(400, 'Enter your email address or username.');
        const u = email && await db.prepare('SELECT kdf_salt FROM users WHERE email = ?').bind(email).first();
        return json({ salt: u?.kdf_salt || await fakeSalt(env.SECRET || 'zenith', email || ident) });
      }

      if (path === '/v1/signup' && req.method === 'POST') {
        if (!EMAIL.test(email)) return fail(400, 'Enter a valid email address.');
        if (await limited(db, `signup:${ip}`, 10, 3600)) return fail(429, 'Too many new accounts from here. Try again later.');
        const need = ['salt', 'auth', 'wrapped', 'recoveryAuth', 'recoverySalt', 'recoveryWrapped'];
        if (!need.every((k) => field(body[k]))) return fail(400, 'Bad request.');
        if (await db.prepare('SELECT 1 FROM users WHERE email = ?').bind(email).first()) return fail(409, 'There is already a Zenith account with that email. Sign in instead.');
        const id = crypto.randomUUID(), authSalt = random(16), recSalt = random(16);
        const wanted = typeof body.username === 'string' ? body.username.trim() : '';
        const ownerSignup = !!env.OWNER_EMAIL && email === env.OWNER_EMAIL.toLowerCase().trim();
        if (wanted) { const bad = await nameProblem(db, wanted, null, ownerSignup); if (bad) return fail(409, bad); }
        await db.prepare('INSERT INTO users (id, email, kdf_salt, auth_hash, auth_salt, wrapped_key, recovery_hash, recovery_salt, recovery_wrapped, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .bind(id, email, body.salt, await sha(body.auth + authSalt), authSalt, body.wrapped, await sha(body.recoveryAuth + recSalt), `${body.recoverySalt}|${recSalt}`, body.recoveryWrapped, now()).run();
        if (ownerSignup) await db.prepare('UPDATE names SET user_id = ? WHERE user_id IS NULL').bind(id).run().catch(() => {});
        else if (wanted) await db.prepare('INSERT INTO names (key, name, user_id, created) VALUES (?, ?, ?, ?)').bind(wanted.toLowerCase(), wanted, id, now()).run().catch(() => {});
        return json({ ...(await newSession(db, id, body.device)), wrapped: body.wrapped, email, usernames: await namesOf(db, id) });
      }

      if (path === '/v1/login' && req.method === 'POST') {
        if (!field(body.auth) || (!EMAIL.test(email) && !(byName && NAME.test(ident)))) return fail(400, 'Bad request.');
        if (!email) { await limited(db, `login-ip:${ip}`, 40, 900); return fail(401, 'Wrong username or password.'); }
        if (await limited(db, `login:${email}`, 10, 900) || await limited(db, `login-ip:${ip}`, 40, 900)) return fail(429, 'Too many tries. Wait 15 minutes and try again.');
        const u = await db.prepare('SELECT id, auth_hash, auth_salt, wrapped_key FROM users WHERE email = ?').bind(email).first();
        if (!u || !same(await sha(body.auth + u.auth_salt), u.auth_hash)) return fail(401, byName ? 'Wrong username or password.' : 'Wrong email or password.');
        await db.prepare('DELETE FROM attempts WHERE key = ?').bind(`login:${email}`).run().catch(() => {});
        return json({ ...(await newSession(db, u.id, body.device)), wrapped: u.wrapped_key, email, usernames: await namesOf(db, u.id) });
      }

      // Forgot password: the recovery code proves it's you and unlocks the data key, then a new password is set
      if (path === '/v1/recover/prelogin' && req.method === 'POST') {
        const u = EMAIL.test(email) && await db.prepare('SELECT recovery_salt FROM users WHERE email = ?').bind(email).first();
        return json({ salt: u ? u.recovery_salt.split('|')[0] : await fakeSalt((env.SECRET || 'zenith') + 'r', email || ident) });
      }
      if (path === '/v1/recover' && req.method === 'POST') {
        if (!EMAIL.test(email) || !field(body.recoveryAuth)) return fail(400, 'Bad request.');
        if (await limited(db, `recover:${email}`, 6, 3600)) return fail(429, 'Too many tries. Wait an hour and try again.');
        const u = await db.prepare('SELECT id, recovery_hash, recovery_salt, recovery_wrapped FROM users WHERE email = ?').bind(email).first();
        if (!u || !same(await sha(body.recoveryAuth + u.recovery_salt.split('|')[1]), u.recovery_hash)) return fail(401, "That recovery code doesn't match this account.");
        if (!['salt', 'auth', 'wrapped'].every((k) => field(body[k]))) return json({ recoveryWrapped: u.recovery_wrapped }); // first call: hand back the locked key
        const authSalt = random(16);
        await db.batch([
          db.prepare('UPDATE users SET kdf_salt = ?, auth_hash = ?, auth_salt = ?, wrapped_key = ? WHERE id = ?').bind(body.salt, await sha(body.auth + authSalt), authSalt, body.wrapped, u.id),
          db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(u.id),
        ]);
        return json({ ...(await newSession(db, u.id, body.device)), email });
      }

      // Is a username free? (no account needed, for sign-up forms)
      if (path === '/v1/username' && req.method === 'GET') {
        const n = String(url.searchParams.get('name') || '').trim();
        if (await limited(db, `name:${ip}`, 120, 3600)) return fail(429, 'Too many checks. Try again later.');
        const bad = await nameProblem(db, n, null, false).catch(() => null);
        return json({ available: !bad, error: bad || undefined });
      }

      // TV pairing, step 1 (no account needed): the TV shows a short code
      if (path === '/v1/pair/start' && req.method === 'POST') {
        if (!field(body.publicKey, 300) || !field(body.secretHash, 100)) return fail(400, 'Bad request.');
        if (await limited(db, `pair:${ip}`, 30, 3600)) return fail(429, 'Too many codes. Try again later.');
        await db.prepare('DELETE FROM pairings WHERE created < ?').bind(now() - 600).run();
        const bytes = crypto.getRandomValues(new Uint8Array(6));
        const code = [...bytes].map((b) => PAIR_ALPHABET[b % PAIR_ALPHABET.length]).join('');
        await db.prepare('INSERT INTO pairings (code, tv_public, secret_hash, created) VALUES (?, ?, ?, ?)').bind(code, body.publicKey, body.secretHash, now()).run();
        return json({ code, expires: 600 });
      }
      // Step 3: the TV checks whether a signed-in phone approved it
      const poll = path.match(/^\/v1\/pair\/([A-Z0-9]{6})\/poll$/);
      if (poll && req.method === 'POST') {
        const p = await db.prepare('SELECT * FROM pairings WHERE code = ?').bind(poll[1]).first();
        if (!p || now() - p.created > 600) return fail(410, 'This code expired. Start again for a new one.');
        if (!same(await sha(String(body.secret || '')), p.secret_hash)) return fail(403, 'Not allowed.');
        if (!p.payload) return json({ waiting: true });
        await db.prepare('DELETE FROM pairings WHERE code = ?').bind(p.code).run();
        return json({ token: p.token, payload: p.payload });
      }

      // Everything below needs a signed-in device
      const s = await session(req, db);
      if (!s) return fail(401, 'Sign in to your Zenith account again.');

      // Step 2: a signed-in phone or computer looks up the TV's code and approves it
      const pair = path.match(/^\/v1\/pair\/([A-Z0-9]{6})$/);
      if (pair) {
        const p = await db.prepare('SELECT * FROM pairings WHERE code = ?').bind(pair[1]).first();
        if (!p || now() - p.created > 600 || p.payload) return fail(404, "That code isn't valid any more. Check the TV for the current one.");
        if (req.method === 'GET') return json({ publicKey: p.tv_public });
        if (req.method === 'POST') {
          if (!field(body.payload, 4000)) return fail(400, 'Bad request.');
          const { token } = await newSession(db, s.user_id, body.device || 'TV');
          await db.prepare('UPDATE pairings SET user_id = ?, token = ?, payload = ? WHERE code = ?').bind(s.user_id, token, body.payload, p.code).run();
          return json({ ok: true });
        }
      }

      // For the account portal: who you are and what's synced
      if (path === '/v1/me' && req.method === 'GET') {
        const u = await db.prepare('SELECT email, created FROM users WHERE id = ?').bind(s.user_id).first();
        const v = await db.prepare('SELECT updated, length(data) AS size FROM vaults WHERE user_id = ?').bind(s.user_id).first();
        return json({ email: u?.email, created: u?.created, usernames: await namesOf(db, s.user_id), vault: v ? { updated: v.updated, size: v.size } : null, owner: isOwner(u, env) });
      }
      // Pick or change your username (one per account; the owner's two are fixed)
      if (path === '/v1/username' && req.method === 'POST') {
        const u = await db.prepare('SELECT email FROM users WHERE id = ?').bind(s.user_id).first();
        if (isOwner(u, env)) return fail(400, 'Your usernames are fixed.');
        const n = String(body.username || '').trim();
        if (await limited(db, `rename:${s.user_id}`, 10, 86400)) return fail(429, 'You changed your username a lot today. Try again tomorrow.');
        const bad = await nameProblem(db, n, s.user_id, false); if (bad) return fail(409, bad);
        try {
          await db.batch([
            db.prepare('DELETE FROM names WHERE user_id = ? AND key != ?').bind(s.user_id, n.toLowerCase()),
            db.prepare('INSERT INTO names (key, name, user_id, created) VALUES (?, ?, ?, ?) ON CONFLICT (key) DO UPDATE SET name = excluded.name WHERE names.user_id = excluded.user_id').bind(n.toLowerCase(), n, s.user_id, now()),
          ]);
        } catch { return fail(409, 'That name is taken.'); }
        // Catalogued shows the same name (its profile address follows it)
        if (env.CATALOGUED) await env.CATALOGUED.prepare('UPDATE profiles SET handle = ? WHERE user_id = ?').bind(n, s.user_id).run().catch(() => {});
        return json({ usernames: await namesOf(db, s.user_id) });
      }
      // ---- Reports dashboard: the owner only ----
      if (path === '/v1/hub/requests' && req.method === 'GET') {
        const u = await db.prepare('SELECT email FROM users WHERE id = ?').bind(s.user_id).first();
        if (!isOwner(u, env)) return fail(404, 'Not found.');
        return json({ requests: await hub.requests(env) });
      }
      if (path.startsWith('/v1/reports')) {
        const u = await db.prepare('SELECT email FROM users WHERE id = ?').bind(s.user_id).first();
        if (!isOwner(u, env)) return fail(404, 'Not found.');
        if (path === '/v1/reports' && req.method === 'GET') {
          const app = url.searchParams.get('app') || '', st = url.searchParams.get('status') || '', q = url.searchParams.get('q') || '';
          const where = [], args = [];
          if (app) { where.push('app = ?'); args.push(app); }
          if (st) { where.push('status = ?'); args.push(st); }
          if (q) { where.push('message LIKE ?'); args.push('%' + q + '%'); }
          const groups = await db.prepare(`SELECT * FROM report_groups ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY last DESC LIMIT 300`).bind(...args).all();
          const apps = await db.prepare('SELECT app, SUM(count) AS n, MAX(last) AS last FROM report_groups GROUP BY app ORDER BY last DESC').all();
          const week = await db.prepare('SELECT COUNT(*) AS n FROM reports WHERE at > ?').bind(now() - 7 * 86400).first();
          return json({ groups: groups.results, apps: apps.results, week: week.n });
        }
        const m = path.match(/^\/v1\/reports\/([A-Za-z0-9]{1,20})$/);
        if (m && req.method === 'GET') {
          const g = await db.prepare('SELECT * FROM report_groups WHERE sig = ?').bind(m[1]).first(); if (!g) return fail(404, 'Not found.');
          const r = await db.prepare('SELECT * FROM reports WHERE sig = ? ORDER BY at DESC LIMIT 100').bind(m[1]).all();
          const by = async (c) => (await db.prepare(`SELECT ${c} AS v, COUNT(*) AS n FROM reports WHERE sig = ? GROUP BY ${c} ORDER BY n DESC LIMIT 8`).bind(m[1]).all()).results;
          return json({ group: g, reports: r.results, versions: await by('version'), oses: await by('os'), gpus: await by('gpu') });
        }
        if (m && req.method === 'POST') {
          if (!['new', 'looking', 'fixed', 'ignored'].includes(body.status)) return fail(400, 'Bad status.');
          await db.prepare('UPDATE report_groups SET status = ?, note = ? WHERE sig = ?').bind(body.status, String(body.note || '').slice(0, 2000), m[1]).run();
          return json({ ok: true });
        }
        if (m && req.method === 'DELETE') { await db.prepare('DELETE FROM reports WHERE sig = ?').bind(m[1]).run(); await db.prepare('DELETE FROM report_groups WHERE sig = ?').bind(m[1]).run(); return json({ ok: true }); }
        return fail(404, 'Not found.');
      }
      if (path === '/v1/vault') {
        if (req.method === 'GET') {
          const v = await db.prepare('SELECT data, version, updated FROM vaults WHERE user_id = ?').bind(s.user_id).first();
          return json(v || { data: null, version: 0 });
        }
        if (req.method === 'PUT') {
          if (!field(body.data, VAULT_MAX) || !Number.isInteger(body.version)) return fail(400, 'Bad request.');
          const v = await db.prepare('SELECT version FROM vaults WHERE user_id = ?').bind(s.user_id).first();
          if ((v?.version || 0) !== body.version) return fail(409, 'Changed on another device.');
          await db.prepare('INSERT OR REPLACE INTO vaults (user_id, data, version, updated) VALUES (?, ?, ?, ?)').bind(s.user_id, body.data, body.version + 1, now()).run();
          return json({ version: body.version + 1 });
        }
      }

      if (path === '/v1/sessions' && req.method === 'GET') {
        const { results } = await db.prepare('SELECT id, device, created, seen FROM sessions WHERE user_id = ? ORDER BY seen DESC').bind(s.user_id).all();
        return json({ current: s.id, sessions: results });
      }
      const one = path.match(/^\/v1\/sessions\/([0-9a-f-]{36}|current)$/);
      if (one && req.method === 'DELETE') {
        if (s.kv && (one[1] === 'current' || one[1] === s.id)) await KV.delete('s:' + s.kv); // signing out of a session that lives in KV
        else await db.prepare('DELETE FROM sessions WHERE id = ? AND user_id = ?').bind(one[1] === 'current' ? s.id : one[1], s.user_id).run();
        return json({ ok: true });
      }

      if (path === '/v1/password' && req.method === 'POST') {
        const u = await db.prepare('SELECT auth_hash, auth_salt FROM users WHERE id = ?').bind(s.user_id).first();
        if (!field(body.currentAuth) || !same(await sha(body.currentAuth + u.auth_salt), u.auth_hash)) return fail(401, 'Your current password is wrong.');
        if (!['salt', 'auth', 'wrapped'].every((k) => field(body[k]))) return fail(400, 'Bad request.');
        const authSalt = random(16);
        await db.batch([
          db.prepare('UPDATE users SET kdf_salt = ?, auth_hash = ?, auth_salt = ?, wrapped_key = ? WHERE id = ?').bind(body.salt, await sha(body.auth + authSalt), authSalt, body.wrapped, s.user_id),
          db.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').bind(s.user_id, s.id),
        ]);
        return json({ ok: true });
      }

      // New recovery code (the password proves it's you; the old code stops working)
      if (path === '/v1/recovery' && req.method === 'POST') {
        const u = await db.prepare('SELECT auth_hash, auth_salt FROM users WHERE id = ?').bind(s.user_id).first();
        if (!field(body.currentAuth) || !same(await sha(body.currentAuth + u.auth_salt), u.auth_hash)) return fail(401, 'Your password is wrong.');
        if (!['recoveryAuth', 'recoverySalt', 'recoveryWrapped'].every((k) => field(body[k]))) return fail(400, 'Bad request.');
        const recSalt = random(16);
        await db.prepare('UPDATE users SET recovery_hash = ?, recovery_salt = ?, recovery_wrapped = ? WHERE id = ?')
          .bind(await sha(body.recoveryAuth + recSalt), `${body.recoverySalt}|${recSalt}`, body.recoveryWrapped, s.user_id).run();
        return json({ ok: true });
      }

      if (path === '/v1/account' && req.method === 'DELETE') {
        await db.batch([
          db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(s.user_id),
          db.prepare('DELETE FROM vaults WHERE user_id = ?').bind(s.user_id),
          db.prepare('DELETE FROM users WHERE id = ?').bind(s.user_id),
        ]);
        return json({ ok: true });
      }

      return fail(404, 'Not found.');
    } catch (e) {
      console.error(e);
      return fail(500, 'The Zenith account service had a problem. Try again in a moment.');
    }
  },
};
