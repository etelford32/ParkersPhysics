# Visible-cloud fixtures

Real pictures, never hand-edit. Crops (`boxes.json`: columns and rows) of 2048 × 1024
whole-globe pictures from NASA GIBS (public domain) and NOAA (public domain), fetched 2026-12-28.
GIBS: `gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi`, GetMap 1.3.0, EPSG:4326, PNG.

| File | What | When |
|---|---|---|
| `pacific-ir`, `-vis` | `GOES-East_ABI_Band13_Clean_Infrared`, `…Band2_Red_Visible_1km` | 2026-12-26 19:00 UTC |
| `pacific-night-ir` | the same infrared layer | 2026-12-27 07:00 UTC |
| `himawari-ir` | `Himawari_AHI_Band13_Clean_Infrared` | 2026-12-26 13:00 UTC |
| `*-composite` | NOAA GMGSI (LW, VIS) through `api/imagery/gmgsi.js` | 2026-12-26 13:00 UTC |
| `*-albedo` | `MODIS_Combined_L3_Black_Sky_Albedo_Daily` | 2026-12-26 |
| `*-sea` | `GHRSST_L4_MUR25_Sea_Surface_Temperature` | 2026-12-26 |
| `*-mask`, `pacific-night-mask` | `VIIRS_NOAA20_Clear_Sky_Confidence_Day` / `_Night`: NASA's own cloud mask, the judge | day 2026-12-26, night 2026-12-27 |

NOAA-20 passes at about 13:30 and 01:30 local time: 19:00 and 07:00 UTC off South America are
within half an hour of it; over Africa at 13:00 UTC the pass is 0–3 hours away.
