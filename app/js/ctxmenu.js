// Our own right-click menu: what's in it depends on what you clicked (a title, the player, a link, anywhere else).
import { esc, icon, toast, groups, go } from './core.js';
import * as jf from './jellyfin.js';

let menu = null;
const close = () => { menu?.remove(); menu = null; };
const native = (t) => t.closest('input,textarea,select,[contenteditable=""],[contenteditable="true"]') || String(getSelection() || '').trim();

function items(t) {
  const out = [];
  const pl = t.closest('#player');
  const card = t.closest('.card[data-id]');
  if (pl) {
    const btn = (p) => pl.querySelector(`[data-p="${p}"]`);
    const has = (p) => { const b = btn(p); return b && !b.hidden; };
    const press = (p) => () => btn(p)?.click();
    const paused = pl.classList.contains('paused');
    out.push([paused ? 'Play' : 'Pause', paused ? 'play' : 'pause', press('toggle')]);
    if (has('back10')) out.push(['Back 10 seconds', 'skipb', press('back10')]);
    if (has('fwd30')) out.push(['Forward 30 seconds', 'skipf', press('fwd30')]);
    out.push(null);
    if (has('subs')) out.push(['Subtitles and audio', 'subs', press('subs')]);
    if (has('next')) out.push(['Next episode', 'nextep', press('next')]);
    if (has('episodes')) out.push(['Episodes', 'list', press('episodes')]);
    out.push(null);
    if (has('pip')) out.push(['Picture in picture', 'pip', press('pip')]);
    if (has('mini')) out.push(['Mini player', 'minimize', press('mini')]);
    if (has('fullscreen')) out.push([document.fullscreenElement ? 'Exit full screen' : 'Full screen', 'expand', press('fullscreen')]);
    out.push(null, ['Close player', 'x', press('close')]);
    return out;
  }
  if (card) {
    const id = card.dataset.id, g = card.dataset.g, href = card.getAttribute('href');
    const watched = !!card.querySelector('.check');
    const run = (f, ok) => async () => { try { await groups.run(groups.byId(g) || groups.active(), f); toast(ok, 'ok'); } catch (x) { toast(x.message, 'bad'); } };
    out.push(['Play', 'play', () => fire({ play: id }, g)]);
    out.push(['Play from the start', 'refresh', () => fire({ playStart: id }, g)]);
    if (href) out.push(['Open', 'eye', () => { location.hash = href.replace(/^#/, ''); }]);
    out.push(null);
    out.push([watched ? 'Mark as unwatched' : 'Mark as watched', 'check', run(() => jf.setWatched(id, !watched), watched ? 'Marked as unwatched' : 'Marked as watched')]);
    out.push(['Add to My list', 'heart', run(() => jf.setFavorite(id, true), 'Added to My list')]);
    if (card.querySelector('[data-unresume]')) out.push(['Remove from Continue watching', 'x', () => card.querySelector('[data-unresume]').click()]);
    out.push(null);
  }
  const link = t.closest('a[href^="http"]');
  if (link) out.push(['Copy link', 'link', () => navigator.clipboard?.writeText(link.href).then(() => toast('Link copied', 'ok'))], null);
  out.push(['Back', 'back', () => history.back()], ['Forward', 'next', () => history.forward()], ['Reload', 'refresh', () => location.reload()]);
  out.push(null, ['Home', 'home', () => go('/')], ['Settings', 'settings', () => go('/settings')]);
  return out;
}
// Play buttons already exist as delegated actions; reuse them so playback works exactly the same
function fire(data, g) {
  const host = document.createElement('div'); host.dataset.g = g || ''; host.hidden = true;
  const b = document.createElement('button'); Object.assign(b.dataset, data); host.appendChild(b); document.body.appendChild(host);
  b.click(); setTimeout(() => host.remove());
}

document.addEventListener('contextmenu', (e) => {
  // A page that already opened its own menu (a song, an album) gets that menu alone
  if (e.defaultPrevented || native(e.target)) return;
  e.preventDefault(); close();
  const list = items(e.target).filter((x, i, a) => x || (i && a[i - 1] && i < a.length - 1));
  menu = document.createElement('div'); menu.className = 'ctx'; menu.setAttribute('role', 'menu');
  menu.innerHTML = list.map((x) => (x ? `<button role="menuitem">${icon(x[1]) || ''}<span>${esc(x[0])}</span></button>` : '<hr>')).join('');
  const acts = list.filter(Boolean);
  menu.querySelectorAll('button').forEach((b, i) => { b.onclick = () => { close(); acts[i][2](); }; });
  document.body.appendChild(menu);
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.min(e.clientX, innerWidth - r.width - 8)}px`;
  menu.style.top = `${Math.min(e.clientY, innerHeight - r.height - 8)}px`;
  menu.querySelector('button')?.focus({ preventScroll: true });
});
addEventListener('pointerdown', (e) => { if (menu && !menu.contains(e.target)) close(); }, true);
addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
addEventListener('blur', close); addEventListener('resize', close); addEventListener('wheel', close, { passive: true });
