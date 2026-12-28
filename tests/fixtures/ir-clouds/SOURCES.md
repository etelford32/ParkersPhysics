# Infrared cloud fixtures

Real frames from NASA GIBS (public domain), fetched 2026-12-27. Never hand-edit.

- `goes-east-band13.png`: `GOES-East_ABI_Band13_Clean_Infrared`
- `goes-east-geocolor.png`: `GOES-East_ABI_GeoColor`

Both: WMS `gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi`, GetMap 1.3.0, EPSG:4326,
BBOX −60,−135,60,−15, 240 × 240, PNG, TIME 2026-12-27T17:00:00Z.

- `gibs-layers.json`: the layer names in GIBS' WMTS capabilities (EPSG:4326, "best") that day,
  filtered to the products EarthView's clouds use or once asked for.
- `goes-east-scan-line.png`: a 160 × 24 crop (column 700, row 598) of a real 2048 × 1024 global
  band-13 snapshot of the same afternoon, holding one dropped scan line (row 609).
