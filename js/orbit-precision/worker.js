import {benchmark, decode, decodeLadder, decodeEarth, forceBudget, METHODS, SPANS} from './benchmark.js';

const cache = {};
async function read(name) {
    if (cache[name]) return cache[name];
    const response = await fetch(new URL('../../data/orbit-precision/'+name, import.meta.url));
    if (!response.ok) throw new Error('Reference request failed ('+response.status+').');
    const value = name.endsWith('.json') ? await response.json()
        : name.endsWith('.f32') ? decodeLadder(await response.arrayBuffer())
        : name === 'earth.f64' ? decodeEarth(await response.arrayBuffer())
        : decode(await response.arrayBuffer());
    return cache[name] = value;
}

// The measured gap of every rung over every span. Rungs 0 and 1 are read off
// moon.f64's own DOP853 columns; rungs 2..6 were measured by the baker.
function gaps(table, meta) {
    const out = [0, 1].map(rung => SPANS.map(days => {
        let peak = 0;
        for (let i = 0; i < table.length && table[i] <= days*86400; i += 19) {
            const o = i + (rung ? 13 : 7);
            peak = Math.max(peak, Math.hypot(table[o]-table[i+1], table[o+1]-table[i+2], table[o+2]-table[i+3]));
        }
        return peak;
    }));
    return out.concat(meta.peakGap);
}

self.onmessage = async ({data:settings}) => {
    try {
        const [epoch, table, meta] = await Promise.all([read('epoch.json'), read('moon.f64'), read('ladder.json')]);
        const resid = await read('ladder.f32');
        const ladder = settings.model >= 2 ? { meta, resid } : null;
        // Earth's orbit: its own reference, fetched only when it is measured.
        const earth = settings.body === 'earth';
        const [helio, emeta] = earth ? await Promise.all([read('earth.f64'), read('earth.json')]) : [null, null];
        const runs = METHODS.map((_, i) => benchmark(epoch, table, settings, i, ladder, helio));
        const budget = forceBudget(table, resid, settings.days, helio);
        self.postMessage({runs, epoch, gaps: earth ? emeta.peakGap : gaps(table, meta), budget,
            refinement: earth ? emeta.refinementMeters : null});
    } catch (error) { self.postMessage({error: error.message}); }
};
