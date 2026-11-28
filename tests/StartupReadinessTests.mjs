import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

const exec = promisify(execFile);
const fixture = await fs.mkdtemp(path.join(os.tmpdir(), 'dragon-readiness-'));
const runner = fileURLToPath(new URL('../scripts/Wait-DragonSkinReady.mjs', import.meta.url));
const injector = path.join(fixture, 'injector.mjs');
const report = path.join(fixture, 'report.json');
const ready = path.join(fixture, 'ready.flag');
const port = 15335;
const browserId = 'expected-browser';
const preload = `
  const mode = process.env.DRAGON_TEST_MODE;
  let lists = 0, versions = 0;
  let browserSocket;
  globalThis.fetch = async (url, options) => {
    if (url === 'http://127.0.0.1:15335/json/version') {
      if (++versions === 1) return new Response(null,{status:503});
      const id = mode === 'wrong-browser' ? 'wrong-browser' : 'expected-browser';
      return Response.json({webSocketDebuggerUrl:'ws://127.0.0.1:15335/devtools/browser/'+id});
    }
    if (url !== 'http://127.0.0.1:15335/json/list') throw new Error('Unexpected endpoint');
    if (mode === 'wrong-browser') throw new Error('Wrong browser reached target polling');
    if (++lists === 1 || mode === 'unavailable') {
      if (mode === 'closed-browser') browserSocket.dispatchEvent(new Event('close'));
      throw new DOMException('fixture request timeout','TimeoutError');
    }
    return Response.json([{type:'page', url:'app://-/index.html', id:'page-one',
      webSocketDebuggerUrl:'ws://127.0.0.1:15335/devtools/page/page-one'}]);
  };
  globalThis.WebSocket = class extends EventTarget {
    constructor(url) {
      super();
      if (url.includes('/browser/')) browserSocket = this;
      queueMicrotask(() => this.dispatchEvent(new Event('open')));
    }
    close() {}
    send(text) {
      const {id, method} = JSON.parse(text);
      if (method !== 'Runtime.evaluate') throw new Error('Unexpected method: '+method);
      const value = {playing:true, framesBefore:6, framesAfter:12};
      queueMicrotask(() => this.dispatchEvent(new MessageEvent('message',
        {data:JSON.stringify({id,result:{result:{value}}})})));
    }
  };
`;
const loader = 'data:text/javascript;base64,' + Buffer.from(preload).toString('base64');

try {
  await fs.writeFile(injector, `
    export const loadPayload = async () => ({mediaType:'video', theme:{id:'fixture'}, revision:'one'});
    export const verifySession = async () => ({installed:true, mediaReady:true, pass:true, transport:'video'});
  `);
  for (const [mode, expectedError] of [
    ['recover', null],
    ['unavailable', /fixture request timeout/],
    ['closed-browser', /verified Codex browser closed/],
    ['wrong-browser', /wrong-browser/],
  ]) {
    await fs.rm(ready, {force:true});
    await fs.writeFile(report, JSON.stringify({pass:true, browserId:'previous-session'}));
    const args = ['--import',loader,runner,'--port',String(port),'--browser-id',browserId,
      '--injector',injector,'--theme-dir',fixture,'--ready-file',ready,'--report',report,'--timeout-ms','1600'];
    const run = exec(process.execPath,args,{timeout:8000,env:{...process.env, DRAGON_TEST_MODE:mode}});
    if (expectedError) await assert.rejects(run, expectedError);
    else await run;
    const result = JSON.parse(await fs.readFile(report,'utf8'));
    assert.equal(result.browserId,browserId);
    assert.equal(result.pass,!expectedError);
    if (expectedError) {
      assert.match(result.error,expectedError);
      await assert.rejects(fs.access(ready),{code:'ENOENT'});
    } else {
      assert.equal(result.endpointRetries,2);
      assert(result.video.framesAfter > result.video.framesBefore);
      assert.equal(JSON.parse(await fs.readFile(ready,'utf8')).targetId,'page-one');
    }
  }
} finally {
  // Remove only the files created by this fixture.
  for (const file of [ready, report, injector]) await fs.rm(file,{force:true});
  await fs.rmdir(fixture);
}
console.log('PASS: startup recovers from transient endpoint timeouts, reports real failures, and rejects a changed browser identity.');
