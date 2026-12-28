# Heelsville

A browser-playable 3D sim of UNC Chapel Hill's campus, built from real OpenStreetMap data, with real building heights (Overture Maps) and real terrain elevation (AWS Terrain Tiles / USGS 3DEP). Inside campus, the ground comes from UNC's own surveyed planimetrics: every sidewalk with its real surface (brick, concrete, flagstone), plus steps, curbs, lots, walls, fences, light poles, benches, the campus tree inventory and official floor counts.

**Status:** Checkpoint 6. A title screen, then walk the campus or fly it as the ram, with four quests, a minimap and fast travel. Progress saves in your browser. Plays on phones and tablets with touch controls.

| Key | Walking | As the ram |
| --- | --- | --- |
| WASD / arrows | move | A/D turn and bank, W throttle, S hover |
| Shift | sprint | boost |
| Space | jump | climb |
| C | | dive |
| F | become the ram | land |
| E | interact | |
| M | map (tap a discovered landmark to fast-travel) | |
| Q | quest list | |
| Esc / P | pause | pause |

Drag to look, wheel to zoom. Quests: drink from the Old Well, ring the Bell Tower (within two minutes of the hour it plays the Westminster chime and strikes the hour), rush Franklin Street from the Smith Center (timed; best time saved), and find all 13 landmarks. Add `?debug` for fps and draw calls, or `?skiptitle` to jump straight in. Story counts in `scripts/data/building-stories.json` are hand-curated; corrections welcome.

**On a phone or tablet:** put your left thumb down anywhere in the lower-left to get a joystick (push it all the way to sprint). Drag anywhere else to look, and pinch to zoom. The buttons on the right are Jump (Climb as the ram), Ram/Land, Use (it glows when something is in reach), and, as the ram, Dive and Boost. Tap the minimap for the full map. To try it from a phone on the same Wi-Fi, run `npm run dev -- --host` and open the Network URL it prints.

**Pause and settings.** Esc, P or the brass button beside the minimap pauses everything: the world, the clock and the sound. The game also pauses itself when you switch tabs. The pause menu has sound on/off, graphics (Auto, High or Low; Auto means High on desktop and Low on phones, and a change reloads the page) and a progress reset that asks twice. Settings are saved separately from progress. Whatever the setting, the resolution adapts: if the frame rate stays under 45 it steps the pixel ratio down, and it steps back up after a stretch above 57, but never to a level that has already proved too slow. `?debug` shows the current step. If the browser has no WebGL 2, or the map can't load, the title card says so instead of leaving a blank page.

**How it looks.** A low golden-hour sun (warm key light with soft shadows) and a cool sky bounce. Ambient light comes from the sky itself as an environment map. Haze is exponential and thickens in the valleys. Every surface is PBR with procedural weathering: albedo blotching, varied roughness and fine bump detail in world space. Brick paths have mortar relief, Franklin Street's asphalt has damp patches, and windows reflect the sky. Contact shading comes from geometry rather than the screen: walls, trunks, posts and legs darken near the ground, the ground is shaded under trees and beside buildings, and a soft pool follows the player. It looks the same on every GPU and costs almost nothing. On desktop the frame goes through an HDR pipeline: bloom only from light sources (lamp globes, the sun, the bonfire), ACES filmic tone mapping, a gentle grade, a vignette and film grain. Phones get the same lighting and materials without the post-processing pass, and only buildings, props and people cast shadows there. The world moves: trees sway in gusts, lamps breathe (a few have a tired ballast), and dust catches the light when you face the sun. You feel your steps, landings and the bell. The HUD borrows from things on campus: bronze landmark plaques, wayfinding-sign lettering and the Kenan scoreboard. The old screen-space AO is still there behind `?ssao` (`?ssao&aoview` shows its buffer). `?noao`, `?nopost`, `?noshadow`, `?nofog`, `?nobump`, `?noweather`, `?nodetail` and `?nograin` switch individual effects off when you're chasing a rendering problem.

```bash
npm install
npm run dev        # http://localhost:5173
npm run fetch-osm  # regenerate public/data/campus.json + terrain.bin (uses .cache/ if present; add -- --refresh)
npm run fetch-unc  # regenerate public/data/unc.bin + unc.json from UNC GIS (run after fetch-osm; add -- --refresh)
python3 scripts/fetch-overture-heights.py   # optional: refresh building heights (pip install duckdb)
```

**Deploying.** `.github/workflows/deploy.yml` builds the game and publishes `dist/` to GitHub Pages on every push to `main`. One-time setup: in the repo, go to Settings → Pages → Build and deployment and set **Source: GitHub Actions**. Don't use "Deploy from a branch": that serves the unbuilt source, and the page stays blank. The site is then at `https://<user>.github.io/heelsville/`.

Map data © OpenStreetMap contributors (ODbL). Building heights © Overture Maps Foundation. Elevation: Mapzen/AWS Terrain Tiles (USGS 3DEP). Campus planimetrics, light poles, benches, tree inventory and building records: UNC-Chapel Hill Facilities GIS (gismaps.unc.edu: Simple_Planimetrics, PublicLights, Features, UNCOpenData). UNC's open-data hub lists no license for these layers; fine for a personal project, but ask UNC before redistributing them.
