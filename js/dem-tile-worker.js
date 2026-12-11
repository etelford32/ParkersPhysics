/**
 * dem-tile-worker.js — decodes Terrarium PNG bytes to RGBA off the main thread
 * for js/dem-tiles.js. Colour management OFF: a colour-converted or
 * premultiplied Terrarium pixel is a wrong HEIGHT. Replies { id, data } with
 * the RGBA buffer transferred, or data null when the bytes are not a 256²
 * image (the store treats that as a hole).
 */
self.onmessage = async (ev) => {
    const { id, buf } = ev.data || {};
    try {
        const bmp = await createImageBitmap(new Blob([buf], { type: 'image/png' }),
            { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
        if (bmp.width !== 256 || bmp.height !== 256) { bmp.close?.(); self.postMessage({ id, data: null }); return; }
        const c = new OffscreenCanvas(256, 256);
        const cx = c.getContext('2d', { willReadFrequently: true });
        cx.drawImage(bmp, 0, 0);
        bmp.close?.();
        const data = cx.getImageData(0, 0, 256, 256).data.buffer;
        self.postMessage({ id, data }, [data]);
    } catch {
        self.postMessage({ id, data: null });
    }
};
