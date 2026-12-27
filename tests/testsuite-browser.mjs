import assert from 'node:assert/strict';
import { syntheticRecording } from './synthetic-recording.mjs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const browserPaths = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean);
const executable = browserPaths.find(existsSync);
assert.ok(executable, 'Chrome or Edge required');

const html = await readFile(new URL('../index.html', import.meta.url));
const profile = await mkdtemp(join(tmpdir(), 'intervalltrainer-suite-'));
const server = createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

let browser, socket;
try {
  browser = spawn(executable, [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    '--autoplay-policy=no-user-gesture-required',
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    '--no-first-run',
    '--no-default-browser-check',
    'about:blank',
  ], { stdio: ['ignore', 'pipe', 'pipe'] });

  let stderr = '';
  const wsUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Chrome did not start: ' + stderr)), 12000);
    browser.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) { clearTimeout(timer); resolve(m[1]); }
    });
  });

  const targets = await (await fetch(wsUrl.replace('ws://', 'http://').replace(/\/devtools\/browser\/.*/, '/json'))).json();
  const pageTarget = targets.find((t) => t.type === 'page');
  assert.ok(pageTarget, 'No page target');

  socket = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await once(socket, 'open');

  let nextId = 0;
  const pending = new Map();
  const errors = [];
  socket.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message));
      else p.resolve(msg.result);
    } else if (msg.method === 'Runtime.exceptionThrown') {
      errors.push(msg.params.exceptionDetails?.exception?.description || msg.params.exceptionDetails?.text);
    }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evalJs = async (expression, awaitPromise = false) => {
    const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise });
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    return res.result.value;
  };

  await send('Runtime.enable');
  await send('Page.enable');
  await send('Page.navigate', { url: `http://127.0.0.1:${port}/index.html` });
  await delay(800);

  assert.equal(await evalJs('get("welcome").open'), true);
  await evalJs('dismissWelcome(); setLanguage("en", false)');
  assert.equal(await evalJs('get("welcome").open'), false);
  assert.equal(await evalJs('get("paypal-support")'),null);
  assert.equal(await evalJs('audio===null'),true);
  await evalJs('get("settings-toggle").click(); get("testsuite-open").click(); get("suite-start").click()');
  await delay(1100);
  assert.equal(await evalJs('get("suite-step-record").hidden'),false);
  await evalJs('get("suite-close").click(); get("settings-close").click()');
  await send('Page.reload');
  await delay(700);
  assert.equal(await evalJs('get("welcome").open'), true);
  await evalJs('dismissWelcome(); setLanguage("en", false)');
  assert.equal(await evalJs('get("welcome").open'), false);
  for (const width of [360,1280]) {
    await send('Emulation.setDeviceMetricsOverride',{width,height:760,deviceScaleFactor:1,mobile:width<500});
    await evalJs('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))', true);
    const zones=await evalJs(`(()=>{
      const r=get('stats-open').getBoundingClientRect();
      const id=(x,y)=>document.elementFromPoint(x,y)?.closest("button")?.id;
      const x=r.left+r.width/2;
      const replay = get('replay').getBoundingClientRect();
      const hit = id(replay.left + replay.width/2, replay.top + replay.height/2);
      const visible = sphere3d.getSpinState().orbVis >= .35;
      return [id(x,r.top+5),id(x,r.top+r.height/2), visible ? hit === 'replay' : hit !== 'replay'];
    })()`);
    assert.deepEqual(zones,['stats-open','session',true]);
  }
  await evalJs('get("stats-open").click()');
  assert.equal(await evalJs('get("statistics").querySelectorAll("details.stats-later").length'), 1);
  assert.equal(await evalJs('get("statistics").querySelectorAll(".stats-iv-item,.stats-later-chip").length === INTERVAL_KEYS.length'), true);
  await evalJs('get("stats-close").click(); get("settings-toggle").click()');
  assert.equal(await evalJs('document.documentElement.lang'),'en');
  assert.equal(await evalJs('get("range-end").textContent'),'C6');
  await evalJs('get("lang-toggle").click()');
  assert.equal(await evalJs('document.documentElement.lang'),'de');
  assert.equal(await evalJs('get("range-end").textContent'),'c‴');
  await evalJs('get("lang-toggle").click()');
  assert.equal(await evalJs('document.documentElement.lang'),'en');
  assert.equal(await evalJs('get("range-end").textContent'),'C6');
  await evalJs('get("low").value=12;get("range-apply").click();get("settings-toggle").click()');
  assert.equal(await evalJs('profile.range.low'),65);
  await evalJs('get("range-reset").click(); get("range-apply").click()');
  await delay(100);
  await evalJs('get("settings-toggle").click()');
  // 1. Check Testsuite button exists and opens modal cleanly
  const openState = await evalJs(`(() => {
    const btn = document.getElementById('testsuite-open');
    if (!btn) return { ok: false, reason: 'missing button' };
    btn.click();
    const sheet = document.querySelector('.suite-sheet');
    const rect = sheet.getBoundingClientRect();
    return {
      ok: true,
      modalHidden: document.getElementById('suite-modal').hidden,
      introHidden: document.getElementById('suite-step-intro').hidden,
      hasLegacyType: Boolean(document.getElementById('suite-type')),
      hasLegacyBudget: Boolean(document.getElementById('suite-budget')),
      sheetWidth: Math.round(rect.width),
      sheetHeight: Math.round(rect.height),
    };
  })()`);
  assert.equal(openState.ok, true);
  assert.equal(openState.modalHidden, false, 'Modal should be visible after clicking Audio check');
  assert.equal(openState.introHidden, false, 'Intro view should be visible');
  assert.equal(openState.hasLegacyType, false, '3-mode selector should be removed');
  assert.equal(openState.hasLegacyBudget, false, 'Budget dropdown should be removed');
  assert.ok(openState.sheetWidth >= 300 && openState.sheetHeight >= 200, 'Modal sheet should have valid layout box');

  // 2. Verify Blob Web Worker builds and executes runOptimizationPipeline cleanly inside real Chrome!
  const workerCheck = await evalJs(`(async () => {
    const code = [
      document.getElementById('training-model').textContent,
      document.getElementById('pitch-analysis').textContent,
      document.getElementById('browser-audio').textContent,
      document.getElementById('testsuite-engine').textContent,
      \`
      self.onmessage = async (e) => {
        try {
          const plan = buildPhase1Plan(70);
          self.postMessage({ ok: true, events: plan.events.length, totalSec: plan.totalSec, scaleLen: SUITE_SCALE_SEQ.length });
        } catch (err) {
          self.postMessage({ ok: false, error: err.message });
        }
      };
      \`,
    ].join('\\n;\\n');
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    const w = new Worker(url);
    URL.revokeObjectURL(url);
    return await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('Worker timeout')), 5000);
      w.onmessage = (e) => { clearTimeout(t); w.terminate(); resolve(e.data); };
      w.onerror = (e) => { clearTimeout(t); w.terminate(); reject(new Error(e.message)); };
      w.postMessage({ ping: true });
    });
  })()`, true);
  assert.equal(workerCheck.ok, true, 'Blob Web Worker failed: ' + JSON.stringify(workerCheck));
  assert.equal(workerCheck.scaleLen, 4);
  assert.equal(workerCheck.events, 6);
  assert.ok(workerCheck.totalSec > 7 && workerCheck.totalSec < 10);

  const workerRun = await evalJs(`(async () => {
    const build = (${syntheticRecording.toString()});
    const { recording } = build({
      SUITE_CHECK_SEQ, midiToHz, ANALYSIS_INTERVAL, buildPhase1Plan, volumeGain, renderCalibration,
      renderAnchorCalibration, SOUND, renderReference, DEFAULT_PREFERENCES,
    });
    const blob = new Blob([buildWorkerScript()], { type: 'text/javascript' });
    const url = URL.createObjectURL(blob);
    let worker, timer;
    try {
      worker = new Worker(url);
      return await new Promise((resolve, reject) => {
        let failed = false, progress = 0;
        timer = setTimeout(() => reject(Error('Analysis worker timeout')), 45000);
        worker.onerror = e => reject(Error(e.message));
        worker.onmessage = ({ data }) => {
          if (data.type === 'error' && !failed) {
            failed = true;
            worker.postMessage({ type: 'run', recording, budgetSeconds: 15, lang: 'en' });
          } else if (data.type === 'progress' && !('report' in data.progress)) {
            progress++;
          } else if (data.type === 'done') {
            resolve([failed, progress > 0, data.report.format, data.report.version]);
          } else {
            reject(Error(data.message || 'Invalid worker response'));
          }
        };
        worker.postMessage({ type: 'run', recording: null, budgetSeconds: 1, lang: 'de' });
      });
    } finally {
      clearTimeout(timer);
      worker?.terminate();
      URL.revokeObjectURL(url);
    }
  })()`, true);
  assert.deepEqual(workerRun, [true, true, 'intervalltrainer-audiocheck-report', 2]);

  // Deliver results after cancellation on both analysis paths.
  assert.equal(await evalJs(`(async () => {
    const nativeWorker = Worker, run = runOptimizationPipeline;
    const before = { ...profile.preferences };
    const workers = [], completions = [];
    const start = () => get('suite-rerun-cached').click();
    const stop = () => get('suite-ana-stop').click();
    cachedRecording = { preferences: { ...before } };
    try {
      window.Worker = class {
        constructor() { workers.push(this); }
        postMessage() {}
        terminate() { this.closed = true; }
      };
      start();
      stop();
      start();
      workers[0].onmessage({ data: { type: 'done', report: { stale: true } } });
      if (lastReport || !workers[0].closed || workers[1].closed) return false;
      workers[1].onmessage({ data: { type: 'error', message: 'invalid input' } });
      if (!workers[1].closed || get('suite-ana-sub').textContent !== 'invalid input') return false;
      stop();
      window.Worker = class { constructor() { throw Error('unavailable'); } };
      runOptimizationPipeline = () => new Promise(resolve => completions.push(resolve));
      start();
      stop();
      start();
      completions[0]({ stale: true });
      await Promise.resolve();
      if (lastReport) return false;
      stop();
      completions[1]({ stale: true });
      await Promise.resolve();
      if (lastReport) return false;
      lastReport = { canApply: true, winner: { config: { prefs: {
        ...before, volume: 39, difficulty: 2, audioModel: 1,
        octaveIndependent: !before.octaveIndependent, pianoSound: !before.pianoSound,
      } } } };
      const apply = get('suite-apply-prefs');
      apply.disabled = false;
      profile.preferences.volume = 42;
      apply.click();
      if (profile.preferences.volume !== 42) return false;
      profile.preferences.volume = before.volume;
      apply.click();
      if (JSON.stringify(profile.preferences) !== JSON.stringify({ ...before, volume: 39 })) return false;
      get('restore-audio').click();
      return JSON.stringify(profile.preferences) === JSON.stringify(before);
    } finally {
      window.Worker = nativeWorker;
      runOptimizationPipeline = run;
      cachedRecording = lastReport = null;
    }
  })()`, true), true);

  // 3. Verify clicking Start opens fake microphone & AudioWorklet capture, enters Phase 1 cleanly, and cancels cleanly!
  await evalJs(`document.getElementById('suite-start').click()`);
  await delay(1400);
  const recCheck = await evalJs(`({
    recordHidden: document.getElementById('suite-step-record').hidden,
    title: document.getElementById('suite-rec-title').textContent,
    sub: document.getElementById('suite-rec-sub').textContent,
    clock: document.getElementById('suite-rec-clock').textContent,
  })`);
  assert.equal(recCheck.recordHidden, false, 'Record screen should be visible');
  assert.ok(recCheck.title.includes('Phase 1/3'), `Expected Phase 1/3 title, got: ${recCheck.title} / ${recCheck.sub}`);

  await evalJs(`document.getElementById('suite-rec-cancel').click()`);
  await delay(200);
  assert.equal(await evalJs(`document.getElementById('suite-step-intro').hidden`), false);

  // 4. Verify AnalyserNode fallback also enters Phase 1 cleanly when AudioWorkletNode is unavailable
  await evalJs(`Object.defineProperty(window, 'AudioWorkletNode', { value: undefined, configurable: true }); document.getElementById('suite-start').click();`);
  await delay(1200);
  const anCheck = await evalJs(`document.getElementById('suite-rec-title').textContent`);
  assert.ok(anCheck.includes('Phase 1/3'), `AnalyserNode fallback failed: ${anCheck}`);
  await evalJs(`document.getElementById('suite-rec-cancel').click()`);
  await delay(150);
  await evalJs(`document.getElementById('suite-close').click()`);
  assert.equal(await evalJs(`document.getElementById('suite-modal').hidden`), true);

  assert.equal(errors.length, 0, 'Unexpected browser runtime errors: ' + JSON.stringify(errors));
  console.log('PASS Chrome E2E | Testsuite UI, Blob Worker, AudioWorklet & AnalyserNode fallback (0 errors)');
} finally {
  socket?.close();
  if (browser && browser.exitCode === null) browser.kill();
  server.close();
  await rm(profile, { recursive: true, force: true }).catch(() => {});
}
