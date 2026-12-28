/**
 * validation-receipts.js — what validation.html claims, and WHERE each number comes from
 * ══════════════════════════════════════════════════════════════════════════════════════
 * PURE. The validation record (2026-12-20, the "physics you can check" re-brand) is
 * DATA-DRIVEN: no number on the page is typed. Each receipt names
 *
 *   gate     the test in tests/ that pins it. scripts/build-validation.mjs --measure RUNS
 *            it; a receipt whose gate fails is recorded as failing and the page says so.
 *   read     how its values are taken from that run:
 *              { measure: ['key', …] }      `MEASURE key value` lines the test prints
 *              { re, keys: [...] }          capture groups of a line the test prints
 *              { re, keys: [k], all: true } every match of a global regex → an array
 *   data     OR a baked data file the gate pins (path → function of the parsed JSON)
 *   result   values → the sentence on the page (HTML; values only — never retype one)
 *   status   values → 'match' | 'range' | 'fit' | 'behind'. Where a verdict follows
 *            from the numbers (a baseline beats us, a coverage is short) it is COMPUTED,
 *            so a change in the measurement can move a receipt between sections.
 *   chart    (optional) data → a chart spec drawn by js/validation-page.js
 *
 * A read that matches nothing FAILS the build (scripts/build-validation.mjs): a reworded
 * test message must never turn into a silently missing number. Add a receipt only with a
 * gate behind it; a claim no test reproduces does not go on the page (the 2026-12-20
 * hand-typed draft carried two such rows — the real-data GEO and L1 fusion skills — and
 * they were removed for that reason).
 */

export const STATUS = Object.freeze({
    match:  'Matches the reference',
    range:  'Within range · caveats stated',
    fit:    'Fitted, not predicted',
    behind: 'Behind or unproven',
});

/** Number formatting shared by the receipts and the page. */
export function num(v, digits = 2) {
    if (!Number.isFinite(v)) return '—';
    const a = Math.abs(v);
    if (a !== 0 && (a < 1e-3 || a >= 1e6)) {
        const [m, e] = v.toExponential(1).split('e');
        return `${m}×10<sup>${Number(e)}</sup>`;
    }
    return v.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}
const minus = (s) => String(s).replace(/^-/, '−');
const n = (v, d) => minus(num(v, d));

export const GROUPS = Object.freeze([
    { id: 'orbits', title: 'Orbits and time',
      sub: 'Every orbit on the site is propagated, not animated. These are measured against the references professionals use.' },
    { id: 'earth', title: 'The solid Earth',
      sub: 'Interior, plates and the sea floor are built from published datasets and checked against independent oracles, never against themselves.' },
    { id: 'planets', title: 'Planets, moons and impacts',
      sub: 'Closed-form physics, checked against the planets and events it has to reproduce.' },
    { id: 'sun', title: 'The Sun and space weather',
      sub: 'Forecasts are locked before the event and scored after it, on real arrivals.' },
    { id: 'weather', title: 'Weather and climate',
      sub: 'Skill is quoted out of sample, beside a control that knows nothing about the forecast.' },
    { id: 'deep', title: 'Deep space', sub: '' },
]);

// Short x labels for the orbit ladder chart, keyed by the baked rung id (the data's
// own labels are sentences and collide on an axis).
const RUNG_SHORT = { earth: 'Earth’s shape', planets: '+ planets', relativity: '+ relativity', moonJ2: '+ Moon J2', moonC22: '+ Moon C22' };

const behindIf = (bad, otherwise = 'match') => (bad ? 'behind' : otherwise);

