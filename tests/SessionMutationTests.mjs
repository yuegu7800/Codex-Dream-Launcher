import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {applyToSession, removeFromSession} from '../engine/scripts/injector.mjs';

const fixture = await fs.mkdtemp(path.join(os.tmpdir(), 'dragon-session-test-'));
try {
  const bytes = Buffer.alloc(600000, 37);
  const mediaPath = path.join(fixture, 'video.mp4');
  await fs.writeFile(mediaPath, bytes);
  const payload = {mediaType:'video', mediaPath, mediaMime:'video/mp4', mediaSize:bytes.length,
    payload:'install()'};
  const makeSession = () => {
    const committed = [];
    let chunks = null;
    let received = 0;
    let installing = 0;
    let maxInstalling = 0;
    let failNextInstall = false;
    let removals = 0;
    const context = vm.createContext({window:{}, install() {
      if (failNextInstall) { failNextInstall = false; throw new Error('fixture-install-failed'); }
      installing++;
      maxInstalling = Math.max(maxInstalling, installing);
      context.window.__CODEX_DREAM_SKIN_STATE__ = {
        cleanup() { assert.equal(installing,0,'Pause interrupted a video transfer'); removals++; return true; },
        beginMedia() { chunks = []; received = 0; return true; },
        appendMedia(encoded) {
          const chunk = Buffer.from(encoded, 'base64');
          if (!chunks || received + chunk.length > bytes.length) return false;
          chunks.push(chunk); received += chunk.length; return true;
        },
        commitMedia() {
          if (!chunks || received !== bytes.length) return false;
          committed.push(Buffer.concat(chunks)); chunks = null; installing--; return true;
        },
      };
      return {installed:true};
    }});
    return {
      committed, get maxInstalling() { return maxInstalling; },
      get removals() { return removals; },
      rejectNextInstall() { failNextInstall = true; },
      send:async () => ({}),
      async evaluate(expression) {
        // Force overlap at each asynchronous CDP round trip, as happens when
        // Page.loadEventFired runs while the watch loop is applying a theme.
        await new Promise(resolve => setTimeout(resolve, 2));
        return vm.runInContext(expression, context);
      },
    };
  };
  const session = makeSession();
  await Promise.all([applyToSession(session,payload), applyToSession(session,payload)]);
  assert.equal(session.maxInstalling, 1, 'Same-target applications overlapped');
  assert.equal(session.committed.length, 2);
  for (const actual of session.committed) assert.deepEqual(actual, bytes, 'Video chunks were mixed');
  session.rejectNextInstall();
  const recovery = await Promise.allSettled([
    applyToSession(session,payload), applyToSession(session,payload),
  ]);
  assert.equal(recovery[0].status,'rejected');
  assert.match(recovery[0].reason.message,/fixture-install-failed/);
  assert.equal(recovery[1].status,'fulfilled','One failed apply poisoned the queue');
  await Promise.all([applyToSession(session,payload), removeFromSession(session)]);
  assert.equal(session.removals,1,'Queued pause did not run after apply');
  // A slow renderer must not hold up a different target's mutation queue.
  let entered = 0;
  let release;
  const bothEntered = new Promise(resolve => { release = resolve; });
  const independent = () => ({send:async()=>({}), async evaluate() {
    if (++entered === 2) release();
    await bothEntered;
    return {installed:true};
  }});
  let timeout;
  try {
    await Promise.race([
      Promise.all([applyToSession(independent(),{mediaType:'image',payload:'image'}),
        applyToSession(independent(),{mediaType:'image',payload:'image'})]),
      new Promise((_,reject) => { timeout = setTimeout(()=>reject(new Error('Independent targets blocked each other')),1000); }),
    ]);
  } finally { clearTimeout(timeout); }
  const closed = makeSession(); closed.closed = true;
  await assert.rejects(applyToSession(closed,payload),/closed/i);
  assert.equal(closed.committed.length,0);
} finally {
  await fs.rm(fixture,{recursive:true,force:true});
}
console.log('PASS: concurrent same-target video applications do not mix chunks; failed and closed sessions are handled.');
