"""
Optional enrichment: real building heights from Overture Maps
(many US heights are lidar-derived), joined to OSM buildings by OSM id.

    pip install duckdb
    python3 scripts/fetch-overture-heights.py

Writes scripts/data/overture-heights.json  ({"way/123": [14.2, 4], ...} = [height m | null, floors | null]), which
scripts/osm-to-campus.ts picks up automatically. Overture data: CDLA-Permissive-2.0 / ODbL.
"""
import json, os, re, duckdb

RELEASE = os.environ.get("OVERTURE_RELEASE", "2026-11-18.0")
S, W, N, E = 35.895, -79.063, 35.918, -79.037  # keep in sync with BBOX in osm-to-campus.ts
OUT = os.path.join(os.path.dirname(__file__), "data", "overture-heights.json")

con = duckdb.connect()
con.execute("INSTALL spatial; LOAD spatial; INSTALL httpfs; LOAD httpfs;")
# anonymous access to the public bucket
con.execute("SET s3_region='us-west-2'; SET s3_access_key_id=''; SET s3_secret_access_key=''; SET s3_session_token='';")
rows = con.execute(f"""
WITH b AS (
  SELECT sources, height, num_floors
  FROM read_parquet('s3://overturemaps-us-west-2/release/{RELEASE}/theme=buildings/type=building/*', hive_partitioning=1)
  WHERE bbox.xmin > {W - 0.002} AND bbox.xmax < {E + 0.002} AND bbox.ymin > {S - 0.002} AND bbox.ymax < {N + 0.002}
)
SELECT sources[1].record_id, height, num_floors FROM b
WHERE sources[1].dataset = 'OpenStreetMap' AND (height IS NOT NULL OR num_floors IS NOT NULL)
""").fetchall()

out = {}
for rec, h, floors in rows:
    m = re.match(r"^([nwr])(\d+)", rec or "")
    if not m:
        continue
    key = {"n": "node", "w": "way", "r": "relation"}[m.group(1)] + "/" + m.group(2)
    out[key] = [round(float(h), 1) if h is not None else None, int(floors) if floors else None]

os.makedirs(os.path.dirname(OUT), exist_ok=True)
json.dump(out, open(OUT, "w"), separators=(",", ":"), sort_keys=True)
print(f"Wrote {OUT}: {len(out)} buildings with heights (release {RELEASE})")
