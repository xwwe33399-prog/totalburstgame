# TOTALBURST TUFF GAME

Static Three.js FPS prototype with the supplied industrial map and player image. Every game file and asset is stored in this repository root, so it can be published directly with GitHub Pages.

## Play locally

1. Open a terminal in this folder.
2. Run `python -m http.server 8000` (or `py -m http.server 8000`).
3. Open `http://localhost:8000`.

Controls: **W A S D** move, **mouse** aims, **left click** fires, **R** reloads, **Space** jumps, **Ctrl** crouches, **Shift** slides, **Z** toggles first/third person, and **Esc** opens pause/settings. Click **PLAY** to start.

## Supabase multiplayer setup

The project URL and publishable key are already in `config.js`. The browser does not contain a database password or a service-role key.

1. In Supabase, enable **Anonymous Sign-Ins** under Authentication settings.
2. Run `setup.sql` once in the Supabase SQL Editor.
3. In Realtime settings, disable public channel access so the private lobby policies apply.
4. Refresh the game. The lobby will then support presence, player movement, saved chat history, spatial sound events, ping, and the leaderboard.

The SQL gives authenticated players access to their own stats and lets signed-in players read the leaderboard. Kills/deaths are prototype client reports and are not cheat-proof; a production competitive game would validate them server-side.

## Audio and player feedback

- 3D HRTF audio positions footsteps, slides, shots, reloads, and UI sounds around the listener. Remote sounds use a quieter mix. Rain audio crossfades between outdoor and indoor loops.
- Walking cycles through `step0.mp3` to `step3.mp3`; crouching is slower and silent; Shift starts a short slide.
- The player PNG is used for the favicon, menu portrait, and third-person avatar.
- Kill, death, headshot, and rain audio files are included in the repository root.
- Pause settings include mouse sensitivity, separate sound levels, and a fullscreen toggle. Hits show a hit marker; map impacts leave small temporary bullet marks.

## GitHub Pages

Upload this folder's contents to a repository root and select **Settings → Pages → Deploy from a branch → main → /(root)**. The site uses Three.js and Supabase's JavaScript client from CDNs, so players need an internet connection.

