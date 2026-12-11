# Heelsville

A browser-playable 3D sim of UNC Chapel Hill's campus, built from real OpenStreetMap data, with real building heights (Overture Maps) and real terrain elevation (AWS Terrain Tiles / USGS 3DEP).

**Status:** Checkpoint 3, walk the campus in third person (WASD, drag to look, wheel zoom, Space jump, Shift sprint; `?debug` shows fps). Story counts in `scripts/data/building-stories.json` are hand-curated; corrections welcome. The full README comes at the end of the build.

```bash
npm install
npm run dev        # http://localhost:5173
npm run fetch-osm  # regenerate public/data/campus.json + terrain.bin (uses .cache/ if present; add -- --refresh)
python3 scripts/fetch-overture-heights.py   # optional: refresh building heights (pip install duckdb)
```

Map data © OpenStreetMap contributors (ODbL). Building heights © Overture Maps Foundation. Elevation: Mapzen/AWS Terrain Tiles (USGS 3DEP).
