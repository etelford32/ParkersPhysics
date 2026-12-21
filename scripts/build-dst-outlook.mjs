#!/usr/bin/env node
/**
 * scripts/build-dst-outlook.mjs — fit and score the 1–7 day Dst outlook (js/dst-outlook.js).
 *
 *   node scripts/build-dst-outlook.mjs           # write data/ring-current/dst-outlook.json
 *   node scripts/build-dst-outlook.mjs --check   # recompute; fail if the committed bake differs
 *
 * Input: the hourly Dst of data/bz/l1-dst-archive.json.gz — REAL production
 * sw_geomag_dataset (never hand-edit; re-pull and re-bake). Deterministic:
 * the bootstrap is seeded, so --check is an exact comparison.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadArchive } from './bz-hindcast.mjs';
import { hourlySeries, hourlyWind, attachWind, fitLead, OUTLOOK_DEFAULTS as O } from '../js/dst-outlook.js';

const path = (p) => fileURLToPath(new URL(p, import.meta.url));
const round = (v) => (typeof v === 'number' ? Math.round(v * 1e4) / 1e4 : v);
const tidy = (o) => (Array.isArray(o) ? o.map(tidy) : (o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, tidy(v)])) : round(o)));

export function build() {
    const { sha256, meta, archive } = loadArchive();
    // Minute L1 samples → the SAME hourly-wind rule the live route uses.
    const samples = (function* () {
        for (let i = 0; i < archive.speed.length; i++) {
            yield { t: archive.t0Ms + i * archive.stepMs, v: archive.speed[i], n: archive.density[i], bz: archive.bz[i] };
        }
    })();
    const wind = hourlyWind(samples, O);
    const series = attachWind(hourlySeries(archive.dst), wind);
    let present = 0, s = 0;
    for (const v of series.d) if (Number.isFinite(v)) { present++; s += v; }
    const leads = O.leadsH.map((L) => fitLead(series, L, O));
    return tidy({
        model: 'dst-outlook-v2',
        what: '1–7 day hourly Dst from what is already measured: Dst\'s own history (decay toward the mean, a 27-day recurrence) and the L1 solar wind that has already passed, each added at a lead only where its gain was resolved out of sample',
        archive: { source: meta.source, sha256, from: new Date(series.t0).toISOString(), hours: series.d.length, hours_present: present },
        settings: {
            period_h: O.periodH, recur_half_h: O.recurHalfH, control_periods_h: O.controlPeriodsH,
            wind: `hourly means of VBs, √Pdyn and speed (≥ ${O.minWindMin} of 60 minutes), only from hours BEFORE the anchor hour; ridge strength from {${O.lambdas.join(', ')}} by an inner ${O.innerFolds}-fold purged cross-validation on the training folds`,
            wind_hours_present: wind.filter((h) => Number.isFinite(h[1])).length,
            cross_validation: `${O.folds}-fold over interleaved ${O.blockDays}-day blocks, training rows whose [a−24 h, a+L] touches the test fold purged`,
            bootstrap: `${O.bootstrapN} resamples of whole UTC days, seed ${O.seed}`,
            verdict: 'ahead/behind only when the whole 95 % interval is on one side of zero',
            shown: 'a lead is shown only when it is not behind persistence AND not behind climatology',
            disturbed_nt: O.disturbedNt, storm_nt: O.stormNt,
        },
        climatology_nt: s / present,
        limits: [
            'It knows only what has already been measured: a CME or stream that has not reached L1 is invisible to it, and storm onsets are its largest misses (see each lead\'s disturbed score).',
            'The wind terms are linear in VBs, √Pdyn and speed; the coefficients are this archive\'s, fitted by ridge regression, not a physical model.',
            '131 days in late 2026 — about five solar rotations; the mean and the recurrence term are this period\'s, not the solar cycle\'s.',
            'The band is the out-of-sample 10–90 % residual range at that lead, pooled over quiet and disturbed hours.',
        ],
        leads,
    });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const out = `${JSON.stringify(build(), null, 1)}\n`, file = path('../data/ring-current/dst-outlook.json');
    if (process.argv.includes('--check')) {
        let cur = ''; try { cur = readFileSync(file, 'utf8'); } catch { /* missing */ }
        if (cur !== out) { console.error('data/ring-current/dst-outlook.json is stale — run node scripts/build-dst-outlook.mjs'); process.exit(1); }
        console.log('dst outlook bake matches the archive');
    } else {
        writeFileSync(file, out);
        const r = JSON.parse(out);
        console.log(`climatology ${r.climatology_nt.toFixed(2)} nT, ${r.archive.hours_present}/${r.archive.hours} h`);
        for (const L of r.leads) {
            const p = L.all.vs_persistence, c = L.all.vs_climatology, g = L.recurrence_gain, wg = L.wind_gain;
            console.log(`${String(L.lead_h).padStart(3)}h n${L.n} ${L.model.padEnd(5)} rmse ${p.rmse.toFixed(2)} | pers ${p.rmseRef.toFixed(2)} ${p.skill.toFixed(2)} ${p.verdict[0]} | clim ${c.rmseRef.toFixed(2)} ${c.skill.toFixed(2)}[${c.ci95.map((x) => x.toFixed(2))}] ${c.verdict[0]} | recur ${g.skill.toFixed(3)}[${g.ci95.map((x) => x.toFixed(3))}] ctrl ${L.recurrence_control.map((x) => x.gain.toFixed(3)).join(',')} | wind ${wg ? `${wg.skill.toFixed(3)}[${wg.ci95.map((x) => x.toFixed(3))}] λ${L.candidates.wind.lambda}` : '-'} | band ${L.band.p10.toFixed(1)}..${L.band.p90.toFixed(1)} cov ${L.band.coverage_held_out.toFixed(2)} | dist n${L.disturbed.n} vsP ${L.disturbed.vs_persistence.skill.toFixed(2)} vsC ${L.disturbed.vs_climatology.skill.toFixed(2)} | ${L.shown ? 'SHOWN' : 'withheld'}`);
        }
    }
}
