/**
 * chicxulub/stage-sound.js — what "Stand there" sounds like. OPT-IN: nothing is
 * created until the reader presses a sound button, and pausing is silence.
 * ═══════════════════════════════════════════════════════════════════════════
 * SYNTHESISED, and the page says so: filtered noise, no recordings. The kernel
 * (witness.js `at(t).sound`) says how loud each layer is, a log scale of the
 * quantity behind it, and above all WHEN:
 *
 *   breeze, river or surf    the place before anything happens (invented)
 *   rumble                   how fast the ground is moving. The real surface
 *                            waves are one swell every 36 s, a thousand times
 *                            too slow to hear; what one hears in an earthquake
 *                            is everything the ground shakes. Same here.
 *   beads                    how much glass is landing on each square metre:
 *                            ticks while they are few, a hiss, then a roar
 *   blast                    the shock, once, when the clock passes its arrival
 *   wind                     the wind behind it
 *
 * What is NOT there matters most: nothing at the impact, and nothing under the
 * burning sky (it burns 70 km up, in air too thin to carry sound).
 *
 * One AudioContext. Layers are gain ramps on running noise; only the ticks and
 * the blast are made as they happen. Everything goes through a compressor at a
 * modest level: a 200 kPa shock is not something to reproduce. MEASURED on an
 * offline render (dB of full scale): the river −38, the strongest shaking −17,
 * the beads −25, the blast −12 to −14 with peaks under 0.95.
 */

export const MIX = Object.freeze({ master: 0.55, breeze: 0.12, river: 0.18, surf: 0.26, rumble: 0.95, beads: 1.25, wind: 0.62, blast: 1.7, ticksHz: 26 });

/** The film's music (film.js CHORDS): slow chords of plain tones under the pictures. INVENTED, and never while the point is that nothing
 *  could be heard. MEASURED on an offline render: about −27 dB of full scale: under the shaking, the wave and
 *  the blast (−12 to −20), over a calm river or sea (−37). */
export const SCORE = Object.freeze({ level: 0.25, inS: 2.6, outS: 3.2, lowpassHz: 1150, roomS: 3.4, wet: 0.5 });

/** Gain of each layer for the kernel's levels (0–1 each) in a scene: the pure half, tested in node. */
export function gainsFor(sound, scene, { under = false, upM = 0 } = {}) {
    if (scene === 'none') return { breeze: 0, river: 0, surf: 0, rumble: 0, beads: 0, wind: 0, ticksHz: 0 };      // (out in space, or 100 km up: nothing to hear)
    const calm = Math.max(0, 1 - 1.6 * sound.wind), wet = under ? 0.12 : 1;
    // up from the ground: what sounds near the ground is left behind within a few hundred metres; the wind of the blast thins out with the air
    if (upM > 0) { const near = Math.exp(-upM / 160), air = Math.exp(-upM / 8400), g = gainsFor(sound, scene, { under }); return { breeze: g.breeze * near, river: g.river * near, surf: g.surf * near, rumble: g.rumble * near, beads: g.beads * near, wind: g.wind * air, ticksHz: g.ticksHz * near }; }
    return {
        breeze: MIX.breeze * calm * wet, river: scene === 'river' ? (MIX.river + 0.5 * sound.water ** 2) * calm * wet : 0, surf: scene === 'shore' ? (MIX.surf * calm + 0.6 * sound.water ** 2) * (under ? 0.5 : 1) : 0,
        rumble: MIX.rumble * sound.rumble ** 1.6 + (under ? 0.35 : 0), beads: MIX.beads * sound.beads ** 2.2 * wet, wind: MIX.wind * sound.wind ** 1.3 * wet,
        ticksHz: sound.beads > 0 ? MIX.ticksHz * Math.min(1, sound.beads * 1.4) * (1 - 0.6 * sound.beads) : 0,
    };
}

