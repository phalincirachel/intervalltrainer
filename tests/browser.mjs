import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const browserPaths = {
  win32: [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  ],
  darwin: [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  ],
  linux: ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium'],
};
const executable = process.env.CHROME_PATH || browserPaths[process.platform]?.find(existsSync);
assert.ok(executable, 'Set CHROME_PATH to a local Chrome, Chromium, or Edge executable.');
assert.equal(typeof WebSocket, 'function', 'Use Node.js 22 or later.');
const html = await readFile(process.argv[2] || new URL('../index.html', import.meta.url));

const firstTarget = 60;
const nextTarget = 62;
const earlyAttack = .18;

function withTimeout(promise, message, milliseconds = 5000) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), milliseconds);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function eventually(check, message, milliseconds = 5000) {
  const end = Date.now() + milliseconds;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await delay(25);
  }
  throw new Error(message);
}

function connectToPage(socket) {
  const pending = new Map();
  let nextId = 0;
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    const call = pending.get(message.id);
    if (!call) return;
    if (message.error) call.reject(new Error(message.error.message));
    else call.resolve(message.result);
  });
  socket.addEventListener('close', () => {
    for (const call of pending.values()) call.reject(new Error('Chrome disconnected'));
  });

  async function send(method, params = {}) {
    const id = ++nextId;
    try {
      const response = new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        socket.send(JSON.stringify({ id, method, params }));
      });
      return await withTimeout(response, 'Chrome did not answer ' + method);
    } finally {
      pending.delete(id);
    }
  }

  async function evaluate(expression) {
    const { exceptionDetails, result } = await send('Runtime.evaluate', { expression, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  }

  return { send, evaluate };
}

// Only the device stream is synthetic. The application still opens and runs its real capture graph.
function installMicrophone({ capturePath, echoDelay = null, pulses = [], denyPermission = false }) {
  const state = window.smoke = { cues: [], transitions: [], attacks: [] };
  const card = document.querySelector('#card');
  new MutationObserver(records => {
    for (const record of records) state.transitions.push(record.oldValue);
    state.transitions.push(card.dataset.phase);
  }).observe(card, { attributes: true, attributeOldValue: true, attributeFilter: ['data-phase'] });

  const createAnalyser = AudioContext.prototype.createAnalyser;
  AudioContext.prototype.createAnalyser = function () {
    state.analyser = createAnalyser.call(this);
    return state.analyser;
  };
  if (capturePath === 'AnalyserNode') {
    Object.defineProperty(window, 'AudioWorkletNode', { value: undefined, configurable: true });
  }
  navigator.mediaDevices.getUserMedia = async () => {
    if (denyPermission) throw new DOMException('Denied by browser test', 'NotAllowedError');
    state.context = audio.context;
    state.microphone = state.context.createMediaStreamDestination();
    return state.microphone.stream;
  };

  function playPulse(index, midi, start, duration, volume) {
    const { context, microphone } = state;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.frequency.value = 440 * 2 ** ((midi - 69) / 12);
    envelope.gain.setValueAtTime(0, start);
    envelope.gain.linearRampToValueAtTime(volume, start + .009);
    envelope.gain.setValueAtTime(volume, start + duration - .04);
    envelope.gain.linearRampToValueAtTime(0, start + duration);
    oscillator.connect(envelope).connect(microphone);
    oscillator.onended = () => {
      oscillator.disconnect();
      envelope.disconnect();
    };
    oscillator.start(start);
    oscillator.stop(start + duration);
    state.attacks.push({ index, midi, start, duration });
  }

  const originalCue = PracticeAudio.prototype.cue;
  PracticeAudio.prototype.cue = function (midi, timbre) {
    if (echoDelay !== null && !state.reflection) {
      const reflection = this.context.createDelay();
      const echoGain = this.context.createGain();
      reflection.delayTime.value = echoDelay;
      echoGain.gain.value = .8;
      this.output.connect(reflection).connect(echoGain).connect(state.microphone);
      state.reflection = reflection;
    }
    const metadata = originalCue.call(this, midi, timbre);
    const index = state.cues.length;
    state.cues.push({ midi, start: metadata.start, end: metadata.end });
    for (const pulse of pulses) {
      if (pulse.cue !== index) continue;
      playPulse(index, pulse.midi, metadata.start + pulse.offset, pulse.duration, pulse.volume ?? .09);
    }
    return metadata;
  };
}

function readPage() {
  const worklet = typeof AudioWorkletNode === 'function' && audio?.worklet instanceof AudioWorkletNode;
  const analyser = smoke.analyser instanceof AnalyserNode;
  const buttons = ['#session', '#replay'];
  return {
    phase: document.querySelector('#card').dataset.phase,
    points: Number(document.querySelector('#points').textContent),
    status: document.querySelector('#status').textContent,
    capturePath: worklet ? 'AudioWorklet' : analyser ? 'AnalyserNode' : null,
    time: audio?.context.currentTime,
    contextState: smoke.context?.state,
    trackStates: smoke.microphone?.stream.getTracks().map(track => track.readyState),
    slots: [...document.querySelectorAll('.slot')].map(slot => slot.dataset.result),
    disabled: Object.fromEntries(buttons.map(selector => [selector, document.querySelector(selector).disabled])),
    cues: smoke.cues,
    transitions: smoke.transitions,
    attacks: smoke.attacks,
  };
}

const server = createServer((request, response) => {
  if (!request.url.startsWith('/?case=')) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }).end(html);
});
const profile = await mkdtemp(join(tmpdir(), 'interval-chrome-'));
let browser, browserExited, socket, send;
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  browser = spawn(executable, [
    '--headless=new', '--disable-gpu', '--mute-audio', '--no-first-run', '--no-default-browser-check',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
  let chromeLog = '';
  let startupError;
  browser.stderr.on('data', chunk => { chromeLog = (chromeLog + chunk).slice(-6000); });
  browserExited = new Promise(resolve => {
    browser.once('exit', resolve);
    browser.once('error', error => { startupError = error; resolve(); });
  });
  const endpoint = await eventually(() => {
    if (startupError) throw startupError;
    if (browser.exitCode !== null) throw new Error('Chrome exited: ' + chromeLog);
    return chromeLog.match(/DevTools listening on ws:\/\/(127\.0\.0\.1:\d+)/)?.[1];
  }, 'Chrome did not start its debugging endpoint', 15000);
  const targets = await (await fetch('http://' + endpoint + '/json/list', {
    signal: AbortSignal.timeout(5000),
  })).json();
  const target = targets.find(item => item.type === 'page');
  assert.ok(target, 'Chrome did not create a page');
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await withTimeout(once(socket, 'open'), 'Chrome did not open its debugging connection');
  const page = connectToPage(socket);
  send = page.send;

  let pageRun = 0;
  let capturePath;
  const snapshot = () => page.evaluate('(' + readPage.toString() + ')()');
  async function click(selector) {
    const center = await page.evaluate('(() => {' +
      'const button = document.querySelector(' + JSON.stringify(selector) + ');' +
      'button.scrollIntoView({ block: "center" });' +
      'const rect = button.getBoundingClientRect();' +
      'return { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 };' +
    '})()');
    for (const type of ['mousePressed', 'mouseReleased']) {
      await send('Input.dispatchMouseEvent', { type, ...center, button: 'left', clickCount: 1 });
    }
  }

  async function boot(options = {}) {
    await send('Storage.clearDataForOrigin', { origin, storageTypes: 'local_storage' });
    const url = origin + '/?case=' + ++pageRun;
    await send('Page.navigate', { url });
    await eventually(() => page.evaluate('location.href === ' + JSON.stringify(url) +
      ' && typeof PracticeAudio === "function" && document.readyState === "complete"'), 'Application did not load');
    await page.evaluate('(' + installMicrophone.toString() + ')(' + JSON.stringify({ capturePath, ...options }) + ')');
    await click('#session');
    const status = await eventually(async () => {
      const state = await snapshot();
      return (state.cues.length > 0 || state.phase === 'error') && state;
    }, 'The microphone did not start or show an error');
    if (!options.denyPermission) {
      assert.notEqual(status.phase, 'error', JSON.stringify(status));
      assert.equal(status.capturePath, capturePath, JSON.stringify(status));
      assert.equal(status.cues[0]?.midi, firstTarget, JSON.stringify(status));
    }
    return status;
  }

  function assertClean(state, points, expectedCues) {
    assert.equal(state.points, points, JSON.stringify(state));
    assert.deepEqual(state.cues.map(cue => cue.midi), expectedCues, JSON.stringify(state));
    assert.ok(!state.transitions.includes('wrong'), JSON.stringify(state));
  }

  async function untilTime(time) {
    await eventually(async () => (await snapshot()).time >= time, 'Audio clock did not reach ' + time);
    return snapshot();
  }

  async function assertEarlyResponse(echoDelay) {
    const first = await boot({
      echoDelay,
      pulses: [{ cue: 0, midi: firstTarget, offset: earlyAttack, duration: 1.65 }],
    });
    const [firstCue] = first.cues;
    const state = await untilTime(firstCue.start + 2.2);
    assertClean(state, 20, [firstTarget, nextTarget]);
    assert.deepEqual(state.slots.slice(0, 2), ['hit', 'open'], JSON.stringify(state));
    const [attack] = state.attacks;
    const latency = state.cues[1].start - attack.start;
    assert.ok(latency > 0 && latency < .25, 'Expected next cue within 250 ms of the attack: ' + JSON.stringify(state));
    assert.ok(state.cues[1].start < firstCue.end, 'Expected next cue before original end: ' + JSON.stringify(state));
    return Math.round(latency * 1000) + ' ms from attack to next cue';
  }

  async function assertCaptureStopped() {
    await click('#session');
    await eventually(async () => {
      const state = await snapshot();
      return state.phase === 'paused' && state.contextState === 'closed' &&
        state.trackStates.length > 0 && state.trackStates.every(status => status === 'ended');
    }, 'Stopping did not close the audio context and microphone track');
  }

  const retryPulses = [
    { cue: 0, midi: firstTarget - 12, offset: .18, duration: .38 },
    { cue: 1, midi: firstTarget, offset: .42, duration: .4 },
  ];
  const cases = [
    ['silence never scores and the reference lasts about a second', async () => {
      const { cues: [cue] } = await boot();
      assert.ok(cue.end - cue.start >= .99 && cue.end - cue.start <= 1.21, JSON.stringify(cue));
      assertClean(await untilTime(cue.end + .45), 0, [firstTarget]);
    }],
    ['delayed loudspeaker echo never scores', async () => {
      const { cues: [cue] } = await boot({ echoDelay: .1 });
      assertClean(await untilTime(cue.end + .6), 0, [firstTarget]);
    }],
    ['the replay button repeats the current cue without scoring', async () => {
      const { cues: [cue] } = await boot({ echoDelay: .024 });
      const listening = await untilTime(cue.start + .35);
      assert.equal(listening.disabled['#replay'], false, JSON.stringify(listening));
      await click('#replay');
      const repeated = await snapshot();
      assertClean(repeated, 0, [firstTarget, firstTarget]);
      assert.ok(repeated.cues[1].start < cue.end, JSON.stringify(repeated));
      assertClean(await untilTime(repeated.cues[1].end + .45), 0, [firstTarget, firstTarget]);
    }],
    ['wrong octave retries and the correct note scores eight points', async () => {
      const { cues: [cue] } = await boot({ pulses: retryPulses });
      const state = await untilTime(cue.start + 2.2);
      assert.deepEqual(state.cues.map(cue => cue.midi), [firstTarget, firstTarget, nextTarget], JSON.stringify(state));
      assert.equal(state.points, 8, JSON.stringify(state));
      assert.ok(state.transitions.includes('wrong'), JSON.stringify(state));
      assert.deepEqual(state.slots.slice(0, 2), ['miss', 'open'], JSON.stringify(state));
    }],
    ['held C4 attacked during the first cue scores exactly once', () => assertEarlyResponse(null)],
    ['held C4 mixed with 24 ms loudspeaker echo scores exactly once', () => assertEarlyResponse(.024)],
  ];
  for (capturePath of ['AudioWorklet', 'AnalyserNode']) {
    for (const [name, run] of cases) {
      try {
        const detail = await run();
        await assertCaptureStopped();
        console.log('PASS ' + capturePath + ' | ' + name + (detail ? ' (' + detail + ')' : ''));
      } catch (error) {
        console.error('FAIL ' + capturePath + ' | ' + name + '\n' + error.stack);
        process.exitCode = 1;
      }
    }
  }

  try {
    const denied = await boot({ denyPermission: true });
    assert.equal(denied.phase, 'error', JSON.stringify(denied));
    assert.equal(denied.status, 'Mikrofonzugriff erlauben', JSON.stringify(denied));
    assert.equal(denied.points, 0, JSON.stringify(denied));
    assert.equal(denied.cues.length, 0, JSON.stringify(denied));
    console.log('PASS | denied microphone permission leaves the trainer stopped');
  } catch (error) {
    console.error('FAIL | denied microphone permission\n' + error.stack);
    process.exitCode = 1;
  }
} finally {
  try {
    if (browser?.pid && browser.exitCode === null && browser.signalCode === null) {
      if (send && socket?.readyState === WebSocket.OPEN) {
        await Promise.race([send('Browser.close').catch(() => {}), browserExited]);
      } else {
        browser.kill();
      }
      try {
        await withTimeout(browserExited, 'Chrome did not exit after shutdown', 2500);
      } catch {
        browser.kill('SIGKILL');
        await withTimeout(browserExited, 'Chrome could not be stopped', 2500);
      }
    }
  } finally {
    socket?.close();
    if (server.listening) {
      const closed = once(server, 'close');
      server.close();
      server.closeAllConnections();
      await closed;
    }
    await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
