# data/exoplanets — sources

## catalog.json

**What:** every confirmed planet in the Open Exoplanet Catalogue that orbits a single
star with a known effective temperature, has an orbit (semi-major axis, or a period
plus a host mass) and a size (mass or radius) — 4,563 planets around 3,438 stars,
including the Solar System's own planets (the calibration rows).

**From:** `systems.xml.gz` in [OpenExoplanetCatalogue/oec_gzip](https://github.com/OpenExoplanetCatalogue/oec_gzip),
retrieved 2026-11-30, SHA-256 `1d3a0ec64f00f269fffe6be43a080d45bddcd05ef156c3012780c29f38b3b701`.
The NASA Exoplanet Archive did not answer from the build machine; the OEC export did.

**Cite:** Rein, H. 2012, *A proposal for community driven and decentralized
astronomical databases and the Open Exoplanet Catalogue*, arXiv:1211.7121.
The catalogue is distributed by its maintainers for open use (the repository states
an MIT licence; not re-checked at build time — confirm before any commercial reuse).

**Built by:** `node scripts/build-exoplanet-catalog.mjs --gz <systems.xml.gz>`
(without `--gz` it downloads). The bake REFUSES a source whose SHA-256 differs from
the pin until it is moved on purpose with `--accept-new`; `--check` compares the
committed file byte-for-byte. Never hand-edit `catalog.json`.

**What is left out, and counted in the file's `source.skipped`:** circumbinary
planets (no single host whose light the kernel can model), hosts with no
temperature, planets with no orbit or no size, and anything not on the
"Confirmed planets" list.

**Units are the catalogue's** (Jupiter masses and radii, solar masses and radii,
K, days, AU, pc, Gyr). `js/exoplanet/catalog.js` converts to Earth units ONCE,
with ratios taken from the catalogue's own Earth row.

**Measured vs modelled:** the file carries only what the catalogue publishes. A mass
typed `msini` is a minimum. Everything the page shows beyond these columns is
computed by `js/exoplanet/model.js`, which labels each number measured / derived /
modelled / assumed.