/** `context`: an OfflineAudioContext, for the test that measures the mix. */
export function createSound({ context = null } = {}) {
    let ctx = null, master = null, out = null, noise = null, brown = null, G = {}, howl = [], tick = 0, on = false, last = { ticksHz: 0 };
    const S = { started: false, playing: false, hits: 0 };
    function buffer(kind, seconds) {
        const n = Math.floor(seconds * ctx.sampleRate), b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0); let y = 0, a = 0, c = 0, e = 0;
        for (let i = 0; i < n; i++) { const w = Math.random() * 2 - 1; if (kind === 'brown') { y = (y + 0.02 * w) / 1.02; d[i] = 3.5 * y; } else { a = 0.997 * a + 0.0555 * w; c = 0.963 * c + 0.153 * w; e = 0.57 * e + 0.53 * w; d[i] = 0.22 * (a + c + e + 0.18 * w); } }
        const f = Math.floor(0.25 * ctx.sampleRate); for (let i = 0; i < f; i++) { const u = i / f; d[i] = d[i] * u + d[n - f + i] * (1 - u); }      // a loop without a seam
        return b;
    }
    const loop = (buf, len) => { const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true; s.loopEnd = len; s.start(0, Math.random() * len * 0.8); return s; };
    const filt = (type, f, q = 0.7) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; };
    const chain = (...ns) => { for (let i = 1; i < ns.length; i++) ns[i - 1].connect(ns[i]); return ns[ns.length - 1]; };
    const layer = (name, ...ns) => { const g = ctx.createGain(); g.gain.value = 0; chain(...ns, g).connect(out); G[name] = g; return g; };
    const wobble = (param, hz, depth) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = hz; g.gain.value = depth; o.connect(g); g.connect(param); o.start(); };
    function build() {
        const AC = window.AudioContext ?? window.webkitAudioContext; if (!context && !AC) return false;
        ctx = context ?? new AC(); const T = 7.75; noise = buffer('pink', 8); brown = buffer('brown', 8);
        master = ctx.createGain(); master.gain.value = 0; const cmp = ctx.createDynamicsCompressor(); cmp.threshold.value = -16; cmp.ratio.value = 9; cmp.attack.value = 0.004; cmp.release.value = 0.35; out = ctx.createGain(); chain(out, cmp, master, ctx.destination);
        const br = filt('bandpass', 520, 0.45); layer('breeze', loop(noise, T), br); wobble(br.frequency, 0.13, 190);
        layer('river', loop(noise, T), filt('bandpass', 760, 0.6), filt('highpass', 220));
        const sf = layer('surf', loop(noise, T), filt('lowpass', 1500)), swell = ctx.createGain(); swell.gain.value = 0.62; sf.disconnect(); sf.connect(swell); swell.connect(out); wobble(swell.gain, 0.12, 0.34);
        // the rumble keeps some body above 90 Hz, or a laptop would play nothing at all
        const shape = ctx.createWaveShaper(), cv = new Float32Array(513); for (let i = 0; i <= 512; i++) cv[i] = Math.tanh(3 * (i / 256 - 1)); shape.curve = cv;
        const rm = layer('rumble', loop(brown, T), filt('lowpass', 95, 0.9), shape, filt('lowpass', 260));
        layer('beads', loop(noise, T), filt('highpass', 2300), filt('peaking', 5200, 0.8));
        const w1 = filt('bandpass', 260, 1.6), w2 = filt('bandpass', 610, 2.4), mixW = ctx.createGain(); const src = loop(noise, T); src.connect(w1); src.connect(w2); w1.connect(mixW); w2.connect(mixW); const wg = ctx.createGain(); wg.gain.value = 0; mixW.gain.value = 2.2; mixW.connect(wg); wg.connect(out); G.wind = wg; howl = [w1, w2]; wobble(w1.frequency, 0.21, 90); wobble(w2.frequency, 0.37, 210);
        tick = setInterval(ticks, 60); return true;
    }
    function ticks() {
        if (!on || !last.ticksHz || !ctx) return; let n = last.ticksHz * 0.06; n = Math.floor(n) + (Math.random() < n % 1 ? 1 : 0);
        for (let i = 0; i < n; i++) { const t = ctx.currentTime + Math.random() * 0.06, s = ctx.createBufferSource(), g = ctx.createGain(), b = filt('bandpass', 2600 + 4200 * Math.random(), 7), p = ctx.createStereoPanner?.(); s.buffer = noise; g.gain.setValueAtTime(0.5 * Math.random() ** 2 + 0.05, t); g.gain.exponentialRampToValueAtTime(0.0008, t + 0.03 + 0.03 * Math.random()); chain(s, b, g); if (p) { p.pan.value = Math.random() * 1.8 - 0.9; chain(g, p, out); } else g.connect(out); s.start(t, Math.random() * 7); s.stop(t + 0.08); }
    }
    // ── the film's music: one bank of voices per chord, faded into the next one ──
    let bus = null, bank = null; const M = { chord: null, level: 0 };
    function room() {
        const n = Math.floor(SCORE.roomS * ctx.sampleRate), b = ctx.createBuffer(2, n, ctx.sampleRate); for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** 2.6; }
        const v = ctx.createConvolver(); v.buffer = b; return v;
    }
    function voices(notes) {
        const g = ctx.createGain(), all = []; g.gain.value = 0; g.connect(bus);
        notes.forEach((hz, i) => { const v = ctx.createGain(); v.gain.value = 0.5 / (1 + 0.32 * i) / Math.sqrt(notes.length); v.connect(g); for (const [type, cents, k] of [['triangle', -3, 1], ['sine', 4, 0.8], ['sine', 1203, 0.55]]) { const o = ctx.createOscillator(), a = ctx.createGain(); o.type = type; o.frequency.value = hz; o.detune.value = cents; a.gain.value = k; o.connect(a); a.connect(v); o.start(); all.push(o); } const l = ctx.createOscillator(), d = ctx.createGain(); l.frequency.value = 0.07 + 0.023 * i; d.gain.value = v.gain.value * 0.35; l.connect(d); d.connect(v.gain); l.start(); all.push(l); });
        return { g, stop(t) { for (const o of all) o.stop(t); } };
    }
    function music(name, notes, level) {
        if (!ctx || !on) return;
        if (!bus) { bus = ctx.createGain(); bus.gain.value = 0; const lp = filt('lowpass', SCORE.lowpassHz, 0.3), wet = ctx.createGain(), v = room(); wet.gain.value = SCORE.wet; bus.connect(lp); lp.connect(master); lp.connect(v); v.connect(wet); wet.connect(master); }
        if (name !== M.chord) {
            const t = ctx.currentTime; if (bank) { bank.g.gain.cancelScheduledValues(t); bank.g.gain.setTargetAtTime(0, t, SCORE.outS / 3); bank.stop(t + SCORE.outS * 2); bank = null; }
            M.chord = name; if (name && notes) { bank = voices(notes); bank.g.gain.setTargetAtTime(1, t, SCORE.inS / 3); }
        }
        if (level !== M.level) { M.level = level; ramp(bus.gain, SCORE.level * level, level > 0 ? 2.4 : 0.5); }
    }
    const ramp = (p, v, s = 0.25) => { p.cancelScheduledValues(ctx.currentTime); p.setTargetAtTime(v, ctx.currentTime, s / 3); };
    return {
        /** Call from a press: a browser will not start sound otherwise. Resolves false when there is no audio here. */
        async start() { if (!ctx && !build()) return false; S.started = true; on = true; try { await ctx.resume(); } catch { return false; } ramp(master.gain, S.playing ? MIX.master : 0); return ctx.state === 'running'; },
        stop() { if (ctx) music(null, null, 0); on = false; if (ctx) { ramp(master.gain, 0, 0.3); setTimeout(() => { if (!on) ctx?.suspend(); }, 500); } },
        /** The clock runs or stands still: standing still is silent. */
        play(p) { S.playing = !!p; if (ctx && on) ramp(master.gain, p ? MIX.master : 0, 0.4); },
        set(sound, scene, opts) { last = gainsFor(sound, scene, opts); if (!ctx || !on) return; for (const k of ['breeze', 'river', 'surf', 'rumble', 'beads', 'wind']) ramp(G[k].gain, last[k]); },
        /** The film's music: a chord by name and its notes (Hz), 0–1 loud; null is silence. */
        music(name, notes, level) { S.score = { name, level }; music(name, notes, level); },
        /** The shock, once. `level` 0–1 (witness.js sound.blast at its arrival). */
        blast(level) {
            S.hits++; if (!ctx || !on) return; const t = ctx.currentTime, k = MIX.blast * (0.35 + 0.65 * level), len = 2.5 + 4.5 * level;
            const s = ctx.createBufferSource(), f = filt('lowpass', 2600, 0.7), g = ctx.createGain(); s.buffer = brown; s.loop = true; f.frequency.setValueAtTime(500 + 2600 * level, t); f.frequency.exponentialRampToValueAtTime(70, t + len); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(3.2 * k, t + 0.012); g.gain.exponentialRampToValueAtTime(0.001, t + len); chain(s, f, g).connect(out); s.start(t); s.stop(t + len);
            const o = ctx.createOscillator(), og = ctx.createGain(); o.frequency.setValueAtTime(74, t); o.frequency.exponentialRampToValueAtTime(27, t + 1.8); og.gain.setValueAtTime(0.0001, t); og.gain.exponentialRampToValueAtTime(1.1 * k, t + 0.02); og.gain.exponentialRampToValueAtTime(0.001, t + 2.4); chain(o, og).connect(out); o.start(t); o.stop(t + 2.5);
        },
        dispose() { clearInterval(tick); ctx?.close(); ctx = null; on = false; },
        get state() { return { on, playing: S.playing, audio: ctx?.state ?? 'none', hits: S.hits, gains: last, master: master?.gain.value ?? 0, score: S.score ?? null }; },
    };
}
