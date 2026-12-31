/**
 * top-picture.js: the top of sagittarius.html holds one picture at a time, right under the menu: the
 * black hole, or the stars round it. This swaps them in place and loads the star scene when it is first
 * wanted. Anything marked data-pic="hole" or "stars" swaps to that picture; it computes nothing.
 */
const PIC = { hole: 'bh-top', stars: 'around' }, $ = (id) => document.getElementById(id);
let scene = null;
/** The star scene and the tables under it. */
export const loadStars = () => (scene ??= import('./page.js').catch((e) => { scene = null; $('sg-trace').textContent = 'The stars did not load. Reload the page to try again.'; throw e; }));

/** up: bring the picture into view as well, for a press further down the page. */
export function showPicture(name, { up = false } = {}) {
    const had = document.activeElement?.closest?.('[data-pic]'), at = $(PIC[name]);
    for (const k in PIC) $(PIC[k]).hidden = k !== name;
    if (name === 'stars') loadStars().catch(() => {});
    if (had && !had.offsetParent) at.querySelector(`[data-pic="${name}"]`).focus({ preventScroll: true }); // the pressed button went with its picture
    if (up) at.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}

document.addEventListener('click', (e) => { const b = e.target.closest?.('[data-pic]'); if (!b) return; e.preventDefault(); showPicture(b.dataset.pic, { up: b.tagName === 'A' }); });
// a link may ask for the stars; otherwise their tables load when they come near the screen
if (/[?&](view|detail|t|rate|look|stars)=/.test(location.search) || location.hash === '#around') showPicture('stars');
else new IntersectionObserver((e, o) => { if (e.some((x) => x.isIntersecting)) { o.disconnect(); loadStars().catch(() => {}); } }, { rootMargin: '500px' }).observe(document.querySelector('.sg-tiles'));
