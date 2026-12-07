// TV browsing uses discrete rows and a left-edge source menu.
export function installTvNavigation() {
  const sidebar = document.getElementById('tabbar');
  const visible = el => el.tabIndex >= 0 && !el.matches(':disabled,[data-scroll]') &&
    !el.closest('[hidden],[inert],[aria-hidden=true]') && el.getClientRects().length &&
    getComputedStyle(el).visibility !== 'hidden';
  const controls = root => [...root.querySelectorAll('a[href],button,input,select,textarea,[tabindex]')].filter(visible);
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const app = document.getElementById('app');
  const rowMemory = new WeakMap();
  const preview = document.createElement('aside');
  preview.className = 'tv-title-preview';
  preview.hidden = true;
  const heading = document.createElement('h2');
  const details = document.createElement('small');
  const summary = document.createElement('p');
  const artwork = document.createElement('img');
  artwork.alt = '';
  // Wholphin-style: the focused title's backdrop fills the screen behind everything, fading into the rows.
  const stage = document.createElement('div');
  stage.className = 'tv-backdrop';
  stage.hidden = true;
  stage.append(artwork);
  artwork.addEventListener('load', () => artwork.classList.add('in'));
  artwork.addEventListener('error', () => { stage.hidden = true; });
  document.body.insertBefore(stage, app);
  preview.append(heading, details, summary);
  // The title area is fixed above the rows; rows scroll up underneath it and fade out (body.tv-hero).
  document.body.insertBefore(preview, app.nextSibling);
  new MutationObserver(() => {
    stage.hidden = preview.hidden || artwork.hidden;
    document.body.classList.toggle('tv-hero', !preview.hidden);
  }).observe(preview, {attributes:true, attributeFilter:['hidden']});
  document.addEventListener('focusin', ({target}) => {
    const strip = target.closest('.strip');
    if (strip) rowMemory.set(strip, target);
    // Only shelf rows (Home and similar) get the big title area; grids and lists keep their own layout.
    const card = target.closest('.strip [data-tv-preview]');
    // Keep the last title up while focus visits other controls on the same page, so the layout never jumps
    if (!card) return;
    preview.hidden = false;
    heading.textContent = card.querySelector('b')?.textContent || '';
    details.textContent = card.dataset.tvMeta || card.querySelector('small')?.textContent || '';
    details.hidden = !details.textContent;
    summary.textContent = card.dataset.tvPreview || '';
    summary.hidden = !summary.textContent;
    const src = card.dataset.tvArt || card.querySelector('img')?.getAttribute('src');
    artwork.hidden = !src;
    stage.hidden = !src;
    if (src && artwork.getAttribute('src') !== src) { artwork.classList.remove('in'); artwork.src = src; }
  });
  window.addEventListener('hashchange', () => { preview.hidden = true; });
  const focus = el => {
    if (!el) return;
    el.focus({preventScroll:true});
    const behavior = reducedMotion.matches ? 'instant' : 'smooth';
    const strip = el.closest('.strip');
    if (!strip || !app.contains(strip)) {
      el.scrollIntoView({behavior,block:'nearest',inline:'nearest'});
      return;
    }
    const box = el.getBoundingClientRect();
    const rail = strip.getBoundingClientRect();
    // Netflix-style: the selected title becomes the first one in the row (as far as the row can scroll),
    // so it is always fully on screen; partly visible neighbours keep their blur.
    const delta = box.left - rail.left - (parseFloat(getComputedStyle(strip).paddingLeft) || 0);
    if (Math.abs(delta) > 1) strip.scrollBy({left:delta,behavior});
    const row = strip.closest('.row') || strip;
    const top = document.getElementById('top')?.getBoundingClientRect().bottom || 0;
    const anchor = Math.max(top, preview.hidden ? 0 : preview.getBoundingClientRect().bottom) + 12;
    app.scrollBy({top:row.getBoundingClientRect().top - anchor,behavior});
  };
  const entry = () => controls(document.getElementById('view'))[0];
  let returnTo, lastStep = 0;
  const leave = () => focus(returnTo?.isConnected && visible(returnTo) ? returnTo : entry());
  sidebar.addEventListener('click', () => {
    returnTo = null;
    requestAnimationFrame(() => { if (sidebar.contains(document.activeElement)) leave(); });
  });
  document.addEventListener('keydown', e => {
    const el = document.activeElement;
    if (!el || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const inSidebar = sidebar.contains(el);
    if (inSidebar && e.key === 'Escape') {
      e.preventDefault(); e.stopImmediatePropagation(); leave(); return;
    }
    if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)) return;
    const horizontal = ['ArrowLeft','ArrowRight'].includes(e.key);
    const step = ['ArrowLeft','ArrowUp'].includes(e.key) ? -1 : 1;
    // The top-most dialog (one opened from another sits last), else the update card or a dropdown
    const popup = [...document.querySelectorAll('dialog[open]')].at(-1) || document.querySelector('#update:not([hidden]),.zmenu');
    const player = document.querySelector('#player:not([hidden])');
    if (!popup && (document.querySelector('#reader:not([hidden])') ||
        (player && (!player.contains(el) || el === player || player.classList.contains('idle') ||
        player.querySelector('.pl-error,.pl-menu,.pl-still'))))) return;
    if (el.matches('textarea,[contenteditable=true]') || horizontal && el.matches('input:not([type=checkbox])') ||
        // TV: results under the search box are real focus stops (OK on the input only opens the keyboard)
        el.closest('#top-search') && document.querySelector('#live-search') && !document.body.classList.contains('tv')) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const now = performance.now();
    if (e.repeat && now - lastStep < 140) return;
    lastStep = now;
    if (inSidebar && !popup) {
      const links = controls(sidebar);
      if (!horizontal) focus(links[links.indexOf(el) + step]);
      else if (step > 0) leave();
      return;
    }
    const scope = popup || player || document.getElementById('app');
    const strip = el.closest('.strip');
    if (!popup && !player && strip && horizontal) {
      const cards = controls(strip);
      const i = cards.indexOf(el);
      if (i >= 0) {
        if (cards[i + step]) focus(cards[i + step]);
        else if (step < 0) { returnTo = el; focus(sidebar.querySelector('.on') || controls(sidebar)[0]); }
        else if (cards.length > 1) focus(cards[0]); // Netflix-style: past the last title, back to the first
        return;
      }
    }
    if (!popup && !player && strip && !horizontal) {
      const row = strip.closest('.row');
      const shelves = [...scope.querySelectorAll('.row .strip')];
      const adjacent = shelves[shelves.indexOf(strip) + step];
      if (row && adjacent) {
        // Use this shortcut only between consecutive shelves. Other sections
        // (libraries, filters, etc.) still get their own navigation stops.
        const between = document.createRange();
        const earlier = step > 0 ? row : adjacent.closest('.row');
        const later = step > 0 ? adjacent.closest('.row') : row;
        between.setStartAfter(earlier); between.setEndBefore(later);
        const intervening = [...scope.querySelectorAll('a[href],button,input,select,textarea,[tabindex]')]
          .some(control => between.intersectsNode(control) && visible(control));
        if (!intervening) {
          const remembered = rowMemory.get(adjacent);
          const target = remembered && adjacent.contains(remembered) && visible(remembered) ? remembered : controls(adjacent)[0];
          if (target) { focus(target); return; }
        }
      }
    }
    const list = controls(scope);
    if (!list.includes(el)) { focus(list.includes(entry()) ? entry() : list[0]); return; }
    const tabs = el.closest('.set-tabs');
    if (tabs && horizontal && step > 0) { focus(controls(document.querySelector('.set-body'))[0]); return; }
    const rows = [];
    for (const candidate of list) {
      if (!!candidate.closest('.set-tabs') !== !!tabs) continue;
      const rect = candidate.getBoundingClientRect();
      const zone = candidate.closest('.strip,.row-head,.grid,.set-group,.set-tabs,#top,section') || scope;
      let row = rows.find(r => r.zone === zone && (zone.matches('.strip,#top') || Math.abs(r.top - rect.top) <= 12));
      if (!row) { row = {zone,top:rect.top,items:[]}; rows.push(row); }
      row.items.push({el:candidate,x:rect.left + rect.width / 2});
    }
    rows.sort((a,b) => Number(b.zone.id === 'top') - Number(a.zone.id === 'top') || a.top - b.top);
    const index = rows.findIndex(row => row.items.some(item => item.el === el));
    if (index < 0) return;
    const items = rows[index].items.sort((a,b) => a.x - b.x);
    const i = items.findIndex(item => item.el === el);
    if (horizontal) {
      if (items[i + step]) focus(items[i + step].el);
      else if (step < 0 && !popup && !player) {
        if (el.closest('.set-body')) focus(document.querySelector('.set-tabs .on'));
        else { returnTo = el; focus(sidebar.querySelector('.on') || controls(sidebar)[0]); }
      }
      return;
    }
    const next = rows[index + step];
    if (!next) return;
    const bounds = next.zone.matches('.strip') && next.zone.getBoundingClientRect();
    const visibleItems = next.items.filter(item => !bounds || item.x >= bounds.left && item.x <= bounds.right);
    const choices = visibleItems.length ? visibleItems : next.items;
    focus(choices.reduce((a,b) => Math.abs(a.x-items[i].x) <= Math.abs(b.x-items[i].x) ? a : b).el);
  }, true);
}
