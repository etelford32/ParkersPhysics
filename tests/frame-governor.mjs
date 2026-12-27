/**
 * frame-governor.mjs — GPUs and monitors played through js/frame-governor.js.
 *   node tests/frame-governor.mjs
 * A display shows a frame at the next multiple of its period, so the interval
 * is ceil(cost / period) × period. The cost is what the drawn steps add up to.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFrameGovernor, earthSteps, GOV } from '../js/frame-governor.js';

const COST = { tier1: 1, tier0: 1, march1: 3, bloom: 1, px1: 1, px2: 1, px3: 1, px4: 1, march2: 2, march3: 3 };
/** Play `sec` seconds: hz the monitor, base + scale·Σcost the GPU's ms per frame, boot: extra ms for the first bootS seconds. */
function play({ hz, base = 2, scale = 0.8, sec = 60, boot = 0, bootS = 0, steps = earthSteps({ pxSteps: 4 }), opts, heavyAt = null }) {
    const g = createFrameGovernor(steps, opts), P = 1000 / hz;
    let t = 0, slow = 0; const log = [];
    while (t < sec * 1000) {
        const cost = base + scale * g.state().on.reduce((a, id) => a + COST[id], 0)
            + (t < bootS * 1000 ? boot : 0) + (heavyAt && t > heavyAt[0] * 1000 && t < heavyAt[1] * 1000 ? heavyAt[2] : 0);
        const dt = Math.max(1, Math.ceil(cost / P - 1e-9)) * P;
        t += dt; if (dt > GOV.downMs) slow += dt;
        const d = g.tick(dt, t); if (d) log.push({ t: t / 1000, ...d });
    }
    return { g, log, slow: slow / 1000, on: g.state().on };
}
const all = earthSteps({ pxSteps: 4 }).map(s => s.id);
let n = 0; const ok = (m) => console.log(`  ok ${++n} ${m}`);

{   // the point of the module, with the old rule as the control
    const r = play({ hz: 60 });
    assert.deepEqual(r.on, all, '60 Hz + a fast GPU must end with everything drawn');
    const at = r.log.find(x => x.id === 'march1').t;
    assert.ok(at < 4, `3-D clouds after ${at} s`);
    const old = play({ hz: 60, opts: { upMs: 15 } });
    assert.ok(!old.on.includes('march1'), 'control: the 15 ms rule never draws them at 60 Hz');
    assert.deepEqual(play({ hz: 144, opts: { upMs: 15 } }).on, all, 'control: …and did at 144 Hz, which is why nobody noticed');
    ok(`60 Hz: 3-D clouds on after ${at.toFixed(1)} s; under the old 15 ms rule never`);
}
{   // a busy start costs nothing for good
    const r = play({ hz: 60, boot: 40, bootS: 6, sec: 90 });
    assert.ok(r.log.some(x => x.dir === 'down'), 'the busy start sheds');
    assert.deepEqual(r.on, all, 'and everything comes back');
    const old = play({ hz: 60, boot: 40, bootS: 6, sec: 90, opts: { upMs: 15 } });
    assert.ok(old.on.length < 7, 'control: the old rule never gave it back');
    ok(`a 6 s busy start: ${r.log.filter(x => x.dir === 'down').length} steps shed, all back; old rule kept ${old.on.length} of ${all.length}`);
}
{   // a GPU that can only just not: no flicker between two planets
    for (const hz of [60, 75, 120, 144]) for (let scale = 0.5; scale <= 6; scale += 0.25) {
        const r = play({ hz, scale, sec: 600 });
        const swaps = r.log.filter(x => x.id === 'march1').length;
        assert.ok(swaps <= 4, `${hz} Hz ×${scale}: ${swaps} flat/3-D swaps in 10 min`);
        const later = r.log.filter(x => x.t > 120 && x.id !== 'march1').length;
        assert.ok(later <= 12, `${hz} Hz ×${scale}: ${later} changes after the first 2 min`);
    }
    const noMemory = play({ hz: 60, scale: 1.2, sec: 600, opts: { failWithinMs: -1 } });
    const withMemory = play({ hz: 60, scale: 1.2, sec: 600 });
    assert.ok(noMemory.log.length > 5 * withMemory.log.length, `control: ${noMemory.log.length} vs ${withMemory.log.length}`);
    ok(`no GPU speed at any of 4 monitors swaps flat/3-D more than twice; without the memory of failures ${noMemory.log.length} changes in 10 min against ${withMemory.log.length}`);
}
{   // a heavy view (close-up) sheds, and gives back when it is over
    const r = play({ hz: 60, sec: 240, heavyAt: [40, 55, 30] });
    assert.ok(r.log.some(x => x.dir === 'down' && x.t > 40 && x.t < 56));
    assert.deepEqual(r.on, all);
    ok('a heavy 15 s view is shed for and recovered from');
}
{   // the order
    const g = createFrameGovernor(earthSteps({ pxSteps: 2 }));
    assert.deepEqual(g.state().off.map(x => x.id), ['march1', 'march2', 'march3'], 'the page starts on the flat clouds');
    const weak = play({ hz: 60, base: 30, sec: 60 });
    assert.deepEqual(weak.on, [], 'a GPU that is always slow sheds everything');
    assert.ok(!weak.log.some(x => x.dir === 'up'));
    assert.equal(createFrameGovernor(earthSteps({ march: false })).tick(5000, 1e6), null, 'a hidden tab is not a slow frame');
    ok('starts flat; an always-slow GPU never tries the 3-D clouds; a hidden tab is ignored');
}
{   // earth.html is wired to it
    const html = readFileSync(new URL('../earth.html', import.meta.url), 'utf8');
    assert.match(html, /createFrameGovernor\(earthSteps\(\{[^}]*march: !_softwareRenderer && !_isMobileUA/s, 'software renderers and phones never try the march by themselves');
    assert.ok(!/_prEmaMs\s*(<|>=)\s*15/.test(html), 'no 15 ms rule left on the page');
    ok('earth.html climbs by this rule only, and not on software renderers or phones');
}
console.log(`frame-governor: ${n} checks passed`);