export const RECEIPTS = Object.freeze([
    // ── Orbits and time ─────────────────────────────────────────────────────
    { id: 'moon-ladder', group: 'orbits', gate: 'orbit-precision-ladder',
      claim: 'Sun–Earth–Moon integrator, full force model', ref: 'JPL DE440',
      page: 'orbit-precision.html', pageLabel: 'Orbit Precision Lab',
      data: { file: 'data/orbit-precision/ladder.json',
              values: (d) => ({ m30: d.peakGap[4][0], m365: d.peakGap[4][1], m3652: d.peakGap[4][2] }) },
      result: (v) => `The Moon is ${n(v.m30, 3)} m from DE440 after 30 days, ${n(v.m365)} m after a year and ${n(v.m3652, 0)} m after ten.`,
      status: () => 'match',
      chart: (d) => ({
          kind: 'log-lines', title: 'Moon position error against DE440 as forces are added',
          yLabel: 'Peak position error (log scale)', xTitle: 'forces in the model (each adds to the one before)',
          xLabels: d.rungs.slice(2).map((r) => RUNG_SHORT[r.id] || r.id),
          series: d.spans.map((s, j) => ({
              name: s === 30 ? 'after 30 days' : s === 365 ? 'after 1 year' : 'after 10 years',
              values: d.peakGap.map((row) => row[j]) })),
          unit: 'm' }) },
    { id: 'earth-orbit', group: 'orbits', gate: 'orbit-precision-earth',
      claim: 'Earth around the Sun, same integrator', ref: 'JPL DE440',
      page: 'orbit-precision.html?orbit=earth', pageLabel: 'Orbit Precision Lab',
      data: { file: 'data/orbit-precision/earth.json',
              values: (d) => ({ m30: d.peakGap[6][0], m365: d.peakGap[6][1], m3652: d.peakGap[6][2] }) },
      result: (v) => `${n(v.m30, 3)} m after 30 days, ${n(v.m365, 0)} m after a year, ${n(v.m3652, 0)} m after ten. The rest is unmodelled (asteroids are suspected, not measured).`,
      status: () => 'match' },
    { id: 'eih', group: 'orbits', gate: 'orbit-precision-ladder',
      claim: 'General relativity (EIH 1PN)', ref: 'Einstein’s perihelion advance of Mercury',
      page: 'orbit-precision.html', pageLabel: 'Orbit Precision Lab',
      read: [{ re: /EIH perihelion advance ([\d.]+)″\/century \(Einstein: ([\d.]+)\)/, keys: ['model', 'einstein'] }],
      result: (v) => `${n(v.model)}″ per century against Einstein’s ${n(v.einstein)}″; the Newtonian rung is the negative control.`,
      status: (v) => behindIf(Math.abs(v.model - v.einstein) > 0.05) },
    { id: 'de440-moon', group: 'orbits', gate: 'de440-moon',
      claim: 'The Moon’s position and libration', ref: 'JPL’s own test points (testpo.440)',
      page: 'moon.html', pageLabel: 'Moon',
      read: [{ re: /(\d+) JPL testpo\.440 values reproduced \(librations, nutations\) to ([\de.-]+)/, keys: ['n', 'tol'] },
             { re: /Meeus vs DE440 — distance (\d+) km/, keys: ['meeusKm'] }],
      result: (v) => `${n(v.n, 0)} of JPL’s own test values reproduced to ${num(v.tol)}. The Meeus series it replaced is ${n(v.meeusKm, 0)} km off.`,
      status: () => 'match' },
    { id: 'sgp4', group: 'orbits', gate: 'sgp4-vallado',
      claim: 'SGP4 satellite propagator', ref: 'Vallado et al. 2006 verification set',
      page: 'rust.html', pageLabel: 'Rust → WASM kernels',
      read: [{ re: /cases (\d+), rows (\d+), worst \|dr\| ([\de.-]+) km, worst \|dv\| ([\de.-]+) km\/s/, keys: ['cases', 'rows', 'drKm', 'dvKms'] }],
      result: (v) => `${n(v.cases, 0)} cases, ${n(v.rows, 0)} rows; worst position error ${n(v.drKm * 1e6, 2)} mm. The hand-rolled kernel this replaced failed this set by thousands of kilometres.`,
      status: (v) => behindIf(v.drKm > 1e-3) },
    { id: 'sun', group: 'orbits', gate: 'sun-precise',
      claim: 'Sun position for shadows and sun paths', ref: 'Meeus example 25.b · NREL SPA test case',
      page: 'climalytix.html', pageLabel: 'Climalytix',
      read: [{ measure: ['meeus25b_lon_arcsec', 'nrel_zenith_arcsec', 'nrel_azimuth_arcsec'] }],
      result: (v) => `Apparent longitude ${n(v.meeus25b_lon_arcsec)}″ from Meeus; zenith ${n(v.nrel_zenith_arcsec, 3)}″ and azimuth ${n(v.nrel_azimuth_arcsec)}″ from NREL.`,
      status: () => 'match' },

    // ── The solid Earth ─────────────────────────────────────────────────────
    { id: 'pygplates', group: 'earth', gate: 'paleo-rotations',
      claim: 'Plate reconstructions back 250 million years', ref: 'pyGPlates (the reference implementation) on Müller et al. 2019',
      page: 'deep-time-earth.html', pageLabel: 'Deep-Time Earth',
      read: [{ re: /(\d+) plate\/age rotations away from a crossover agree to ([\de.-]+)°/, keys: ['n', 'tol'] },
             { re: /the tie rule differs by at most ([\de.-]+)°/, keys: ['crossover'] }],
      result: (v) => `${n(v.n, 0)} plate rotations agree to ${num(v.tol)}°; at the instants where two rotation chains meet, within ${num(v.crossover)}° (about 20 m).`,
      status: () => 'match' },
    { id: 'bird', group: 'earth', gate: 'earth-interior-plates',
      claim: 'Present-day plate motions', ref: 'Bird’s PB2002 published velocities',
      page: 'earth-interior.html', pageLabel: 'Inner Earth',
      read: [{ re: /all ([\d,]+) steps reproduce Bird: speed ≤ ([\d.]+) mm\/a, azimuth ≤ ([\d.]+)°/, keys: ['steps', 'mm', 'deg'] }],
      result: (v) => `All ${n(v.steps, 0)} boundary steps reproduced: speed within ${n(v.mm)} mm/yr, direction within ${n(v.deg)}°.`,
      status: () => 'match' },
    { id: 'seafloor-age', group: 'earth', gate: 'earth-interior-seafloor-age',
      claim: 'Sea-floor age grid (Seton et al. 2020)', ref: 'Müller 1997, as tabulated by Bird',
      page: 'earth-interior.html', pageLabel: 'Inner Earth',
      read: [{ re: /at (\d+) steps — median \|Δ\| ([\d.]+) Myr, correlation ([\d.]+)/, keys: ['steps', 'medMyr', 'r'] },
             { re: /turned 180° correlates ([\d.]+)/, keys: ['rControl'] }],
      result: (v) => `Correlation ${n(v.r, 3)} over ${n(v.steps, 0)} transforms, median difference ${n(v.medMyr)} Myr; the same grid turned 180° (the control) correlates ${n(v.rControl, 3)}.`,
      status: () => 'match' },
    { id: 'adiabat', group: 'earth', gate: 'seafloor-kernels',
      claim: 'Deep-ocean temperature below the last measurement', ref: 'Real World Ocean Database casts, deepest levels withheld',
      page: 'sea-floor.html', pageLabel: 'Sea Floor',
      read: [{ re: /bottom withheld \((\d+) casts\): median rms ([\d.]+) °C vs "held" ([\d.]+) °C; wins (\d+)\/(\d+)/, keys: ['casts', 'rms', 'held', 'wins', 'of'] }],
      result: (v) => `Started below 6 km, predicted to a median ${n(v.rms, 3)} °C against ${n(v.held, 3)} °C for “temperature held”; better on ${n(v.wins, 0)} of ${n(v.of, 0)} casts.`,
      status: (v) => behindIf(v.wins * 2 < v.of) },
    { id: 'rgi', group: 'earth', gate: 'glacier-catalog',
      claim: 'Every glacier on Earth (RGI 7.0)', ref: 'The RGI Consortium’s own summary tables',
      page: 'glacier-watch.html', pageLabel: 'Glacier Watch',
      read: [{ measure: ['rgi_glaciers', 'rgi_regions_o1', 'rgi_regions_o2', 'rgi_area_km2'] }],
      result: (v) => `${n(v.rgi_glaciers, 0)} glaciers and ${n(v.rgi_area_km2, 0)} km², reproducing the official count in all ${n(v.rgi_regions_o1, 0)} first-order and ${n(v.rgi_regions_o2, 0)} second-order regions.`,
      status: () => 'match' },

    // ── Planets, moons and impacts ──────────────────────────────────────────
    { id: 'moon-moi', group: 'planets', gate: 'moon-interior-model',
      claim: 'The Moon’s interior', ref: 'Measured moment of inertia (GRAIL + lunar laser ranging)',
      page: 'moon.html', pageLabel: 'Moon',
      read: [{ measure: ['moon_moi_model', 'moon_moi_measured'] }],
      result: (v) => `C/MR² ${n(v.moon_moi_model, 4)} from the same layers that give the Moon’s mass, against ${n(v.moon_moi_measured, 4)} measured.`,
      status: (v) => behindIf(Math.abs(v.moon_moi_model - v.moon_moi_measured) / v.moon_moi_measured > 0.003) },
    { id: 'pinatubo', group: 'planets', gate: 'volcano-engine',
      claim: 'Volcanic climate chain', ref: 'Pinatubo 1991 (≈ −3 W m⁻², ≈ 0.4 K observed)',
      page: 'volcanoes.html', pageLabel: 'Volcanoes',
      read: [{ measure: ['pinatubo_forcing_wm2', 'pinatubo_cooling_k', 'pinatubo_peak_aod'] }],
      result: (v) => `Through the full chain: peak aerosol depth ${n(v.pinatubo_peak_aod, 3)}, forcing ${n(v.pinatubo_forcing_wm2)} W m⁻², cooling ${n(v.pinatubo_cooling_k)} K.`,
      status: () => 'match' },
    { id: 'ebm', group: 'planets', gate: 'exoplanet-ebm',
      claim: 'Exoplanet climate (energy balance)', ref: 'Earth’s mean temperature and equator–pole contrast',
      page: 'exoplanet.html', pageLabel: 'Exoplanet Simulator',
      read: [{ re: /Earth (\d+) K mean, (\d+) K equator–pole/, keys: ['meanK', 'contrastK'] },
             { re: /freezes between S ([\d.]+) and ([\d.]+); a snowball melts between ([\d.]+) and ([\d.]+)/, keys: ['f1', 'f2', 'm1', 'm2'] }],
      result: (v) => `Calibrated on Earth (${n(v.meanK, 0)} K mean, ${n(v.contrastK, 0)} K equator–pole). With that alone a second, frozen climate appears: a warm Earth freezes between ${n(v.f1)} and ${n(v.f2)} of today’s sunlight and a snowball thaws only at ${n(v.m1)}–${n(v.m2)}.`,
      status: () => 'fit' },
    { id: 'chicxulub-impactors', group: 'planets', gate: 'chicxulub',
      claim: 'Chicxulub crater laws', ref: 'Published hydrocode impactors',
      page: 'chicxulub.html', pageLabel: 'Chicxulub',
      read: [{ measure: ['published_impactors_n', 'published_impactors_crater_min_km', 'published_impactors_crater_max_km', 'crater_rim_km'] }],
      result: (v) => `The ${n(v.published_impactors_n, 0)} published impactors dig ${n(v.published_impactors_crater_min_km, 0)}–${n(v.published_impactors_crater_max_km, 0)} km craters on these laws, against a ${n(v.crater_rim_km, 0)} km rim. The crater and the iridium layer disagree, and the page says so.`,
      status: () => 'range' },
    { id: 'beloc', group: 'planets', gate: 'chicxulub',
      claim: 'Ejecta at Beloc, Haiti (never fitted)', ref: 'Held-out ejecta thickness, at the site’s 66 Ma position',
      page: 'chicxulub.html', pageLabel: 'Chicxulub',
      read: [{ measure: ['beloc_heldout_z'] }],
      result: (v) => `Predicted ${n(v.beloc_heldout_z)}σ from the measurement, with nothing tuned, once the plates were reconstructed.`,
      status: (v) => behindIf(Math.abs(v.beloc_heldout_z) > 2) },
    { id: 'tanis-layer', group: 'planets', gate: 'chicxulub',
      claim: 'Ejecta in south-west North Dakota (never fitted)', ref: 'Held-out layer thickness, read after the fit was made (DePalma et al. 2019)',
      page: 'chicxulub.html', pageLabel: 'Chicxulub',
      read: [{ measure: ['tanis_heldout_z'] }],
      result: (v) => `Predicted ${n(v.tanis_heldout_z)}σ from the measurement, 3,000 km from the crater, with nothing tuned.`,
      status: (v) => behindIf(Math.abs(v.tanis_heldout_z) > 2) },
    { id: 'outer-ring', group: 'planets', gate: 'chicxulub',
      claim: 'Chicxulub’s outer ring as the crater rim', ref: 'Held-out prediction',
      page: 'chicxulub.html', pageLabel: 'Chicxulub',
      read: [{ measure: ['outer_ring_heldout_z'] }],
      result: (v) => `Off by ${n(v.outer_ring_heldout_z)}σ. The scaling law describes the inner rim; which ring is the rim is the largest systematic in the reconstruction.`,
      status: (v) => behindIf(Math.abs(v.outer_ring_heldout_z) > 2, 'range') },

    // ── The Sun and space weather ───────────────────────────────────────────
    { id: 'gannon', group: 'sun', gate: 'flux-rope-kernel-smoke',
      claim: 'May 2024 Gannon G5 superstorm, flux-rope hindcast', ref: 'Magnetic field measured at L1',
      page: 'gannon-superstorm.html', pageLabel: 'Gannon hindcast',
      read: [{ re: /gannon: global min Bz .*? — model ([-\d.]+) vs obs ([-\d.]+) nT/, keys: ['model', 'obs'] },
             { re: /gannon: full-window Bz shape correlation .*? r = ([\d.]+) over (\d+) obs/, keys: ['r', 'samples'] },
             { re: /gannon: min-Bz timing within ±6 h — Δ ([\d.]+) h/, keys: ['dtH'] }],
      result: (v) => `A two-rope reconstruction FITTED to the event: minimum Bz ${n(v.model)} nT against ${n(v.obs)} nT measured, ${n(v.dtH)} h apart; shape correlation ${n(v.r, 3)} over ${n(v.samples, 0)} samples. A fit, not a forecast.`,
      status: () => 'fit' },
    { id: 'cme-unique', group: 'sun', gate: 'flux-rope-ledger-real',
      claim: 'CME arrival forecasts, locked before the shock', ref: 'Shocks observed at L1 (real ledger)',
      page: 'cme-forecast.html', pageLabel: 'CME Forecast',
      read: [{ re: /timing is scored on the (\d+) unique arrivals — MAE ([\d.]+) h, (\d+)\/(\d+) within ±12 h/, keys: ['n', 'mae', 'hits', 'of'] }],
      result: (v) => `On shocks credited to one CME only: mean error ${n(v.mae)} h, ${n(v.hits, 0)} of ${n(v.of, 0)} within ±12 h. Only ${n(v.n, 0)} arrivals so far, which is too few to call it skill.`,
      status: () => 'range' },
    { id: 'drag', group: 'sun', gate: 'fleet-drag-outlook-fit',
      claim: 'Satellite drag from published B*', ref: 'Six real element sets, real NOAA drivers',
      page: 'operations.html', pageLabel: 'Operations',
      read: [{ re: /ISS \(ZARYA\)\s+\d+ km\s+observed\s+([-\d.]+) m\/d\s+B\* model\s+([-\d.]+) m\/d/, keys: ['issObs', 'issModel'] },
             { re: /observed\s+-?[\d.]+ m\/d\s+B\* model\s+-?[\d.]+ m\/d\s+×([\d.]+)/g, keys: ['ratios'], all: true }],
      result: (v) => `B* through NRLMSISE-00 gave the decay ×${n(Math.min(...v.ratios))}–${n(Math.max(...v.ratios))} too slow (ISS: ${n(-v.issModel)} vs ${n(-v.issObs)} m/day). The outlook now fits drag to each element set’s own decay.`,
      status: () => 'range' },
    { id: 'aurora-power', group: 'sun', gate: 'ovation-power',
      claim: 'Aurora hemispheric power', ref: 'SWPC’s published number at the same instant',
      page: 'auroracle.html', pageLabel: 'AurOracle',
      read: [{ re: /(grid estimate is within (\d+) % of SWPC's published GW)/, keys: ['_', 'pct'] }],
      result: (v) => `Our grid estimate is within ${n(v.pct, 0)} % of SWPC’s; the page shows SWPC’s own number and labels any estimate. The old scale, about 20× high, is the test’s negative control.`,
      status: () => 'match' },

    // ── Weather and climate ─────────────────────────────────────────────────
    { id: 'rain-daily', group: 'weather', gate: 'precip-outlook',
      claim: 'Calibrated rain outlook', ref: 'GHCN rain gauges, out of sample',
      page: 'climalytix.html', pageLabel: 'Climalytix',
      data: { file: 'data/precip/calibration.json', values: (d) => {
          const at = (k) => d.daily.find((r) => r.lead_day === k).skill_oos.bss_wet;
          const g = (k) => d.daily.find((r) => r.lead_day === k).skill_oos.bss_wet_gefs ?? null;
          return { d1: at(1), d5: at(5), d10: at(10), n: d.daily[0].n_oos, g1: g(1), g5: g(5), g10: g(10) };
      } },
      result: (v) => `Brier skill ${n(v.d1, 3)} on day 1, ${n(v.d5, 3)} on day 5, ${n(v.d10, 3)} on day 10 (about ${n(v.n, 0)} gauge-days per lead)`
          + (v.g5 != null ? `, from the ECMWF ensemble; NOAA's GEFS, scored the same way on the same gauges, reaches ${n(v.g1, 3)}, ${n(v.g5, 3)} and ${n(v.g10, 3)} and is kept only as the fallback.` : '.')
          + ' Past day 10 the site shows no daily rain numbers, because there is no skill to show.',
      status: () => 'range',
      chart: (d) => ({
          kind: 'lines', title: 'Will it rain? Skill by days ahead', yLabel: 'Brier skill score (0 = no better than climatology)',
          xLabels: d.daily.map((r) => String(r.lead_day)), xTitle: 'days ahead', zero: true,
          series: [
              { name: 'shipped forecast', values: d.daily.map((r) => r.skill_oos.bss_wet) },
              ...(d.daily.some((r) => r.skill_oos.bss_wet_gefs != null)
                  ? [{ name: 'GEFS alone', values: d.daily.map((r) => r.skill_oos.bss_wet_gefs ?? r.skill_oos.bss_wet) }] : []),
              { name: 'no-forecast control', values: d.daily.map((r) => r.skill_oos.bss_wet_no_forecast_control ?? 0) },
          ] }) },
    { id: 'rain-weekly', group: 'weather', gate: 'precip-outlook',
      claim: 'Weekly rain terciles', ref: 'A control that uses no forecast',
      page: 'climalytix.html', pageLabel: 'Climalytix',
      data: { file: 'data/precip/calibration.json', values: (d) => {
          const w = (k) => d.weekly.find((r) => r.week === k).skill_oos;
          return { w1: w(1).rpss - w(1).rpss_no_forecast_control, w3: w(3).rpss - w(3).rpss_no_forecast_control, w4: w(4).rpss - w(4).rpss_no_forecast_control };
      } },
      result: (v) => `Margin over the control: ${n(v.w1, 3)} in week 1, but only ${n(v.w3, 3)} and ${n(v.w4, 3)} in weeks 3 and 4, and the page says so.`,
      status: () => 'range' },

    // ── Deep space ──────────────────────────────────────────────────────────
    { id: 'bootes', group: 'deep', gate: 'bootes-reconstruct',
      claim: 'Boötes Void reconstruction of the past', ref: 'A planted truth laid down at z = 19, then recovered',
      page: 'bootes-void.html', pageLabel: 'Boötes Void',
      read: [{ re: /gravity inside \/ outside R_eff recovered to ([\d.]+) \/ ([\d.]+) % at z = 9, ([\d.]+) \/ ([\d.]+) % at z = 4, ([\d.]+) \/ ([\d.]+) % today/, keys: ['in9', 'out9', 'in4', 'out4', 'in0', 'out0'] }],
      result: (v) => `Gravity recovered to ${n(v.in9, 1)} % inside the void and ${n(v.out9, 1)} % outside at z = 9, and ${n(v.in0, 1)} / ${n(v.out0, 1)} % today, at the test’s resolution.`,
      status: () => 'range' },
]);

/** "Where we are behind" — scored like everything else; most verdicts are computed. */
export const BEHIND = Object.freeze([
    { id: 'dst', gate: 'bz-hindcast', claim: 'Ring-current (Dst) forecast', page: 'bz.html', pageLabel: 'Bz Column',
      data: { file: 'data/bz/hindcast-dst.json', values: (d) => {
          const m = d.drivers['measured/stamp'].disturbed, f = d.drivers['frozen/stamp'].all;
          return { measured3: m['3'].skill, measured24: m['24'].skill, frozen3: f['3'].skill, frozen6: f['6'].skill, days: d.archive.days, windows: d.drivers['measured/stamp'].windows };
      } },
      result: (v) => `In storms, given the wind that actually arrived, ahead of persistence (skill ${n(v.measured3)} at 3 h, ${n(v.measured24)} at 24 h). Given only what L1 had seen, which is the real forecast, level at 3 h (${n(v.frozen3)}) and behind from 6 h (${n(v.frozen6)}). ${n(v.windows, 0)} windows over ${n(v.days, 0)} days of real data.`,
      status: (v) => behindIf(v.frozen6 < 0, 'range'),
      chart: (d) => {
          const leads = d.settings.leads_h.map(String);
          const pick = (k) => leads.map((L) => d.drivers[k].all[L]);
          return { kind: 'lines', title: 'Ring-current forecast skill against persistence, all windows (shaded: 95 % interval)',
              yLabel: 'Skill vs persistence (0 = no better)', xLabels: leads.map((L) => `${L} h`), xTitle: 'hours ahead', zero: true,
              series: [
                  { name: 'given the real wind', values: pick('measured/stamp').map((r) => r.skill), band: pick('measured/stamp').map((r) => r.skill_ci95) },
                  { name: 'as a forecast', values: pick('frozen/stamp').map((r) => r.skill), band: pick('frozen/stamp').map((r) => r.skill_ci95) },
              ] };
      } },
    { id: 'cme-paired', gate: 'flux-rope-ledger-real', claim: 'CME arrival time against simpler models', page: 'cme-forecast.html', pageLabel: 'CME Forecast',
      read: [{ re: /paired MAE: ballistic ([\d.]+) < flux-rope ([\d.]+) < dbm ([\d.]+) < enlil ([\d.]+) h/, keys: ['ballistic', 'fluxRope', 'dbm', 'enlil'] }],
      result: (v) => `On the same real events, mean arrival error: ballistic ${n(v.ballistic)} h, our flux rope ${n(v.fluxRope)} h, drag model ${n(v.dbm)} h, NASA’s ENLIL ${n(v.enlil)} h. A straight-line baseline beats us so far.`,
      status: (v) => behindIf(v.fluxRope > Math.min(v.ballistic, v.dbm, v.enlil), 'range') },
    { id: 'tiga', gate: 'geomag-osse', claim: 'Geomagnetic estimator uncertainty', page: 'tiga.html', pageLabel: 'TIGA',
      read: [{ re: /nominal 68% covers ([\d.]+)%, 95% covers ([\d.]+)%/, keys: ['c68', 'c95'] }],
      result: (v) => `The 68 % error bars cover ${n(v.c68, 1)} % and the 95 % bars ${n(v.c95, 1)} %. The test pins that shortfall so nobody hides it by widening the bars.`,
      status: (v) => behindIf(v.c68 < 60, 'range') },
    { id: 'adiabat-shallow', gate: 'seafloor-kernels', claim: 'Deep-ocean temperature from too shallow a start', page: 'sea-floor.html', pageLabel: 'Sea Floor',
      read: [{ re: /over bottom water \((\d+) casts\): median rms ([\d.]+) °C vs "held" ([\d.]+) °C; wins (\d+)\/(\d+)/, keys: ['casts', 'rms', 'held', 'wins', 'of'] }],
      result: (v) => `Started at ~4.5 km over Antarctic Bottom Water, the same model loses to “temperature held” (${n(v.rms, 3)} vs ${n(v.held, 3)} °C, better on only ${n(v.wins, 0)} of ${n(v.of, 0)}). The page flags such columns.`,
      status: (v) => behindIf(v.wins * 2 < v.of, 'range') },
    { id: 'jupiter', gate: 'orrery-planets', claim: 'Jupiter’s position on the orrery', page: 'solar-system.html', pageLabel: 'Solar System',
      read: [{ re: /jupiter\s+max \|Δλ\| ([\d.]+)°/, keys: ['deg'] }],
      result: (v) => `${n(v.deg, 3)}° off a reference ephemeris, from a truncated series. Pinned as measured until the series is fixed.`,
      status: (v) => behindIf(v.deg > 0.1, 'range') },
]);

/** Every gate the record runs, once each. */
export function gatesOf(list = [...RECEIPTS, ...BEHIND]) {
    return [...new Set(list.map((r) => r.gate))];
}

/**
 * Extract a receipt's values from its gate's output. THROWS when a read matches
 * nothing — the build must never publish a receipt with a missing number.
 */
export function extract(receipt, stdout) {
    const v = {};
    for (const rd of receipt.read || []) {
        if (rd.measure) {
            for (const key of rd.measure) {
                const m = stdout.match(new RegExp(`^\\s*MEASURE ${key} (\\S+)\\s*$`, 'm'));
                if (!m) throw new Error(`${receipt.id}: gate ${receipt.gate} printed no "MEASURE ${key}"`);
                v[key] = Number(m[1]);
            }
        } else if (rd.all) {
            const ms = [...stdout.matchAll(rd.re)];
            if (!ms.length) throw new Error(`${receipt.id}: no line of ${receipt.gate} matches ${rd.re}`);
            v[rd.keys[0]] = ms.map((m) => Number(m[1]));
        } else {
            const m = stdout.match(rd.re);
            if (!m) throw new Error(`${receipt.id}: no line of ${receipt.gate} matches ${rd.re}`);
            rd.keys.forEach((k, i) => { if (k !== '_') v[k] = Number(String(m[i + 1]).replace(/,/g, '')); });
        }
    }
    for (const [k, x] of Object.entries(v)) {
        const bad = Array.isArray(x) ? x.some((y) => !Number.isFinite(y)) : !Number.isFinite(x);
        if (bad) throw new Error(`${receipt.id}: value ${k} is not a number`);
    }
    return v;
}
