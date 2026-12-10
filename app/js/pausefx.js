// Paused button: one design per style. Zenith is the liquid pool; the others are ring + disc designs.
// set(btn, visible) animates in and out instead of toggling `hidden`.
import { settings, save } from './core.js';
const NS = 'http://www.w3.org/2000/svg';
const sm = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const eo = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
const eio = (x) => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2);
const R = (a, b) => a + Math.random() * (b - a);
const PAUSE = [[6, 5, 10, 5, 10, 19, 6, 19], [14, 5, 18, 5, 18, 19, 14, 19]];
const PLAY = [[8, 5, 13.5, 8.14, 13.5, 15.86, 8, 19], [13.5, 8.14, 19, 12, 19, 12, 13.5, 15.86]];
const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const styleNow = () => document.documentElement.dataset.style || 'zenith';
const mk = (par, tag, a = {}) => { const e = document.createElementNS(NS, tag); for (const k in a) e.setAttribute(k, a[k]); par.appendChild(e); return e; };
const setC = (e, x, y, r) => { e.setAttribute('cx', x.toFixed(2)); e.setAttribute('cy', y.toFixed(2)); e.setAttribute('r', Math.max(0, r).toFixed(2)); };
const pts = (sc, off, k, m) => PAUSE[k].map((v, i) => v + (PLAY[k][i] - v) * m).map((v) => v * sc + off).map((v, i) => (i % 2 ? ',' : ' ') + v.toFixed(2)).join('').trim();
let uid = 0;
// Settings > Look > Play button animations. Zenithfin picks on or off by itself until it's changed there
export const weakMachine = () => (navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 4;
const lite = () => settings.app.playFx === false;
const markSlow = () => { if (settings.app.playFxChosen) return; settings.app.playFx = false; save(); };
// Frame watch: after the first second of animation, an average under ~40 fps switches this machine to the plain button
const watcher = () => { let n = 0, t0 = 0; return (now) => { if (!t0) t0 = now; n++; const s = (now - t0) / 1000; if (s >= 1 && n / s < 40 && !settings.app.playFxChosen) { markSlow(); return true; } return false; }; };

// ---------- Plain: a still play button, no effects (weak machines) ----------
function plain(btn) {
  btn.innerHTML = '<span class="pfx-p"><svg viewBox="0 0 24 24" aria-hidden="true"><polygon points="8,5 19,12 8,19"/></svg></span><span>Paused</span>';
  btn.style.visibility = 'hidden';
  return { show() { btn.style.visibility = ''; }, hide() { btn.style.visibility = 'hidden'; }, stop() {} };
}

// ---------- Zenith: liquid pool ----------
function liquid(btn) {
  const id = 'pz' + uid++;
  const css = getComputedStyle(document.documentElement);
  const c1 = css.getPropertyValue('--btn1').trim() || '#ffb547', c2 = css.getPropertyValue('--btn2').trim() || '#ff6fa5';
  btn.innerHTML = `<svg class="pfx" viewBox="-150 -150 300 300" aria-hidden="true"><defs>
   <filter id="${id}g" filterUnits="userSpaceOnUse" x="-1000" y="-700" width="2000" height="1400"><feGaussianBlur in="SourceGraphic" stdDeviation="6"/><feColorMatrix values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 24 -11"/></filter>
   <filter id="${id}w" filterUnits="userSpaceOnUse" x="-1000" y="-700" width="2000" height="1400"><feGaussianBlur in="SourceGraphic" stdDeviation="2.6"/><feColorMatrix values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 20 -9"/></filter>
   <linearGradient id="${id}l" gradientUnits="userSpaceOnUse" x1="-60" y1="-60" x2="60" y2="60"><stop offset="0" stop-color="${c1}"/><stop offset=".55" stop-color="${c2}"/><stop offset="1" stop-color="#a88bff"/></linearGradient></defs>
   <g class="b" filter="url(#${id}g)" fill="url(#${id}l)" opacity="0"><circle class="c"/></g>
   <g class="iw" filter="url(#${id}w)"><g class="ic" fill="#fff"><polygon/><polygon/></g></g></svg><span>Paused</span>`;
  const svg = btn.firstElementChild, body = svg.querySelector('.b'), core = svg.querySelector('.c'), ic = svg.querySelector('.ic'), iw = svg.querySelector('.iw'), [pa, pb] = ic.querySelectorAll('polygon');
  const mc = (par) => mk(par, 'circle', { r: 0 });
  const orb = [10, 8, 7, 6].map((r) => ({ e: mc(body), r }));
  const inc = [...Array(16)].map(() => ({ e: mc(body), a: R(0, 6.283), R: R(320, 620), s: R(4, 9), d: R(0, 0.55), spin: (Math.random() < 0.5 ? -1 : 1) * R(1.6, 3) }));
  const ici = [...Array(7)].map((_, i) => ({ e: mc(ic), a: (i / 7) * 6.283 + 0.4, R: R(46, 58), s: R(2, 3.6), d: R(0, 0.4) }));
  const bud = [...Array(20)].map(() => ({ e: mc(body) }));
  const SC = 1.45, OFF = -12 * SC;
  const slow = watcher(); let gaveUp = false;
  let mode = 'gone', p = 0, q = 0, qT = 0, m = 0, mT = 0, brk = 0, hover = 0, hoverT = 0, last = performance.now(), t0 = last, raf = 0, timers = [];
  btn.onmouseenter = () => (hoverT = 1); btn.onmouseleave = () => (hoverT = 0);
  const rate = (a, b, sp, dt) => a + Math.sign(b - a) * Math.min(Math.abs(b - a), dt * sp);
  const later = (ms, f) => timers.push(setTimeout(f, ms));
  function frame(n) {
    const dt = Math.min(0.05, (n - last) / 1000); last = n; const t = (n - t0) / 1000;
    hover += ((mode === 'pooled' ? hoverT : 0) - hover) * Math.min(1, dt * 3); m = rate(m, mT, 4, dt);
    let P;
    if (mode === 'break') {
      brk += dt; core.setAttribute('r', (36 * (1 - sm(brk / 0.9))).toFixed(2));
      bud.forEach((b) => { const age = brk - b.delay; if (age < 0) { b.e.setAttribute('r', 0); return; } const dr = Math.exp(-dt * 2.4); b.vx *= dr; b.vy *= dr; b.x += b.vx * dt; b.y += b.vy * dt; setC(b.e, b.x, b.y, b.r0 * sm(age / 0.25) * Math.pow(Math.max(0, 1 - age / b.life), 0.9)); });
      P = 1 - sm((brk - 0.2) / 1.6); inc.forEach((d) => d.e.setAttribute('r', 0));
      body.setAttribute('opacity', (0.96 * Math.min(1, (1 - sm((brk - 1.2) / 1.2)) * 1.2)).toFixed(3));
      if (brk > 2.6) { mode = 'gone'; p = 0; }
    } else if (mode === 'gone') { P = 0; body.setAttribute('opacity', 0); core.setAttribute('r', 0); bud.forEach((b) => b.e.setAttribute('r', 0)); }
    else {
      if (mode === 'pool') { p = rate(p, 1, 0.55, dt); if (p >= 1) mode = 'pooled'; }
      P = sm(p); core.setAttribute('r', (36 * P + 1.6 * Math.sin(t * 1.4) * P + hover * 3 * P).toFixed(2));
      inc.forEach((d) => { const l = sm((p - d.d) / 0.45), r = d.R * (1 - eo(l)), a = d.a + (1 - l) * d.spin + t * 0.05; setC(d.e, Math.cos(a) * r * 1.5, Math.sin(a) * r, d.s * Math.min(1, l * 3) * (l >= 1 ? 0 : 1)); });
      bud.forEach((b) => b.e.setAttribute('r', 0)); body.setAttribute('opacity', (0.96 * Math.min(1, P * 1.4)).toFixed(3));
    }
    orb.forEach((o, i) => { const a = t * (0.28 + i * 0.11) * (i % 2 ? -1 : 1) + i * 1.6, r = 42 + 7 * Math.sin(t * 0.7 + i * 2) + hover * 6 + (1 - P) * 30; setC(o.e, Math.cos(a) * r, Math.sin(a) * r, o.r * P); });
    q = rate(q, qT, qT > q ? 0.9 : 2.2, dt); const Q = sm(q), mm = sm(m);
    pa.setAttribute('points', pts(SC, OFF, 0, mm)); pb.setAttribute('points', pts(SC, OFF, 1, mm));
    if (qT === 0) { ic.setAttribute('transform', `translate(0 ${(6 * (1 - Q)).toFixed(2)}) scale(${(0.35 + 0.65 * Q).toFixed(3)})`); iw.setAttribute('opacity', Q.toFixed(3)); ici.forEach((d) => d.e.setAttribute('r', 0)); }
    else { ic.setAttribute('transform', `scale(${(0.2 + 0.8 * eo(Q)).toFixed(3)})`); iw.setAttribute('opacity', Math.min(1, Q * 1.6).toFixed(3)); ici.forEach((d) => { const l = sm((q - d.d) / 0.6), r = d.R * (1 - eo(l)), a = d.a + (1 - l) * 1.2; setC(d.e, Math.cos(a) * r, Math.sin(a) * r, d.s * (l >= 1 ? 0 : Math.min(1, l * 4))); }); }
    if (!gaveUp && mode === 'pool' && slow(n)) { gaveUp = true; btn._pfx = null; set(btn, true); return; }
    raf = mode === 'gone' && q <= 0 ? 0 : requestAnimationFrame(frame);
  }
  const run = () => { if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); } };
  return {
    show() { timers.forEach(clearTimeout); timers = []; if (reduce()) { p = q = m = 1; qT = mT = 1; mode = 'pooled'; run(); return; } p = 0; mode = 'pool'; m = 0; mT = 0; q = 0; qT = 0; run(); later(1100, () => (qT = 1)); later(1800, () => (mT = 1)); },
    hide() {
      timers.forEach(clearTimeout); timers = []; if (mode === 'gone') return;
      if (reduce()) { mode = 'gone'; qT = q = 0; run(); return; }
      mT = 0; later(300, () => (qT = 0));
      later(650, () => { mode = 'break'; brk = 0; bud.forEach((b, i) => { const a = (i / bud.length) * 6.283 + Math.random() * 0.3, sp = R(35, 105); b.x = Math.cos(a) * 14; b.y = Math.sin(a) * 14; b.vx = Math.cos(a) * sp; b.vy = Math.sin(a) * sp; b.r0 = R(4, 11); b.life = R(1.3, 2.4); b.delay = Math.random() * 0.35; }); });
      run();
    },
    stop() { timers.forEach(clearTimeout); cancelAnimationFrame(raf); raf = 0; },
  };
}

