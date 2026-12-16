# Heelsville

A browser-playable 3D sim of UNC Chapel Hill's campus, built from real OpenStreetMap data, with real building heights (Overture Maps) and real terrain elevation (AWS Terrain Tiles / USGS 3DEP). Inside campus, the ground comes from UNC's own surveyed planimetrics: every sidewalk with its real surface (brick, concrete, flagstone), plus steps, curbs, lots, walls, fences, light poles, benches, the campus tree inventory and official floor counts.

**Status:** Checkpoint 3 plus the UNC survey pass. Walk the campus in third person (WASD, drag to look, wheel zoom, Space jump, Shift sprint; `?debug` shows fps). Story counts in `scripts/data/building-stories.json` are hand-curated; corrections welcome. The full README comes at the end of the build.

```bash
npm install
npm run dev        # http://localhost:5173
npm run fetch-osm  # regenerate public/data/campus.json + terrain.bin (uses .cache/ if present; add -- --refresh)
npm run fetch-unc  # regenerate public/data/unc.bin + unc.json from UNC GIS (run after fetch-osm; add -- --refresh)
python3 scripts/fetch-overture-heights.py   # optional: refresh building heights (pip install duckdb)
```

Map data © OpenStreetMap contributors (ODbL). Building heights © Overture Maps Foundation. Elevation: Mapzen/AWS Terrain Tiles (USGS 3DEP). Campus planimetrics, light poles, benches, tree inventory and building records: UNC-Chapel Hill Facilities GIS (gismaps.unc.edu: Simple_Planimetrics, PublicLights, Features, UNCOpenData). UNC's open-data hub lists no license for these layers; fine for a personal project, but ask UNC before redistributing them.
