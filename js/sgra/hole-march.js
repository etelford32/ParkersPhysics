/**
 * hole-march.js — the simulated gas as it would look: light bent round the hole, one ray per pixel
 * ════════════════════════════════════════════════════════════════════════
 * GLSL for hole-view.js plus its numbers. hole-data.js + flow.js are the ORACLE (same spacetime,
 * same emission law, same reading of the frames): change them first; tests/sagittarius.spec.js
 * holds this shader to them. Differences: longer steps, gas read in the middle of each.
 */
import { KERR_GLSL } from '../observatory3d/ks-tracer.frag.js';
import { STAR_GLSL, SYN } from './march.js';
import { horizon, RG_CM } from './flow.js';
import { PACK } from './hole-data.js';

const QE = 4.80320471e-10, ME = 9.1093837e-28, C = 2.99792458e10, f = (x) => (Number.isInteger(x) ? `${x}.0` : `${x}`);
/** The emission law as three numbers for the shader. peak: brightness drawn as full scale (cgs). */
export const lightUniforms = (nu, peak) => { const K = QE * QE * RG_CM / (2 * Math.sqrt(3) * C); return [K * nu / peak, Math.log(nu / (1.5 * QE / (2 * Math.PI * ME * C))), K / (2 * nu * ME)]; };
export const holeUniforms = (a) => [a, horizon(a), 1 - Math.sqrt(1 - a * a)];
/** [step as a share of r, most steps] */
export const STEPS = Object.freeze({ high: [0.07, 320], low: [0.12, 170] });

/** hole-data.js latOf. */
export const LAT_GLSL = `float latOf(float th) { float t = th*${f(2 / Math.PI)}-1.0; return 0.5+0.5*t*${f(1 + PACK)}/(1.0+${f(PACK)}*abs(t)); }`;

