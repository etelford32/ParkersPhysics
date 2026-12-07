/**
 * api/_lib/ovation-power.js — re-export of js/ovation-power.js.
 * The kernel lives in js/ so the browser feed (js/swpc-feed.js) and the
 * routes share ONE copy; api/ is not served statically. Read that header.
 */
export * from '../../js/ovation-power.js';
