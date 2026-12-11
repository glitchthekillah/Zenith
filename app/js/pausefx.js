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

// ---------- Frostfall: snowballs ----------
// Pausing: snowballs are thrown in from all sides and pack into one big fluffy snowball, and a lump of coal shaped
// like a play button settles into its middle. Resuming: the coal cracks (the cracks glow like embers), then breaks
// into pieces and grit that tumble down under gravity with a puff of ash; the snow turns to water and spreads out
// and away the way the Zenith liquid pool does.
function snowball(btn) {
  const id = 'pf' + uid++;
  btn.innerHTML = `<svg class="pfx pfx-snow" viewBox="-150 -150 300 300" aria-hidden="true"><defs>
   <filter id="${id}f" filterUnits="userSpaceOnUse" x="-95" y="-95" width="190" height="190"><feTurbulence type="fractalNoise" baseFrequency=".045" numOctaves="2" seed="7" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="11" xChannelSelector="R" yChannelSelector="G"/></filter>
   <filter id="${id}p" filterUnits="userSpaceOnUse" x="-95" y="-95" width="190" height="190" color-interpolation-filters="sRGB"><feTurbulence type="fractalNoise" baseFrequency=".028 .07" numOctaves="2" seed="3"/><feColorMatrix values="0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 10 -5.4"/><feComposite in2="SourceGraphic" operator="in"/></filter>
   <filter id="${id}g" filterUnits="userSpaceOnUse" x="-1000" y="-700" width="2000" height="1400"><feGaussianBlur in="SourceGraphic" stdDeviation="6"/><feColorMatrix values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 24 -11"/></filter>
   <radialGradient id="${id}s" cx="64%" cy="28%" r="85%"><stop offset="0" stop-color="#ffffff"/><stop offset=".45" stop-color="#f3f7fd"/><stop offset=".75" stop-color="#d3e2f5"/><stop offset="1" stop-color="#9dbbe2"/></radialGradient>
   <radialGradient id="${id}h" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#6f8fbd"/><stop offset=".7" stop-color="#9fbbe0"/><stop offset="1" stop-color="#c9daf0"/></radialGradient>
   <linearGradient id="${id}w" gradientUnits="userSpaceOnUse" x1="-60" y1="-60" x2="60" y2="60"><stop offset="0" stop-color="#d9efff"/><stop offset=".55" stop-color="#8cc4f2"/><stop offset="1" stop-color="#4f8fd6"/></linearGradient></defs>
   <g class="wt" filter="url(#${id}g)" fill="url(#${id}w)" opacity="0"><circle class="core" r="0"/></g>
   <g class="sb" opacity="0"><ellipse class="gsh" fill="none"/><g filter="url(#${id}f)"><circle class="c" fill="url(#${id}s)" r="0"/><g filter="url(#${id}p)" opacity=".75"><circle class="c2" fill="#fff" r="0"/></g><circle class="o" fill="none" stroke="#1f3a66" stroke-width="3" r="0"/></g><g class="spk" fill="#fff"></g><g class="base" filter="url(#${id}f)" fill="url(#${id}s)" stroke="#1f3a66" stroke-width="2.4"></g><g class="hole" filter="url(#${id}f)"></g></g>
   <g class="th" fill="url(#${id}s)" stroke="#2b3c5c" stroke-width="1.6"></g>
   <g class="ash" fill="#8b8f99"></g>
   <g class="coal" opacity="0"></g><g class="lips" fill="#f7fafe" opacity="0"></g></svg><span>Paused</span>`;
  const svg = btn.firstElementChild, q1 = (c) => svg.querySelector(c);
  const gsh = q1('.gsh'), spk = q1('.spk'), base = q1('.base'), hole = q1('.hole'), lips = q1('.lips');
  const ball = q1('.c'), patch = q1('.c2'), rim = q1('.o'), sbG = q1('.sb'), wt = q1('.wt'), core = q1('.core'), th = q1('.th'), ashG = q1('.ash'), coalG = q1('.coal');
  const thrown = [...Array(14)].map((_, i) => ({ w: mk(wt, 'circle', { r: 0 }), e: mk(th, 'circle', { r: 0 }), a: (i / 14) * 6.283 + R(-.2, .2), D: R(260, 420), s: R(9, 17), d: R(0, .5), arc: R(-60, 60) }));
  const buds = [...Array(20)].map(() => ({ e: mk(wt, 'circle', { r: 0 }) }));
  // The coal: a lumpy play triangle cut into twelve facets, which are also the pieces it breaks into
  const V = [[-24 + R(-2, 2), -31 + R(-2, 2)], [33 + R(-2, 2), R(-2, 2)], [-24 + R(-2, 2), 31 + R(-2, 2)]], C = [-5 + R(-2, 2), R(-2, 2)];
  const mid = (p, q, k = .5) => [p[0] + (q[0] - p[0]) * k + R(-2.5, 2.5), p[1] + (q[1] - p[1]) * k + R(-2.5, 2.5)];
  const M = [mid(V[0], V[1]), mid(V[1], V[2]), mid(V[2], V[0])], E = [V[0], M[0], V[1], M[1], V[2], M[2]];
  const FACETS = []; E.forEach((p, i) => { const q = E[(i + 1) % 6], h = mid(p, C, R(.4, .6)), g = mid(q, C, R(.4, .6)); FACETS.push([p, q, g, h], [h, g, C]); });
  const SH = ['#3a3d4a', '#2f323d', '#353845', '#2a2d37', '#313441', '#282a34', '#383b48', '#2c2e39', '#4a4d5b', '#30323e', '#363946', '#2b2d38'];
  const pieces = FACETS.map((f, i) => { const e = mk(coalG, 'polygon', { points: f.map((p) => p.map((v) => v.toFixed(1)).join(',')).join(' '), fill: SH[i], stroke: SH[i], 'stroke-width': '3.5', 'stroke-linejoin': 'round' });
    const cx = f.reduce((t, p) => t + p[0], 0) / f.length, cy = f.reduce((t, p) => t + p[1], 0) / f.length, a = Math.atan2(cy - C[1], cx - C[0]);
    return { e, cx, cy, vx: Math.cos(a) * R(50, 130), vy: Math.sin(a) * R(40, 110) - R(60, 120), spin: R(-320, 320), fade: R(.55, .9) }; });
  // Crack lines along the facet edges, which glow before the coal comes apart
  const cracks = mk(coalG, 'path', { d: FACETS.map((f) => 'M' + f.map((p) => p.map((v) => v.toFixed(1)).join(' ')).join('L') + 'Z').join(''), fill: 'none', stroke: '#ff8a3c', 'stroke-width': '1.6', 'stroke-linejoin': 'round', opacity: 0 });
  // The hollow the coal sits in, a little bigger than the coal and in shade
  const out = (p, k) => [C[0] + (p[0] - C[0]) * k, C[1] + (p[1] - C[1]) * k];
  mk(hole, 'polygon', { points: E.map((p) => out(p, 1.2).map((v) => v.toFixed(1)).join(',')).join(' '), fill: 'url(#' + id + 'h)', 'stroke-linejoin': 'round', stroke: '#9fbbe0', 'stroke-width': '6' });
  // Snow lapping over the coal's top edges
  [[V[0], M[0], .3, 9, 5], [V[0], M[0], .75, 7, 4.5], [M[0], V[1], .45, 8, 4.5], [V[1], M[1], .15, 6, 4]].forEach(([p, q, k, rx, ry]) => {
    const x = p[0] + (q[0] - p[0]) * k, y = p[1] + (q[1] - p[1]) * k, ang = Math.atan2(q[1] - p[1], q[0] - p[0]) * 180 / Math.PI;
    mk(lips, 'ellipse', { cx: x.toFixed(1), cy: (y - 1).toFixed(1), rx, ry, transform: `rotate(${ang.toFixed(0)} ${x.toFixed(1)} ${y.toFixed(1)})` }); });
  // Sparkles on the shaded side
  [[-40, 18, 3.2, 2], [-45, 26, 1.6, 1.4], [-36, 36, 1.4, 1.2], [44, 16, 2.6, 1.8], [40, 32, 1.4, 1.2], [-12, 46, 2.2, 1.6]].forEach(([x, y, rx, ry]) => mk(spk, 'ellipse', { cx: x, cy: y, rx, ry, transform: `rotate(-30 ${x} ${y})` }));
  const glint = mk(coalG, 'path', { d: `M${(V[0][0] + 6).toFixed(1)} ${(V[0][1] + 10).toFixed(1)}L${(C[0] - 2).toFixed(1)} ${(C[1] - 6).toFixed(1)}`, stroke: '#8a8d9c', 'stroke-width': '2', fill: 'none', 'stroke-linecap': 'round', opacity: .8 });
  const grit = [...Array(16)].map(() => ({ e: mk(coalG, 'circle', { r: 0, fill: '#1b1b20' }) }));
  const ash = [...Array(6)].map(() => ({ e: mk(ashG, 'circle', { r: 0 }) }));
  const slow = watcher(); let gaveUp = false;
  let mode = 'gone', grown = 0, p = 0, q = 0, qT = 0, brk = 0, hover = 0, hoverT = 0, last = performance.now(), t0 = last, raf = 0, timers = [];
  btn.onmouseenter = () => (hoverT = 1); btn.onmouseleave = () => (hoverT = 0);
  const rate = (a, b, sp, dt) => a + Math.sign(b - a) * Math.min(Math.abs(b - a), dt * sp);
  const later = (ms, f) => timers.push(setTimeout(f, ms));
  const BIG = 58, sizeOf = (r) => { ball.setAttribute('r', r.toFixed(2)); patch.setAttribute('r', r.toFixed(2)); rim.setAttribute('r', r.toFixed(2)); const k = Math.min(1, r / BIG);
    gsh.setAttribute('rx', (r * 1.15).toFixed(1)); gsh.setAttribute('ry', (r * .22).toFixed(1)); gsh.setAttribute('cy', (r * .98).toFixed(1));
    [spk, base].forEach((g) => { g.setAttribute('opacity', sm((k - .85) / .15).toFixed(3)); g.setAttribute('transform', `scale(${k.toFixed(3)})`); }); };
  const hideAll = () => { sizeOf(0); lips.setAttribute('opacity', 0); thrown.forEach((b) => { b.w.setAttribute('r', 0); b.melt = false; }); sbG.setAttribute('opacity', 0); wt.setAttribute('opacity', 0); coalG.setAttribute('opacity', 0); ashG.setAttribute('opacity', 0); thrown.forEach((b) => b.e.setAttribute('r', 0)); };
  function frame(n) {
    const dt = Math.min(0.05, (n - last) / 1000); last = n; const t = (n - t0) / 1000;
    hover += ((mode === 'packed' ? hoverT : 0) - hover) * Math.min(1, dt * 4);
    if (mode === 'pack' || mode === 'packed') {
      if (mode === 'pack') { p = rate(p, 1, 0.6, dt); if (p >= 1) mode = 'packed'; }
      let got = 0;
      thrown.forEach((b) => { const l = Math.min(1, Math.max(0, (p - b.d) / .45)); if (l >= 1) { got++; b.e.setAttribute('r', 0); return; }
        const e = eio(l), r = b.D * (1 - e), x = Math.cos(b.a) * r - Math.sin(b.a) * b.arc * Math.sin(Math.PI * e), y = Math.sin(b.a) * r + Math.cos(b.a) * b.arc * Math.sin(Math.PI * e);
        setC(b.e, x, y, l > 0 ? b.s : 0); });
      sizeOf(BIG * Math.sqrt(got / thrown.length) * (1 + .03 * Math.sin(t * 2.2) + hover * .05));
      sbG.setAttribute('opacity', 1); wt.setAttribute('opacity', 0); ashG.setAttribute('opacity', 0);
      q = rate(q, qT, 2.2, dt); const Q = eo(q);
      pieces.forEach((s) => { s.e.setAttribute('transform', ''); s.e.setAttribute('opacity', 1); }); grit.forEach((g) => g.e.setAttribute('r', 0));
      cracks.setAttribute('opacity', 0); glint.setAttribute('opacity', 1);
      coalG.setAttribute('transform', `translate(0 ${(-24 * (1 - Q)).toFixed(2)}) scale(${(.4 + .6 * Q).toFixed(3)})`); coalG.setAttribute('opacity', Q.toFixed(3));
      hole.setAttribute('opacity', Q.toFixed(3)); lips.setAttribute('opacity', sm((q - .6) / .4).toFixed(3));
      coalG.style.filter = hover > .02 ? `drop-shadow(0 0 ${(8 * hover).toFixed(1)}px rgba(255,120,40,${(.8 * hover).toFixed(2)}))` : '';
    } else if (mode === 'melt') {
      brk += dt;
      // Coal: 0.25 s of glowing cracks and a small shudder, then the pieces fall away under gravity with grit and ash
      const crackK = sm(brk / .18), go = Math.max(0, brk - .25);
      cracks.setAttribute('opacity', (crackK * (1 - sm(go / .3))).toFixed(3)); glint.setAttribute('opacity', 0);
      coalG.setAttribute('transform', go > 0 ? '' : `translate(${(R(-1, 1) * crackK).toFixed(2)} 0)`);
      pieces.forEach((s) => { const x = s.vx * go, y = s.vy * go + 420 * go * go;
        s.e.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${(s.spin * go).toFixed(0)} ${s.cx.toFixed(1)} ${s.cy.toFixed(1)})`); s.e.setAttribute('opacity', Math.max(0, 1 - go / s.fade).toFixed(3)); });
      grit.forEach((g) => { if (go <= 0) { g.e.setAttribute('r', 0); return; } setC(g.e, g.x + g.vx * go, g.y + g.vy * go + 520 * go * go, g.r * Math.max(0, 1 - go / .7)); });
      ashG.setAttribute('opacity', (go > 0 ? .35 * (1 - sm(go / .9)) : 0).toFixed(3));
      ash.forEach((d) => setC(d.e, d.x + d.vx * go, d.y - 18 * go, go > 0 ? d.r * (1 + 2.2 * eo(go / .9)) : 0));
      // Snow to water: the snowball fades into a pool of water of the same size, which then spreads and breaks up
      const m = sm(brk / .5), size = grown;
      thrown.forEach((b) => { if (!b.melt) { b.w.setAttribute('r', 0); return; } const g = sm(brk / .35), fade = 1 - sm((brk - .4) / 1.1); setC(b.w, b.mx, b.my + 14 * brk, b.s * (1 + .7 * g) * fade); });
      sizeOf(size); sbG.setAttribute('opacity', (1 - m).toFixed(3)); lips.setAttribute('opacity', (1 - sm(brk / .2)).toFixed(3));
      const bt = Math.max(0, brk - .35);
      core.setAttribute('r', (size * (1 - sm(bt / 1))).toFixed(2)); thrown.forEach((b) => b.e.setAttribute('r', 0));
      buds.forEach((d) => { const age = bt - d.delay; if (age < 0) { d.e.setAttribute('r', 0); return; } const dr = Math.exp(-dt * 2.4); d.vx *= dr; d.vy *= dr; d.x += d.vx * dt; d.y += d.vy * dt; setC(d.e, d.x, d.y, d.r0 * sm(age / .25) * Math.max(0, 1 - age / 1.6)); });
      wt.setAttribute('opacity', (Math.min(1, m * 1.3) * (1 - sm((brk - 1.4) / 1.1))).toFixed(3));
      if (brk > 2.6) { mode = 'gone'; p = 0; hideAll(); }
    } else hideAll();
    if (!gaveUp && mode === 'pack' && slow(n)) { gaveUp = true; btn._pfx = null; set(btn, true); return; }
    raf = mode === 'gone' ? 0 : requestAnimationFrame(frame);
  }
  const run = () => { if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); } };
  hideAll();
  return {
    show() { timers.forEach(clearTimeout); timers = []; if (reduce()) { p = q = qT = 1; mode = 'packed'; run(); return; } p = 0; q = 0; qT = 0; mode = 'pack'; run(); later(1150, () => (qT = 1)); },
    hide() {
      timers.forEach(clearTimeout); timers = []; if (mode === 'gone') return;
      if (reduce()) { mode = 'gone'; hideAll(); return; }
      grown = parseFloat(ball.getAttribute('r')) || 0;
      thrown.forEach((b) => { const r = parseFloat(b.e.getAttribute('r')) || 0; b.melt = r > 0; if (b.melt) { b.mx = +b.e.getAttribute('cx'); b.my = +b.e.getAttribute('cy'); } b.e.setAttribute('r', 0); });
      mode = 'melt'; brk = 0; coalG.style.filter = ''; core.setAttribute('r', grown);
      const k = grown / BIG; buds.forEach((d, i) => { const a = (i / buds.length) * 6.283 + Math.random() * .3, sp = R(35, 105) * k; d.x = Math.cos(a) * 14 * k; d.y = Math.sin(a) * 14 * k; d.vx = Math.cos(a) * sp; d.vy = Math.sin(a) * sp; d.r0 = R(4, 13) * k; d.delay = R(0, .2); });
      grit.forEach((g) => { const a = R(0, 6.283), sp = R(60, 200); g.x = C[0] + R(-14, 14); g.y = C[1] + R(-14, 14); g.vx = Math.cos(a) * sp; g.vy = Math.sin(a) * sp - 80; g.r = R(.8, 2.2); });
      ash.forEach((d) => { d.x = R(-16, 16); d.y = R(-10, 10); d.vx = R(-20, 20); d.r = R(6, 12); });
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
    btn._pfx = { st, lite: L, pal, fx: L ? plain(btn) : st === 'zenith' ? liquid(btn) : st === 'frostfall' ? snowball(btn) : ringed(btn, RING[st] ? st : 'atelier'), on: false };
  }
  btn.hidden = false;
  btn.classList.toggle('on', !!visible); btn.setAttribute('aria-hidden', visible ? 'false' : 'true'); btn.tabIndex = visible ? 0 : -1;
  if (btn._pfx.on === !!visible) return;
  btn._pfx.on = !!visible;
  visible ? btn._pfx.fx.show() : btn._pfx.fx.hide();
}
