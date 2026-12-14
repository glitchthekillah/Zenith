# Zenithfin features

What the app does today. Keep this up to date with every change that adds, changes or removes a feature, so new work can start here instead of digging through the code.

Platforms: Windows, Mac, Linux (AppImage, .deb), Android phones and tablets, Android TV and Fire TV. Every build updates itself.

## Servers and accounts
- One server device per Zenith account: every device on the account shares the same Jellyfin device id per server (saved with the synced server sign-in), so new devices never count against device limits.
- Connect several Jellyfin servers, plus Kavita (books, manga, comics) and request sites (Seerr / Jellyseerr / Ask). Content from every server is merged.
- Each server loads on its own: Home, libraries and search show each server's results as they arrive, with a small loading card naming servers still pending.
- Request site (Ask) on the same domain as the Jellyfin server accepts the app's Jellyfin sign-in, so it stays signed in while Jellyfin does.
- Server health dots in Settings (green, yellow for slow or expired sign-in, red for down), checked every 30 seconds.
- Zenith account (accounts.glitchthekillah.com): profiles, pictures, servers and settings sync to every device. Server sign-ins are encrypted on the device with your password.
- Recovery code (download, regenerate), change password, signed-in devices list with sign-out, Manage account link.
- Sign in a phone by QR code from a computer; sign in a TV with a code entered on a signed-in device.
- Profiles: several per device and per account, Who's watching picker, each with its own servers, history and settings.
- Server copies: titles on several servers are matched by TMDB / IMDb / TVDB IDs; "On 3 servers" labels; Watch on (server) buttons.
- Watching on (server) label on cards; shows started on one server carry on from another server.

## Home
- Greeting with Continue watching card, in progress count, requests ready, Your 2026 year in review, Surprise me.
- Banner slideshow with logo art, timer bars, arrows, swipe, hover to pause, heart to add to My list.
- Rows: Continue watching (one card per show, includes next episodes, remove with X and Undo), My list, Because you watched (only titles you really watched), New in (library), Coming soon (next airing episodes: Today, Tomorrow, date).
- Rows scroll to the edge with fades, arrows and page dots; Netflix-style focus on TV.
- Year in review: hours, movies, episodes, busiest month, top shows, favourite genres across servers.

## Browsing and details
- Libraries with backdrop and poster-fan tiles; library grids with filters (loading state) and sorting.
- Movie and show pages show the title logo art (plain text when there is none).
- Search as you type across servers (poster, year, type, rating, watched, servers), keyboard navigation, recent searches. Everything / Movies / Shows / Anime / Books / Manga / Comics filters with grouped sections.
- Detail pages: picture and sound badges (4K, HDR, HDR10+, Dolby Vision, Atmos, 5.1/7.1, CC), cast and crew scroller, Ends at time, ratings.
- Episodes row: season cards with watched progress, opens on the season you're on (Jellyfin next up or Catalogued progress, whichever is further); seasons split into parts on AniList get a card per part; Mark season watched, Mark everything before this as watched, Random episode; episode download button; Keep next 3 downloaded (smart downloads, desktop app, this device only): downloads the next 3 unwatched episodes and deletes watched ones from Downloads/Zenith, checked every 20 minutes.
- Mark watched with Undo. Back and forward buttons (Alt+Left / Alt+Right). Back-to-top button. Own tooltips.
- Right-click menu that fits what you clicked: play, play from start, open, mark watched, add to My list, remove from Continue watching, copy link, player controls, back, forward, reload, Home, Settings.

## Player
- When a video ends with nothing up next, the player stays on the last frame (Play restarts) instead of closing.
- Playback error screen: Try again, Close, Open in your video player (local files), Report this problem (sends codecs, container, player path, convert info, error codes; no paths).
- Direct play of the original file first; if the device can't play it, the server converts only what's needed (audio only when possible, surround kept up to 5.1) and resumes at the same spot. Info panel says direct play, direct stream or transcoding.
- Linux: embedded native video surface (MKV, image subtitles), GStreamer bundled in the AppImage, automatic buffer tuning.
- Windows: optional native audio output so app-window screen shares include sound (Settings > Playback).
- Resume where you left off, audio and subtitle tracks (remembered per show), ASS/SSA subtitles cleaned to dialogue, playback speed.
- Skip intro, skip recap, skip credits with a 10 second countdown to the next episode (off in Settings > Playback); skip credits keeps playing when something comes after the credits.
- Scene after the credits: notice and "Skip to the scene" for movies tagged with a stinger.
- Up next card with countdown bar; skip button stacks above it. Fullscreen kept across episodes.
- Sleep timer (after this episode, 15 / 30 / 60 minutes). Still watching? check after 3 episodes.
- Skip distance setting (1 to 60 seconds), keyboard shortcuts (press ?), media keys, scroll to change volume.
- Picture in picture with a placeholder screen, mini player, fullscreen hides the title bar.
- Paused button per style (Zenith liquid pool, Marathon / Phantom / Codec / Atelier ring designs), follows the colour scheme; Play button animations setting (auto off on slow machines and TV boxes, plain button instead).
- Intro / outro markers on a rail under the seek bar; seek preview.
- Stalled streams reload on their own; clear errors instead of endless loading.

