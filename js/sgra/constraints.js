/**
 * constraints.js — what has been MEASURED about Sagittarius A* (PURE data)
 * ════════════════════════════════════════════════════════════════════════
 * One table: the fit, the gates and the page all read it. Every row names its
 * paper and a literal string that must stand in that paper's LaTeX source;
 * `python3 scripts/build-sgra-stars.py --check` looks each one up.
 *
 * role: 'fit'  the flow model was fitted to it
 *       'held' predicted, never fitted
 *       'set'  used as an input (a direction, a blur, a statistic)
 *       'gas'  the simulated winds (rust-sgra-winds) are held against it
 */
const EHT1 = { arxiv: '2311.08680', file: 'main.tex', label: 'EHT Collaboration 2022, Paper I' };
const EHT2 = { arxiv: '2311.08679', file: 'main.tex', label: 'EHT Collaboration 2022, Paper II' };
const EHT5 = { arxiv: '2311.09478', file: 'observations.tex', label: 'EHT Collaboration 2022, Paper V' };
const EHT5M = { ...EHT5, file: 'models.tex' };
const ALMA = { arxiv: '2207.06829', file: 'S5_Modeling.tex', label: 'Wielgus et al. 2022 (ALMA)' };
const ALMA4 = { ...ALMA, file: 'S4_Variability.tex' };
const NIR = { arxiv: '2004.07185', file: '37717corr.tex', label: 'GRAVITY Collaboration 2020 (fluxes)' };
const FLARE = { arxiv: '2307.11821', file: 'polarimetry_and_astrometry_of_NIR_Flares.tex', label: 'GRAVITY Collaboration 2023 (flares)' };

const S17 = { arxiv: '1611.09144', file: 'paper.tex', label: 'Gillessen et al. 2017' };
const CHANDRA = { arxiv: 'astro-ph/0102151', file: 'ms.tex', label: 'Baganoff et al. 2003 (Chandra)' };
const WINDS = { arxiv: '1805.00474', file: 'stellar_wind.tex', label: 'Ressler et al. 2018' };