// ---------- Marathon, Phantom, Codec, Atelier: ring + disc ----------
const RING = {
  marathon: '<path d="M2 18V2h16M70 2h16v16M86 70v16H70M18 86H2V70"/>',
  phantom: (() => '<polygon points="' + [...Array(24)].map((_, i) => { const a = (i * 15 * Math.PI) / 180, r = i % 2 ? 37 : 46; return (44 + Math.sin(a) * r).toFixed(1) + ',' + (44 - Math.cos(a) * r).toFixed(1); }).join(' ') + '"/>')(),
  codec: '<circle cx="44" cy="44" r="42"/>',
  atelier: '<circle cx="44" cy="44" r="42"/>' + [...Array(12)].map((_, i) => { const a = (i * 30 * Math.PI) / 180; return `<line x1="${44 + Math.sin(a) * 42}" y1="${44 - Math.cos(a) * 42}" x2="${44 + Math.sin(a) * 46}" y2="${44 - Math.cos(a) * 46}"/>`; }).join(''),
};
const EXTRA = { marathon: '<i class="tag">// PAUSED</i>', codec: '<i class="tag">&gt; PAUSED_</i>', atelier: '<i class="cap">Play</i>' };
const SPIN = { marathon: 0, phantom: 14, codec: 30, atelier: 4 }, BURST = { phantom: 1, codec: 1 };
function ringed(btn, st) {
  btn.innerHTML = `<span class="pfx-b"><span class="rw"><svg class="r" viewBox="0 0 88 88" aria-hidden="true">${RING[st]}</svg></span><span class="d"><svg viewBox="0 0 24 24" aria-hidden="true"><polygon/><polygon/></svg></span></span>${EXTRA[st] || ''}<span>Paused</span>`;
  const b = btn.querySelector('.pfx-b'), d = btn.querySelector('.d'), ring = btn.querySelector('.r'), [pa, pb] = d.querySelectorAll('polygon');
  const draw = (k) => { pa.setAttribute('points', pts(1, 0, 0, k)); pb.setAttribute('points', pts(1, 0, 1, k)); };
  const base = SPIN[st]; let rot = 0, spd = base, last = performance.now(), raf = 0, hover = false, live = true, mr = 0, timers = [];
  btn.onmouseenter = () => (hover = true); btn.onmouseleave = () => (hover = false);
  const frame = (n) => { const dt = Math.min(0.05, (n - last) / 1000); last = n; const tgt = hover && live && base ? base * 3 : base; spd += (tgt - spd) * Math.min(1, dt * 3); rot = (rot + spd * dt) % 360; ring.style.transform = `rotate(${rot}deg)`; raf = live || spd !== base ? requestAnimationFrame(frame) : 0; };
  const morph = (a, z, done) => { cancelAnimationFrame(mr); if (reduce()) { draw(z); done && done(); return; } const t0 = performance.now(); const s = (n) => { const x = Math.min(1, (n - t0) / 260); draw(a + (z - a) * eio(x)); if (x < 1) mr = requestAnimationFrame(s); else done && done(); }; mr = requestAnimationFrame(s); };
  draw(0); b.classList.add('hide'); btn.classList.add('out'); btn.style.visibility = 'hidden';
  return {
    show() { timers.forEach(clearTimeout); timers = []; live = true; btn.style.visibility = ''; if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); } draw(0); if (BURST[st]) spd = -720; b.classList.remove('hide'); btn.classList.remove('out'); timers.push(setTimeout(() => morph(0, 1), 200)); },
    hide() { timers.forEach(clearTimeout); timers = []; live = false; morph(1, 0, () => { if (BURST[st]) spd = 720; b.classList.add('hide'); btn.classList.add('out'); timers.push(setTimeout(() => { if (!live) { cancelAnimationFrame(raf); raf = 0; btn.style.visibility = 'hidden'; } }, 700)); }); },
    stop() { timers.forEach(clearTimeout); cancelAnimationFrame(raf); cancelAnimationFrame(mr); raf = 0; },
  };
}

// ---------- entry ----------
export function set(btn, visible) {
  if (!btn) return;
  const st = styleNow();
  const L = lite(), css = getComputedStyle(document.documentElement), pal = ['--btn1', '--btn2', '--m-acc'].map((v) => css.getPropertyValue(v).trim()).join();
  if (!btn._pfx || btn._pfx.st !== st || btn._pfx.lite !== L || btn._pfx.pal !== pal) {
    btn._pfx?.fx.stop(); btn.dataset.fx = L ? 'plain' : st; btn.style.visibility = '';
    btn._pfx = { st, lite: L, pal, fx: L ? plain(btn) : st === 'zenith' ? liquid(btn) : ringed(btn, RING[st] ? st : 'atelier'), on: false };
  }
  btn.hidden = false;
  btn.classList.toggle('on', !!visible); btn.setAttribute('aria-hidden', visible ? 'false' : 'true'); btn.tabIndex = visible ? 0 : -1;
  if (btn._pfx.on === !!visible) return;
  btn._pfx.on = !!visible;
  visible ? btn._pfx.fx.show() : btn._pfx.fx.hide();
}
