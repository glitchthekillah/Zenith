// Profiles: several people on one device, each with their own name, picture, servers, watch progress
// (their own server sign-ins) and settings. The active profile's settings are the normal 'zenith' entry;
// the others wait in 'zenith:p:<id>'. Switching swaps them and restarts the app.
import { settings, save, modal, esc, icon, toast, on } from './core.js';
import { avatarKey, getAvatar, putAvatar, deleteAvatar } from './avatar.js';

const REG = 'zenith-profiles', LIVE = 'zenith', DATA = (id) => 'zenith:p:' + id;
const store = (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} };
let reg;
try { reg = JSON.parse(localStorage.getItem(REG) || 'null'); } catch {}
if (!reg?.list?.length) reg = { active: 'p1', ask: true, list: [{ id: 'p1', name: settings.profile?.name || '', updated: Date.now() }] };
const write = () => store(REG, JSON.stringify(reg));
write();

export const profiles = {
  list: () => reg.list,
  active: () => reg.active,
  byId: (id) => reg.list.find((p) => p.id === id),
  get askOnStart() { return reg.ask !== false; },
  set askOnStart(v) { reg.ask = !!v; write(); },
  // The settings a profile would load (the live entry for the active one)
  data(id) { try { return JSON.parse(localStorage.getItem(id === reg.active ? LIVE : DATA(id)) || '{}'); } catch { return {}; } },
  // Replace a profile's stored settings (used by account sync). The active one goes live on the next start.
  setData(id, data) { store(id === reg.active ? LIVE : DATA(id), JSON.stringify(data)); },
  // Give a profile a new id (keeps its settings and picture). Used when an account brings a profile with the same id.
  async rename(oldId, newId) {
    const p = profiles.byId(oldId); if (!p || profiles.byId(newId)) return;
    if (oldId !== reg.active) { store(DATA(newId), localStorage.getItem(DATA(oldId))); store(DATA(oldId), null); }
    try { const blob = await getAvatar(avatarKey(oldId)); if (blob) { await putAvatar(blob, avatarKey(newId)); await deleteAvatar(avatarKey(oldId)); } } catch {}
    p.id = newId; if (reg.active === oldId) reg.active = newId; write();
  },
  upsert(p) { const i = reg.list.findIndex((x) => x.id === p.id); if (i < 0) reg.list.push(p); else reg.list[i] = { ...reg.list[i], ...p }; write(); },
  remove(id, prefer) {
    if (!profiles.byId(id)) return;
    if (reg.list.length < 2) throw new Error('You need at least one profile. Add another before removing this one.');
    deleteAvatar(avatarKey(id)).catch(() => {});
    if (id !== reg.active) { reg.list = reg.list.filter((p) => p.id !== id); write(); store(DATA(id), null); return; }
    // Removing the profile in use: move to another profile, dropping this one's data instead of saving it
    const next = (prefer && prefer !== id && profiles.byId(prefer)) || reg.list.find((p) => p.id !== id);
    store(LIVE, localStorage.getItem(DATA(next.id)) || JSON.stringify({ profile: { name: next.name || '' } }));
    store(DATA(next.id), null);
    reg.list = reg.list.filter((p) => p.id !== id); reg.active = next.id; write();
    sessionStorage.setItem('zenith-picked', '1');
    location.hash = '#/home';
    location.reload();
  },
  switchTo(id) {
    if (!profiles.byId(id)) return;
    sessionStorage.setItem('zenith-picked', '1');
    if (id === reg.active) return;
    save();
    store(DATA(reg.active), localStorage.getItem(LIVE));
    store(LIVE, localStorage.getItem(DATA(id)) || JSON.stringify({ profile: { name: profiles.byId(id).name || '' } }));
    store(DATA(id), null);
    reg.active = id; write();
    location.hash = '#/home';
    location.reload();
  },
  // A new profile joins the Zenith account of the profile in use (pass account: '' to keep it on this device only)
  create(name, { copyServers = false, account = profiles.byId(reg.active)?.account || '' } = {}) {
    const id = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    const data = { profile: { name, avatar: '' } };
    if (copyServers) data.groups = JSON.parse(JSON.stringify(settings.groups));
    store(DATA(id), JSON.stringify(data));
    reg.list.push({ id, name, updated: Date.now(), ...(account ? { account } : {}) }); write();
    return id;
  },
  // Which Zenith account a profile belongs to ('' = only on this device)
  owner: (id) => profiles.byId(id)?.account || '',
  setOwner(id, account) { const p = profiles.byId(id); if (!p) return; if (account) p.account = account; else delete p.account; write(); },
};
// Keep the list's name in step with the name set in Settings
on('servers', () => { const me = profiles.byId(reg.active); const n = settings.profile?.name || settings.servers?.jellyfin?.name || settings.servers?.kavita?.name || ''; if (me && me.name !== n) { me.name = n; me.updated = Date.now(); write(); } });