const row = (id, src, find, o) => Object.freeze({ id, src, find, ...o });
export const CONSTRAINTS = Object.freeze({
    flux230: row('flux230', { ...ALMA, file: 'S7_Summary.tex' }, 'low flux density of $2.4\\pm0.2$\\,Jy', { role: 'fit', name: 'Brightness at 230 GHz', unit: 'Jy', value: 2.4, lo: 2.2, hi: 2.6 }),
    ringD: row('ringD', EHT1, 'Diameter, $d$ & $51.8 \\pm 2.3\\,\\mu{\\rm as}$', { role: 'fit', name: 'Ring diameter', unit: 'μas', value: 51.8, lo: 49.5, hi: 54.1 }),
    ringW: row('ringW', EHT1, 'Fractional width, $W/d$ & ${\\sim}\\,30-50\\%$', { role: 'fit', name: 'Ring width ÷ diameter', unit: '', lo: 0.3, hi: 0.5 }),
    ringA: row('ringA', EHT1, 'Brightness asymmetry, $A$ & ${\\sim}\\,0.04-0.3$', { role: 'fit', name: 'Lopsidedness of the ring', unit: '', lo: 0.04, hi: 0.3 }),
    nul: row('nul', EHT5, 'always occurs between 2.5--3.5\\,$\\mathrm{G}\\lambda$', { role: 'fit', name: 'First dip in the signal', unit: 'Gλ', lo: 2.5, hi: 3.5 }),
    longV: row('longV', EHT5, '$4\\% / 50\\% = 0.08$ of the zero-baseline flux', { role: 'fit', name: 'Signal left at 6–8 Gλ', unit: '', lo: 0, hi: 0.08 }),
    size230: row('size230', EHT5, 'produces a scattering-corrected 93.6\\uas FWHM upper limit and 34.4\\uas FWHM lower limit', { role: 'fit', name: 'Overall size at 230 GHz', unit: 'μas', lo: 34.4, hi: 93.6 }),
    flux86: row('flux86', EHT5, '$F_{86} = 2.0 \\pm 0.2\\,\\mathrm{Jy}$ ($2\\sigma$ errors)', { role: 'fit', name: 'Brightness at 86 GHz', unit: 'Jy', value: 2.0, lo: 1.8, hi: 2.2 }),
    size86: row('size86', EHT5, '${\\rm FWHM}_{maj} = 146^{+11}_{-12}\\uas$', { role: 'fit', name: 'Size at 86 GHz', unit: 'μas', value: 146, lo: 134, hi: 157 }),
    nirCap: row('nirCap', EHT5, 'we set a conservative threshold of $1.0$\\,mJy', { role: 'fit', name: 'Steady infrared, upper limit', unit: 'mJy', lo: 0, hi: 1 }),
    shadow: row('shadow', EHT1, 'd_{\\rm sh}$ & $48.7 \\pm 7.0\\,\\mu{\\rm as}$', { role: 'held', name: 'Shadow diameter', unit: 'μas', value: 48.7, lo: 41.7, hi: 55.7 }),
    spotPeriod: row('spotPeriod', FLARE, '$P = 60 \\pm 3 \\; \\SI{}{\\min}$', { role: 'held', name: 'Flare orbit, once round', unit: 'min', value: 60, lo: 57, hi: 63 }),
    oneZoneN: row('oneZoneN', EHT5M, 'n_e &\\simeq 1.0\\times10^6\\cm^{-3}', { role: 'held', name: 'Electron density, EHT’s simple estimate', unit: 'cm⁻³', value: 1e6 }),
    oneZoneT: row('oneZoneT', EHT5M, '\\Theta_e \\equiv \\kB T_e / (m_e c^2) \\sim 10', { role: 'held', name: 'Electron temperature, EHT’s simple estimate', unit: 'kT/mc²', value: 10 }),
    spotR: row('spotR', FLARE, '$R = 8.9^{+1.5}_{-1.3} R_g$', { role: 'set', name: 'Flare orbit radius', unit: 'GM/c²', value: 8.9, lo: 7.6, hi: 10.4 }),
    inc: row('inc', FLARE, '$i = 154.9^{ +\\SI{4.6}{\\degree} }_{ \\SI{-4.6}{\\degree}}$', { role: 'set', name: 'Tilt of the flare orbit', unit: '°', value: 154.9, lo: 150.3, hi: 159.5 }),
    node: row('node', FLARE, '$\\Omega = 177.3^{ +\\SI{24}{\\degree} }_{ \\SI{-23}{\\degree}}$', { role: 'set', name: 'Direction of the flare orbit’s node', unit: '°', value: 177.3, lo: 154.3, hi: 201.3 }),
    scatter: row('scatter', EHT2, 'second moment of $23.6 \\times 12.1$\\,${\\rm \\mu}$as in FWHM at PA=82$^\\circ$', { role: 'set', name: 'Blur by gas on the way here', unit: 'μas', value: 23.6 }),
    drw: row('drw', ALMA, 'FULL HI$^{a}$ & $2.43^{+0.15}_{-0.18}$ & $0.29^{+0.10}_{-0.03}$ & $8.07^{+5.79}_{-1.70}$', { role: 'set', name: 'Flicker at 230 GHz: mean, spread, memory', unit: 'Jy, Jy, h', value: [2.43, 0.29, 8.07] }),
    m3: row('m3', ALMA4, 'HI & 0.049 & 0.029 & 0.040 & 0.040 & 0.115', { role: 'held', name: 'Variation within 3 hours', unit: '', lo: 0.024, hi: 0.117 }),
    nirPct: row('nirPct', NIR, '2017, 2018 \\& 2019 average & $0.28\\pm0.07$ & $0.4\\pm0.1$ & $1.1\\pm0.3$ & $3.4\\pm1.7$ & $6.9\\pm3.8$', { role: 'set', name: 'Infrared brightness, 5/14/50/86/95 % of the time', unit: 'mJy', value: [0.28, 0.4, 1.1, 3.4, 6.9] }),
    nirMax: row('nirMax', NIR, 'reported a flare of unprecedented brightness (magnitude $\\sim12$ in $\\mathrm{Ks}$)', { role: 'set', name: 'Brightest infrared flare reported', unit: 'mag', value: 12 }),
    s2mag: row('s2mag', NIR, '14.12', { role: 'set', name: 'S2 in the same band', unit: 'mag', value: 14.12 }),
    nirBreak: row('nirBreak', NIR, 'timescales longer than $\\sim250 ~\\mathrm{min}$', { role: 'set', name: 'Infrared memory', unit: 'min', value: 250 }),
    nirSlope: row('nirSlope', NIR, 'single power law slope, $\\Gamma \\sim2$', { role: 'set', name: 'Infrared power spectrum slope', unit: '', value: 2 }),
    flareSlope: row('flareSlope', NIR, 'For flares, the spectral index is $\\alpha_{\\nu F_{\\nu}} \\sim 0.5$', { role: 'set', name: 'Infrared colour of flares, νF_ν slope', unit: '', value: 0.5 }),
    lbol: row('lbol', EHT5M, 'The bolometric luminosity of \\sgra is $L_\\mathrm{bol} \\sim 10^{35}\\ergps$ in a quiescent, non-flaring state', { role: 'set', name: 'All the light of the gas when quiet', unit: 'erg/s', value: 1e35 }),
    s2wind: row('s2wind', WINDS, 'predicts a mass-loss rate of  $\\approx 2 \\times 10^{-8}$ $M_\\odot$/yr for a fiducial wind speed of $2000$ km/s', { role: 'set', name: 'S2’s wind, in theory', unit: 'Suns a year, km/s', value: [2e-8, 2000] }),
    s2windMax: row('s2windMax', { arxiv: '0711.3344', file: 'ms.tex', label: 'Martins et al. 2008' }, 'conservative upper limits of \\mdot\\ $\\lesssim 3\\times 10^{-7}$ \\myr', { role: 'set', name: 'S2’s wind, upper limit', unit: 'Suns a year', value: 3e-7 }),
    // what the simulated gas is held against. None of it was used to make the gas.
    xIn: row('xIn', CHANDRA, 'absorption-corrected luminosity is $(2.4^{+3.0}_{-0.6}) \\times 10^{33}$ ergs s$^{-1}$', { role: 'gas', name: 'X-rays from within 1.5″ of the hole', unit: '× 10³³ erg/s', value: 2.4, lo: 1.8, hi: 5.4 }),
    xOut: row('xOut', WINDS, '\\emph{Chandra} measurements of $2.4$ (1.8-3.2) $\\times 10^{34}$ erg/s', { role: 'gas', name: 'X-rays from 1.5″ to 10″ out', unit: '× 10³³ erg/s', value: 24, lo: 18, hi: 32 }),
    neOut: row('neOut', CHANDRA, 'best-estimate ambient plasma conditions are $n_{\\rm e} \\approx 130$', { role: 'gas', name: 'Electrons per cm³, 1.5″ out', unit: 'cm⁻³', value: 130 }),
    discTilt: row('discTilt', S17, 'at ($ \\Omega = 104^\\circ$, $i = 126^\\circ$)', { role: 'set', name: 'Tilt of the disc of young stars', unit: '°', value: 126 }),
    discNode: row('discNode', S17, 'at ($ \\Omega = 104^\\circ$, $i = 126^\\circ$)', { role: 'set', name: 'Direction of that disc’s node', unit: '°', value: 104 }),
    mdotSim: row('mdotSim', WINDS, 'The accretion rate varies between $\\sim 2.0 \\times 10^{-7} \\dot M_\\odot$/yr to $\\sim 1.75 \\times 10^{-6} \\dot M_\\odot$/yr', { role: 'gas', name: 'Gas falling in, a published simulation of the same winds', unit: 'millionths of a Sun a year', lo: 0.2, hi: 1.75 }),
    mdotHole: row('mdotHole', { arxiv: '2311.09478', file: 'main.tex', label: 'EHT Collaboration 2022, Paper V' }, 'accretion rate $(5.2$--$9.5)\\times10^{-9}\\msun\\yr^{-1}$', { role: 'set', name: 'Gas reaching the hole itself', unit: 'Suns a year', lo: 5.2e-9, hi: 9.5e-9 }),
    s2flux: row('s2flux', NIR, 'to be $15.8\\pm 1.5\\mathrm{mJy}$', { role: 'set', name: 'S2 in the infrared', unit: 'mJy', value: 15.8 }),
});
export const QUOTES = Object.values(CONSTRAINTS).map((r) => ({ id: r.id, arxiv: r.src.arxiv, file: r.src.file, find: r.find }));

/** 'in' | 'near' (within one more half-range) | 'out', for a row with lo and hi. */
export function verdict(c, x) {
    if (!Number.isFinite(x) || c.lo == null) return 'none';
    if (x >= c.lo && x <= c.hi) return 'in';
    const w = c.hi - c.lo; return x >= c.lo - w / 2 && x <= c.hi + w / 2 ? 'near' : 'out';
}
