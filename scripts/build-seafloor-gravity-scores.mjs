#!/usr/bin/env node
/**
 * build-seafloor-gravity-scores.mjs — the satellite instrument's hold-out scores, DERIVED by the kernel.
 *
 *   node scripts/build-seafloor-gravity-scores.mjs            # write data/seafloor/gravity-scores.json
 *   node scripts/build-seafloor-gravity-scores.mjs --check    # fail when the committed file is stale
 *
 * Every number in the file is js/seafloor/gravity-depth.js `holdoutScore` run on the baked windows
 * (data/seafloor/<id>.grav.bin.gz). The page prints these; it never re-derives a score of its own.
 * ~30 s for all sites.
 */
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as GD from '../js/seafloor/gravity-depth.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data', 'seafloor');
const OUT = path.join(DATA, 'gravity-scores.json');
const r1 = (v) => v == null ? null : Math.round(v * 10) / 10;

export function buildScores() {
    const idx = JSON.parse(fs.readFileSync(path.join(DATA, 'gravity-index.json')));
    const sites = [];
    const pooled = { ours: 0, regional: 0, control: 0, n: 0 };
    for (const m of idx.sites) {
        const w = GD.decodeWindow(m, new Uint8Array(zlib.gunzipSync(fs.readFileSync(path.join(DATA, m.file)))));
        const s = GD.holdoutScore(w);
        for (const b of s.blockDetail) { pooled.n += b.n; pooled.ours += b.ss.ours; pooled.regional += b.ss.regional; pooled.control += b.ss.control; }
        const S = s.blockDetail.map((b) => b.S).sort((a, b) => a - b), cuts = s.blockDetail.map((b) => b.cut).sort((a, b) => a - b);
        const v = (x) => ({ verdict: x.verdict, diff_m: r1(x.diff), lo_m: r1(x.lo), hi_m: r1(x.hi) });
        sites.push({
            id: m.id, truth_cells: s.n, blocks: s.blocks, mean_depth_km: Math.round(s.dKm * 100) / 100,
            rms_m: { ours: r1(s.rms.ours), regional_only: r1(s.rms.regional), no_continuation: r1(s.rms.control) },
            median_abs_m: { ours: r1(s.medianAbs.ours), regional_only: r1(s.medianAbs.regional), no_continuation: r1(s.medianAbs.control) },
            vs_regional_only: v(s.vsRegional), vs_no_continuation: v(s.vsControl),
            scale_S_median: S.length ? Math.round(S[S.length >> 1] * 100) / 100 : null,
            cutoff_km_median: cuts.length ? cuts[cuts.length >> 1] : null,
        });
    }
    const count = (key, verdict) => sites.filter((s) => s[key].verdict === verdict).length;
    const tally = (key) => ({ ahead: count(key, 'ahead'), level: count(key, 'level'), behind: count(key, 'behind'), untested: sites.length - count(key, 'ahead') - count(key, 'level') - count(key, 'behind') });
    return {
        format: 'seafloor-gravity-scores-v1', baked_from: 'data/seafloor/gravity-index.json via js/seafloor/gravity-depth.js holdoutScore',
        method: 'Block hold-out (~1° blocks): each block\'s fully measured 2′ cells predicted by a model that never saw the block — regional depth from the surroundings only (block erased and in-painted), scale and offset fitted on the other blocks, cutoff chosen by training misfit. Verdicts by block bootstrap (2000 draws, seed 7): ahead/behind only when the 95 % interval of the RMS difference clears zero.',
        constants: GD.CONSTANTS,
        published_comparison: GD.CONSTANTS.PUBLISHED_RMS,
        pooled_rms_m: pooled.n ? { ours: r1(Math.sqrt(pooled.ours / pooled.n)), regional_only: r1(Math.sqrt(pooled.regional / pooled.n)), no_continuation: r1(Math.sqrt(pooled.control / pooled.n)), cells: pooled.n } : null,
        tally: { vs_regional_only: tally('vs_regional_only'), vs_no_continuation: tally('vs_no_continuation') },
        skipped: idx.skipped,
        sites,
    };
}

if (import.meta.url === `file://${process.argv[1]}`) {
    const text = JSON.stringify(buildScores(), null, 1) + '\n';
    if (process.argv.includes('--check')) {
        if (!fs.existsSync(OUT) || fs.readFileSync(OUT, 'utf8') !== text) { console.error('gravity-scores.json is stale: re-run node scripts/build-seafloor-gravity-scores.mjs'); process.exit(1); }
        console.log('ok: gravity-scores.json reproduces');
    } else { fs.writeFileSync(OUT, text); const d = JSON.parse(text); console.log('wrote', path.relative(ROOT, OUT), JSON.stringify(d.pooled_rms_m), JSON.stringify(d.tally)); }
}
