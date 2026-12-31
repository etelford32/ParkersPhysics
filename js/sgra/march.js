/**
 * march.js — the hole and its gas from any side, one light ray per pixel
 * ════════════════════════════════════════════════════════════════════════
 * GLSL for stage.js plus the constants it needs. It is flow.js on a graphics
 * card: the same spacetime (KERR_GLSL, the site's one copy), the same gas motion
 * (gasFlow), the same emission and absorption, the same pattern (variability.js
 * glow). flow.js is the ORACLE: change it first. tests/sagittarius.spec.js draws
 * points from several cameras and holds them to rayIntensity.
 *
 * lens-map.js is quicker but knows one direction only, Earth's; this knows them all
 * and is drawn whenever the camera has moved.
 *
 * DIFFERENCES, on purpose: longer steps with the gas sampled in the middle of
 * each; hν ≪ kT in the absorption (true to 1e-9 here); a flare is a ball of the
 * same 1.3 GM/c² instead of its cut through the disc.
 * DISPLAY, invented: the faint background stars. The brighter ones are the
 * S-stars, in the directions their orbits put them and in the colours of their temperatures.
 */
import { KERR_GLSL } from '../observatory3d/ks-tracer.frag.js';
import { gasFlow, horizon, isco, synchMean, plasma, RG_CM } from './flow.js';

const QE = 4.80320471e-10, ME = 9.1093837e-28, C = 2.99792458e10;
export const SYN = Object.freeze({ x0: Math.log(1e-3), x1: Math.log(2e5), n: 1024 });
export const RATE = Object.freeze({ n: 512, r1: 120 });

/** ln of the field-averaged synchrotron function, evenly in ln x. */
export const synchTable = () => Float32Array.from({ length: SYN.n }, (_, k) => Math.log(synchMean(Math.exp(SYN.x0 + (SYN.x1 - SYN.x0) * k / (SYN.n - 1)) * 0.999999) + 1e-37));
/** How fast the gas turns, evenly in ln r from the horizon out. */
export function rateTable(a, mix) { const f = gasFlow(a, mix).rate, l0 = Math.log(horizon(a) * 1.005), l1 = Math.log(RATE.r1); return { l0, l1, t: Float32Array.from({ length: RATE.n }, (_, k) => f(Math.exp(l0 + (l1 - l0) * k / (RATE.n - 1)))) }; }
/** Everything about one gas model at one frequency, as shader numbers. peak: brightness drawn as full scale (cgs). */
export function gasUniforms({ a, mix }, m, nu, peak) {
    const p1 = plasma({ ...m, H: 1 }, 1, 0), nub = QE * p1.B / (2 * Math.PI * ME * C), K = m.n0 * QE * QE / (2 * Math.sqrt(3) * C);
    return { spin: [a, horizon(a), 1 - Math.sqrt(1 - a * a), isco(a)], mix, shape: [m.pn, m.pT, m.H, m.T0], c: [K * nu * RG_CM / (m.T0 * m.T0) / peak, nu / (1.5 * nub * m.T0 * m.T0), K * RG_CM / (2 * nu * ME * m.T0 ** 3)] };
}

/** rmax: gas is followed this far out, GM/c². quality: [step as a share of r, most steps]. */
export const MARCH = Object.freeze({ rmax: 60, high: [0.085, 220], low: [0.13, 110] });

