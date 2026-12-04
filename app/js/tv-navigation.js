// TV browsing uses discrete rows and a left-edge source menu.
export function installTvNavigation() {
  const sidebar = document.getElementById('tabbar');
  const visible = el => el.tabIndex >= 0 && !el.matches(':disabled,[data-scroll]') &&
    !el.closest('[hidden],[inert],[aria-hidden=true]') && el.getClientRects().length &&
    getComputedStyle(el).visibility !== 'hidden';
  const controls = root => [...root.querySelectorAll('a[href],button,input,select,textarea,[tabindex]')].filter(visible);
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const focus = el => {
    if (!el) return;
    el.focus({preventScroll:true});
    el.scrollIntoView({behavior:reducedMotion.matches ? 'instant' : 'smooth',block:'nearest',inline:'nearest'});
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
    const popup = document.querySelector('dialog[open]') || document.querySelector('#update:not([hidden]),.zmenu');
    const player = document.querySelector('#player:not([hidden])');
    if (!popup && (document.querySelector('#reader:not([hidden])') ||
        (player && (!player.contains(el) || el === player || player.classList.contains('idle') ||
        player.querySelector('.pl-error,.pl-menu,.pl-still'))))) return;
    if (el.matches('textarea,[contenteditable=true]') || horizontal && el.matches('input:not([type=checkbox])') ||
        el.closest('#top-search') && document.querySelector('#live-search')) return;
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
