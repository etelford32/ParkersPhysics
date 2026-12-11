import assert from 'node:assert/strict';
import { SpaceWeatherFeed } from '../js/swpc-feed.js';

const newer = '2026-12-06T16:40:00';
const older = '2026-12-05T16:43:00';
const inactive = '2026-12-06T16:41:00';
const winds = [
    { time_tag: newer, active: true, proton_speed: 389.5, proton_density: 4 },
    { time_tag: inactive, active: false, proton_speed: 999, proton_density: 20 },
    { time_tag: older, active: true, proton_speed: 452.1, proton_density: 9 },
];
const fields = [
    { time_tag: newer, active: true, bt: 10.48, bz_gsm: -8 },
    { time_tag: inactive, active: false, bt: 20, bz_gsm: 9 },
    { time_tag: older, active: true, bt: 6.63, bz_gsm: 2 },
];

globalThis.window = new EventTarget();
for (const reversed of [false, true]) {
    globalThis.fetch = async url => {
        const ordered = rows => reversed ? [...rows].reverse() : rows;
        const data = url.includes('rtsw_wind_1m') ? ordered(winds)
            : url.includes('rtsw_mag_1m') ? ordered(fields) : [];
        return new Response(JSON.stringify(data));
    };
    const feed = new SpaceWeatherFeed();
    const event = new Promise(resolve => window.addEventListener('swpc-update', resolve, { once: true }));
    await feed._runT1();
    const { solar_wind } = (await event).detail;
    assert.equal(solar_wind.speed, 389.5);
    assert.equal(solar_wind.density, 4);
    assert.equal(solar_wind.bt, 10.48);
    assert.equal(solar_wind.bz, -8);
    assert.equal(feed._raw.wind_timestamp.toISOString(), newer + '.000Z');
    assert.equal(feed._raw.mag_timestamp.toISOString(), newer + '.000Z');
}
console.log('Sun View SWPC readout: newest active sample wins in either payload order');
