/** The direction s301-panel.js calls "as drawn on this page", worked out again from the published node and tilt. */
import * as K from '../../js/sgra/s301.js';
import { INC, SPIN_PA } from '../../js/sgra/model.js';
import { holeAxes } from '../../js/sgra/camera.js';
export function PAGE_AXIS_CHECK(row, near) {
    const D = Math.PI / 180, h = holeAxes(INC, SPIN_PA)[2], v = [h[1], -h[0], -h[2]], s = Math.sin(INC * D); // [N, E, away]: tilted INC from the way toward us, leaning to position angle SPIN_PA
    [s * Math.cos(SPIN_PA * D), s * Math.sin(SPIN_PA * D), -Math.cos(INC * D)].forEach((c, k) => near(v[k], c, 1e-9, 'page axis')); const a = K.spinAngles(row, v); near(a.tilt, 64.8, 0.5, 'angle between the gas’s axis and S301’s');
}
