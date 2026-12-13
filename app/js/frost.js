// Frostfall: snow piled on top of everything. Each panel, card and button gets its own randomly generated cap,
// a low rolling layer of snow with the odd short droop over the edge, tapered into its corners.
// Each cap is a child of its element, so it moves with it exactly when the page scrolls or the element lifts.
(() => {
  const SEL = '.top, .hello, .hero, .panel, .set-card, .srv-card, .card .art, .btn, .chip, .libtile, .cat-you';
  const NS = 'http://www.w3.org/2000/svg';
  const FRAME = '.top, .hello, .hero, .panel, .set-card, .srv-card, .card .art, .libtile, .cat-you, dialog.modal, .pl-menu, .ctx-menu, .ctx, .pl-still-card, .profile-card, .profile-tile .pic';

  // Rating stars: five star shapes carved from ice, picked and tilted at random. Each is an ice-blue gradient with
  // a pale edge, light facet lines from the centre out to every tip, and a bright glint on the top point.
  const STARS = [
    ['M12 2l2.9 6.3 6.9.7-5.2 4.6 1.5 6.8L12 17l-6.1 3.4 1.5-6.8L2.2 9l6.9-.7z', [12, 12.2], [[12, 2], [21.8, 9], [18.1, 20.4], [5.9, 20.4], [2.2, 9]]],
    ['M12 1c.8 6 4 9.2 11 11-7 1.8-10.2 5-11 11-.8-6-4-9.2-11-11 7-1.8 10.2-5 11-11z', [12, 12], [[12, 1], [23, 12], [12, 23], [1, 12]]],
    ['M12 1l3 5.2h6l-3 5.3 3 5.3h-6L12 22l-3-5.2H3l3-5.3-3-5.3h6z', [12, 11.5], [[12, 1], [21, 6.2], [21, 16.8], [12, 22], [3, 16.8], [3, 6.2]]],
    ['M12 3.5l2.5 5.4 5.9.6-4.4 4 1.3 5.8L12 16.4l-5.3 2.9L8 13.5l-4.4-4 5.9-.6z', [12, 12.4], [[12, 3.5], [20.4, 9.5], [17.3, 19.3], [6.7, 19.3], [3.6, 9.5]], true],
    ['M12 1l1.9 7.1 5.9-4.5-4.5 5.9L22.4 12l-7.1 1.9 4.5 5.9-5.9-4.5L12 23l-1.9-7.1-5.9 4.5 4.5-5.9L1.6 12l7.1-1.9-4.5-5.9 5.9 4.5z', [12, 12], [[12, 1], [19.8, 4.2], [22.4, 12], [19.8, 19.8], [12, 23], [4.2, 19.8], [1.6, 12], [4.2, 4.2]]],
  ].map(([d, [cx, cy], tips, soft]) => `<path d='${d}' fill='url(#ff-ice)' stroke='${soft ? 'url(#ff-ice)' : '#d8efff'}' stroke-width='${soft ? 2.2 : .5}' stroke-linejoin='round'/>` +
    (soft ? `<path d='${d}' fill='none' stroke='#d8efff' stroke-width='.5' stroke-linejoin='round' transform='translate(12 12.4) scale(1.12) translate(-12 -12.4)'/>` : '') +
    `<path d='${tips.map(([x, y]) => `M${cx} ${cy}L${x} ${y}`).join('')}' fill='none' stroke='#fff' stroke-width='.4' opacity='.75'/>` +
    `<path d='M${tips[0][0]} ${tips[0][1]}L${tips[0][0] + 1.2} ${tips[0][1] + 2.6}L${tips[0][0]} ${tips[0][1] + 3.8}z' fill='#fff' opacity='.55'/>`);
  // The ice gradient, defined once for every star on the page
  const iceDefs = () => { if (document.getElementById('ff-ice')) return; const d = document.createElementNS(NS, 'svg'); d.setAttribute('width', 0); d.setAttribute('height', 0); d.style.position = 'absolute';
    d.innerHTML = "<defs><linearGradient id='ff-ice' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='#e9f6ff'/><stop offset='.5' stop-color='#9fd2f5'/><stop offset='1' stop-color='#4f93d0'/></linearGradient></defs>"; document.body.append(d); };
  const stars = (el, seed) => {
    if (el._orig != null) return; iceDefs(); const r = rng(seed + 5);
    const row = Array.from({ length: 5 }, () => `<svg viewBox='0 0 24 24' style='transform:rotate(${Math.round((r() - .5) * 24)}deg)'>${STARS[Math.floor(r() * 5)]}</svg>`).join('');
    el._orig = el.innerHTML; el.querySelectorAll(':scope>span').forEach((x) => { x.innerHTML = row; }); el.classList.add('ff-stars');
  };

  // Wood colours after Minecraft's planks: [light, mid, dark] for each kind. Dark oak is the default.
  const WOODS = {
    dark_oak: ['#4f341b', '#3d2814', '#24170a'], oak: ['#b8945f', '#9a7746', '#6a5030'], spruce: ['#7d5c37', '#664a2a', '#42301a'],
    birch: ['#d9cd92', '#c2b273', '#9c8b52'], jungle: ['#bb8a66', '#9f704f', '#765034'], acacia: ['#bf6838', '#a3542c', '#79391c'],
    cherry: ['#e8c5ba', '#d6a69d', '#b3837b'], mangrove: ['#7d3832', '#682b26', '#461a16'], crimson: ['#6e3650', '#592a40', '#3c1b2b'],
    warped: ['#2c7d75', '#226760', '#154843'], bamboo: ['#d8c65e', '#c1ae4a', '#998833'],
  };
  const tones = () => { const w = WOODS[document.documentElement.dataset.fWood] || WOODS.dark_oak; ['--f-w1', '--f-w2', '--f-w3'].forEach((k, i) => document.documentElement.style.setProperty(k, w[i])); };
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);

  // A wooden window frame, different for every box: four mitred pieces, the rails with the grain running across and
  // the stiles with it running down, each piece its own grain and a slightly different shade, with dark plank seams.
  const wood = (seed) => {
    const [lt, md, dk] = (WOODS[document.documentElement.dataset.fWood] || WOODS.dark_oak).map(rgb);
    const r = rng(seed + 11), S = 240, B = 12, n = () => Math.floor(r() * 9999);
    // Noise from the turbulence sits roughly between .25 and .75; map that range from the dark tone to the light one
    const map = (k) => { const v = [0, 1, 2].map((i) => { const lo = dk[i] * k, hi = (lt[i] * .6 + md[i] * .4) * k, a = (hi - lo) / .5; return [a.toFixed(3), (lo - .25 * a).toFixed(3)]; });
      return `${v[0][0]} 0 0 0 ${v[0][1]} ${v[1][0]} 0 0 0 ${v[1][1]} ${v[2][0]} 0 0 0 ${v[2][1]} 0 0 0 0 1`; };
    const f = (id, fx, fy) => `<filter id='${id}' x='0' y='0' width='100%' height='100%' color-interpolation-filters='sRGB'><feTurbulence type='fractalNoise' baseFrequency='${fx} ${fy}' numOctaves='3' seed='${n()}'/><feColorMatrix values='${map(.92 + r() * .16)}'/></filter>`;
    // Plank seams: a dark line along each piece, broken where one plank ends and the next begins
    const seam = (horiz, at) => { let d = '', p = B; while (p < S - B) { const len = 30 + r() * 70, q = Math.min(S - B, p + len); d += horiz ? `M${p.toFixed(0)} ${at}H${q.toFixed(0)}` : `M${at} ${p.toFixed(0)}V${q.toFixed(0)}`; p = q + 3 + r() * 6; } return d; };
    const sc = `rgb(${dk.map((x) => Math.round(x * 180)).join(',')})`;
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${S}' height='${S}'>${f('h', .006, .5)}${f('v', .5, .006)}${f('b', .006, .5)}${f('s', .5, .006)}` +
      `<polygon points='0,0 ${S},0 ${S - B},${B} ${B},${B}' filter='url(#h)'/><polygon points='0,${S} ${S},${S} ${S - B},${S - B} ${B},${S - B}' filter='url(#b)'/>` +
      `<polygon points='0,0 ${B},${B} ${B},${S - B} 0,${S}' filter='url(#v)'/><polygon points='${S},0 ${S - B},${B} ${S - B},${S - B} ${S},${S}' filter='url(#s)'/>` +
      `<path d='${seam(true, 5)}${seam(true, S - 6)}${seam(false, 6)}${seam(false, S - 5)}' stroke='${sc}' stroke-width='1.3' opacity='.8'/>` +
      `<path d='M0 0L${B} ${B}M${S} 0L${S - B} ${B}M0 ${S}L${B} ${S - B}M${S} ${S}L${S - B} ${S - B}' stroke='${sc}' stroke-width='1.2'/></svg>`;
    return 'url("data:image/svg+xml,' + encodeURIComponent(svg) + '")';
  };
  let on = false, seedN = 1, t = 0;

  // Seeded random, so an element keeps the same pile every time it is redrawn
  const rng = (s) => () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;

  // The cap for one element, drawn the way the concepts were: one smooth, thick pillow of snow lying on the frame,
  // its front lip covering the top of the wood. Each end is picked at random: either it rolls over the corner and
  // curls down the side, each end by its own random amount. Rounded buttons stop short of their round ends instead. Returns [svg path, height above the edge, height below].
  const build = (w, rad, seed, tall) => {
    const r = rng(seed), small = w < 160 || tall < 70;
    const T = small ? 3.5 + r() * 1.5 : 8 + r() * 4, lip = T * .55, top = T * 1.7 + 2, base = top, P = (x, y) => x.toFixed(1) + ' ' + y.toFixed(1);
    const end = () => (rad < 8 ? { roll: true, ov: (small ? 1.5 : 3) + r() * (small ? 2.5 : 7), hang: T * (.6 + r() * 1.5) }
      : { roll: false, in: Math.max(rad * .7, (small ? 3 : 10) + r() * (small ? 6 : 26)) });
    const L = end(), R = end(), crest = () => base - T * (1.38 + r() * .17);
    const lx = L.roll ? -L.ov : L.in, rx = R.roll ? w + R.ov : w - R.in, span = rx - lx;
    // Top surface: up from the left end, two gentle swells along the length, down into the right end
    const a1 = lx + span * .12, m1 = lx + span * (.35 + r() * .1), m2 = lx + span * (.62 + r() * .1), a2 = rx - span * .12;
    let d = `M${P(lx, base)}`;
    d += L.roll ? ` C${P(lx - 1.5, base - T * 1.1)} ${P(lx + 6, base - T * 1.5)} ${P(a1, crest())}` : ` C${P(lx + span * .04, base - T * .8)} ${P(lx + span * .08, base - T * 1.1)} ${P(a1, crest())}`;
    d += ` S${P(m1 - span * .08, crest())} ${P(m1, crest())} S${P(m2 - span * .08, crest())} ${P(m2, crest())} S${P(a2 - span * .08, crest())} ${P(a2, crest())}`;
    d += R.roll
      ? ` C${P(rx - 6, base - T * 1.5)} ${P(rx + 1.5, base - T * 1.1)} ${P(rx, base)} C${P(rx + 1, base + R.hang * .7)} ${P(rx - 2, base + R.hang * 1.15)} ${P(w - 1, base + R.hang * .85)} C${P(w - 2, base + lip)} ${P(w - 5, base + lip)} ${P(w - 14, base + lip)}`
      : ` C${P(rx - span * .08, base - T * 1.1)} ${P(rx - span * .04, base - T * .8)} ${P(rx, base)} Q${P(rx - 2, base + lip * .4)} ${P(rx - 8, base + lip * .6)}`;
    // Underside: the lip along the front of the frame, back to the left end
    d += L.roll
      ? ` L${P(14, base + lip)} C${P(5, base + lip)} ${P(2, base + lip)} ${P(1, base + L.hang * .85)} C${P(lx + 2, base + L.hang * 1.15)} ${P(lx - 1, base + L.hang * .7)} ${P(lx, base)}Z`
      : ` L${P(Math.max(lx + 8, 0), base + lip * .6)} Q${P(lx + 2, base + lip * .4)} ${P(lx, base)}Z`;
    return [d, top, lip + T * 2 + 6 + rad];
  };

  // Redraw a cap for the element's current width. Inside elements that clip their overflow (posters, the hero)
  // the cap sits just inside the top edge; elsewhere it heaps up above it.
  const shape = (el, cap) => {
    const w = Math.round(el.offsetWidth); if (w < 24 || w === cap._w) return; cap._w = w;
    const cs = getComputedStyle(el), rad = Math.min(parseFloat(cs.borderTopLeftRadius) || 0, el.offsetHeight / 2);
    const [d, top, below] = build(w, rad, cap._seed, el.offsetHeight);
    cap.setAttribute('width', w); cap.setAttribute('height', top + below); cap.setAttribute('viewBox', `0 0 ${w} ${top + below}`);
    cap.querySelectorAll('path').forEach((p) => p.setAttribute('d', d));
    const bt = parseFloat(cs.borderTopWidth) || 0;
    cap.style.left = -(parseFloat(cs.borderLeftWidth) || 0) + 'px';
    cap.style.top = (-bt - top + 1.5) + 'px';
  };
  const ro = new ResizeObserver((list) => { for (const e of list) { const c = e.target.querySelector(':scope>.frost-cap'); if (c) { c._w = -1; shape(e.target, c); } } });
  const add = (el) => {
    if (el.querySelector(':scope>.frost-cap') || el.closest('.frost-cap, #player, .pl-resume')) return;
    if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
    const cap = document.createElementNS(NS, 'svg'); cap.setAttribute('class', 'frost-cap'); cap.setAttribute('aria-hidden', 'true');
    const id = 'fg' + seedN; cap.innerHTML = `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".6" stop-color="#eef4fb"/><stop offset="1" stop-color="#c3d4e8"/></linearGradient></defs><path class="sh"/><path fill="url(#${id})"/>`;
    cap._seed = seedN++ * 7919; el.append(cap); shape(el, cap); ro.observe(el);
  };
  const stain = (el, force) => { if (!force && el._ws) return; el._ws ||= seedN++ * 7919; el.style.setProperty('--f-wood', wood(el._ws)); };
  const scan = () => { if (!on) return; document.querySelectorAll(FRAME).forEach((el) => stain(el)); document.querySelectorAll(SEL).forEach(add); document.querySelectorAll('.cz-stars').forEach((el) => stars(el, seedN++ * 104729));
    // Rating stars beside the text (banner, details) become the same ice star
    document.querySelectorAll('.star>svg.i:not(.ff-ice)').forEach((sv) => { iceDefs(); sv._orig = sv.innerHTML; sv.innerHTML = STARS[0]; sv.classList.add('ff-ice'); }); };
  const clear = () => { ro.disconnect(); document.querySelectorAll('svg.ff-ice').forEach((sv) => { if (sv._orig != null) sv.innerHTML = sv._orig; sv._orig = null; sv.classList.remove('ff-ice'); }); document.querySelectorAll('.ff-stars').forEach((el) => { el.innerHTML = el._orig; el._orig = null; el.classList.remove('ff-stars'); }); document.querySelectorAll('.frost-cap').forEach((c) => c.remove()); document.querySelectorAll(FRAME).forEach((el) => el.style.removeProperty('--f-wood')); };

  const sync = () => {
    const want = document.documentElement.dataset.style === 'frostfall';
    if (want === on) return; on = want; tones(); on ? scan() : clear();
  };
  new MutationObserver((m) => { if (!on || m.every((r) => [...r.addedNodes].every((n) => n.classList?.contains('frost-cap')))) return; clearTimeout(t); t = setTimeout(scan, 80); })
    .observe(document.documentElement, { subtree: true, childList: true });
  new MutationObserver(sync).observe(document.documentElement, { attributes: true, attributeFilter: ['data-style'] });
  new MutationObserver(() => { tones(); if (on) document.querySelectorAll(FRAME).forEach((el) => stain(el, true)); })
    .observe(document.documentElement, { attributes: true, attributeFilter: ['data-f-wood'] });
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', sync); else sync();
})();