/** The sky behind, seen through the bending: needs uStars, uNStars, uHot, uCool, uDot. Also used by hole-march.js. */
export const STAR_GLSL = `float hash(vec3 p) { p = fract(p*0.1031); p += dot(p, p.zyx+31.32); return fract((p.x+p.y)*p.z); }
/**
 * Stars seen in direction d. A star is a point, so it is drawn as one dot (uDot pixels
 * across) wherever its light lands, brighter where the bending spreads it (dx, dy: how
 * d changes from pixel to pixel) and fainter where it squeezes the sky together.
 */
vec3 starlight(vec3 d, vec3 dx, vec3 dy, float pix) {
    float A = dot(dx,dx), B = dot(dx,dy), E = dot(dy,dy), det = A*E-B*B; if (det < 1e-18 || A+E > 100.0*pix*pix) return vec3(0.0); // next to the shadow a whole sky fits in a pixel
    float mu = min(6.0, pix*pix/sqrt(det)); vec3 c = vec3(0.0);
#define DOT(e) exp(-0.9*(pow((E*dot(e,dx)-B*dot(e,dy))/det, 2.0)+pow((A*dot(e,dy)-B*dot(e,dx))/det, 2.0))/(wide*uDot*uDot))
    for (int i = 0; i < 40; i++) { if (i >= uNStars) break; vec3 e = d-uStars[i].xyz; if (dot(e,e) > 64.0*uDot*uDot*(A+E)) continue; float w = abs(uStars[i].w)*mu, wide = 1.0+0.5*min(w,8.0); c += min(2.2, 0.35*min(mu,1.0)+w)*DOT(e)*(uStars[i].w < 0.0 ? uCool : uHot); }
    vec3 m = abs(d); int ax = m.x > m.y ? (m.x > m.z ? 0 : 2) : (m.y > m.z ? 1 : 2); vec2 q = ax == 0 ? d.yz/m.x : ax == 1 ? d.xz/m.y : d.xy/m.z; float side = float(ax)+(ax == 0 ? sign(d.x) : ax == 1 ? sign(d.y) : sign(d.z))*3.0;
    for (int o = 0; o < 2; o++) { float N = o == 0 ? 26.0 : 60.0; vec2 i = floor(q*N); vec3 id = vec3(i, side+float(o)*7.0+40.0); if (hash(id) > 0.42) continue;
        vec2 at = (i+0.2+0.6*vec2(hash(id+3.1), hash(id+7.7)))/N; vec3 e = d-normalize(ax == 0 ? vec3(sign(d.x), at) : ax == 1 ? vec3(at.x, sign(d.y), at.y) : vec3(at, sign(d.z))); float wide = 1.0;
        c += min(1.3, (0.12+0.8*pow(hash(id+11.3), 5.0))*mu)*DOT(e)*mix(vec3(1.0,0.80,0.62), vec3(0.86,0.91,1.0), hash(id+17.9)); }
    return c;
}
/** The bend still to come between x and far away, for light already far from the hole: 2/b (1 − cos). */
vec3 last(vec3 x, vec3 d) { vec3 b = x-d*dot(x,d); float n = max(length(b), 1e-3); return normalize(d-b/n*(2.0/n)*(1.0-dot(x,d)/length(x))); }
`;

