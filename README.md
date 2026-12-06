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

`setup.sql` also creates `public.map_bullet_holes`. New bullet impacts are broadcast live and saved there, so they remain on the map across refreshes and when the lobby is empty. The table allows public reads and signed-in inserts; players cannot edit or delete saved marks.

`setup.sql` also creates the shared `player_builds` table and build RPCs. Existing Supabase projects need the included `build_system_migration.sql` applied once; fresh projects can run the full `setup.sql` once. The database enforces 50 placements per player per rolling hour, records 150 HP and repair snapshots, and removes attached builds when their support breaks.

## Audio and player feedback

- 3D HRTF audio positions footsteps, slides, shots, reloads, and UI sounds around the listener. Remote sounds use a quieter mix. Rain audio crossfades between outdoor and indoor loops.
- Walking cycles through `step0.mp3` to `step3.mp3`; crouching is slower and silent; Shift starts a short slide.
- Choose the pistol, shotgun, or minigun in the main menu. Their damage, ammo, reload time, and shot delay are shown there. Hold left click with the minigun; right click aims. All three have recoil, and shotgun pellets make separate marks.
- The player PNG is used for the favicon, menu portrait, and third-person avatar.
- Kill, death, headshot, and rain audio files are included in the repository root.
- Pause settings include mouse sensitivity, FOV, FPS cap, performance mode, separate sound levels, and a fullscreen toggle. Performance mode reduces rendering load and caps rendering at 60 FPS, but cannot guarantee 60 FPS on every device. Hits show a hit marker; deaths start a short kill cam with respawn and weapon-change options.
- Press **B** to build and use **1/2/3** for wall/floor/ramp; click or tap **PLACE** to set a green preview. Red previews are blocked or unsupported. Nearby builds use **G** to open repair; walls also use **M** to move and **T** to rotate, with **H** to repair. Mobile has a BUILD button and placement controls.
- Server time sets the shared day/night and rain cycle. Lobby music continues at one-third volume while playing and returns to menu volume in the pause menu.

## GitHub Pages

Upload this folder's contents to a repository root and select **Settings → Pages → Deploy from a branch → main → /(root)**. The site uses Three.js and Supabase's JavaScript client from CDNs, so players need an internet connection.

The loading screen tracks bytes downloaded for the industrial map, all three weapon models, and the player portrait. It waits for those files and the lobby connection attempt before showing the menu; if the lobby cannot connect, it reports offline and continues in offline mode. Models and audio are saved in the browser Cache Storage, and the service worker caches the site's same-origin files for later visits. The browser only enables this persistent cache on HTTPS sites such as GitHub Pages (or on localhost).
