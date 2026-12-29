# Sgr A* spike

Scratch-quality scripts behind the measured numbers in `SGR_A_STAR_PLAN.md`. Nothing on the site imports them.

- `node scripts/sgra_spike/checks.mjs` — angular scale, shadow width against √27, orbital periods (4 s)
- `node scripts/sgra_spike/fit.mjs 0.94 150 0.7 2` — fit the plasma model at one spin and inclination (52 s)
- `node scripts/sgra_spike/stars.mjs` — star positions today from GRAVITY 2024, beside our WASM
- `python3 -I scripts/sgra_spike/read_uvfits.py DIR out.json`, then `node scripts/sgra_spike/compare_eht.mjs out.json` — the model and three controls against the EHT's measurements (5 s)

`DIR` is `data/SGRA_2017` from <https://zenodo.org/records/10004402>, a copy of the EHT release 10.25739/m140-ct59. The data are not committed here.
