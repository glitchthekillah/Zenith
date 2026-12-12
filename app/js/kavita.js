// Kavita: books, manga and comics. Sign in with a Kavita username and password.
import { http, settings, save, desktop } from './core.js';
import { browserWebLogin } from './web-login.js';

import { groups } from './core.js';
const S = () => groups.srv('kavita');
const SG = (g) => (g && groups.byId(g)?.servers?.kavita) || S();
const api = (path, opts = {}) => http(S().url + path, { ...opts, headers: { ...(S().cookie ? {} : { Authorization: `Bearer ${S().token}` }), ...(opts.headers || {}) } });
export const ready = () => !!(S()?.token || S()?.cookie);

// With an API key (Kavita: your account, API Key / OPDS): works even if you normally
// sign in to Kavita with Jellyfin or another sign-in button
export async function signInWithKey(url, apiKey) {
  const r = await http(`${url}/api/Plugin/authenticate?apiKey=${encodeURIComponent(apiKey)}&pluginName=Zenith`, { method: 'POST' }).catch((e) => {
    throw new Error(e.status === 401 ? "Kavita didn't accept that API key." : e.status ? e.message : "Couldn't reach that Kavita server. Check the address.");
  });
  settings.servers.kavita = { url, token: r.token, refreshToken: r.refreshToken || '', apiKey: r.apiKey || apiKey, name: r.username || 'Kavita' };
  save();
  return settings.servers.kavita;
}
export async function signIn(url, username, password) {
  if (!username && /^[\w-]{20,}$/.test(password)) return signInWithKey(url, password);
  const r = await http(url + '/api/Account/login', { method: 'POST', body: { username, password } }).catch((e) => {
    // Kavita answers 401 for a wrong password, but also for accounts that only sign in through a button such as
    // Jellyfin (no Kavita password) and for locked accounts, so don't claim the password is wrong.
    throw new Error(e.status === 401
      ? "Kavita didn't accept that username and password. If you sign in to Kavita with a button such as Jellyfin, use Sign in on the Kavita website below."
      : e.status ? e.message : "Couldn't reach that Kavita server. Check the address.");
  });
  settings.servers.kavita = { url, token: r.token, refreshToken: r.refreshToken, apiKey: r.apiKey, name: r.username };
  save();
  return settings.servers.kavita;
}
// Sign in on the Kavita website itself (desktop app): works with Kavita's single sign-on,
// such as its "Jellyfin" button. The app keeps the sign-in Kavita saves.
export async function signInWithWebsite(url) {
  url = String(url).replace(/\/+$/, '');
  const verify = async login => {
    const account = await http(url + '/api/Account', { headers: { Authorization: 'Bearer ' + login.token } });
    if (account.username !== login.username) throw new Error('Account mismatch');
    return login;
  };
  // Android can't open a second app window, so the sign-in page runs in a native full-screen view instead.
  const android = globalThis.ZenithAndroid?.webLogin ? await androidWebLogin(url) : null;
  const r = android ? await verify(android).catch(() => { throw new Error('Kavita signed in, but Zenithfin could not verify the connection. Try again.'); })
    : globalThis.ZenithAndroid?.webLogin ? null
    : desktop?.webLogin ? await desktop.webLogin(url) : await browserWebLogin(url, verify);
  if (!r) throw new Error('Sign-in was closed before it finished.');
  let { token = '', refreshToken = '', apiKey, username, cookie = false } = r;
  if (!apiKey) {
    const account = await http(url + '/api/Account', { headers: cookie ? {} : { Authorization: 'Bearer ' + token } });
    if (account.username !== username) throw new Error('Account mismatch');
    apiKey = account.authKeys?.find(k => k.name === 'image-only')?.key || account.apiKey || '';
  }
  if (!apiKey) throw new Error('Kavita signed you in but did not provide an image key. Check your Kavita account API keys.');
  settings.servers.kavita = { url, token, refreshToken, apiKey, cookie: !!cookie, name: username || 'Kavita' };
  save();
  return settings.servers.kavita;
}
// Resolves with { token, refreshToken, apiKey, username } once the native sign-in view reports it, or null if closed.
function androidWebLogin(url) {
  const nonce = crypto.randomUUID().replace(/-/g, '');
  return new Promise((resolve, reject) => {
    window.__zenithWebLogin = (from, result) => {
      if (from !== nonce) return;
      delete window.__zenithWebLogin;
      if (result?.error) return reject(new Error(String(result.error)));
      resolve(typeof result?.token === 'string' && result.token && typeof result.username === 'string' ? result : null);
    };
    globalThis.ZenithAndroid.webLogin(url, nonce);
  });
}
export function signOut() { settings.servers.kavita = null; save(); }
// Kavita tokens expire; refresh once when a request says we're signed out
async function call(path, opts) {
  const srv = S();
  try { return await api(path, opts); }
  catch (e) {
    if (e.status !== 401) throw e;
    // Expired: renew with the refresh token, or with the account's API key (lasts until it's reset in Kavita)
    let r = srv?.refreshToken ? await http(srv.url + '/api/Account/refresh-token', { method: 'POST', body: { token: srv.token, refreshToken: srv.refreshToken } }).catch(() => null) : null;
    if (!r?.token && srv?.apiKey) r = await http(`${srv.url}/api/Plugin/authenticate?apiKey=${encodeURIComponent(srv.apiKey)}&pluginName=Zenith`, { method: 'POST' }).catch(() => null);
    if (!r?.token) throw e;
    Object.assign(srv, { token: r.token, refreshToken: r.refreshToken || srv.refreshToken }); save();
    return http(srv.url + path, { ...opts, headers: { Authorization: `Bearer ${srv.token}`, ...((opts || {}).headers || {}) } });
  }
}

