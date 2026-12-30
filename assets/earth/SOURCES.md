# assets/earth — the homepage hero's Earth texture set

Built by `scripts/build-hero-earth-textures.py` from the example images shipped
in the `three-globe@2.31.0` npm package — **the same four images `earth.html`
already loads at runtime from unpkg** (`js/earth-skin.js` `EARTH_TEXTURES`).
Self-hosting them for the hero adds no new imagery to the site; it removes a
third-party CDN from the top of the homepage and lets the files be resized and
re-encoded for the hero's ~190 px disc.

| File | Size | Content | Upstream |
|------|------|---------|----------|
| `day-1k/2k/4k.webp` | 80 / 252 / 810 KB | NASA Blue Marble: cloud-free surface reflectance composite with bathymetry (sRGB) | `earth-blue-marble.jpg` (4096×2048) — NASA Visible Earth, public domain |
| `lights-1k/2k.webp` | 15 / 60 KB | City lights only, extracted from the red channel (see the builder's header for the measured floor) | `earth-night.jpg` (4096×2048) — NASA Earth at Night, public domain |
| `water-1k/2k.webp` | 6 / 15 KB | Binary water mask (oceans, lakes, major rivers), lossless | `earth-water.png` (1600×800) |
| `relief-1k/2k.webp` | 14 / 42 KB | Normalised elevation, sea = 0 | `earth-topology.png` (2048×1024) |

The water and relief maps' original provenance is whatever the three-globe
example set credits; they were already in production on `earth.html` before
this copy existed. Verify both on a networked machine if the licence ever needs
to be stated precisely (the build environment cannot reach NASA or GitHub).

## What the hero claims with them (the Mars rule)

**The map is ARCHIVAL, the view is LIVE.** Blue Marble is a years-old cloud-free
composite and the lights are a composite night, so neither shows the present
surface. What is live is the geometry: `js/hero-earth.js` turns the globe so
the REAL sub-solar point faces the scene's Sun, which puts the terminator, the
lit continents, the lights that are on and the seasonal tilt of the poles where
they really are right now.

## Tiers (`js/hero-earth.js` `TEXTURE_TIERS` / `pickTextureTier`)

| Tier | Files | Total | When |
|------|-------|-------|------|
| `boot` | day-1k + water/lights/relief-1k | ~115 KB | always first; the entrance waits for it (capped) |
| `hd`   | day-2k + water/lights/relief-2k | ~369 KB | swapped in after the entrance starts |
| `uhd`  | day-4k + the 2k aux maps | ~927 KB | only when the resting disc needs > 2k texels across its equator and the visitor is not on save-data or a phone |

Rebuild after changing the builder: `npm pack three-globe@2.31.0`, extract
`package/example/img`, then `python3 scripts/build-hero-earth-textures.py <dir>`.

## `relief16-5m.bin.gz` + `relief16-5m.json` — EarthView's global relief (SRTM15+)

Built by `scripts/build-earth-relief-srtm15.py` from **SRTM15+ V2.7** (Tozer, B., Sandwell, D. T.,
Smith, W. H. F., et al. 2019, *Earth and Space Science* 6, doi:10.1029/2019EA000658), the same
pinned file the sea-floor bake reads (`scripts/build-seafloor-srtm15.py`), public domain per its
README. 4320×2160 cells of 5′; each is the mean of its 20×20 15″ cells with every cell below sea
level counted as 0 (the convention of the 8-bit `earth-topology.png` it replaces on `earth.html`),
in whole metres, rows north to south. Read by `js/earth-relief.js`; only `earth.html` loads it
(the hero and every other page keep the 8-bit maps above). Rebuild:
`python3 scripts/build-earth-relief-srtm15.py --raw <dir with SRTM15_V2.7.nc> [--download]`;
`--check` reproduces both files byte for byte.

## `sea-2k.webp`, `lights-bm.webp` + `earthview-maps.json` — EarthView's sea and city lights (NASA GIBS)

Built by `scripts/build-earthview-maps.py --raw <dir>` (needs numpy, Pillow and gibs.earthdata.nasa.gov;
about a minute and a half, 125 MB of inputs, every one's sha256 in the json; `--check` reproduces all three
files). Only `earth.html` loads them (`js/earth-sea-night.js`); if one fails, the old map stays.

- **The sea** (2048×1024, sRGB, 80 KB): its measured colour without cloud, from 52 weekly true-colour
  pictures by VIIRS on NOAA-20 (July 2025 to June 2026). Blue Marble's sea is a drawn depth chart. Near
  land and shallower than 100–200 m the colour is what was seen (banks, silt); in the open sea cloud and
  haze residue is taken off by its red and the rest smoothed over about a degree; poleward of 62–70° one
  cold-water colour stands in, because no look there is clear. The stretch NASA applies to the picture is
  undone from a curve quoted from memory (`verified` false).
- **City lights** (4096×2048, one channel, 226 KB): NASA's Black Marble, **a 2016 picture**, with its blue
  moonlit ground taken out. Close in the page reads the same layer live at up to 500 m a pixel.

NASA imagery is in the public domain; the page credits it.

## Close-up elevation — Copernicus DEM GLO-30 (not baked; read live)

EarthView's 3D terrain takes its heights from **Copernicus DEM GLO-30** at tile zoom 8 and finer
(`js/glo30.js` through `/api/elevation/glo30`), read by HTTP range straight from the public
cloud-optimised GeoTIFFs on `copernicus-dem-30m.s3.amazonaws.com` — nothing is stored in this
repository except the test fixture `tests/fixtures/glo30/` (the first 597,064 bytes of one real file).
Where a 1° square has no file (open sea, withheld areas) the AWS Terrain Tiles fill in, and the
readout says how many vertices each source drew. Heights are GLO-30's own (EGM2008 geoid, a
surface model: tree canopy and buildings included).

Credit (shown in the readout, in full on hover): *produced using Copernicus WorldDEM-30 © DLR e.V.
2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European
Union and ESA; all rights reserved.*
