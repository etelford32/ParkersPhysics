# data/cosmic-web — real galaxies from DESI Data Release 1

Written by `scripts/build-cosmic-web.py` (never hand-edit; `--check` reproduces
the bytes) and `scripts/build-cosmic-web-measured.mjs` (`measured.json`).

| File | What it holds |
|---|---|
| `sheet.bin.gz` | every BGS galaxy within 50 Mly of the plane of Earth's equator, z 0.01–0.5 |
| `volume.bin.gz` | BGS galaxies with r < 19.5 and M_r < −19 (no K-correction) out to 1.45 Gly, whole footprint: a constant density with distance |
| `deep.bin.gz` | LRG, ELG and QSO within 100 Mly of the same plane, z 0.4–3.5 |
| `voids.bin.gz` | DESIVAST VoidFinder: the largest empty sphere in each of 3,765 voids |
| `map.bin.gz` | 6,000 of all 11,256,587 objects, drawn by a seeded lot, for `galactic-map.html` |
| `index.json` | sources with sha256, byte layout, cosmology, sky gaps, the colour ridge, the finger |
| `measured.json` | DERIVED: every number `cosmic-web.html` quotes, and its landmarks |

**Source.** `s3://desidata/dr1/survey/catalogs/dr1/LSS/iron/LSScats/v1.5/`
(clustering catalogues) and `s3://desidata/dr1/vac/dr1/desivast/v1.0/`. Every
file is checked against the sha256 DESI publishes beside it.

**Licence.** CC BY 4.0. The DR1 paper (arXiv:2503.14745, §"Data Access") asks
for a citation of the paper AND the complete text of the DESI acknowledgement;
both are on `cosmic-web.html`. Voids: Douglass et al., arXiv:2411.00148.

**Byte layout.** Per section, sorted by right ascension, big-endian byte planes:
RA 24 bit over 0–360°, Dec 24 bit over ±90°, z 16 bit over 0–`zMax`, then (sheet
and volume) one byte of colour and one of crowding. Reader: `js/cosmic-web.js`.
