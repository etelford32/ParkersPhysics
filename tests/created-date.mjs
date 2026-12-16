#!/usr/bin/env node
/** Gate for js/created-date.js — the one formatter for simulation creation dates. */
import assert from 'node:assert/strict';
import { formatCreated } from '../js/created-date.js';

assert.equal(formatCreated('2026-12-01'), 'Dec 1, 2026');
assert.equal(formatCreated('2025-01-31'), 'Jan 31, 2025');
assert.equal(formatCreated('2026-07-04'), 'Jul 4, 2026');
// Never via Date(): a bare ISO date is UTC midnight and would print the day
// before west of Greenwich. Run under a western zone to prove it.
process.env.TZ = 'America/Los_Angeles';
assert.equal(formatCreated('2026-12-01'), 'Dec 1, 2026');
for (const bad of [undefined, null, '', '2026-13-01', '2026-00-10', '2026-12-00', '12/01/2026', '2026-12-1'])
    assert.equal(formatCreated(bad), '', `rejects ${bad}`);
console.log('created-date: ok');