export const libraries = () => call('/api/Library/libraries');
export const onDeck = () => call('/api/Series/on-deck?PageNumber=1&PageSize=24&libraryId=0', { method: 'POST', body: {} }).catch(() => []);
export const recent = () => call('/api/Series/recently-added-v2?PageNumber=1&PageSize=24', { method: 'POST', body: {} }).catch(() => []);
export async function seriesIn(libraryId, page = 1, size = 60) {
  // Newer Kavita (0.8+): filter v2. Older: the plain list.
  const filter = { id: 0, name: '', statements: [{ comparison: 0, field: 19, value: String(libraryId) }], combination: 1, sortOptions: { sortField: 1, isAscending: true }, limitTo: 0 };
  try { return await call(`/api/Series/all-v2?PageNumber=${page}&PageSize=${size}`, { method: 'POST', body: filter }); }
  catch { return call(`/api/Series/all?libraryId=${libraryId}&PageNumber=${page}&PageSize=${size}`, { method: 'POST', body: {} }); }
}
export const search = (q) => call(`/api/Search/search?queryString=${encodeURIComponent(q)}&includeChapterAndFiles=false`);
export const series = (id) => call(`/api/Series/${id}`);
export const metadata = (id) => call(`/api/Series/metadata?seriesId=${id}`).catch(() => null);
export const volumes = (id) => call(`/api/Series/volumes?seriesId=${id}`);
export const continuePoint = (id) => call(`/api/Reader/continue-point?seriesId=${id}`).catch(() => null);
export const chapterInfo = (chapterId) => call(`/api/Reader/chapter-info?chapterId=${chapterId}&includeDimensions=false`);
export const getProgress = (chapterId) => call(`/api/Reader/get-progress?chapterId=${chapterId}`).catch(() => null);
export const saveProgress = (p) => call('/api/Reader/progress', { method: 'POST', body: p }).catch(() => {});
export const markRead = (seriesId) => call('/api/Reader/mark-read', { method: 'POST', body: { seriesId } });
export const markUnread = (seriesId) => call('/api/Reader/mark-unread', { method: 'POST', body: { seriesId } });
export const nextChapter = (seriesId, volumeId, chapterId) => call(`/api/Reader/next-chapter?seriesId=${seriesId}&volumeId=${volumeId}&currentChapterId=${chapterId}`).catch(() => -1);
export const prevChapter = (seriesId, volumeId, chapterId) => call(`/api/Reader/prev-chapter?seriesId=${seriesId}&volumeId=${volumeId}&currentChapterId=${chapterId}`).catch(() => -1);
export const bookInfo = (chapterId) => call(`/api/Book/${chapterId}/book-info`);
export const bookChapters = (chapterId) => call(`/api/Book/${chapterId}/chapters`).catch(() => []);
export const bookPage = (chapterId, page) => call(`/api/Book/${chapterId}/book-page?page=${page}`);

export const cover = (seriesId, g) => `${SG(g).url}/api/Image/series-cover?seriesId=${seriesId}&apiKey=${SG(g).apiKey}`;
export const chapterCover = (chapterId) => `${S().url}/api/Image/chapter-cover?chapterId=${chapterId}&apiKey=${S().apiKey}`;
export const volumeCover = (volumeId) => `${S().url}/api/Image/volume-cover?volumeId=${volumeId}&apiKey=${S().apiKey}`;
export const pageImage = (chapterId, page) => `${S().url}/api/Reader/image?chapterId=${chapterId}&page=${page}&apiKey=${S().apiKey}&extractPdf=true`;
// Kavita format numbers: 0 image, 1 archive (comic/manga), 2 unknown, 3 epub, 4 pdf
export const isBook = (format) => format === 3;

// Lists merged from several servers come one server after another: put them back in one order
// Kavita's Utc dates come without a time zone mark; read them as UTC, not local time
const utc = (x) => (x ? Date.parse(/[zZ]|[+-]\d\d:\d\d$/.test(x) ? x : x + 'Z') || 0 : 0), loc = (x) => (x ? Date.parse(x) || 0 : 0);
export const newestFirst = (list) => list.sort((a, b) => (utc(b.lastChapterAddedUtc) || loc(b.lastChapterAdded) || utc(b.createdUtc) || loc(b.created)) - (utc(a.lastChapterAddedUtc) || loc(a.lastChapterAdded) || utc(a.createdUtc) || loc(a.created)));
export const lastReadFirst = (list) => list.sort((a, b) => (utc(b.latestReadDateUtc) || loc(b.latestReadDate) || utc(b.lastChapterAddedUtc)) - (utc(a.latestReadDateUtc) || loc(a.latestReadDate) || utc(a.lastChapterAddedUtc)));