export const MARCH_GLSL = `
#define uM 1.0
#define uSpin (-uS.x)
uniform vec4 uS, uShape; uniform vec3 uCE; uniform float uMixG;            // the gas: gasUniforms
uniform mat3 uCam; uniform float uU, uPix, uRmax, uHk; uniform int uN;      // right, up, toward in the hole's frame; 1/distance
uniform sampler2D uSyn, uRate; uniform vec2 uRateL;
uniform vec4 uStars[40]; uniform int uNStars; uniform vec3 uHot, uCool; // direction, brightness (below 0: a cool giant)
 uniform float uSky, uGrid, uDot;
${KERR_GLSL}
float table(sampler2D t, float u, int n) { u = clamp(u, 0.0, 1.0) * float(n - 1); int k = min(int(u), n - 2); return mix(texelFetch(t, ivec2(k, 0), 0).r, texelFetch(t, ivec2(k + 1, 0), 0).r, u - float(k)); }
vec3 gasFlow(float r, float s2, float c2) { // flow.js gasFlow: u^t, u^r, u^φ
    float a = uS.x, S = r*r+a*a*c2, Dl = r*r-2.0*r+a*a, q0 = r*r+a*a, A = q0*q0-a*a*Dl*s2;
    float gtt = -(1.0-2.0*r/S), gtp = -2.0*a*r*s2/S, gpp = A*s2/S, w = -gtp/gpp, R = max(r*sqrt(s2), 1e-3), rI = uS.w;
    float Ok = 1.0/(R*sqrt(R)+a);
    if (R < rI) { float O = 1.0/(rI*sqrt(rI)+a), tt = -(1.0-2.0/rI), tp = -2.0*a/rI, pp = rI*rI+a*a+2.0*a*a/rI, l = -(tp+O*pp)/(tt+O*tp); Ok = -(gtp+l*gtt)/(gpp+l*gtp); }
    float Om = w+uMixG*(Ok-w), q = gtt+2.0*Om*gtp+Om*Om*gpp;
    if (q >= -1e-4) { Om = w; q = gtt-gtp*gtp/gpp; }
    float ur = -(1.0-uMixG)*sqrt(2.0*r*q0)/S, ut = sqrt((1.0+S/Dl*ur*ur)/-q);
    return vec3(ut, ur, Om*ut);
}
${STAR_GLSL}/** P: point in the plane through the hole, GM/c² right and up. → light, and the direction of the sky behind, scaled by how much of it gets through the gas. */
float march(vec2 P, out vec3 sky, out float grid, out float inside) {
    vec3 T = uCam[2], p0 = P.x*uCam[0]+P.y*uCam[1]; float b2 = dot(P,P), q = sqrt(1.0+b2*uU*uU), I = 0.0, spot = 0.0, tau = 0.0; sky = vec3(0.0); grid = 0.0; inside = 0.0;
    vec3 dir = (uU*p0-T)/q; float len = min(q/max(uU,1e-7), 1000.0), t = -len+b2*uU/(1.0+q), rh = uS.y, rm = uS.z, gap = uS.y-uS.z, a = uS.x;
    if (sqrt(b2)/q > uRmax*1.15) { sky = last(p0-dir*len, dir); return 0.0; }
    vec3 x = p0-dir*len, p = nullMomentum(x, dir), out3 = dir; float L = x.x*p.y-x.y*p.x; bool gone = false;
    for (int n = 0; n < 400; n++) {
        if (n >= uN) break;
        float r, f; vec3 k; kerrFK(x, r, f, k);
        if (r < rh*1.01) { gone = true; inside = 1.0; break; }
        if (r > uRmax*1.2 && dot(x,p) > 0.0) break;
        float h = r > uRmax*1.2 ? min(0.3*r, (r-uRmax)*0.7+1.0) : clamp(uHk*r, 0.03, 4.0);
        vec3 ax, ap, bx, bp, cx, cp, ex, ep; rhs(x, p, ax, ap); rhs(x+0.5*h*ax, p+0.5*h*ap, bx, bp); rhs(x+0.5*h*bx, p+0.5*h*bp, cx, cp); rhs(x+h*cx, p+h*cp, ex, ep);
        vec3 xm = x+0.5*h*bx, pm = p+0.5*h*bp, x1 = x+(h/6.0)*(ax+2.0*bx+2.0*cx+ex); kerrFK(xm, r, f, k); float kp = dot(pm,k), dt = h*(1.0+f*(1.0+kp));
        if (r < uRmax && r > rh*1.005) {
            float c2 = k.z*k.z, s2 = max(1.0-c2, 1e-6), z = k.z/(uShape.z*sqrt(s2)), Dl = r*r-2.0*r+a*a, Th = pow(r, -uShape.y);
            bool lit = z*z < 24.0 && Th*uShape.w > 0.3;
            if (lit || uSpotW > 0.0) {
                vec3 u = gasFlow(r, s2, c2); float inv = max(u.x+u.z*L+u.y*(kp-(2.0*r+L*a)/Dl), 1e-3), lr = log(r);
                float ph = atan(xm.y, xm.x)+atan(a, r)+(a > 1e-6 ? 2.0*a/gap*log((r-rh)/(r-rm)) : 0.0), tc = gap > 1e-6 && gap < 1.9999 ? 2.0/gap*(rh*log((r-rh)*0.5)-rm*log((r-rm)*0.5)) : 2.0*log((r-rh)*0.5), dly = t+0.5*dt-2.0*tc;
                if (lit && uGain > 0.0) {
                    float ne = pow(r, -uShape.x)*exp(-0.5*z*z), X = uCE.y*inv/(sqrt(ne/r)*Th*Th), S = exp(table(uSyn, (log(X)-(${SYN.x0}))/${SYN.x1 - SYN.x0}, ${SYN.n}));
                    if (X > ${Math.exp(SYN.x1).toFixed(1)}) S = 0.0;
                    float w = table(uRate, (lr-uRateL.x)/(uRateL.y-uRateL.x), ${RATE.n}), g = glow(lr, ph+w*dly, z), J = ne*S*g*h, dT = uCE.z*J/(Th*Th*Th), dI = uCE.x*J/(Th*Th*inv);
                    I += dI*exp(-tau)*(dT < 1e-3 ? 1.0-0.5*dT : (1.0-exp(-dT))/dT); tau += dT;
                }
                if (uSpotW > 0.0) { float at = ph-(uSpot.y-uSpot.z*dly), R = r*sqrt(s2), d2 = R*R+uSpot.x*uSpot.x-2.0*R*uSpot.x*cos(at)+r*r*c2; spot += uSpotW*exp(-d2/(2.0*uSpot.w*uSpot.w))*h/(2.5066*uSpot.w)*min(8.0, pow(inv, -2.5)); }
            }
        }
        if (uGrid > 0.0 && x.z*x1.z < 0.0) { // lines on the plane of the disc, bent like everything else
            float e = x.z/(x.z-x1.z); vec3 y = mix(x, x1, e); float R = length(y.xy), w = uPix*0.9, rr = R < 10.0 ? abs(R-round(R/5.0)*5.0) : abs(R-round(R/10.0)*10.0), az = atan(y.y,y.x)*${(12 / (2 * Math.PI)).toFixed(6)}, sp = abs(az-round(az))*R*${(2 * Math.PI / 12).toFixed(6)};
            float slope = abs(x1.z-x.z)/max(length(x1-x),1e-4); w /= max(slope, 0.12);
            if (R > uS.w && R < 30.5) grid += exp(-tau)*(max(smoothstep(w, 0.0, rr), 0.6*smoothstep(w, 0.0, sp))+smoothstep(w*1.4, 0.0, abs(R-uS.w)))*(1.0-smoothstep(20.0,31.0,R)*0.6);
        }
        x = x1; p += (h/6.0)*(ap+2.0*bp+2.0*cp+ep); t += dt; out3 = ex; if (tau > 10.0) break;
    }
    if (!gone && dot(x,p) > 0.0) sky = last(x, normalize(out3))*exp(-tau);
    return I*uGain+spot;
}
`;