export const HOLE_GLSL = `
precision highp float; precision highp sampler3D; precision highp sampler2D;
#define uM 1.0
#define uSpin (-uS.x)
uniform vec3 uS, uCE; uniform mat3 uCam; uniform float uU, uPix, uHk, uSky, uDot, uJit, uTick, uMixT, uEvery; uniform int uN, uNStars; uniform vec4 uStars[40]; uniform vec3 uHot, uCool;
uniform sampler3D uA, uB; uniform sampler2D uSyn, uMove; uniform vec4 uGrid4; uniform vec2 uNe, uTh, uBf; uniform float uCut; // uGrid4: ln r0, 1/(ln r1 - ln r0), r1, 1/every
${KERR_GLSL}
${STAR_GLSL}
${LAT_GLSL}
float syn(float lx) { float u = clamp((lx-(${f(SYN.x0)}))/${f(SYN.x1 - SYN.x0)}, 0.0, 1.0)*${f(SYN.n - 1)}; int k = min(int(u), ${SYN.n - 2}); return exp(mix(texelFetch(uSyn, ivec2(k,0), 0).r, texelFetch(uSyn, ivec2(k+1,0), 0).r, u-float(k))); }
float timeRate(float a, float r, float s2, float c2, vec3 V) { float S = r*r+a*a*c2, q = 2.0*r/S; return inversesqrt(max(1.0-q-2.0*q*V.x+2.0*a*q*s2*V.z-(1.0+q)*V.x*V.x+2.0*a*s2*(1.0+q)*V.x*V.z-S*V.y*V.y-s2*(S+a*a*s2*(1.0+q))*V.z*V.z, 1e-3)); }
float march(vec2 P, out vec3 sky, out float inside, out float tau) {
    vec3 T = uCam[2], p0 = P.x*uCam[0]+P.y*uCam[1]; float b2 = dot(P,P), q = sqrt(1.0+b2*uU*uU), I = 0.0; sky = vec3(0.0); inside = 0.0; tau = 0.0;
    vec3 dir = (uU*p0-T)/q; float len = min(q/max(uU,1e-7), 1000.0), t = -len+b2*uU/(1.0+q), rh = uS.y, rm = uS.z, gap = uS.y-uS.z, a = uS.x, R1 = uGrid4.z;
    if (sqrt(b2)/q > R1*1.15) { sky = last(p0-dir*len, dir); return 0.0; }
    vec3 x = p0-dir*len, p = nullMomentum(x, dir), out3 = dir; float L = x.x*p.y-x.y*p.x; bool gone = false;
    for (int n = 0; n < 900; n++) {
        if (n >= uN) break;
        float r, f; vec3 k; kerrFK(x, r, f, k);
        if (r < rh*1.01) { gone = true; inside = 1.0; break; }
        if (r > R1*1.2 && dot(x,p) > 0.0) break;
        float h = r > R1*1.2 ? min(0.3*r, (r-R1)*0.7+1.0) : clamp(min(uHk*r, 0.12*abs(x.z)+0.15*uHk*r), 0.01, 3.0); // short steps through the middle plane, where the gas can be a thin sheet
        if (n == 0) h *= 0.5+0.5*uJit*fract(52.9829189*fract(dot(gl_FragCoord.xy+5.588238*uTick, vec2(0.06711056,0.00583715))));
        vec3 ax, ap, bx, bp, cx, cp, ex, ep; rhs(x, p, ax, ap); rhs(x+0.5*h*ax, p+0.5*h*ap, bx, bp); rhs(x+0.5*h*bx, p+0.5*h*bp, cx, cp); rhs(x+h*cx, p+h*cp, ex, ep);
        vec3 xm = x+0.5*h*bx, pm = p+0.5*h*bp; kerrFK(xm, r, f, k); float kp = dot(pm,k), dt = h*(1.0+f*(1.0+kp));
        if (r < R1 && r > rh*1.005) {
            float c2 = min(k.z*k.z, 1.0-1e-6), s2 = 1.0-c2, sn = sqrt(s2), Dl = r*r-2.0*r+a*a, lr = log(r), v = (lr-uGrid4.x)*uGrid4.y, th = latOf(acos(clamp(k.z,-1.0,1.0)));
            float ph = atan(xm.y, xm.x)+atan(a, r)+(a > 1e-6 ? 2.0*a/gap*log((r-rh)/(r-rm)) : 0.0), tc = gap < 1.9999 ? 2.0/gap*(rh*log((r-rh)*0.5)-rm*log((r-rm)*0.5)) : 2.0*log((r-rh)*0.5), dly = t+0.5*dt-2.0*tc;
            vec4 M = texture(uMove, vec2(th, v)); vec3 V = M.xyz; float w0 = ph+M.w*(dly-uMixT*uEvery), w1 = w0+M.w*uEvery; // the gas moves at V, its pattern turns at M.w
            vec3 g = mix(textureLod(uA, vec3(w0*0.15915494, th, v), 0.0).rgb, textureLod(uB, vec3(w1*0.15915494, th, v), 0.0).rgb, uMixT);
            if (g.r > uCut) {
                float ut = timeRate(a, r, s2, c2, V), inv = max(ut*(1.0+V.z*L+V.x*(kp-2.0*(2.0*r+L*a)/Dl)+V.y*((xm.x*pm.x+xm.y*pm.y)*k.z/sn-r*sn*pm.z)), 1e-3);
                float ln = uNe.x+uNe.y*g.r, lT = uTh.x+uTh.y*g.g, lB = uBf.x+uBf.y*g.b, lX = uCE.y+log(inv)-lB-2.0*lT, S = lX > ${f(SYN.x1)} ? 0.0 : syn(lX), J = exp(ln-2.0*lT)*S*h, dT = uCE.z*J*exp(-lT), dI = uCE.x*J/inv;
                I += dI*exp(-tau)*(dT < 1e-3 ? 1.0-0.5*dT : (1.0-exp(-dT))/dT); tau += dT;
            }
        }
        x += (h/6.0)*(ax+2.0*bx+2.0*cx+ex); p += (h/6.0)*(ap+2.0*bp+2.0*cp+ep); t += dt; out3 = ex; if (tau > 10.0) break;
    }
    if (!gone && dot(x,p) > 0.0) sky = last(x, normalize(out3))*exp(-tau);
    return I;
}
`;