// The name people see: the profile's own name, else the name it signs in to its server with
export const displayName = (p) => {
  if (p.name) return p.name;
  const d = p.id === reg.active ? settings : profiles.data(p.id);
  const g = (d.groups || []).find((x) => x.servers?.jellyfin?.name || x.servers?.kavita?.name);
  return d.profile?.name || g?.servers?.jellyfin?.name || g?.servers?.kavita?.name || 'Profile';
};
const tileArt = async (p) => {
  try { const blob = await getAvatar(avatarKey(p.id)); if (blob) return `<img src="${URL.createObjectURL(blob)}" alt="">`; } catch {}
  return `<span class="av-letter">${esc(displayName(p).slice(0, 1).toUpperCase())}</span>`;
};

// "Who's watching?": big tiles that work with touch, mouse and a TV remote
export async function openPicker({ required = false } = {}) {
  let managing = false;
  const tiles = async () => (await Promise.all(reg.list.map(async (p) => `<button class="profile-tile${p.id === reg.active ? ' on' : ''}" data-profile="${p.id}"><span class="pic">${await tileArt(p)}${managing ? `<span class="edit">${icon('settings')}</span>` : ''}</span><b>${esc(displayName(p))}</b></button>`))).join('')
    + (managing ? '' : `<button class="profile-tile add" data-profile-add><span class="pic">${icon('plus')}</span><b>Add profile</b></button>`);
  const d = modal(`<div class="profiles"><h1>Who's watching?</h1><div class="profiles-grid"></div>
    <div class="profiles-foot"><button class="btn" data-profile-manage>Manage profiles</button></div></div>`, { wide: true });
  d.classList.add('picker');
  if (required) d.addEventListener('cancel', (e) => e.preventDefault());
  const paint = async () => {
    d.querySelector('.profiles-grid').innerHTML = await tiles();
    d.querySelector('[data-profile-manage]').textContent = managing ? 'Done' : 'Manage profiles';
    (d.querySelector('.profile-tile.on') || d.querySelector('.profile-tile'))?.focus();
  };
  d.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-profile]');
    if (t && !managing) { d.close(); profiles.switchTo(t.dataset.profile); return; }
    if (t && managing) { editProfile(t.dataset.profile, paint); return; }
    if (e.target.closest('[data-profile-add]')) { addProfile(paint); return; }
    if (e.target.closest('[data-profile-manage]')) { managing = !managing; paint(); }
  });
  if (required) d.querySelector('.modal-x')?.remove();
  await paint();
  return d;
}

function addProfile(done) {
  const d = modal(`<h2>New profile</h2><form class="stack" data-new-profile style="display:grid;gap:12px">
    <label class="lab">Name<div class="field">${icon('user')}<input name="name" maxlength="40" required autocomplete="off" autocapitalize="words"></div></label>
    <label class="set-row" style="border:0;padding:0"><div><b>Use the same servers</b><small>Shares this profile's server sign-ins. Leave off so the new profile signs in with its own account and keeps its own watch history.</small></div><span class="switch"><input type="checkbox" name="copy"><span></span></span></label>
    <button class="btn gold big">Create profile</button></form>
    <div class="acc-links"><button class="btn" data-acc-add>${icon('user')} Sign in with a Zenith account</button></div>`);
  d.querySelector('form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = e.target.name.value.trim(); if (!name) return;
    profiles.create(name, { copyServers: e.target.copy.checked });
    d.close(); toast(`Added ${name}`, 'ok'); done?.();
  });
}

function editProfile(id, done) {
  const p = profiles.byId(id); if (!p) return;
  const active = id === reg.active;
  const d = modal(`<h2>Edit profile</h2><form style="display:grid;gap:12px">
    <label class="lab">Name<div class="field">${icon('user')}<input name="name" maxlength="40" value="${esc(displayName(p))}" required autocomplete="off"></div></label>
    <p class="hint" style="margin:0">${active ? 'Change the picture in Settings, Profile.' : 'Switch to this profile to change its picture and servers.'}</p>
    <div class="modal-actions"><button type="button" class="btn danger" data-del>Remove profile</button><button class="btn gold">Save</button></div></form>`);
  d.querySelector('form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = e.target.name.value.trim(); if (!name) return;
    profiles.upsert({ id, name, updated: Date.now() });
    if (active) { settings.profile.name = name; save(); }
    else { const data = profiles.data(id); data.profile = { ...(data.profile || {}), name }; profiles.setData(id, data); }
    d.close(); done?.();
  });
  const del = d.querySelector('[data-del]');
  del.addEventListener('click', () => {
    // Second press confirms: the profile's servers, settings and picture are deleted on this device
    if (!del.dataset.sure) { del.dataset.sure = '1'; del.textContent = 'Press again to remove'; return; }
    const name = displayName(p);
    try { profiles.remove(id); d.close(); toast(`Removed ${name}`); done?.(); } catch (ex) { toast(ex.message, 'bad'); delete del.dataset.sure; del.textContent = 'Remove profile'; }
  });
}

document.addEventListener('click', (e) => { if (e.target.closest('[data-switch-profile]')) { e.preventDefault(); openPicker(); } });
document.addEventListener('change', (e) => { if (e.target.matches?.('[data-profiles-ask]')) profiles.askOnStart = e.target.checked; });

// On start: with more than one profile, ask who's watching (once per app start)
export function startProfiles() {
  if (reg.list.length > 1 && profiles.askOnStart && !sessionStorage.getItem('zenith-picked')) openPicker({ required: true });
}
