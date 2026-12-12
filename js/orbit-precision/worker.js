import {benchmark, decode, METHODS} from './benchmark.js';

async function read(name) {
    const response = await fetch(new URL('../../data/orbit-precision/'+name, import.meta.url));
    if (!response.ok) throw new Error('Reference request failed ('+response.status+').');
    return name.endsWith('.json') ? response.json() : decode(await response.arrayBuffer());
}
self.onmessage = async ({data:settings}) => {
    try {
        const [epoch,table] = await Promise.all([read('epoch.json'),read('moon.f64')]);
        const runs = METHODS.map((_,i) => benchmark(epoch,table,settings,i));
        self.postMessage({runs,epoch});
    } catch (error) { self.postMessage({error:error.message}); }
};
