// Carry a show on across servers: when one server runs out of episodes, find the next one on another server you're connected to.
import { groups } from './core.js';
import * as jf from './jellyfin.js';

const cache = new Map();
const order = (a, b) => (a.ParentIndexNumber ?? 0) - (b.ParentIndexNumber ?? 0) || (a.IndexNumber ?? 0) - (b.IndexNumber ?? 0);

// ep: the episode you just finished (or are on); from: the group it belongs to. Resolves to the next episode, tagged with its server, or null.
export function continueElsewhere(ep, from) {
  if (!ep?.SeriesId || ep.Type !== 'Episode') return Promise.resolve(null);
  const fromG = from || groups.byId(ep._g) || groups.active();
  const key = `${fromG.id}:${ep.SeriesId}:${ep.ParentIndexNumber}:${ep.IndexNumber}`;
  if (!cache.has(key)) cache.set(key, find(ep, fromG).catch(() => null));
  return cache.get(key);
}
async function find(ep, fromG) {
  const others = groups.with('jellyfin').filter((g) => g.id !== fromG.id);
  if (!others.length) return null;
  const show = await groups.run(fromG, () => jf.item(ep.SeriesId));
  const s = ep.ParentIndexNumber ?? 0, e = ep.IndexNumber ?? 0;
  for (const g of others) {
    const found = await groups.run(g, () => jf.findTmdb('tv', show?.ProviderIds?.Tmdb, show?.Name || ep.SeriesName, show?.ProductionYear)).catch(() => null);
    if (!found) continue;
    const eps = await groups.run(g, () => jf.allEpisodes(found.Id)).catch(() => []);
    const next = eps.filter((x) => (x.ParentIndexNumber ?? 0) > 0 && ((x.ParentIndexNumber ?? 0) > s || ((x.ParentIndexNumber ?? 0) === s && (x.IndexNumber ?? 0) > e))).sort(order);
    if (next.length) return { next: groups.tag(g, [next[0]])[0], rest: groups.tag(g, next.slice(1)) };
  }
  return null;
}
