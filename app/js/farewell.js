// Zenithfin's last screen: it has been replaced by Solara. Shown on every start until Solara is set up,
// with one button that downloads Solara for this device. Zenithfin keeps working underneath.
import { desktop } from './core.js';
import { account } from './account.js';

const CATALOG = 'https://accounts.zenithapp.dev/v1/hub/catalog';
const PAGE = 'https://github.com/glitchthekillah/zenith-solara-releases/releases/latest';
const ua = navigator.userAgent;
const plat = /Android/i.test(ua) ? 'android' : /Windows/i.test(ua) ? 'windows' : /Mac OS X|Macintosh/i.test(ua) ? 'mac' : 'linux';
const open = (u) => (desktop ? desktop.open(u) : window.open(u, '_blank', 'noopener'));

async function solaraUrl() {
  try {
    const c = await (await fetch(CATALOG, { cache: 'no-store' })).json();
    const p = (c.products || []).find((x) => x.id === 'solara');
    const d = (p?.downloads || []).find((x) => x.platform === plat);
    return d?.url || PAGE;
  } catch { return PAGE; }
}

function show() {
  if (document.getElementById('farewell')) return;
  const signedIn = account.signedIn;
  const box = document.createElement('div');
  box.id = 'farewell';
  box.innerHTML = `
    <div class="fw-card" role="dialog" aria-modal="true" aria-labelledby="fw-t">
      <div class="fw-sun"></div>
      <h2 id="fw-t">Zenithfin is now Solara</h2>
      <p>Solara is the new Zenith app for your servers: Jellyfin, Kavita, Solara servers, and Umbra or Seerr for requests, all mixed together. Zenithfin won't get any more updates.</p>
      <p class="fw-mute">${signedIn ? 'Sign in to Solara with your Zenith account and your servers sign in for you.' : 'In Solara, add your server the same way you did here.'} Zenithfin keeps working until you're ready.</p>
      <div class="fw-row"><button class="fw-go" id="fw-go">Get Solara</button><button class="fw-later" id="fw-later">Later</button></div>
    </div>`;
  const css = document.createElement('style');
  css.textContent = `
    #farewell { position: fixed; inset: 0; z-index: 99999; display: grid; place-items: center; background: rgba(6,8,14,.78); backdrop-filter: blur(14px); animation: fw-in .35s ease-out; }
    @keyframes fw-in { from { opacity: 0 } to { opacity: 1 } }
    #farewell .fw-card { width: min(520px, calc(100vw - 40px)); padding: 34px 32px 28px; border-radius: 26px; background: #121621; border: 1px solid rgba(255,255,255,.1); color: #fff; font-family: inherit; text-align: left; }
    #farewell .fw-sun { width: 64px; height: 64px; border-radius: 50%; margin-bottom: 18px; background: radial-gradient(circle at 50% 45%, #ffe2a6, #ff9a3a 45%, #e2521e 75%, rgba(226,82,30,0) 76%); box-shadow: 0 0 40px rgba(255,140,50,.45); }
    #farewell h2 { margin: 0 0 10px; font-size: 28px; line-height: 1.15; }
    #farewell p { margin: 0 0 10px; font-size: 15px; line-height: 1.5; color: rgba(255,255,255,.86); }
    #farewell .fw-mute { color: rgba(255,255,255,.6); }
    #farewell .fw-row { display: flex; gap: 10px; margin-top: 22px; }
    #farewell button { height: 46px; padding: 0 22px; border-radius: 999px; font: 700 14px inherit; letter-spacing: .06em; text-transform: uppercase; cursor: pointer; border: 1px solid rgba(255,255,255,.16); transition: transform .16s ease-out, filter .16s ease-out; }
    #farewell button:active { transform: scale(.97); }
    #farewell .fw-go { background: linear-gradient(135deg, #ffb347, #ff7a2a); color: #1a0e04; border: 0; }
    #farewell .fw-go:hover { filter: brightness(1.06); }
    #farewell .fw-later { background: transparent; color: #fff; }
    #farewell button:focus-visible { outline: 2px solid #ffb347; outline-offset: 3px; }`;
  document.head.append(css);
  document.body.append(box);
  const go = box.querySelector('#fw-go');
  go.focus();
  go.onclick = async () => { go.textContent = 'Opening'; open(await solaraUrl()); go.textContent = 'Get Solara'; };
  box.querySelector('#fw-later').onclick = () => { box.style.transition = 'opacity .25s ease-in'; box.style.opacity = '0'; setTimeout(() => box.remove(), 260); };
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(show, 600));
else setTimeout(show, 600);
