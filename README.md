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

Drag to look, wheel to zoom. Quests: drink from the Old Well, ring the Bell Tower (within two minutes of the hour it plays the Westminster chime and strikes the hour), rush Franklin Street from the Smith Center (timed; best time saved), and find all 13 landmarks. Add `?debug` for fps and draw calls, or `?skiptitle` to jump straight in. Story counts in `scripts/data/building-stories.json` are hand-curated; corrections welcome.

**On a phone or tablet:** put your left thumb down anywhere in the lower-left to get a joystick (push it all the way to sprint). Drag anywhere else to look, and pinch to zoom. The buttons on the right are Jump (Climb as the ram), Ram/Land, Use (it glows when something is in reach), and, as the ram, Dive and Boost. Tap the minimap for the full map. To try it from a phone on the same Wi-Fi, run `npm run dev -- --host` and open the Network URL it prints.

```bash
npm install
npm run dev        # http://localhost:5173
npm run fetch-osm  # regenerate public/data/campus.json + terrain.bin (uses .cache/ if present; add -- --refresh)
npm run fetch-unc  # regenerate public/data/unc.bin + unc.json from UNC GIS (run after fetch-osm; add -- --refresh)
python3 scripts/fetch-overture-heights.py   # optional: refresh building heights (pip install duckdb)
```

Map data © OpenStreetMap contributors (ODbL). Building heights © Overture Maps Foundation. Elevation: Mapzen/AWS Terrain Tiles (USGS 3DEP). Campus planimetrics, light poles, benches, tree inventory and building records: UNC-Chapel Hill Facilities GIS (gismaps.unc.edu: Simple_Planimetrics, PublicLights, Features, UNCOpenData). UNC's open-data hub lists no license for these layers; fine for a personal project, but ask UNC before redistributing them.
