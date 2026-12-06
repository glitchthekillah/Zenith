// Phone and TV shell: the Android Back button, the phone menu drawer and remote media keys.
import { $, on } from './core.js';
import * as player from './player.js';
import { closeReader } from './read.js';

const tv = () => document.body.classList.contains('tv');
const escape = (target = document.activeElement || document.body) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true }));

// Phone drawer (Jellyfin-style menu)
const drawer = {
  open() { document.body.classList.add('drawer-open'); $('#tabbar')?.querySelector('.navlink.on,.navlink')?.focus({ preventScroll: true }); },
  close() { document.body.classList.remove('drawer-open'); },
  get shown() { return document.body.classList.contains('drawer-open'); },
};
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-drawer]')) { drawer.shown ? drawer.close() : drawer.open(); return; }
  if (drawer.shown && (e.target.closest('#tabbar a, #tabbar button') || e.target.closest('.drawer-scrim'))) drawer.close();
});
on('route', () => drawer.close());
if (!document.querySelector('.drawer-scrim')) document.body.insertAdjacentHTML('beforeend', '<div class="drawer-scrim" aria-hidden="true"></div>');

// Android's Back button (phone and TV remote) arrives here from the app. Close whatever is on top first,
// then go back a page; at the start page the app goes to the background. Returns true when handled.
window.__zenithBack = () => {
  if (drawer.shown) { drawer.close(); return true; }
  const menu = document.querySelector('.zmenu');
  if (menu) { escape(); return true; }
  const dialogs = [...document.querySelectorAll('dialog[open]')];
  if (dialogs.length) { dialogs.at(-1).close(); return true; }
  const keys = document.querySelector('#player .pl-keys');
  if (keys) { keys.remove(); return true; }
  if (player.isOpen()) { escape(document.getElementById('player')); return true; }
  if (!$('#reader')?.hidden) { closeReader(); return true; }
  const search = document.activeElement?.closest?.('#top-search');
  if (search && document.querySelector('#live-search,#recent-searches')) { escape(); return true; }
  const rail = $('#tabbar');
  if (tv() && rail?.contains(document.activeElement)) {
    // Back from the menu returns to the page (and from the home page's menu, leaves the app)
    if (location.hash.replace(/^#\/?/, '').split('/')[0] in { '': 1, home: 1 }) return false;
    escape(); return true;
  }
  if (/^#\/welcome/.test(location.hash)) return false; // nothing behind the first-run screen
  if (history.state && history.state.zi > 0) { history.back(); return true; }
  const home = /^#\/?(home)?$/.test(location.hash);
  if (!home) { location.hash = '#/home'; return true; }
  // On the home page: TV moves to the menu first (like Wholphin), phones leave
  if (tv() && rail && !rail.contains(document.activeElement)) { (rail.querySelector('.navlink.on') || rail.querySelector('.navlink'))?.focus(); return true; }
  return false;
};

// Remote media keys (play/pause, fast-forward, rewind, next) control the player even when its buttons aren't focused
const MEDIA = { MediaPlayPause: ' ', MediaPlay: ' ', MediaPause: ' ', MediaFastForward: 'ArrowRight', MediaRewind: 'ArrowLeft', MediaTrackNext: 'n', MediaStop: 'Escape' };
document.addEventListener('keydown', (e) => {
  const key = MEDIA[e.key];
  if (!key || !player.isOpen()) return;
  e.preventDefault(); e.stopImmediatePropagation();
  if (key === ' ' && ((e.key === 'MediaPlay' && !document.querySelector('#player video')?.paused) || (e.key === 'MediaPause' && document.querySelector('#player video')?.paused))) return;
  document.getElementById('player').dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}, true);
