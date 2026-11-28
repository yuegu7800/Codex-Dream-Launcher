import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';

const source = await fs.readFile(new URL('../engine/assets/renderer-inject.js',import.meta.url),'utf8');
const start = source.indexOf('  const analyzeArt = () =>');
const end = source.indexOf('  const installStyle = () =>', start);
assert(start >= 0 && end > start, 'Renderer analysis function not found');
const analyzeSource = source.slice(start,end) + '\nanalyzeArt()';
for (const artUrl of [null, '', 'blob:test-image']) {
  let images = 0;
  const sources = [], timers = new Set();
  const metrics = {};
  class Image {
    constructor() { images++; }
    set src(value) {
      sources.push(String(value));
      queueMicrotask(()=>this.onerror?.());
    }
  }
  const context = vm.createContext({artUrl, metrics, analysisTimer:null, now:()=>0,
    window:{Image}, document:{createElement() { throw new Error('Unexpected canvas creation'); }},
    setTimeout() { const timer = {}; timers.add(timer); return timer; },
    clearTimeout(timer) { timers.delete(timer); },
  });
  assert.equal(await vm.runInContext(analyzeSource,context),null);
  assert.equal(images,artUrl ? 1 : 0,'Video analysis must not create or load an Image');
  assert.deepEqual(sources,artUrl ? [artUrl] : [],'An absent image URL caused a resource request');
  assert.equal(timers.size,0,'Analysis left a timeout alive');
}
console.log('PASS: video themes skip absent image analysis without requesting app://-/null; image error cleanup remains intact.');
