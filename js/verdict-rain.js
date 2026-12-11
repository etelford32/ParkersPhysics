/**
 * verdict-rain.js — EarthView's rain outlook source: fetches the outlook for the card's
 * location through js/precip-feed.js (the ONE loader, shared with Climalytix) and keeps the
 * answer for two readers — the verdict card's "Rain odds" section and the rain lane on the
 * time strip. It computes nothing (js/verdict-rain-model.js lays it out; precip-site.js /
 * precip-outlook.js are the numbers).
 *
 * Imported LAZILY by the verdict card after its first paint: the card boots early on
 * purpose (CLAUDE.md §4.4) and this costs three fetches it must not wait for.
 */

import { loadPrecipOutlook, siteOffsetS } from './precip-feed.js';
import { tzOffsetS } from './verdict-rain-model.js';

const REFRESH_MS = 60 * 60_000;        // GEFS lands twice a day; an hour is plenty

export class RainOutlook {
    constructor({ onChange = () => {}, now = () => Date.now() } = {}) {
        this._onChange = onChange;
        this._now = now;
        this._key = '';
        this._token = 0;
        this._at = 0;
        this.state = 'idle';
        this.model = null;
        this.offsetS = 0;
        this.loc = null;
    }

    /** Point the outlook at a location ({ lat, lon, tz }); refetches only on a move or hourly. */
    setLoc(loc) {
        if (!loc || !Number.isFinite(+loc.lat) || !Number.isFinite(+loc.lon)) {
            if (this._key) { this._key = ''; this.state = 'idle'; this.model = null; this.loc = null; this._onChange(this); }
            return;
        }
        const key = `${(+loc.lat).toFixed(2)},${(+loc.lon).toFixed(2)}`;
        if (key === this._key && this._now() - this._at < REFRESH_MS) return;
        this._key = key;
        this._load({ lat: +loc.lat, lon: +loc.lon }, loc.tz);
    }

    async _load(site, tz) {
        const token = ++this._token;
        this._at = this._now();
        if (!this.model || this.loc?.lat !== site.lat || this.loc?.lon !== site.lon) {
            this.state = 'loading'; this.model = null; this._onChange(this);
        }
        const off = tzOffsetS(tz, this._now());
        let res;
        try { res = await loadPrecipOutlook(site, { utcOffsetS: off ?? undefined, nowMs: this._now() }); }
        catch { res = { model: { state: 'down', reasons: ['fetch_failed'], days: [], weeks: [] } }; }
        if (token !== this._token) return;
        this.loc = site;
        this.offsetS = siteOffsetS(site, off ?? undefined);
        this.model = res.model;
        this.state = res.model.state;
        this._onChange(this);
    }
}