## Music
- Music tab: albums, artists, songs, playlists, search. Spotify-style layout (Your Library, page, Now playing panel). Pulls from every connected Jellyfin server at once; each song plays and reports from its own server.
- Gapless playback, shuffle, repeat, queue (your additions first, Next from, Recently played), volume, media keys and lock screen controls.
- Now playing full screen with timed lyrics (from Jellyfin, tags or .lrc files).
- Playlists saved on Jellyfin; Zenith playlists that mix server songs and local files. Liked Songs.
- Save button on every song and in the player bar: + saves to Liked Songs, then a check opens Add to playlist (search, new playlist, Saved in, tick to add or remove).
- Your Library: every album and playlist from every server and this computer, a search bar, sorted by last listened, up to 5 pins (Liked Songs always pinned).
- Servers that block direct file reads (no CORS) still play: songs stream through a plain audio element.
- Album pages show where the album lives: the server's name, or this computer.
- Right-click on songs and albums: play next, add to queue, add to playlist, go to album or artist.
- Plays count on Jellyfin and in Catalogued listening history (with now playing). Music pauses when a video starts.

## Local files (Windows, Mac, Linux)
- Settings, Servers: a signed-out request site or Seerr shows Sign in again (address and name filled in).
- Local files and library lists sort in natural order (Week 2 before Week 10).
- Local videos show a preview still (made in the background, kept on the computer) and play a short muted clip on hover.
- Local files: search bar that filters the open tab (movies, shows, music, videos) as you type; the search carries across tabs.
- Files the built-in player cannot decode are converted on the fly with ffmpeg (downloaded once into the app data folder on Windows and Mac; PATH ffmpeg on Linux), with seeking.
- Pick folders; Movies, TV shows, Music, Videos, Folders. Movies by name and year, episodes by S02E05 or Season folders, songs by tags.
- TMDB posters and titles when signed in; finishing marks it watched on Catalogued.
- Full video player for local files with side subtitle files; open in your own player if a format won't play. Read-only: files are never changed.

## Reading and requests
- Kavita books, manga and comics (including Kavita site sign-in on Android). Read tabs are one per kind of library (Kavita library type) with every server's matching libraries together, A to Z; merged shelves are sorted newest first / last read first.
- Requests: detail pages with ratings, trailer, cast, crew, release info, budget and box office; pick which request server; per-server status; falls back to another server when one is down.

## Catalogued (Zenith Catalogued)
- Catalogued tab: profile, up next in shows you watch, your lists (search, sort, genre filter), listening stats (top artists / albums / songs, plays by month, streak, recent and loved, any time range).
- Full editor: status, score with stars, progress, dates, rewatches, per-season scores (and per part for split seasons), notes, spoilers, private, favourite; show banner in the header.
- Rate button on movies and shows; finishing something asks for a rating; finishing marks it watched automatically.
- Your rating on posters with stars ("Rated so far" when only some seasons are rated).
- Mature games and anime blurred with a reveal button (setting).

## Look and feel
- Styles: Zenith, Marathon, Phantom, Codec, Atelier, each with light and dark; Marathon accents. Frostfall (Christmas; the default style from December 1 to 25 unless Zenith is picked during the season; paused button is snowballs packing into a big snowball with a coal play button, which melts and shatters on resume): its own snowfall background (grey-blue clouds, falling snow), boxes styled as frosted windows (thick wooden frame, grain and plank seams generated per box, wood picked in Settings from Minecraft wood colours with dark oak as default, hover is a breath on the window (frost melts from the centre, warm lamplight glows through; nothing moves), "You rated" as a framed plaque with five kinds of ice-crystal stars picked at random, episode rows that thaw on hover (row frost clears, the still melts and lights up, a warm glow rises behind the text), frost freezing inward from the edges, clear centre) with snow settled on every panel, card and button (a smooth pillow, thickest in the middle, rounded ends, a soft lip over the edge, random per item, attached to its element), berry red accent, dark only.
- Backgrounds: Liquid (default), Aurora, Nebula, Silk, Embers, Contours, Rays, Halftone, Showcase, your picture, a title, a solid colour; live previews.
- Lighter effects, Moving background, Minimal look; automatic switch when frame rate is low; Calibrate for this computer (15 second test with Undo).
- Glass panels, themed slim scrollbars, blurred image placeholders, calm page loading.

## TV
- Android TV / Fire TV layout with left menu rail, big title area, focus ring, remote Back handling, remote playback keys (OK, Left / Right skip, Up / Down controls), shelf memory.

## Other
- Discord status. Crash reports (Ask / Always / Never), anonymous.
- Settings > Check now for updates.

## Not built yet (ideas)
- Watch together (synced playback with friends).
- Kids profiles (rating limits, simpler home, bedtime).
- Subtitle tools: auto-sync, fetch missing subtitles, translate.
- Phone as a remote for the TV or computer app.
- Scene search by spoken line.
- "Previously on" recap note when you come back to a show; per-show intro skipping.
