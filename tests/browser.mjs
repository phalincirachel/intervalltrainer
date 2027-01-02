import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { readDiagnosticWav } from './analyze-recording.mjs';
import { detectionCode, replayFlight, scoreGuide } from './flight-recordings.mjs';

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
const args = process.argv.slice(2);
const fullFlight = args.includes('--flight-full');
const uiOnly = process.env.TRAINER_UI_ONLY === '1';
const flightOnly = fullFlight || args.includes('--flight-only');
const onlyCase = process.env.TRAINER_CASE && new RegExp(process.env.TRAINER_CASE);
const htmlPath = args.find(arg => arg !== '--flight-only' && arg !== '--flight-full') ?? new URL('../index.html', import.meta.url);
const html = await readFile(htmlPath);

const firstTarget = 60;
const nextTarget = 62;
// Start early enough for the response to interrupt the 200 ms cue.
const earlyAttack = .04;

function withTimeout(promise, message, milliseconds = 5000) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), milliseconds);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function eventually(check, message, milliseconds = 5000, interval = 25) {
  const end = Date.now() + milliseconds;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await delay(interval);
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

  async function evaluate(expression, awaitPromise = false) {
    const { exceptionDetails, result } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  }

  return { send, evaluate };
}

// Inject a synthetic device stream into the application's real capture graph.
function installMicrophone({
  capturePath, echoDelay = null, pulses = [], denyPermission = false, pendingPermission = false, missingReference = false,
  devices = null, android = false, rejectSink = false,
}) {
  const state = window.smoke = { cues: [], transitions: [], attacks: [] };
  if (devices) {
    if (android) Object.defineProperty(navigator, 'userAgent', { value: 'Android' });
    state.devices = devices;
    state.tracks = [];
    navigator.mediaDevices.enumerateDevices = async () => state.tracks.length ? state.devices : [];
    AudioContext.prototype.setSinkId = android ? undefined : async function (id) {
      if (rejectSink) throw new DOMException('Output unavailable', 'NotAllowedError');
      state.sink = id;
    };
  }
  Object.defineProperty(navigator, 'wakeLock', {
    configurable: true,
    value: { request: async () => {
      state.screenAwake = true;
      return { release: async () => { state.screenAwake = false; } };
    } },
  });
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
  } else if (missingReference) {
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (destination, output, input) {
      if (destination instanceof AudioWorkletNode && input === 1) return destination;
      return connect.apply(this, arguments);
    };
  }
  navigator.mediaDevices.getUserMedia = async ({ audio: constraints } = {}) => {
    if (denyPermission) throw new DOMException('Denied by browser test', 'NotAllowedError');
    if (pendingPermission && !state.grantLate) {
      const delayed = audio.context.createMediaStreamDestination().stream;
      state.oldTrack = delayed.getAudioTracks()[0];
      return new Promise(resolve => { state.grantLate = () => resolve(delayed); });
    }
    if (android && state.tracks.some(t => t.readyState === 'live')) throw new DOMException('Microphone busy', 'NotReadableError');
    state.context = audio.context;
    state.microphone = state.context.createMediaStreamDestination();
    if (devices) {
      const track = state.microphone.stream.getAudioTracks()[0];
      track.getSettings = () => ({ deviceId: constraints?.deviceId?.exact || constraints?.deviceId?.ideal || 'phone' });
      state.tracks.push(track);
    }
    return state.microphone.stream;
  };

  function playPulse(index, midi, start, duration, volume, instrument = false) {
    const { context, microphone } = state;
    const oscillator = context.createOscillator();
    if (instrument) {
      // The speaker guard distinguishes the player's harmonics from the pure reference.
      const partials = Float32Array.of(0, 1, .32, .18, .09);
      oscillator.setPeriodicWave(context.createPeriodicWave(new Float32Array(partials.length), partials));
    }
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

  function attachEcho(session) {
    if (echoDelay !== null && !state.reflection) {
      const reflection = session.context.createDelay();
      const echoGain = session.context.createGain();
      reflection.delayTime.value = echoDelay;
      echoGain.gain.value = .8;
      session.output.connect(reflection).connect(echoGain).connect(state.microphone);
      state.reflection = reflection;
      state.echoGain = echoGain;
    }
  }
  const originalCalibration = PracticeAudio.prototype.calibrate;
  if (originalCalibration) {
    PracticeAudio.prototype.calibrate = function (options) {
      attachEcho(this);
      return originalCalibration.call(this, options);
    };
  }
  const originalCue = PracticeAudio.prototype.cue;
  PracticeAudio.prototype.cue = function (midi, timbre, reason, strictEcho) {
    attachEcho(this);
    const metadata = originalCue.call(this, midi, timbre, reason, strictEcho);
    const index = state.cues.length;
    state.cues.push({ midi, start: metadata.start, end: metadata.end, responseAt: metadata.responseAt });
    for (const pulse of pulses) {
      if (pulse.cue !== index) continue;
      playPulse(index, pulse.midi, metadata.start + pulse.offset, pulse.duration, pulse.volume ?? .09, pulse.instrument);
    }
    return metadata;
  };
  state.play = (midi) => {
    const index = state.cues.length - 1;
    playPulse(index, midi ?? state.cues[index].midi, state.context.currentTime + .06, .26, .12, true);
  };
}

function readPage() {
  const worklet = typeof AudioWorkletNode === 'function' && audio?.worklet instanceof AudioWorkletNode;
  const analyser = smoke.analyser instanceof AnalyserNode;
  const buttons = ['#session', '#replay'];
  return {
    phase: document.querySelector('#card').dataset.phase,
    points: profile.points,
    displayedPoints: document.querySelector('#points').textContent,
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

const assistModules = new Map();
for (const name of ['assist.mjs', 'judge.mjs']) {
  assistModules.set('/amt/' + name, await readFile(new URL('../amt/' + name, import.meta.url)));
}
let serveAssist = false;
let startupResponse;

const server = createServer((request, response) => {
  if (serveAssist) {
    const module = assistModules.get(request.url.split('?')[0]);
    if (module) {
      response.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' }).end(module);
      return;
    }
  }
  if (!request.url.startsWith('/?case=')) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  if (request.url === '/?case=stream' && !startupResponse) {
    startupResponse = response;
    response.write(html.subarray(0, html.indexOf('<script id="training-model">')));
    return;
  }
  response.end(html);
});
const tempDirectory = await realpath(tmpdir());
const profile = await mkdtemp(join(tempDirectory, 'interval-chrome-'));
assert.equal(dirname(await realpath(profile)), tempDirectory);
let browser, browserExited, socket, send;
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  browser = spawn(executable, [
    '--headless=new', ...(process.env.TRAINER_WEBGL === '1'
      ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
      : ['--disable-gpu']), '--mute-audio', '--no-first-run', '--no-default-browser-check',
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
  await send('Page.enable');
  // Hold the initial permission request until the synthetic microphone is installed.
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `localStorage.setItem('intervalltrainer.lang', 'en');
    navigator.mediaDevices.getUserMedia = () => new Promise(resolve => {
      window.allowMic = () => resolve(navigator.mediaDevices.getUserMedia());
    });`,
  });

  let pageRun = 0;
  let capturePath;
  const snapshot = () => page.evaluate('(' + readPage.toString() + ')()');
  async function click(selector) {
    // The replay button travels with the bodies and is hidden while it passes behind the middle.
    if (selector === '#replay') await eventually(() => page.evaluate(`(() => {
      const r = get('replay').getBoundingClientRect();
      return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('button')?.id === 'replay';
    })()`), 'The replay button did not come back', 12000);
    const center = await page.evaluate('(() => {' +
      'const button = document.querySelector(' + JSON.stringify(selector) + ');' +
      'button.scrollIntoView({ block: "center" });' +
      'const rect = button.getBoundingClientRect();' +
      'return { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 };' +
    '})()');
    assert.ok(center.x || center.y, selector + ' is not visible');
    for (const type of ['mousePressed', 'mouseReleased']) {
      await send('Input.dispatchMouseEvent', { type, ...center, button: 'left', clickCount: 1 });
    }
  }

  async function boot({ welcomeStart = false, diagnostic = false, guided = false, issue = false, strictEcho = false, aec = false, piano = false, pairMode = null, immediate = false, tonic = 0, ...options } = {}) {
    // The previous page still saves its progress while it is left. Clear the storage after that.
    await send('Page.navigate', { url: 'about:blank' });
    await eventually(() => page.evaluate('location.href === "about:blank"'), 'The previous page did not close');
    await send('Storage.clearDataForOrigin', { origin, storageTypes: 'local_storage' });
    const url = origin + '/?case=' + ++pageRun + (diagnostic ? '&debug=1' : '');
    await send('Page.navigate', { url });
    await eventually(() => page.evaluate('location.href === ' + JSON.stringify(url) +
      ' && typeof PracticeAudio === "function" && document.readyState === "complete"'), 'Application did not load');
    const visible = await page.evaluate('document.querySelector("#flight-panel")?.hidden === false');
    assert.equal(visible, diagnostic);
    await page.evaluate('(' + installMicrophone.toString() + ')(' + JSON.stringify({ capturePath, ...options }) + ')');
    assert.equal(await page.evaluate('get("welcome").open'), !diagnostic);
    if (welcomeStart) {
      assert.equal(await page.evaluate('phase === "opening" && !!audio && !!window.allowMic'), true, JSON.stringify(await snapshot()));
      if (welcomeStart === 'early') {
        await page.evaluate('setLanguage("de", false)');
        assert.equal(await page.evaluate('get("welcome-lead").textContent'), 'Ich spiele dir einen Ton vor, du spielst ihn nach. Das ist das ganze Spiel.');
        await click('#direct');
        assert.equal(await page.evaluate('welcome.open && !smoke.cues.length'), true);
        await page.evaluate('allowMic()');
      } else {
        assert.equal(await page.evaluate('document.getElementById("welcome-suite") === null'), true);
        // Chrome keeps the audio clock of a page stopped until the first gesture.
        await click('#welcome-lead');
        await page.evaluate('dismissWelcome(); showWelcome()');
        await eventually(() => page.evaluate('welcomeReady'), 'Startup calibration did not finish');
        assert.equal(await page.evaluate('welcome.open && !smoke.cues.length && !!audio.tracker'), true);
        await click('#direct');
        assert.equal(await page.evaluate('!welcome.open && smoke.cues.length === 1'), true);
      }
    } else if (!diagnostic) await page.evaluate('dismissWelcome()');
    if (issue) {
      await click('#settings-toggle');
      assert.equal(await page.evaluate('!get("issue-enabled").checked && get("issue-mark").hidden && !get("issue-review")'), true);
      await page.evaluate(`window.fakePort = Object.assign(new EventTarget(),{name:'Private device',id:'local'});
        Object.defineProperty(navigator,'requestMIDIAccess',{configurable:true,value:async options=>{
          if (options.sysex || ${capturePath !== 'AudioWorklet'}) throw Error('Permission denied');
          return Object.assign(new EventTarget(),{inputs:new Map([['local',fakePort]])});
        }})`);
      await click('#issue-enabled');
      await click('#issue-midi');
      assert.equal(await page.evaluate('!get("issue-port").hidden'), capturePath === 'AudioWorklet');
      if (capturePath !== 'AudioWorklet') assert.ok(await page.evaluate('get("issue-midi-status").textContent.length'));
      await click('#settings-close');
      await eventually(() => page.evaluate('panel.hidden && issueEnabled.checked'), 'Issue recording was not armed');
    }
    if (pairMode === 'chromaticPairs' || pairMode === 'chromaticTriples') await page.evaluate('profile.range = {low:60, high:61}');
    if (tonic) await page.evaluate(`renderSettings(); get("key-select").value = ${tonic}; get("key-select").dispatchEvent(new Event("change"))`);
    if (pairMode) await page.evaluate(`switchTrainingMode("${pairMode}", { instant: true, announce: false })`);
    if (aec) await page.evaluate('get("echo-canceller").click()');
    if (strictEcho) await page.evaluate('get("strict-echo").click()');
    // Measure detection latency separately from the intentional pause before the next cue.
    if (immediate) await page.evaluate('get("next-delay").value = 0; get("next-delay").dispatchEvent(new Event("input"))');
    if (piano) {
      await click('#piano-toggle');
      await delay(550);
    }
    if (guided) {
      await page.evaluate(`for (const [id, value] of [['flight-instrument', 'Test Piano, soft'], ['flight-distance', '30']]) {
        get(id).value = value;
        get(id).dispatchEvent(new Event('input'));
      }`);
      await click({ pairs: '#flight-pairs', casio: '#flight-casio' }[guided] ?? '#flight-guided');
      await click('#flight-guide-start');
    } else if (!welcomeStart) await click(diagnostic ? '#flight-quiet' : '#session');
    const status = await eventually(async () => {
      const state = await snapshot();
      return (state.cues.length > 0 || state.phase === 'error' || options.pendingPermission && state.phase === 'opening') && state;
    }, 'The microphone did not start or show an error');
    if (!options.denyPermission && !options.pendingPermission && !options.rejectSink) {
      assert.notEqual(status.phase, 'error', JSON.stringify(status));
      assert.equal(status.capturePath, piano ? null : capturePath, JSON.stringify(status));
      assert.equal(status.cues[0]?.midi, firstTarget + (tonic > 6 ? tonic - 12 : tonic), JSON.stringify(status));
    }
    return status;
  }

  function assertClean(state, points, expectedCues) {
    assert.equal(state.points, points, JSON.stringify(state));
    assert.equal(state.displayedPoints, (points * 10).toLocaleString('en-US'), JSON.stringify(state));
    assert.deepEqual(state.cues.map(cue => cue.midi), expectedCues, JSON.stringify(state));
    assert.ok(!state.transitions.includes('wrong'), JSON.stringify(state));
  }

  async function untilTime(time) {
    await eventually(async () => (await snapshot()).time >= time, 'Audio clock did not reach ' + time);
    return snapshot();
  }

  async function assertEarlyResponse(echoDelay) {
    const first = await boot({
      echoDelay, aec:echoDelay!==null, immediate: true,
      pulses: [{ cue: 0, midi: firstTarget, offset: earlyAttack, duration: 1.65 }],
    });
    const [firstCue] = first.cues;
    const state = await untilTime(firstCue.start + 2.2);
    assertClean(state, 0, [firstTarget, nextTarget]);
    assert.deepEqual(state.slots.slice(0, 2), ['anchor', 'open'], JSON.stringify(state));
    const [attack] = state.attacks;
    assert.ok(state.cues.every(cue => cue.responseAt === cue.start), JSON.stringify(state));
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
  if (!flightOnly) {
    const streamUrl = origin + '/?case=stream';
    await send('Page.navigate', { url: streamUrl });
    await eventually(() => page.evaluate(`location.href === "${streamUrl}" &&
      document.querySelector('#welcome[open] #direct:disabled') !== null &&
      document.querySelector('#welcome-status').textContent.length > 0`), 'Missing early welcome');
    assert.equal(await page.evaluate('typeof Training'), 'undefined');
    startupResponse.end();
    await eventually(() => page.evaluate('!document.querySelector("#startup-retry").hidden'), 'Missing reload option');
    await click('#startup-retry');
    await eventually(() => page.evaluate(`document.querySelector('#welcome[open] #direct:enabled') !== null &&
      document.querySelector('#startup-retry').hidden && typeof pianoSound !== 'undefined' &&
      pianoSound.notes.length === 11 && !!window.allowMic`), 'Retry did not finish loading the trainer');
    console.log('PASS | welcome during download and recovery after an interrupted first load');

    capturePath = 'AudioWorklet';
    serveAssist = true;
    const init = await send('Page.addScriptToEvaluateOnNewDocument', {
      source: "localStorage.setItem('ear.pianoAssist.v1', '0')",
    });
    try {
      await boot({ pendingPermission: true });
      await eventually(() => page.evaluate('!!smoke.grantLate'), 'First permission was not requested');
      assert.equal(await page.evaluate(`
        ['connect', 'disconnect', 'frame', 'committed'].every(
          name => typeof window.pianoAssist?.[name] === 'function'
        ) && !get('net-toggle').checked && !get('piano-net').hidden
      `), true);
      await page.evaluate('window.firstSession = audio; toggleSession(); void toggleSession(); window.secondSession = audio; void 0');
      await eventually(() => page.evaluate('smoke.cues.length === 1'), 'Replacement session never started');
      await page.evaluate('smoke.grantLate()');
      await eventually(() => page.evaluate('smoke.oldTrack.readyState === "ended"'), 'Old microphone still live');
      assert.equal(await page.evaluate(`
        firstSession.closed && audio === secondSession && !audio.closed &&
        audio.stream.getAudioTracks()[0].readyState === 'live' && smoke.cues.length === 1
      `), true);
      await page.evaluate('stopSession(); stopSession()');
      console.log('PASS | optional module disabled and late permission after restart');
    } finally {
      serveAssist = false;
      await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: init.identifier });
    }

    assert.equal(await page.evaluate(`(() => {
      const original = profile;
      const text = JSON.stringify(original);
      saveProfile({ mode: 'pairs' });
      if (profile.mode !== 'diatonic' || JSON.parse(localStorage.getItem(PROFILE_STORAGE)).mode !== 'pairs') return false;
      const legacy = LEGACY_PROFILE_STORAGES[0];
      localStorage.setItem(legacy, text);
      localStorage.setItem(PROFILE_STORAGE, 'broken');
      readProfile();
      if (localStorage.getItem(PROFILE_STORAGE + '.unreadable') !== 'broken') return false;
      dispatchEvent(new StorageEvent('storage', { key: PROFILE_STORAGE, newValue: text }));
      dispatchEvent(new StorageEvent('storage', { key: LANG_STORAGE }));
      if (profile !== original) return false;
      saveProfile({ discardLegacy: true });
      return localStorage.getItem(legacy) === null && localStorage.getItem(PROFILE_STORAGE) === text;
    })()`), true);
    assert.equal(await page.evaluate(`(() => {
      for (const language of ['de', 'en']) {
        setLanguage(language, false);
        for (const mode of TRAINING_MODES) {
          const p = createProfile();
          p.mode = mode;
          p.chromaticUnlocked = true;
          replaceProfile(p);
          const before = JSON.stringify(p);
          renderStatisticsContent();
          if (JSON.stringify(p) !== before ||
              document.querySelector('.stats-percent').textContent !== fmtPct(Number(ui['progress-value'].textContent))) return false;
        }
      }
      return true;
    })()`), true);
    console.log('PASS | storage decisions and statistics in both languages across all modes');
    const finishHarmony = 'showTeacherEvents([{type:"complete", mode:"chromaticHarmony"}])';
    await page.evaluate(finishHarmony + '; replaceProfile(createProfile())');
    await delay(1350);
    assert.equal(await page.evaluate('milestoneDialog.open'), false, 'Old profile opened its dialog');
    await page.evaluate('switchTrainingMode("chromaticHarmony", {instant:true}); ' + finishHarmony +
      '; switchTrainingMode("diatonic", {instant:true})');
    await delay(1350);
    assert.equal(await page.evaluate('milestoneDialog.open'), false, 'Old mode opened its dialog');
    await page.evaluate('switchTrainingMode("chromaticHarmony", {instant:true}); ' + finishHarmony);
    await eventually(() => page.evaluate('milestoneDialog.open && activeMilestone.completedMode === "chromaticHarmony"'),
      'Final milestone did not open');
    await page.evaluate('replaceProfile(createProfile())');
    assert.equal(await page.evaluate('milestoneDialog.open'), false);
    console.log('PASS | final milestone follows the current mode and profile');
    assert.deepEqual(await page.evaluate(`
      [0, .125, .999, 1].map(n => { const p = progressDisplay(n); return [p.fill, p.percent]; })
    `), [[0, 0], [12.5, 12], [99, 99], [100, 100]]);
    assert.equal(await page.evaluate(`(() => {
      for (const [id, key, unit] of preferenceSliders) {
        const input = ui[id];
        input.value = input.min;
        input.dispatchEvent(new Event('input'));
        if (profile.preferences[key] !== +input.min) return false;
        input.dispatchEvent(new Event('change'));
        if (JSON.parse(localStorage.getItem(PROFILE_STORAGE)).preferences[key] !== +input.min) return false;
      }
      setLanguage('de', false);
      renderSettings();
      if (!get('tuning-tolerance-value').textContent.endsWith(' Cent')) return false;
      setLanguage('en', false);
      renderSettings();
      return get('tuning-tolerance-value').textContent.endsWith(' cents') && preferenceSliders.length === 9;
    })()`), true);
    assert.deepEqual(await page.evaluate(`
      ['start','follow-up','recovery','retry','repeat','diagnostic-repeat','settings'].map(r => promptDelayMs(r,500))
    `), [900, 500, 500, 500, 0, 0, 0]);
    assert.deepEqual(await page.evaluate(`(() => {
      const removed = [], current = createProfile();
      for (const faulty of [true,false]) {
        const storage = {
          setItem() { if (faulty) throw Error('read only'); },
          getItem() { return 'wrong'; }, removeItem(key) { removed.push(key); },
        };
        try { writeStoredProfile(storage, current, 'pairs', true); return ['unexpected success']; } catch {}
      }
      return removed;
    })()`), []);
    console.log('PASS | progress, storage errors, slider bindings and cue delays');
    const single = ['auto', 'pure', 'juno', false, true];
    const pair = ['epiano', 'epiano', 'juno', false, true];
    const chord = ['auto', 'pure', 'juno', true, true];
    assert.deepEqual(await page.evaluate(`(() => {
      const original = profile, test = createProfile();
      Object.assign(test.preferences, { timbre: 'epiano', padTimbre: 'velvet', padLevel: 65 });
      function sounds() {
        renderSettings();
        applyTimbreSelection(false);
        applyPadTimbreSelection(false);
        return [ui.timbre.value, currentTimbre(), currentPadTimbre(),
          ui.timbre.querySelector('[value="felt"]').disabled,
          ui['pad-timbre'].querySelector('[value="velvet"]').disabled];
      }
      const results = {};
      for (const mode of TRAINING_MODES) {
        test.mode = mode;
        replaceProfile(test);
        results[mode] = sounds();
      }
      ui['pad-level'].value = 0;
      ui['pad-level'].dispatchEvent(new Event('input'));
      results.muted = sounds();
      togglePiano();
      results.keyboard = sounds();
      togglePiano();
      replaceProfile(original);
      return results;
    })()`), {
      diatonic: single, chromatic: single, pairs: pair, chromaticPairs: pair,
      triples: single, chromaticTriples: single, harmony: chord, chromaticHarmony: chord,
      muted: single, keyboard: ['epiano', 'epiano', 'velvet', false, false],
    });
    console.log('PASS | microphone sound limits, muted chords and saved keyboard choices');
    if (process.env.TRAINER_WEBGL === '1') {
      await eventually(() => page.evaluate(`(() => {
        const canvas = get('sphere-canvas');
        const gl = canvas.getContext('webgl');
        return !!sphere3d && !!gl && !gl.isContextLost() &&
          gl.drawingBufferWidth > 2 && gl.drawingBufferHeight > 2;
      })()`), 'WebGL context or drawing buffer missing');
      assert.equal(await page.evaluate(
        "get('sphere-canvas').getContext('webgl').getError()"
      ), 0);
      assert.equal(await page.evaluate(`(async () => {
        const c = get('sphere-canvas'), gl = c.getContext('webgl');
        const ext = gl.getExtension('WEBGL_lose_context');
        if (!ext) return true;
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(Error('Context not restored')), 3500);
          c.addEventListener('webglcontextrestored', () => { clearTimeout(timer); resolve(); }, { once: true });
          c.addEventListener('webglcontextlost', () => setTimeout(() => ext.restoreContext(), 60), { once: true });
          ext.loseContext();
        });
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return !gl.isContextLost() && gl.getError() === gl.NO_ERROR;
      })()`, true), true);
    }
    for (const kind of ['normal', '2d']) {
      if (kind === '2d') {
        const override = await send('Page.addScriptToEvaluateOnNewDocument', { source: `
          const getOriginalContext = HTMLCanvasElement.prototype.getContext;
          HTMLCanvasElement.prototype.getContext = function(type, ...args) {
            if (this.id === 'sphere-canvas' && type === 'webgl') return null;
            return getOriginalContext.call(this, type, ...args);
          };
        ` });
        try {
          await boot({ piano: true });
          await page.evaluate('stopSession()');
          assert.equal(await page.evaluate("!!get('sphere-canvas').getContext('2d')"), true);
          if (html.includes('id="blitz-toggle"')) {
            await page.evaluate('sphere3d.setBlitz(true); sphere3d.snapNow(); sphere3d.setBlitz(false)');
          }
        } finally {
          await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: override.identifier });
        }
      }
      assert.equal(await page.evaluate(`(() => {
        for (const mode of TRAINING_MODES) {
          sphere3d.setMode(mode, { instant: true });
          const m = sphere3d.getModeState();
          if (m.chromatic !== usesChromaticScale(mode) || m.harmony !== isHarmonyMode(mode) ||
              m.paired !== isPairMode(mode) || m.triple !== isTripleMode(mode) || m.halo !== +m.harmony) return false;
        }
        // The chord courses show the body of the one-, two- or three-note mode of the same scale.
        for (const chromatic of [false, true]) {
          ['diatonic', 'pairs', 'triples'].forEach((plain, i) => {
            const names = { diatonic: 'chromatic', pairs: 'chromaticPairs', triples: 'chromaticTriples' };
            sphere3d.setMode(chromatic ? names[plain] : plain, { instant: true });
            const body = sphere3d.getModeState().body.join();
            sphere3d.setMode(chromatic ? 'chromaticHarmony' : 'harmony', { notes: i + 1, instant: true });
            if (sphere3d.getModeState().body.join() !== body || !sphere3d.getModeState().halo) window.wrongBody = plain;
          });
        }
        if (window.wrongBody) return 'wrong body ' + window.wrongBody;
        sphere3d.setMode('diatonic', { instant: true });
        window.swaps = [];
        sphere3d.setMode('harmony', {
          onSwap: () => swaps.push(sphere3d.getModeState().harmony),
          onDone: () => swaps.push(!sphere3d.getModeState().morphActive),
        });
        return sphere3d.getSpinState().speeds.every(Number.isFinite);
      })()`), true);
      await eventually(() => page.evaluate('swaps.length === 2'), 'Incomplete morph in ' + kind, 12000);
      assert.deepEqual(await page.evaluate('swaps'), [true, true]);
    }
    console.log('PASS | mode callbacks, spin and forced 2D fallback');
  }

  const cases = [
    ['headphone output, disconnect and system override', async () => {
      await boot({ devices: [
        { kind: 'audiooutput', deviceId: 'default', label: 'Default - WH-1000XM6' },
        { kind: 'audiooutput', deviceId: 'speaker', label: 'Speaker' },
        { kind: 'audiooutput', deviceId: 'sony', label: 'WH-1000XM6' },
      ] });
      assert.equal(await page.evaluate('smoke.sink'), 'sony');
      await page.evaluate('smoke.saved = smoke.devices; smoke.devices = []; navigator.mediaDevices.dispatchEvent(new Event("devicechange"))');
      await eventually(() => page.evaluate('phase === "paused" && !audio'), 'Headphone disconnect did not pause playback');
      await page.evaluate('smoke.devices = smoke.saved; smoke.sink = null; get("settings-toggle").click()');
      await eventually(() => page.evaluate('get("audio-output").options.length === 4'), 'Output list did not refresh');
      await page.evaluate('get("audio-output").value = "system"; get("audio-output").dispatchEvent(new Event("change")); get("settings-close").click()');
      await click('#session');
      await eventually(() => page.evaluate('smoke.cues.length === 2'), 'Playback did not resume');
      assert.equal(await page.evaluate('smoke.sink'), null);
    }],
    ['Android exposes Bluetooth as a paired input only', async () => {
      await boot({ android: true, devices: [
        { kind: 'audioinput', deviceId: 'ear', label: 'Headset earpiece' },
        { kind: 'audioinput', deviceId: 'bt', label: 'Bluetooth headset' },
      ] });
      assert.deepEqual(await page.evaluate('smoke.tracks.map(t => [t.getSettings().deviceId, t.readyState])'),
        [['phone', 'ended'], ['bt', 'live']]);
      assert.equal(await page.evaluate('audio.routeId'), 'bt');
    }],
    ['early Los waits for microphone and calibration', async () => {
      await boot({ welcomeStart: 'early' });
      assert.equal(await page.evaluate('!welcome.open && smoke.cues.length === 1'), true);
    }],
    ['welcome starts with a prepared session', async () => {
      await boot({ welcomeStart: true });
    }],
    ['silence never scores during the 200 ms default cue', async () => {
      const { cues: [cue] } = await boot();
      assert.ok(Math.abs(cue.end-cue.start-.20)<.001, JSON.stringify(cue));
      assertClean(await untilTime(cue.end + .45), 0, [firstTarget]);
    }],
    ['delayed loudspeaker echo never scores', async () => {
      const { cues: [cue] } = await boot({ echoDelay: .1 });
      assertClean(await untilTime(cue.end + .6), 0, [firstTarget]);
    }],
    ['the replay button repeats the current cue without scoring', async () => {
      const { cues: [cue] } = await boot({ echoDelay: .024 });
      const listening = await untilTime(cue.start + .10);
      assert.equal(listening.disabled['#replay'], false, JSON.stringify(listening));
      await click('#replay');
      const repeated = await snapshot();
      assertClean(repeated, 0, [firstTarget, firstTarget]);
      assert.ok(repeated.cues[1].start < cue.end, JSON.stringify(repeated));
      assertClean(await untilTime(repeated.cues[1].end + .45), 0, [firstTarget, firstTarget]);
    }],
    ['the starting pitch can be found after a wrong octave without a grade', async () => {
      const { cues: [cue] } = await boot({ pulses: retryPulses });
      const state = await untilTime(cue.start + 2.2);
      assert.deepEqual(state.cues.map(cue => cue.midi), [firstTarget, firstTarget, nextTarget], JSON.stringify(state));
      assert.equal(state.points, 0, JSON.stringify(state));
      assert.ok(!state.transitions.includes('wrong'), JSON.stringify(state));
      assert.deepEqual(state.slots.slice(0, 2), ['anchor', 'open'], JSON.stringify(state));
    }],
    ['held C4 attacked during the first cue advances exactly once', () => assertEarlyResponse(null)],
    ['held C4 mixed with 24 ms loudspeaker echo advances exactly once', () => assertEarlyResponse(.024)],
    ['a short answer during the preceding held note needs no repeat', async () => {
      const { cues: [cue] } = await boot({
        echoDelay: .024, aec:true, immediate: true,
        pulses: [
          { cue: 0, midi: firstTarget, offset: .058, duration: .44, volume: .11 },
          { cue: 1, midi: nextTarget, offset: .07, duration: .15, volume: .065 },
        ],
      });
      const state = await untilTime(cue.start + 1.7);
      assert.deepEqual(state.slots.slice(0, 3), ['anchor', 'hit', 'open'], JSON.stringify(state));
      assert.equal(state.cues.length, 3, JSON.stringify(state));
      assert.ok(state.attacks[1].start < state.attacks[0].start + state.attacks[0].duration, JSON.stringify(state));
      assert.ok(state.cues.every(note => note.responseAt === note.start), JSON.stringify(state));
      const latency = state.cues[2].start - state.attacks[1].start;
      assert.ok(latency > 0 && latency < .20, JSON.stringify(state));
      return Math.round(latency * 1000) + ' ms from short attack to next cue';
    }],
  ];
  if (html.includes('id="piano-toggle"')) {
    cases.push(['letter keys answer with the piano hidden without scoring their own echo', async () => {
      const { cues: [cue] } = await boot({ echoDelay: .085, immediate: true });
      await untilTime(cue.start + .05);
      for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'c', code: 'KeyC' });
      assertClean(await snapshot(), 0, [firstTarget, nextTarget]);
      assertClean(await untilTime(cue.start + .65), 0, [firstTarget, nextTarget]);
      await page.evaluate('smoke.play()');
      const resumed = await untilTime(cue.start + 1.2);
      assert.equal(resumed.points, 20, JSON.stringify(resumed));
      assert.equal(resumed.cues.length, 3, JSON.stringify(resumed));
    }]);
  }
  if (html.includes('id="strict-echo"')) {
    cases.push(['strict mode waits for playback and room tail', async () => {
      const { cues: [cue] } = await boot({
        strictEcho: true, echoDelay: .024,
        pulses: [
          { cue: 0, midi: firstTarget, offset: .06, duration: .34 },
          { cue: 0, midi: firstTarget, offset: 1.78, duration: .36 },
        ],
      });
      assertClean(await untilTime(cue.end + .48), 0, [firstTarget]);
      assertClean(await untilTime(cue.start + 2.4), 0, [firstTarget, nextTarget]);
    }]);
  }
  if (html.includes('id="mode-pairs"')) {
    cases.push(['note pairs capture an early opening note and require a second attack', async () => {
      const { cues: [cue] } = await boot({ pairMode: 'pairs', pulses: [
        { cue: 0, midi: 60, offset: .325, duration: .32, instrument: true },
        { cue: 0, midi: 62, offset: .74, duration: .25, instrument: true },
      ] });
      assert.ok(Math.abs(cue.end - cue.start - .485) < .001);
      assert.ok(Math.abs(cue.responseAt - cue.start - .285) < .001);
      assertClean(await untilTime(cue.start + .62), 0, [60]);
      assert.equal(await page.evaluate('training.current.index'), 1);
      assertClean(await untilTime(cue.start + 1.55), 20, [60,62]);
    }]);
    cases.push(['a wrong second note can be put right before the app has corrected it', async () => {
      const { cues: [cue] } = await boot({ pairMode: 'pairs', pulses: [
        { cue: 0, midi: 60, offset: .8, duration: .3, instrument: true },
        { cue: 0, midi: 64, offset: 1.25, duration: .28, instrument: true },
        { cue: 1, midi: 62, offset: -.4, duration: .28, instrument: true },
      ] });
      await untilTime(cue.start + 1.2);
      assert.equal(await page.evaluate('training.current.index'), 1);
      const state = await untilTime(cue.start + 2.3);
      assert.ok(state.transitions.includes('wrong'), JSON.stringify(state));
      assert.deepEqual(state.cues.map(c => c.midi), [60, 60, 62], 'the next question follows');
      assert.equal(state.points, 8);
      // The correction was not due yet when the next question was scheduled.
      assert.ok(state.cues[2].start - state.cues[1].start < .5, JSON.stringify(state.cues));
    }]);
    cases.push(['during the correction the first note starts the question again and ends the playback', async () => {
      const { cues: [cue] } = await boot({ pairMode: 'pairs', echoDelay: .024, pulses: [
        { cue: 0, midi: 64, offset: .9, duration: .28, instrument: true },
        { cue: 1, midi: 60, offset: -.3, duration: .3, instrument: true },
        { cue: 1, midi: 62, offset: .2, duration: .28, instrument: true },
      ] });
      const state = await untilTime(cue.start + 2.75);
      assert.deepEqual(state.cues.map(c => c.midi), [60, 60, 62], JSON.stringify(state));
      assert.equal(state.points, 20, 'the very first note of a course is never a slip');
    }]);
    cases.push(['an unresolved octave asks for a new strike on the same part without grading', async () => {
      const { cues:[first] } = await boot({ pairMode:'pairs', pulses:[
        { cue:0, midi:60, offset:.325, duration:.32, instrument:true },
        { cue:0, midi:62, offset:1.75, duration:.28, instrument:true },
      ] });
      await untilTime(first.start + .8);
      assert.equal(await page.evaluate(`(() => {
        const trace = {};
        handleFrame({level:.01, floor:.0001, unresolved:true}, audio.context.currentTime, trace);
        return training.current.index === 1 && trace.decision === 'uncertain';
      })()`),true);
      assertClean(await untilTime(first.start + 1.4),0,[60]);
      assert.equal(await page.evaluate("lastStatusKey === 'status.unclear' && training.current.index === 1 && !training.current.replays"),true);
      assertClean(await untilTime(first.start + 2.45),20,[60,62]);
    }]);
    cases.push(['another key sounds, listens and moves on in that key', async () => {
      const { cues: [cue] } = await boot({ tonic: 9, pulses: [
        { cue: 0, midi: 57, offset: .4, duration: .3, instrument: true },
        { cue: 1, midi: 59, offset: .4, duration: .3, instrument: true },
      ] });
      await untilTime(cue.start + 1.1);
      const state = await eventually(async () => {
        const now = await snapshot();
        return now.points > 0 && now;
      }, 'The answer in A major was not heard');
      assert.deepEqual(state.cues.slice(0, 2).map(c => c.midi), [57, 59], JSON.stringify(state));
      assert.ok(!state.transitions.includes('wrong'), JSON.stringify(state));
      assert.equal(await page.evaluate('profile.attempts.at(-1).pos'), 'diatonic:C-major:60>62');
      assert.equal(await page.evaluate('Object.keys(profile.timing).every(k => k.endsWith("-9"))'), true);
      await page.evaluate('savePending()'); // Not while the next case is loading
    }]);
    cases.push(['chromatic pairs distinguish two notes a semitone apart', async () => {
      const { cues: [cue] } = await boot({ pairMode: 'chromaticPairs', pulses: [
        { cue: 0, midi: 60, offset: .325, duration: .32, instrument: true },
        { cue: 0, midi: 61, offset: .74, duration: .25, instrument: true },
      ] });
      assertClean(await untilTime(cue.start + .62), 0, [60]);
      assert.equal(await page.evaluate('training.current.index'), 1);
      assertClean(await untilTime(cue.start + 1.55), 20, [60,61]);
    }]);
    cases.push(['a missed first attack repeats the same chromatic phrase without a penalty', async () => {
      const { cues: [cue] } = await boot({ pairMode: 'chromaticPairs', pulses: [
        { cue: 0, midi: 61, offset: .75, duration: .3, instrument: true },
      ] });
      assertClean(await untilTime(cue.start + 1.55), 0, [60,60]);
      assert.equal(await page.evaluate('cue.reason'), 'recovery');
      assert.equal(await page.evaluate('training.current.replays + training.state.stageLog.length'), 0);
    }]);
    cases.push(['three separate attacks including a return to the opening pitch', async () => {
      const { cues: [cue] } = await boot({ pairMode: 'chromaticTriples', pulses: [
        { cue: 0, midi: 60, offset: .92, duration: .26, instrument: true },
        { cue: 0, midi: 61, offset: 1.32, duration: .26, instrument: true },
        { cue: 0, midi: 60, offset: 1.72, duration: .26, instrument: true },
      ] });
      assert.ok(Math.abs(cue.end - cue.start - .77) < .001);
      assert.ok(Math.abs(cue.responseAt - cue.start - .57) < .001);
      assertClean(await untilTime(cue.start + 1.6), 0, [60]);
      assert.equal(await page.evaluate('training.current.index'), 2);
      assertClean(await untilTime(cue.start + 2.22), 20, [60,61]);
      assert.deepEqual(await page.evaluate('training.current.notes.map(n => n.midi)'), [61,60,61]);
    }]);
  }
  for (capturePath of flightOnly || uiOnly ? [] : ['AudioWorklet', 'AnalyserNode']) {
    for (const [name, run] of cases) {
      if (onlyCase && !onlyCase.test(name)) continue;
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

  if (!flightOnly && !onlyCase) {
    try {
      const failed = await boot({ rejectSink: true, devices: [
        { kind: 'audiooutput', deviceId: 'sony', label: 'WH-1000XM6' },
      ] });
      assert.equal(failed.phase, 'error');
      assert.match(failed.status, /Audio device unavailable/);
      assert.equal(failed.cues.length, 0);
      assert.equal(await page.evaluate('smoke.tracks.every(t => t.readyState === "ended")'), true);
      console.log('PASS | unavailable headphones stop playback before the first cue');
    } catch (error) {
      console.error('FAIL | unavailable headphones\n' + error.stack);
      process.exitCode = 1;
    }
    try {
      const denied = await boot({ denyPermission: true });
      assert.equal(denied.phase, 'error', JSON.stringify(denied));
      assert.equal(denied.status, 'Allow microphone access', JSON.stringify(denied));
      assert.equal(denied.points, 0, JSON.stringify(denied));
      assert.equal(denied.cues.length, 0, JSON.stringify(denied));
      console.log('PASS | denied microphone permission leaves the trainer stopped');
    } catch (error) {
      console.error('FAIL | denied microphone permission\n' + error.stack);
      process.exitCode = 1;
    }
  }

  if (!flightOnly && !onlyCase && html.includes('id="piano-toggle"')) {
    await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 667, deviceScaleFactor: 1, mobile: true });
    await send('Emulation.setTouchEmulationEnabled', { enabled: true });
    const { cues: [cue] } = await boot({ piano: true });
    assert.equal(await page.evaluate('!!smoke.microphone'), false);
    {
      await eventually(() => page.evaluate('pianoSound.notes.length > 0'), 'Piano samples not decoded');
      const report = await page.evaluate(`(() => {
        const samples = pianoSound.notes.map(note => note.getChannelData(0));
        const onsets = samples.map((s, i) => s.findIndex(v => Math.abs(v) > .04) / pianoSound.notes[i].sampleRate);
        const played = smoke.played = [];
        smoke.durations = [];
        const strike = pianoSound.strike.bind(pianoSound);
        pianoSound.strike = (...args) => {
          smoke.durations.push(args[3]);
          return strike(...args);
        };
        const start = AudioBufferSourceNode.prototype.start;
        AudioBufferSourceNode.prototype.start = function (when) {
          const index = pianoSound.notes.indexOf(this.buffer);
          if (index >= 0) played.push({
            midi: Math.round(44 + 4 * index + 12 * Math.log2(this.playbackRate.value)),
            delay: Math.max(0, (when ?? 0) - this.context.currentTime),
          });
          return start.apply(this, arguments);
        };
        return { onsets, enabled: profile.preferences.pianoSound };
      })()`);
      assert.equal(report.enabled, true);
      assert.equal(report.onsets.length, 11);
      assert.ok(report.onsets.every(t => t >= 0 && t < .002), JSON.stringify(report));
    }
    const enabled = () => page.evaluate('[...document.querySelectorAll(".piano-key:enabled")].map(k => +k.dataset.midi)');
    const keyLayout = () => page.evaluate(`[...get("piano-keys").children].map(key => {
      const { left, width } = key.getBoundingClientRect();
      return [+key.dataset.midi, left, width];
    })`);
    const defaultLayout = await keyLayout();
    assert.deepEqual(await enabled(), [60, 62, 64, 65, 67]);
    assert.equal(defaultLayout.length, 32);
    async function touch(point) {
      await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
      await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    }
    async function tap(midi, x = .5, y = .8) {
      const point = await page.evaluate(`(() => {
        const key = document.querySelector('[data-midi="${midi}"]');
        const rect = key.getBoundingClientRect();
        return { x: rect.x + rect.width * ${x}, y: rect.y + rect.height * ${y} };
      })()`);
      await touch(point);
    }
    await untilTime(cue.start + .05);
    await eventually(() => page.evaluate(`(() => {
      const el = get('status'), box = el.getBoundingClientRect();
      return el.hasAttribute('data-anchor') && box.width <= 1 && box.height <= 1;
    })()`), 'Starting note status should stay visually hidden');
    await tap(59);
    await tap(61);
    assertClean(await snapshot(), 0, [60]);
    await tap(62);
    const retry = await snapshot();
    assert.equal(retry.slots[0], 'open');
    await untilTime(retry.cues[1].end + .05);
    await tap(60, 1.14); // Just across the seam on D, inside C's portrait tolerance.
    assert.deepEqual(await page.evaluate('(() => { const s = document.querySelector(".slot"); return [s.dataset.result, s.textContent]; })()'), ['anchor', '–']);
    assert.equal((await snapshot()).points, 0);
    assert.equal((await snapshot()).displayedPoints, '0');
    await click('#piano-toggle');
    // Closing a playback-only keyboard starts a fresh microphone clock and replays the task.
    await eventually(() => page.evaluate('!!audio?.tracker && !!answerableKeyTask()'), 'New microphone cue missing', 9000);
    assert.equal(await page.evaluate('training.current.note.midi'), 62);
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'D', code: 'KeyD' });
    assert.equal((await snapshot()).points, 0);
    assert.deepEqual((await snapshot()).slots.slice(0, 2), ['anchor', 'anchor']);
    {
      assert.deepEqual(await page.evaluate('smoke.played'), [62, 60, 62].map(midi => ({ midi, delay: 0 })));
      assert.deepEqual(await page.evaluate('smoke.durations'), [.6, .6, .6]);
      assert.equal(await page.evaluate(`renderReference(midiToHz(60), SOUND.piano, 48000, .2, .045)
        .some(v => Math.abs(v) > .04)`), true, 'Playing C detached the samples for the next piano cue');
    }
    await eventually(() => page.evaluate('!!answerableKeyTask()'), 'Graded microphone cue missing');
    const letter = await page.evaluate('englishNote(training.current.note.midi)[0]');
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: letter, code: 'Key' + letter });
    assert.equal((await snapshot()).points, 20);
    await page.evaluate('get("session").click(); get("piano-toggle").click(); profile.stage = 2; render()');
    assert.deepEqual(await enabled(), [60, 62, 64, 65, 67, 69, 71, 72]);
    assert.deepEqual(await keyLayout(), defaultLayout, 'Advancing a stage moved keys');

    // Read the visual feedback synchronously, before the pressed keys spring back.
    function shortcuts(language, combinations) {
      setLanguage(language, false);
      const fire = (type, key) => document.dispatchEvent(new KeyboardEvent(type, { key }));
      return combinations.map(chord => {
        for (const k of document.querySelectorAll('.piano-key.pressed')) k.classList.remove('pressed');
        for (const key of chord) fire('keydown', key);
        for (const key of [...chord].reverse()) fire('keyup', key);
        return +document.querySelector('.piano-key.pressed')?.dataset.midi;
      });
    }
    const notes = (lang, list) => page.evaluate(`(${shortcuts})('${lang}', ${JSON.stringify(list)})`);
    for (const lang of ['en', 'de']) assert.deepEqual(await notes(lang, ['B','h','#F','*A']), [71,71,65,69]);
    await page.evaluate('switchTrainingMode("chromatic", { instant: true })');
    assert.equal(await page.evaluate('get("mode-banner").textContent.trim()'), 'Chromatischer Modus');
    assert.equal(await page.evaluate('get("mode-badge")'), null);
    assert.deepEqual(await enabled(), Array.from({ length: 13 }, (_, i) => 60 + i));
    assert.deepEqual(await keyLayout(), defaultLayout, 'Changing mode moved keys');
    const chords = ['B','h','*B','+b','*H','#F','+A','A'];
    assert.deepEqual(await notes('de', chords), [70,71,70,70,70,66,68,69]);
    assert.deepEqual(await notes('en', chords), [71,71,70,70,70,66,68,69]);
    await page.evaluate('training.current.note = CHROMATIC_BY_MIDI.get(61)');
    await click('#session');
    await eventually(() => page.evaluate('Boolean(answerableKeyTask())'), 'No chromatic cue');
    assert.equal(await page.evaluate(`(() => {
      const top = get('piano-keys').getBoundingClientRect().top;
      const keys = [...document.querySelectorAll('.piano-key:enabled')];
      return keys.every(key => {
        const k = keyShape(key, top);
        const y = top + (k.bottom - top) * (k.black ? .5 : .85);
        const center = (k.left + k.right) / 2;
        const neck = (k.neckLeft + k.neckRight) / 2;
        return keys.every(target => portraitKey(key, target, center, y, top) === key &&
          portraitKey(key, target, neck, top + 8, top) === key);
      });
    })()`), true, 'An adjacent target took over the centre of a key');
    await tap(61, .5, 1.04); // Just below the lip of the black key.
    assert.equal((await snapshot()).points, 20);
    assert.equal(await page.evaluate('smoke.played.at(-1).midi'), 61);
    await click('#session');
    const geometry = () => page.evaluate(`(() => {
      const rect = selector => document.querySelector(selector).getBoundingClientRect();
      const dial = rect('#dial'), piano = rect('.piano-case'), slots = rect('.round-slots');
      const title = rect('.stage-heading'), open = !get('piano').inert;
      const center = r => r.left + r.width / 2;
      return { w: piano.width, h: piano.height, below: piano.top >= dial.bottom,
        grouped: dial.right <= innerWidth / 2 && title.left >= innerWidth / 2 &&
          Math.abs(center(title) - center(slots)) < 1 && title.bottom < slots.top,
        beside: piano.left >= innerWidth / 2 && piano.right >= innerWidth * .9 &&
          piano.top > title.bottom && piano.bottom < slots.top && Math.abs(center(piano) - center(slots)) < 1,
        fits: (!open || piano.right <= innerWidth && piano.bottom <= innerHeight) &&
          Math.max(slots.bottom, dial.bottom) <= innerHeight };
    })()`);
    const portrait = await geometry();
    assert.ok(portrait.below && portrait.fits);
    for (const [width, height] of [[480, 300], [844, 390], [932, 350], [1024, 768], [667, 375]]) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
      await delay(500);
      const box = await geometry();
      assert.ok(box.grouped && box.beside && box.fits, JSON.stringify({ width, height, box }));
      assert.ok(box.w <= width * .46 && box.w <= 410, 'Keyboard exceeds one-handed reach');
      if (width === 844) assert.ok(box.w > portrait.w && box.h > portrait.h);
      assert.ok(Math.abs((box.w / box.h) / (portrait.w / portrait.h) - 1) < .2);
    }
    await click('#piano-toggle');
    await delay(550);
    const closed = await geometry();
    assert.ok(closed.grouped && closed.fits, JSON.stringify(closed));
    await click('#piano-toggle');
    await delay(550);
    await page.evaluate('smoke.played.length = 0');
    await tap(60, .4, -.20);
    await tap(61, .5, -.28);
    await tap(62, .5, -.32);
    assert.deepEqual(await page.evaluate('smoke.played.map(p => p.midi)'), [60, 61]);
    assert.equal(await page.evaluate('smoke.durations.at(-1)'), 1.3);
    await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 667, deviceScaleFactor: 1, mobile: true });
    await delay(500);
    assert.deepEqual(await geometry(), portrait);
    console.log('PASS | portrait key tolerance, right-hand landscape piano, touch strip and sample reuse');

    await page.evaluate('get("stats-open").click()');
    assert.equal(await page.evaluate('document.querySelector("#statistics .stats-stage-tag").textContent'), 'Stage 1 · Chromatic steps');
    assert.equal(await page.evaluate('get("level-name").textContent'), 'Stage 1');
    assert.equal(await page.evaluate('get("round")'), null);
    assert.equal(await page.evaluate('document.querySelectorAll(".stats-context-card,.stats-drills").length'), 0);
    const feedback = await page.evaluate(`(() => {
      const st = training.state;
      const pos = 'chromatic:60>62';
      st.studies.push({ pos, lead: 61, kind: 'sequence', misses: 2, total: 3 });
      st.attempts.push({ pos, lead: 61, stage: 1, role: 'review', study: 'check', value: 1 });
      renderStatisticsContent();
      const box = document.querySelector('#statistics .stats-study');
      const result = [box.textContent, box.scrollWidth <= box.clientWidth];
      st.studies.pop();
      st.attempts.pop();
      renderStatisticsContent();
      return result;
    })()`);
    assert.match(feedback[0], /Focused practice.*2 of 3 first attempts missed.*Last check.*correct on the first try/);
    assert.equal(feedback[1], true, 'Practice feedback overflows the statistics dialog');
    await click('.stats-later summary');
    await click('.stats-later-chip[data-boost-key="12"]');
    assert.equal(await page.evaluate('training.preview.key'), '12');
    assert.equal(await page.evaluate('document.querySelector(".stats-later").open'), true);
    assert.equal(await page.evaluate('training.state.boosts[12]'), 10);
    assert.ok((await enabled()).length > 13);
    assert.deepEqual(await keyLayout(), defaultLayout, 'Previewing a later interval moved keys');
    await touch({ x: 2, y: 2 });
    await eventually(() => page.evaluate('!get("stats").open'), 'Stats backdrop did not dismiss');
    await page.evaluate('get("boost-badge").click()');
    assert.equal(await page.evaluate('get("stats").scrollTop'), 0);
    await click('.stats-boost-clear');
    assert.equal(await page.evaluate('training.preview'), null);
    assert.equal((await enabled()).length, 13);
    assert.deepEqual(await keyLayout(), defaultLayout, 'Ending focus moved keys');
    await click('#stats-close');
    await page.evaluate('profile.points = 123; saveProfile(); render()');
    await click('#settings-toggle');
    const labels = () => page.evaluate(`[
      document.title, document.querySelector(".brand").textContent, get("level-name").textContent,
      get("points").textContent, JSON.parse(localStorage.getItem(PROFILE_STORAGE)).points,
      get("range-start").textContent, get("range-end").textContent,
      get("low").getAttribute("aria-valuetext"), get("high").getAttribute("aria-valuetext"),
      document.querySelector('.piano-key[data-midi="60"]').textContent,
      document.querySelector('.piano-key[data-midi="70"]').getAttribute("aria-label")
    ]`);
    const english = ['The Ear', 'The Ear', 'Stage 1', '1,230', 123, 'F3', 'C6', 'F3', 'C6', 'C4', 'Bb4'];
    assert.deepEqual(await labels(), english);
    await click('#lang-toggle');
    assert.deepEqual(await labels(), ['The Ear', 'The Ear', 'Stufe 1', '1.230', 123,
      'f', 'c‴', 'kleines f', 'dreigestrichenes c', 'c′', 'eingestrichenes b']);
    await click('#lang-toggle');
    assert.deepEqual(await labels(), english);
    console.log('PASS | localized note names, statistics heading and tenfold displayed points with original saved score');
    await click('#advanced summary');
    await click('#reset-settings');
    assert.equal(await page.evaluate('get("notice").textContent'), '');
    assert.equal(await page.evaluate('get("test-tone")'), null);
    const padding = await page.evaluate(`(() => {
      const box = get('settings-panel').getBoundingClientRect();
      return { x: box.left + 5, y: box.top + 6 };
    })()`);
    await touch(padding);
    assert.equal(await page.evaluate('get("settings-panel").open'), true);
    await touch({ x: 2, y: 2 });
    await eventually(() => page.evaluate('get("settings-panel").hidden'), 'Settings backdrop did not dismiss');
    console.log('PASS | later interval focus, restored range, reduced labels and outside dismissal');

    if (html.includes('id="mode-pairs"')) {
      await click('#settings-toggle');
      assert.equal(await page.evaluate('[...document.querySelectorAll(".mode-option")].every(b => b.scrollWidth <= b.clientWidth + 1)'), true);
      await click('#mode-pairs');
      await eventually(() => page.evaluate('training.paired && sphere3d?.getModeState().paired && !sphere3d.getModeState().morphActive'), 'Pair mode switch');
      assert.equal(await page.evaluate('document.body.dataset.mode'), 'pairs');
      assert.deepEqual(await enabled(), [60,62,64,65,67]);
      assert.deepEqual(await keyLayout(), defaultLayout);
      await click('#session');
      const ready = () => eventually(() => page.evaluate('Boolean(answerableKeyTask())'), 'No playable pair');
      await ready();
      await tap(60);
      await delay(190);
      assert.equal(await page.evaluate('document.querySelector(".piano-key.held")?.dataset.midi'), '60');
      assert.equal(await page.evaluate('get("status").textContent'), 'Second note');
      assert.equal((await snapshot()).points, 123);
      await tap(62);
      assert.equal((await snapshot()).points, 143);
      assert.equal(await page.evaluate('document.querySelector(".piano-key.held")'), null);
      await ready();
      await tap(62);
      await page.evaluate('get("replay").click()');
      assert.equal(await page.evaluate('training.current.index'), 0);
      assert.equal(await page.evaluate('document.querySelector(".piano-key.held")'), null);
      await ready();
      await tap(62);
      await tap(62);
      assert.equal(await page.evaluate('training.current.index'), 1);
      await tap(67);
      assert.equal(await page.evaluate('training.current.index'), 0);
      assert.equal((await snapshot()).points, 143);
      assert.equal(await page.evaluate('parseProfile(localStorage.getItem(PROFILE_STORAGE)).mode'), 'pairs');
      await page.evaluate('get("stats-open").click()');
      assert.equal(await page.evaluate('document.querySelector(".stats-links .stats-iv-name").textContent'), 'Unison');
      assert.equal(await page.evaluate('document.querySelector(".stats-stage-tag").textContent'), 'Stage 1 · Steps within a fifth');
      await click('#stats-close');
      console.log('PASS | paired mode, held piano key, retry and replay, independent statistics');

      await click('#settings-toggle');
      await click('#mode-chromatic-pairs');
      await eventually(() => page.evaluate(`training.paired && training.chromatic &&
        sphere3d.getModeState().chromatic && sphere3d.getModeState().paired &&
        !sphere3d.getModeState().morphActive`), 'Chromatic pair mode switch');
      assert.deepEqual(await enabled(), Array.from({ length: 13 }, (_, i) => 60 + i));
      assert.deepEqual(await keyLayout(), defaultLayout);
      assert.deepEqual(await notes('de', chords), [70,71,70,70,70,66,68,69]);
      assert.deepEqual(await notes('en', chords), [71,71,70,70,70,66,68,69]);
      await applyRange(61, 62);
      assert.deepEqual(await enabled(), [61,62]);
      await click('#session');
      await ready();
      await tap(62);
      assert.equal(await page.evaluate('document.querySelector(".piano-key.held")?.dataset.midi'), '62');
      assert.equal((await snapshot()).points, 143);
      await tap(61);
      assert.equal((await snapshot()).points, 163);
      await ready();
      await tap(61);
      await delay(225);
      const heldBlack = () => page.evaluate(`(() => {
        const key = document.querySelector('.piano-key.black.held');
        return key && !key.classList.contains('pressed') && getComputedStyle(key, '::before').boxShadow;
      })()`);
      assert.match(await heldBlack(), /14px/);
      const beforeReplay = (await snapshot()).cues.length;
      const replayPoint = await page.evaluate(`(() => {
        const r = get("replay").getBoundingClientRect();
        return { x:r.left+r.width/2, y:r.top+r.height/2 };
      })()`);
      await touch(replayPoint);
      await eventually(() => page.evaluate('training.current?.index === 0 && cue?.reason === "repeat"'), 'Touch replay did not reset the chromatic pair');
      assert.equal((await snapshot()).cues.length, beforeReplay+1);
      assert.equal(await heldBlack(),null);
      await ready();
      const center = await page.evaluate(`(() => {
        const r = get("piano-keys").getBoundingClientRect();
        return { x: r.x+r.width/2, y: r.y+r.height*.82 };
      })()`);
      for (let d=30; d<=110; d+=10) {
        const touchPoints = [-1,1].map((s,id) => ({id,x:center.x+s*d,y:center.y}));
        await send('Input.dispatchTouchEvent', {type:d===30?'touchStart':'touchMove', touchPoints});
        await delay(20);
      }
      await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      await eventually(() => page.evaluate('visualViewport.scale > 1.1'), 'Pinch on the piano did not zoom');
      assert.equal(await page.evaluate('training.current.index'),0);
      assert.equal(await page.evaluate('training.current.status'),'open');
      assert.equal((await snapshot()).points,163);
      await send('Emulation.setPageScaleFactor', { pageScaleFactor:1 });
      // Two fingers zoom over the figure as well, one finger still turns the bodies.
      const cuesBefore = (await snapshot()).cues.length;
      for (const id of ['session', 'stats-open', 'replay']) {
        const at = await page.evaluate(`(() => {
          const r = get("${id}").getBoundingClientRect();
          return { x: r.x + r.width * ("${id}" === "stats-open" ? .3 : .5), y: r.y + r.height / 2 };
        })()`);
        for (let d=12; d<=84; d+=8) {
          await send('Input.dispatchTouchEvent', {type:d===12?'touchStart':'touchMove', touchPoints:[-1,1].map((s,i) => ({id:i,x:at.x+s*d,y:at.y}))});
          await delay(20);
        }
        await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
        await eventually(() => page.evaluate('visualViewport.scale > 1.1'), 'Pinch on #' + id + ' did not zoom');
        assert.equal(await page.evaluate('Boolean(document.querySelector(".dial").dataset.dragging || document.querySelector("dialog[open]"))'), false, id);
        await send('Emulation.setPageScaleFactor', { pageScaleFactor:1 });
        await delay(60);
      }
      const dial = await page.evaluate('(() => { const r = get("stats-open").getBoundingClientRect(); return { x: r.x + r.width * .25, y: r.y + r.height * .7 }; })()');
      for (let i=0; i<=6; i++) {
        await send('Input.dispatchTouchEvent', {type:i?'touchMove':'touchStart', touchPoints:[{id:0,x:dial.x+i*12,y:dial.y}]});
        await delay(20);
      }
      assert.equal(await page.evaluate('document.querySelector(".dial").dataset.dragging'), 'true', 'One finger no longer turns the bodies');
      await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      assert.equal(await page.evaluate('visualViewport.scale'), 1);
      assert.equal((await snapshot()).cues.length, cuesBefore, 'Zooming pressed a button');
      console.log('PASS | sustained black key, touch replay and pinch zoom without grading');
      assert.equal(await page.evaluate('parseProfile(localStorage.getItem(PROFILE_STORAGE)).mode'), 'chromaticPairs');
      await page.evaluate('get("stats-open").click()');
      assert.equal(await page.evaluate('document.querySelector(".stats-stage-tag").textContent'), 'Stage 1 · Half and whole steps');
      assert.equal(await page.evaluate('document.querySelector(".stats-links .stats-iv-name").textContent'), 'Unison');
      await click('#stats-close');
      await applyRange(53, 84);
      console.log('PASS | chromatic pairs on white and black keys, accidentals and isolated statistics');

      await page.evaluate('switchTrainingMode("diatonic", { instant: true, announce: false })');
      assert.equal(await page.evaluate('sphere3d.getModeState().paired'), false);
      await page.evaluate('training.events.push({ type:"complete", mode:"diatonic" }); handleAnswer("correct", 0)');
      assert.equal(await page.evaluate('parseProfile(localStorage.getItem(PROFILE_STORAGE)).mode'), 'pairs');
      await eventually(() => page.evaluate(`profile.mode === "pairs" && training.paired && !training.chromatic &&
        !sphere3d.getModeState().morphActive`), 'Diatonic completion did not advance to diatonic pairs', 10000);
      assert.deepEqual(await enabled(), [60,62,64,65,67]);
      assert.equal(await page.evaluate('milestoneDialog.open'), true);
      await click('#milestone-continue');
      assert.equal(await page.evaluate('milestoneDialog.open'), false);
      await page.evaluate('training.events.push({ type:"complete", mode:"pairs" }); handleAnswer("correct", 0)');
      await eventually(() => page.evaluate('sphere3d.getModeState().split > .1 && sphere3d.getModeState().split < .9'),
        'Meridians did not split gradually', 8500);
      await click('#session');
      assert.equal(await page.evaluate('audio === null'),true);
      await eventually(() => page.evaluate('profile.mode === "triples" && !sphere3d.getModeState().morphActive'),
        'Triples did not start',10000);
      assert.equal(await page.evaluate('sphere3d.getModeState().split'),1);
      assert.equal(await page.evaluate('parseProfile(localStorage.getItem(PROFILE_STORAGE)).mode'),'triples');
      assert.equal(await page.evaluate('milestoneDialog.open'), true);
      await click('#milestone-continue');
      assert.equal(await page.evaluate('milestoneDialog.open'), false);
      await click('#session');
      await ready();
      const phrase = await page.evaluate('training.current.notes.map(n => n.midi)');
      assert.equal(phrase.length,3);
      await tap(phrase[0]);
      await tap(phrase[1]);
      assert.equal(await page.evaluate('document.querySelectorAll(".piano-key.held").length'),2);
      assert.equal(await page.evaluate('get("status").textContent'),'Third note');
      await click('#replay');
      await ready();
      assert.equal(await page.evaluate('training.current.index'),0);
      for (const note of phrase) await tap(note);
      assert.equal((await snapshot()).points,183);
      assert.equal(await page.evaluate('document.querySelectorAll(".piano-key.held").length'),0);
      await click('#session');
      console.log('PASS | silent split to three rings, full replay and ordered three-note response');
      // Early correct UI keyboard press during retry cue (single-note + strictEcho, and paired mode)
      await page.evaluate('switchTrainingMode("diatonic", { instant: true, announce: false }); profile.preferences.strictEcho = true; saveProfile();');
      await click('#session');
      await eventually(() => page.evaluate('Boolean(cue && audio && audio.context.currentTime >= cue.start)'), 'No early-retry anchor cue');
      await tap(await page.evaluate('training.current.note.midi'));
      await eventually(() => page.evaluate('Boolean(cue && audio && !training.current.anchor && audio.context.currentTime >= cue.start)'), 'No early-retry note cue');
      const retryTask = await page.evaluate('({ id: training.current.id, target: training.current.note.midi, points: profile.points })');
      const wrong1 = retryTask.target === 60 ? 62 : 60;
      const wrong2 = retryTask.target === 64 ? 65 : 64;
      await tap(wrong1);
      const retryCue = await page.evaluate('({ id: cue.playbackId, reason: cue.reason, early: audio.context.currentTime < cue.responseAt })');
      assert.equal(retryCue.reason, 'retry');
      assert.equal(retryCue.early, true);
      await tap(wrong2);
      assert.equal(await page.evaluate('cue.playbackId'), retryCue.id, 'Early wrong key should not restart retry cue');
      await tap(retryTask.target);
      const afterSingleRetry = await page.evaluate('({ id: training.current.id, points: profile.points, reason: cue.reason })');
      assert.notEqual(afterSingleRetry.id, retryTask.id, 'Early correct key during retry should advance immediately');
      assert.equal(afterSingleRetry.points, retryTask.points + 8);
      await click('#session');
      await page.evaluate('profile.preferences.strictEcho = false; switchTrainingMode("pairs", { instant: true, announce: false }); saveProfile();');
      await click('#session');
      await ready();
      const pairTask = await page.evaluate('({ id: training.current.id, notes: training.current.notes.map(n => n.midi), points: profile.points })');
      const pairWrong = [60, 62, 64, 65, 67].find(m => !pairTask.notes.includes(m));
      await tap(pairTask.notes[0]);
      await tap(pairWrong);
      assert.equal(await page.evaluate('cue.reason === "retry" && audio.context.currentTime < cue.responseAt'), true);
      await tap(pairTask.notes[0]);
      assert.equal(await page.evaluate('training.current.index'), 1, 'Early correct first pair note during retry should register');
      await tap(pairTask.notes[1]);
      const afterPairRetry = await page.evaluate('({ id: training.current.id, points: profile.points })');
      assert.notEqual(afterPairRetry.id, pairTask.id, 'Early correct pair during retry should advance immediately');
      assert.equal(afterPairRetry.points, pairTask.points + 8);
      await click('#session');
      console.log('PASS | early correct UI keyboard input during retry advances immediately');
      await page.evaluate('switchTrainingMode("chromatic", { instant: true, announce: false })');
      console.log('PASS | diatonic completion advances to diatonic pairs and persists through the animation');
    }

    async function applyRange(low, high) {
      await click('#settings-toggle');
      await page.evaluate(`showRange({low: ${low}, high: ${high}})`);
      await click('#range-apply');
      await eventually(() => page.evaluate('get("settings-panel").hidden'), 'Range was not applied');
    }
    await applyRange(58, 73);
    const customLayout = await keyLayout();
    assert.deepEqual([customLayout[0][0], customLayout.at(-1)[0]], [53, 76]);
    assert.ok(customLayout[7][2] > defaultLayout[7][2], 'A shorter manual range should enlarge C4');
    await page.evaluate('switchTrainingMode("diatonic", { instant: true })');
    assert.deepEqual(await keyLayout(), customLayout, 'Diatonic mode moved the end keys');
    assert.deepEqual(await enabled(), [60, 62, 64, 65, 67, 69, 71, 72]);
    await page.evaluate('switchTrainingMode("chromatic", { instant: true })');
    await applyRange(61, 63);
    assert.deepEqual(await enabled(), [61,62,63]);
    assert.deepEqual((await keyLayout()).map(([midi]) => midi), [60,61,62,63,64]);
    console.log('PASS | stable key positions through stage, mode and focus changes, adjustable range in settings');
    if (html.includes('id="piano-sound"')) {
      await page.evaluate('smoke.played.length = 0');
      await tap(62);
      assert.deepEqual(await page.evaluate('smoke.played'), [{ midi: 62, delay: 0 }]);
      await click('#settings-toggle');
      await click('#piano-sound');
      await click('#settings-close');
      assert.equal(await page.evaluate('JSON.parse(localStorage.getItem(PROFILE_STORAGE)).preferences.pianoSound'), false);
      await tap(62);
      await page.evaluate('document.dispatchEvent(new KeyboardEvent("keydown", {key: "d"}))');
      assert.equal(await page.evaluate('smoke.played.length'), 1);
      console.log('PASS | immediate sampled piano on touch and letter keys, muted independently of scoring');
    }
    if (html.includes('id="stage-picker-open"')) {
      await page.evaluate('switchTrainingMode("diatonic", { instant: true, announce: false })');
      await applyRange(53, 84);
      const beforeJump = await page.evaluate('({ points: profile.points, stage: profile.stage, diff: profile.preferences.difficulty, pct: Number(get("progress-value").textContent) })');
      await click('#stage-picker-open');
      await eventually(() => page.evaluate('get("stage-picker").open'), 'Stage picker did not open');
      assert.equal(await page.evaluate('document.querySelectorAll("#stage-picker-list .stage-pick-item").length'), 16);
      await click('#stage-picker-list .stage-pick-item[data-stage="7"]');
      await eventually(() => page.evaluate('!get("stage-picker").open'), 'Stage picker did not close after jump');
      assert.equal(await page.evaluate('profile.stage'), 7);
      assert.equal(await page.evaluate('get("level-name").textContent'), 'Stage 7');
      assert.equal(await page.evaluate('profile.points'), beforeJump.points);
      assert.equal(await page.evaluate('profile.preferences.difficulty'), beforeJump.diff);
      assert.equal(await page.evaluate('Number(get("progress-value").textContent)'), Math.floor((beforeJump.stage - 1) / 16 * 100));
      // Independent stage jump dropdown in settings
      await click('#settings-toggle');
      await eventually(() => page.evaluate('get("settings-panel").open'), 'Settings did not open');
      assert.equal(await page.evaluate('get("stage-select").value'), '7');
      await page.evaluate('get("stage-select").value = "3"; get("stage-select").dispatchEvent(new Event("change"))');
      assert.equal(await page.evaluate('profile.stage'), 3);
      assert.equal(await page.evaluate('get("level-name").textContent'), 'Stage 3');
      assert.equal(await page.evaluate('get("stage-select-meta").textContent'), '3 / 16');
      assert.equal(await page.evaluate('parseProfile(localStorage.getItem(PROFILE_STORAGE)).stage'), 3);
      await click('#settings-close');
      console.log('PASS | direct stage jump from stage title picker and settings dropdown without corrupting progress');
    }
    if (html.includes('id="key-select"')) {
      await applyRange(53, 84);
      await page.evaluate('jumpToStage(profile, 1); training = new Training(profile); render()');
      // Reopened before the browser reports the closing: the window must stay visible.
      await page.evaluate('get("settings-toggle").click(); get("settings-close").click(); get("settings-toggle").click()');
      await delay(200);
      assert.equal(await page.evaluate('panel.open && !panel.hidden'), true, 'Reopened settings are invisible and block the app');
      await click('#settings-close');
      await eventually(() => page.evaluate('panel.hidden'), 'Settings did not close');
      const pick = tonic => page.evaluate(`get("key-select").value = ${tonic}; get("key-select").dispatchEvent(new Event("change"))`);
      await click('#settings-toggle');
      assert.equal(await page.evaluate('get("key-row").hidden || get("key-select").options.length !== 12'), false);
      await pick(2);
      assert.equal(await page.evaluate('get("range-start").textContent + " " + get("range-end").textContent'), 'G3 D6');
      await click('#settings-close');
      assert.deepEqual(await enabled(), [62, 64, 66, 67, 69], 'D major should light up its own keys, black ones included');
      assert.equal(await page.evaluate('get("piano-keys").querySelector("[data-midi=\\"66\\"]").getAttribute("aria-label")'), 'F#4');
      await click('#session');
      const asked = async () => {
        await eventually(() => page.evaluate('phase === "listen" && smoke.cues.at(-1).midi === training.current.note.midi + 2'), 'The question in D major did not sound')
          .catch(async error => { throw new Error(error.message + ' ' + await page.evaluate('JSON.stringify({ phase, status: lastStatusKey, task: training.current?.id, cues: smoke.cues.slice(-3).map(cue => cue.midi), warmup: training.sessionWarmup })')); });
        return page.evaluate('smoke.cues.at(-1).midi');
      };
      await tap(await asked());
      const target = await asked(), letters = { 62: 'd', 64: 'e', 66: 'f', 67: 'g', 69: 'a' };
      assert.ok(letters[target], String(target));
      await page.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown', { key: '${letters[target]}' }))`);
      assert.equal(await page.evaluate('profile.attempts.at(-1).value'), 1, 'A letter should mean the note of the scale');
      await click('#session');
      await page.evaluate('switchTrainingMode("chromatic", { instant: true, announce: false }); renderSettings()');
      assert.equal(await page.evaluate('get("key-row").hidden && +get("piano-keys").firstElementChild.dataset.midi === 53'), true);
      await page.evaluate('switchTrainingMode("diatonic", { instant: true, announce: false })');
      // Every keyboard starts at C or F and ends at E, B or a high C. Only what is out of range is grey.
      for (let tonic = 0; tonic < 12; tonic++) {
        await pick(tonic);
        const report = await page.evaluate(`(() => {
          renderPiano();
          const keys = [...get('piano-keys').children].map(k => [+k.dataset.midi, k.classList.contains('outside'), k.disabled]);
          const { low, high } = training.keyboardRange, first = keys[0][0], last = keys.at(-1)[0];
          return { edges: [0, 5].includes(first % 12) && ([4, 11].includes(last % 12) || last >= 84 && last % 12 === 0),
            whole: keys.every(([m], i) => m === first + i), grey: keys.every(([m, out]) => out === (m - shift() < low || m - shift() > high)),
            playable: keys.filter(k => !k[2]).length };
        })()`);
        assert.deepEqual(report, { edges: true, whole: true, grey: true, playable: 5 }, 'Keyboard in key ' + tonic);
      }
      await pick(0);
      assert.deepEqual(await enabled(), [60, 62, 64, 65, 67]);
      console.log('PASS | key choice moves keyboard, sound, letters and range labels, chromatic modes stay as they are');
    }
    if (html.includes('id="about"')) {
      await click('#settings-toggle');
      await page.evaluate('document.querySelector(".app-foot [data-about=privacy]").click()');
      assert.equal(await page.evaluate('get("about").open && get("about-body").querySelectorAll("h3").length === 6'), true);
      assert.equal(await page.evaluate('[...get("about-body").querySelectorAll("a")].map(a => a.href).some(h => h.includes("paypal.com/de/legalhub/privacy-full"))'), true);
      assert.equal(await page.evaluate('[...document.querySelectorAll("[data-about=imprint]")].every(b => b.hidden === !hasImprint)'), true);
      await page.evaluate('get("about-close").click()');
      assert.equal(await page.evaluate('["settings-coffee-link","welcome-coffee-link","milestone-coffee-link"].every(id => { const a = get(id); return a && a.href === "https://paypal.me/pfalzgrafstephan/2.50EUR" && a.target === "_blank" && a.rel === "noopener noreferrer"; })'), true);
      if (await page.evaluate('hasImprint')) {
        await page.evaluate('document.querySelector(".app-foot [data-about=imprint]").click()');
        assert.equal(await page.evaluate('/^mailto:[^@]+@[^@]+[.][a-z]+$/.test(get("about-body").querySelector("a").href) && get("about-body").textContent.includes(OPERATOR.street)'), true);
        assert.equal(await page.evaluate('get("about").scrollWidth <= get("about").clientWidth'), true);
        assert.equal(html.includes(await page.evaluate('contactMail()')), false, 'The mail address must not be readable in the source');
        await page.evaluate('get("about-close").click()');
      }
      assert.equal(await page.evaluate('noteError("Probe"), problemReport().includes(APP_VERSION) && problemReport().includes("Probe")'), true);
      await click('#settings-close');
      console.log('PASS | privacy text, PayPal links, version and problem report');
    }
    await send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await send('Emulation.clearDeviceMetricsOverride');
    console.log('PASS | piano touch, range, stage, retry, octave and localized keyboard shortcuts');
  }

  if (!flightOnly && !onlyCase && html.includes('id="blitz-toggle"')) {
    await boot({ piano: true, tonic: 2 });
    await click('#settings-toggle');
    await click('#blitz-toggle');
    assert.equal(await page.evaluate('training.blitz?.bank === 3 && !blitzDial.hidden && get("next-delay").disabled'), true);
    await click('#settings-close');
    const phase = await page.evaluate('sphere3d.getSpinState().phase');
    await eventually(() => page.evaluate(`sphere3d.getSpinState().phase > ${phase}`), 'No 4D rotation at rest');
    const drag = await page.evaluate(`(async () => {
      const dial = get('dial'), r = dial.getBoundingClientRect();
      const move = (type, x) => dial.dispatchEvent(new PointerEvent(type, {
        pointerId: 7, pointerType: 'mouse', bubbles: true, buttons: type === 'pointerup' ? 0 : 1,
        clientX: r.x + r.width * x, clientY: r.y + r.height * .35,
      }));
      move('pointerdown', .35);
      move('pointermove', .45);
      const caught = sphere3d.getSpinState();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const held = sphere3d.getSpinState();
      move('pointermove', .6);
      const during = sphere3d.getSpinState();
      move('pointerup', .6);
      return { caught, held, during, released: sphere3d.getSpinState() };
    })()`, true);
    for (const snapshot of Object.values(drag)) {
      assert.deepEqual(snapshot.quats[0], snapshot.quats[1], 'The bezel and tesseract separated');
      assert.equal(snapshot.speeds[0], snapshot.speeds[1]);
    }
    assert.equal(drag.caught.phase, drag.held.phase, '4D rotation continued during a hold');
    assert.deepEqual(drag.caught.quats[0], drag.held.quats[0]);
    assert.notDeepEqual(drag.held.quats[1], drag.during.quats[1], 'A drag must act even between two frames');
    assert.ok(drag.released.speeds[1] > .1, 'A short flick should keep its momentum');
    await eventually(async () => {
      const after = await page.evaluate('sphere3d.getSpinState().quats[1]');
      return after.some((v, i) => Math.abs(v - drag.during.quats[1][i]) > 1e-5);
    }, 'The frame stopped on release');
    await click('#session');
    await eventually(() => page.evaluate('cue && audio.context.currentTime > cue.start'), 'Blitz did not start');
    const timeCheck = await page.evaluate(`(() => {
      const { start, allowance, bank } = training.blitz;
      const width = blitzTurn.offsetWidth;
      const before = audio.context.currentTime;
      playKey(sounding(training.current.note.midi));
      const after = audio.context.currentTime;
      return training.blitz.hits === 1 && training.blitz.bank >= bank + allowance - (after - start) - 1e-8
        && training.blitz.bank <= bank + allowance - (before - start) + 1e-8
        && width === blitzTurn.offsetWidth && blitzDelta.textContent.startsWith('+');
    })()`);
    assert.ok(timeCheck, 'The entire unused time should be credited on a fixed scale');
    await eventually(() => page.evaluate('audio.context.currentTime > cue.start + .1'), 'Missing second prompt');
    assert.equal(await page.evaluate(`(() => {
      const start = training.blitz.start;
      repeatPrompt();
      return training.blitz.start === start;
    })()`), true);
    await click('#session');
    const spent = await page.evaluate('training.blitz.spent');
    assert.ok(spent > 0);
    await click('#session');
    await eventually(() => page.evaluate('!!cue'), 'Blitz did not resume');
    assert.equal(await page.evaluate('training.blitz.spent'), spent);
    await eventually(() => page.evaluate('audio.context.currentTime > cue.start'), 'Resumed cue did not play');
    const waiting = await page.evaluate(`(() => {
      training.blitz.spent = training.blitz.allowance + 1.1;
      return cue.playbackId;
    })()`);
    await eventually(() => page.evaluate('blitzDial.hasAttribute("data-late")'), 'Missing overtime');
    await delay(150);
    assert.equal(await page.evaluate('cue.playbackId'), waiting, 'Overtime must not trigger another prompt');
    assert.ok(await page.evaluate(`(() => {
      const clock = training.blitz, bank = clock.bank, start = clock.start;
      const before = audio.context.currentTime;
      playKey(sounding(training.current.note.midi));
      return clock.hits === 2 && training.round.length === 3
        && Math.abs(bank - clock.bank - 1.1 - (before - start)) < .1;
    })()`), 'Only the actual overtime should come out of the account');
    await page.evaluate('training.blitz.bank = .1; training.blitz.spent = training.blitz.allowance + .2');
    await eventually(() => page.evaluate('!audio && !blitzFrame && blitzDial.hasAttribute("data-over")'), 'Blitz did not end');
    await click('#session');
    await eventually(() => page.evaluate('cue && training.blitz.bank === 3 && !training.blitz.hits && training.round.length === 1'), 'Blitz restart failed');
    await click('#settings-toggle');
    await click('#blitz-toggle');
    assert.equal(await page.evaluate('!training.blitz && blitzDial.hidden && !get("next-delay").disabled && get("next-delay").value === "500"'), true);
    console.log('PASS | Blitz exact credit, replay, pause, overtime, timeout, restart and switch back');
  }

  if (!uiOnly && !onlyCase && (flightOnly || html.includes('id="flight-panel"'))) {
    await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: profile });
    async function readDownload(trigger, timeout = 10000, pattern = /^flight-.*\.wav$/) {
      const previous = new Set(await readdir(profile));
      await trigger();
      const file = await eventually(async () => (await readdir(profile)).find(name =>
        !previous.has(name) && pattern.test(name)), 'Diagnostic WAV did not download', timeout, 250);
      return readDiagnosticWav(join(profile, file));
    }

    for (capturePath of ['AudioWorklet', 'AnalyserNode']) {
      try {
        const { cues: [initial] } = await boot({ issue: true });
        await untilTime(initial.end + .25);
        const answered = capturePath === 'AudioWorklet';
        if (answered) {
          await page.evaluate(`fakePort.dispatchEvent(Object.assign(new Event('midimessage'),{data:[144,83,63]}))`);
          await page.evaluate('smoke.play()');
          await eventually(async () => (await snapshot()).cues.length > 1, 'Issue recording prevented advancing');
          await untilTime((await snapshot()).cues.at(-1).start + .1);
        } else {
          for (let i = 0; i < 3; i++) {
            await click('#replay');
            await untilTime((await snapshot()).cues.at(-1).end + .1);
          }
        }
        await page.evaluate("window.originalRecording = audio.recorder; setLanguage('de', false)");
        assert.equal(await page.evaluate('issueMark.textContent'), 'Fehler melden');
        const report = () => readDownload(() => click('#issue-mark'), 10000, /^intervalltrainer-issue-.*\.wav$/);
        const { meta, mic, ref, sampleRate } = await report();
        const stillRunning = () => page.evaluate('audio?.recorder === originalRecording && originalRecording.active && !panel.open && issueEnabled.checked && !issueMark.disabled && !issueMark.hidden');
        assert.equal(await stillRunning(), true);
        assert.ok((await snapshot()).trackStates.every(state => state === 'live'));
        assert.equal(meta.format, 'intervalltrainer-issue');
        assert.deepEqual(meta.midi.map(e=>e.midi), answered ? [83] : []);
        assert.ok(!JSON.stringify(meta).includes('Private device'));
        assert.equal(meta.issue.target, firstTarget);
        assert.equal(meta.version, 2);
        assert.equal(meta.issue.kind, 'automatic');
        assert.equal(meta.state.midiConnected, answered);
        assert.equal(meta.state.cue.reason, answered ? 'follow-up' : 'repeat');
        assert.deepEqual(meta.state.task.targets, [answered ? nextTarget : firstTarget]);
        assert.equal(meta.trigger?.answer ?? null, answered ? 'correct' : null);
        assert.ok(meta.state.status && meta.state.message);
        assert.equal(meta.notes.length, answered ? 2 : 3);
        assert.equal(meta.issue.result?.answer ?? null, answered ? 'correct' : null);
        assert.equal(meta.issue.outcome, answered ? 'correct' : 'unanswered');
        assert.ok(meta.frames.some(f => f.anchor && typeof f.networkLive === 'boolean'));
        assert.ok(meta.issue.lastFrame >= meta.issue.firstFrame && Object.keys(meta.issue.pitchReasons).length > 0);
        if (answered) assert.equal(Math.round(meta.issue.longestCandidate.midi), firstTarget);
        assert.ok(meta.frames.every(f => f.path === capturePath && f.end > 0 && f.end <= mic.length));
        assert.ok(meta.frames.some(f => f.observation && f.pitchReason));
        assert.ok(meta.preferences.tuningToleranceCents > 0);
        assert.ok(mic.length <= sampleRate * 30 && ref.some(v => Math.abs(v) > .001));
        if (answered) assert.ok(mic.some(v => Math.abs(v) > .001));
        const count = (await snapshot()).cues.length;
        await untilTime((await snapshot()).cues.at(-1).end + .35);
        if (answered) await page.evaluate("fakePort.dispatchEvent(Object.assign(new Event('midimessage'),{data:[144,66,74]}))");
        await page.evaluate('smoke.play(66)');
        await eventually(async () => (await snapshot()).cues.length > count, 'Expected a repeat after the wrong note');
        const second = await report();
        assert.equal(await stillRunning(), true);
        assert.notEqual(meta.markedAt, second.meta.markedAt);
        assert.equal(second.meta.state.cue.reason, answered ? 'retry' : 'recovery');
        assert.equal(second.meta.trigger.cause, answered ? 'graded-miss' : 'anchor-mismatch');
        assert.equal(second.meta.trigger.target, answered ? nextTarget : firstTarget);
        assert.equal(second.meta.issue.outcome, answered ? 'wrong' : 'repeat');
        assert.equal(Math.round(second.meta.trigger.midi), 66);
        assert.deepEqual(second.meta.midi.map(e => e.midi), answered ? [83, 66] : []);
        assert.ok(second.meta.time > meta.time);
        assert.ok(second.meta.frames.every((f, i) => f.index === i && f.end > 0 && f.end <= second.mic.length));
        await click('#session');
        assert.equal(await page.evaluate('!audio && !originalRecording.ring && !originalRecording.stopMidi && issueEnabled.checked'), true);
        assert.equal(await page.evaluate('localStorage.getItem(ISSUE_STORAGE)'), '1');
        const reload = origin + '/?case=' + ++pageRun;
        await send('Page.navigate', {url: reload});
        await eventually(() => page.evaluate('location.href === ' + JSON.stringify(reload) +
          ' && document.readyState === "complete" && typeof issueEnabled !== "undefined" && issueEnabled.checked'),
          'Issue recording preference did not survive reloading');
        await page.evaluate('if (welcome.open) dismissWelcome()');
        await click('#settings-toggle');
        await click('#issue-enabled');
        assert.equal(await page.evaluate('localStorage.getItem(ISSUE_STORAGE)'), null);
        console.log('PASS ' + capturePath + ' | consecutive one-tap issue WAV downloads and retry cause');
      } catch (error) {
        console.error('FAIL ' + capturePath + ' | marked issue WAV\n' + error.stack);
        process.exitCode = 1;
      }
      try {
        const { cues: [initialCue] } = await boot({ diagnostic: true, echoDelay: .024 });
        const runFullDuration = fullFlight && capturePath === 'AudioWorklet';
        const quietDuration = runFullDuration ? 60 : 8;
        const quietDeadline = await page.evaluate('flight.recording.deadline');
        assert.ok(Math.abs(quietDeadline - initialCue.start - 60) < 1e-6);
        assert.equal(await page.evaluate('smoke.screenAwake'), true);
        if (!runFullDuration) await page.evaluate('flight.recording.deadline -= 52');
        await untilTime(initialCue.start + .42);
        await page.evaluate('(() => { const slider = document.querySelector("#volume"); slider.value = 42; slider.dispatchEvent(new Event("input")); })()');
        await eventually(() => page.evaluate('!document.querySelector("#flight-play").disabled'),
          'Flight recorder did not complete the quiet phase', (quietDuration + 5) * 1000, 100);
        const beforePlaying = await snapshot();
        assert.ok(beforePlaying.time >= initialCue.start + quietDuration);
        await page.evaluate('smoke.echoGain.gain.value = 0');
        await click('#flight-play');
        const recording = await readDownload(async () => {
          for (let i = 0; i < 7; i++) {
            const state = await snapshot();
            await untilTime(state.cues.at(-1).end + .2);
            await page.evaluate('smoke.play()');
            await eventually(async () => (await snapshot()).cues.length > state.cues.length,
              'Flight recorder response did not advance', 2500);
          }
          const duration = await page.evaluate(
            'flight.recording.deadline - flight.recording.events.find(event => event.stage === "playing").time');
          assert.ok(Math.abs(duration - 120) < 1e-6, 'The recording must continue past the fifth correct answer');
          if (!runFullDuration) await page.evaluate('flight.recording.deadline = audio.context.currentTime + .3');
        }, runFullDuration ? 125000 : 10000);
        const { frames, events, reason, correct } = recording.meta;
        const replay = replayFlight(recording);
        assert.equal(await page.evaluate('smoke.screenAwake'), false);
        assert.equal(reason, 'completed');
        assert.equal(correct, 7);
        assert.ok(frames.every(frame => frame.path === capturePath));
        assert.ok(frames.some(frame => frame.section === 'quiet' && frame.observation !== undefined));
        assert.equal(events.filter(event => event.type === 'cue' && event.reason === 'diagnostic-repeat').length,
          runFullDuration ? 9 : 1);
        assert.ok(events.some(event => event.type === 'cue' && event.reason === 'repeat'));
        assert.ok(events.some(event => event.type === 'volume' && event.percent === 42));
        const quietAnswers = replay.filter(note => frames[note.frame].section === 'quiet');
        assert.equal(quietAnswers.length, 0, JSON.stringify(quietAnswers.slice(0, 3).map(note => {
          const frame = frames[note.frame];
          return {
            ...note, room: frame.room, calibrationError: frame.calibrationError, delay: frame.bulkDelay,
            coherence: frame.echoCoherence, linear: frame.linearEcho, echoLevel: frame.echoLevel, ref: frame.refRms,
          };
        })));
        assert.equal(replay.filter(note => frames[note.frame].section === 'playing' && note.answer === 'correct').length, 7);
        if (runFullDuration) {
          const { time: playingAt } = events.find(event => event.stage === 'playing');
          assert.ok(frames.at(-1).time >= playingAt + 119.95);
        }
        if (capturePath === 'AudioWorklet') {
          assert.ok(frames.some(frame => frame.capture.refInputFrames > 0 && frame.refRms > .03));
        } else {
          assert.ok(frames.every(frame => frame.capture === null));
          assert.ok(frames.some(frame => frame.refRms > .03));
          assert.ok(recording.ref.some(sample => Math.abs(sample) > .03));
        }
        console.log('PASS ' + capturePath + ' | flight recorder auto-download and replay (' + frames.length + ' frames)');
        await assertCaptureStopped();
      } catch (error) {
        console.error('FAIL ' + capturePath + ' | flight recorder\n' + error.stack);
        process.exitCode = 1;
      }
    }

    for (capturePath of ['AudioWorklet', 'AnalyserNode']) {
      try {
        const before = () => page.evaluate(`JSON.stringify([profile.points, profile.attempts, profile.harmony, training.trainingMode])`);
        await boot({ diagnostic: true, guided: true, echoDelay: .024 });
        const saved = await page.evaluate('JSON.stringify([profile.points, profile.attempts, profile.harmony, guide.own.trainingMode])');
        // Correct, wrong, missed, rest, then a slip that is taken again.
        await page.evaluate('guide.steps.splice(6, 1); guide.steps.splice(7, 99); guide.steps[3].rest = true');
        const step = async index => {
          await eventually(() => page.evaluate('guide?.index === ' + index + ' && audio.context.currentTime >= cue.end + .1'),
            'Guided step ' + index + ' did not start', 8000);
        };
        await step(0);
        assert.deepEqual(await page.evaluate(`['flight-action', 'flight-note', 'flight-how', 'flight-next', 'flight-position'].map(id => get(id).textContent)`),
          ['Play', 'C4', 'firm', 'Next: D4 soft', '1 / 7']);
        await page.evaluate('smoke.play()');
        await step(1);
        await page.evaluate('smoke.play(66)');
        await step(3);
        assert.equal(await page.evaluate(`get('flight-action').textContent + get('flight-note').textContent`), 'Do not play–');
        await step(4);
        await page.evaluate('smoke.play(70)');
        await eventually(() => page.evaluate('guide.step.answer === "wrong"'), 'The slip was not heard');
        await click('#flight-again');
        assert.equal(await page.evaluate('guide.index + ":" + guide.step.answer'), '4:null');
        await step(4);
        await click('#flight-pause');
        assert.equal(await page.evaluate(`get('flight-action').textContent + get('flight-pause').textContent`), 'PausedContinue');
        const takes = await page.evaluate('guide.takes');
        await delay(2700);
        assert.equal(await page.evaluate('guide.takes'), takes, 'A paused test must wait');
        await click('#flight-pause');
        await step(4);
        await page.evaluate('smoke.play()');
        const recording = await readDownload(async () => {
          await step(5);
          await page.evaluate('smoke.play()');
          await step(6);
          await page.evaluate('smoke.play()');
        }, 12000);
        const { meta } = recording;
        const { summary, steps } = meta.guide;
        assert.equal(meta.reason, 'completed');
        assert.deepEqual(steps.map(s => s.done), Array(7).fill(true));
        assert.deepEqual(steps.map(s => s.answer), ['correct', 'wrong', null, null, 'correct', 'correct', 'correct']);
        assert.deepEqual([summary.heard, summary.total, summary.rests], [4, 6, { answered: 0, total: 1 }]);
        assert.equal(summary.wrong[0].heardMidi, 66);
        assert.deepEqual(meta.setup, { instrument: 'Test Piano, soft', distanceCm: 30 });
        assert.equal(meta.code, detectionCode(String(html)));
        assert.match(await page.evaluate('flight.filename'), /-guided-Test-Piano-soft-30cm\.wav$/);
        assert.match(await page.evaluate(`get('flight-result').textContent`), /^4 of 6 notes detected \(67%\)/);
        assert.equal(await page.evaluate(`!audio && !guide && get('flight-guide').hidden && !get('flight-guided').disabled && phase === 'idle'`), true);
        assert.equal(await before(), saved, 'A guided test must not touch the progress');
        replayFlight(recording);
        assert.deepEqual(scoreGuide(recording).map(s => s.answer), steps.map(s => s.answer));
        console.log('PASS ' + capturePath + ' | guided test: answer key, retake, pause, result and untouched progress');
      } catch (error) {
        console.error('FAIL ' + capturePath + ' | guided test\n' + error.stack);
        process.exitCode = 1;
      }
    }

    for (capturePath of ['AudioWorklet', 'AnalyserNode']) {
      try {
        await boot({ diagnostic: true, guided: 'pairs', echoDelay: .024 });
        const progress = () => page.evaluate('JSON.stringify([profile.points, profile.attempts, profile.harmony, profile.preferences.volume])');
        const saved = await progress();
        // Both notes, the second alone, the first alone, both when asked to play into the question, a rest,
        // another second note, both with a loud app.
        await page.evaluate('for (const [i, step] of [0, 1, 2, 5, 8, 11, 27].map(i => guide.steps[i]).entries()) guide.steps[i] = step; guide.steps.length = 7');
        const step = index => eventually(() => page.evaluate('guide?.index === ' + index + ' && audio.context.currentTime >= cue.end + .35'),
          'Two-note step ' + index + ' did not start', 8000);
        const play = async (...notes) => {
          for (const [i, midi] of notes.entries()) {
            if (i) await delay(420);
            await page.evaluate('smoke.play(' + midi + ')');
          }
        };
        await step(0);
        assert.deepEqual(await page.evaluate(`['flight-action', 'flight-note', 'flight-how', 'flight-next', 'flight-position'].map(id => get(id).textContent)`),
          ['Play', 'C4 – D4', 'calmly in a row', 'Next: E5 – D5 quickly in a row', '1 / 7']);
        await play(60, 62);
        await step(1);
        await play(74);
        await step(2);
        await play(64);
        await eventually(() => page.evaluate('guide?.index === 3 && audio.context.currentTime >= cue.start + .05'), 'The step into the question did not start', 12000);
        assert.deepEqual(await page.evaluate(`[audio.context.currentTime < cue.end, get('flight-action').textContent, get('flight-how').textContent]`),
          [true, 'Play', 'while the app still plays']);
        await step(3);
        await play(67, 65);
        await step(4);
        assert.equal(await page.evaluate(`get('flight-action').textContent + get('flight-note').textContent`), 'Do not play–');
        await step(5);
        await play(65, 67);
        const recording = await readDownload(async () => {
          await step(6);
          assert.equal(await page.evaluate('audio.outputLevel'), 1);
          await play(69, 67);
        }, 12000);
        const { summary, steps } = recording.meta.guide;
        const answers = list => list.map(s => [s.answer, s.parts.map(p => p.answer).join(' ')].join(':'));
        assert.deepEqual(answers(steps), ['correct:correct correct', 'repeat:repeat', ':correct', 'correct:correct correct', ':', 'wrong:correct wrong', 'correct:correct correct']);
        assert.deepEqual([summary.heard, summary.total, summary.first, summary.second, summary.others, summary.rests],
          [3, 5, { heard: 4, total: 5 }, { heard: 3, total: 4 }, { taken: 0, total: 1 }, { answered: 0, total: 1 }]);
        assert.match(await page.evaluate('flight.filename'), /-guided-pairs-Test-Piano-soft-30cm\.wav$/);
        assert.match(await page.evaluate(`get('flight-result').textContent`), /^3 of 5 pairs fully detected \(60%\)/);
        assert.equal(await progress(), saved, 'The two-note test must not touch progress or volume');
        replayFlight(recording);
        assert.deepEqual(answers(scoreGuide(recording)), answers(steps));
        console.log('PASS ' + capturePath + ' | guided two-note test: both notes, order, own volume, result and untouched progress');
      } catch (error) {
        console.error('FAIL ' + capturePath + ' | guided two-note test\n' + error.stack);
        process.exitCode = 1;
      }
    }

    for (capturePath of ['AudioWorklet', 'AnalyserNode']) {
      try {
        await boot({ diagnostic: true, guided: 'casio', echoDelay: .024 });
        // Without chords: a fifth, the first note alone, the second alone, a rest. With chords: a seventh and the second note alone.
        await page.evaluate(`guide.steps = [['65,72', 'held'], ['59,71', 'first'], ['55,67', 'last'], ['60,72', 'rest'], ['62,72', 'calm'], ['57,69', 'last']]
          .map(([notes, way]) => guide.steps.find(s => s.notes.join() === notes && s.way === way));
          flight.recording.guide = guide.steps; playGuideStep(0)`);
        const step = index => eventually(() => page.evaluate('guide?.index === ' + index + ' && audio.context.currentTime >= cue.end + .35'),
          'Casio step ' + index + ' did not start', 12000);
        const sound = () => page.evaluate('[training.harmony, training.paired, audio.padState.notes.size > 0, Boolean(audio.tracker.pad)].join()');
        const play = async (...notes) => {
          for (const [i, midi] of notes.entries()) {
            if (i) await delay(420);
            await page.evaluate('smoke.play(' + midi + ')');
          }
        };
        await step(0);
        assert.equal(await sound(), 'false,true,false,false', 'the first part must sound without a pad');
        assert.deepEqual(await page.evaluate(`['flight-note', 'flight-how', 'flight-next'].map(id => get(id).textContent)`),
          ['F4 – C5', 'hold the first note', 'Next: B3 this note only, hold it']);
        await play(65, 72);
        await delay(300);
        assert.equal(await sound(), 'false,true,false,false', 'an answer without chords must not start the pad');
        await step(1);
        await play(59);
        await step(2);
        assert.equal(await page.evaluate(`get('flight-note').textContent + get('flight-how').textContent`), 'G4this note only');
        await play(67);
        await step(4);
        assert.equal(await sound(), 'true,false,true,true', 'the second part must sound with the pad');
        await play(62, 72);
        const recording = await readDownload(async () => {
          await step(5);
          await play(69);
        }, 12000);
        const { summary, steps } = recording.meta.guide;
        const answers = list => list.map(s => [s.answer, s.parts.map(p => p.answer).join(' ')].join(':'));
        assert.deepEqual(answers(steps), ['correct:correct correct', ':correct', 'repeat:repeat', ':', 'correct:correct correct', 'repeat:repeat']);
        assert.deepEqual([summary.heard, summary.total, summary.others, summary.rests, summary.parts.plainOthers, summary.parts.padOthers],
          [2, 2, { taken: 0, total: 3 }, { answered: 0, total: 1 }, { heard: 1, total: 1 }, { heard: 1, total: 1 }]);
        const pads = recording.meta.events.filter(event => event.type === 'pad');
        assert.ok(pads.length && pads[0].time > steps[3].until - .1, 'no pad before the second part');
        assert.match(await page.evaluate('flight.filename'), /-guided-casio-Test-Piano-soft-30cm\.wav$/);
        assert.match(await page.evaluate(`get('flight-result').textContent`), /Octaves without chords.*Missing or other note taken as right: 0 of 3/);
        replayFlight(recording);
        assert.deepEqual(answers(scoreGuide(recording)), answers(steps));
        console.log('PASS ' + capturePath + ' | guided Casio test: without and with chords, missing notes, result and replay');
      } catch (error) {
        console.error('FAIL ' + capturePath + ' | guided Casio test\n' + error.stack);
        process.exitCode = 1;
      }
    }

    try {
      capturePath = 'AudioWorklet';
      await boot({ diagnostic: true, pendingPermission: true });
      await eventually(() => page.evaluate('document.querySelector("#flight-status").textContent.includes("Audio start is waiting")'),
        'Flight recorder did not show a hint about the pending permission', 10000, 100);
      await click('#session');
      assert.equal((await snapshot()).phase, 'idle');
      assert.equal(await page.evaluate('document.querySelector("#flight-quiet").disabled'), false);
      console.log('PASS | flight recorder explains a pending microphone prompt and can restart');
    } catch (error) {
      console.error('FAIL | flight recorder with a pending microphone prompt\n' + error.stack);
      process.exitCode = 1;
    }

    try {
      capturePath = 'AudioWorklet';
      const { cues: [cue] } = await boot({ diagnostic: true, echoDelay: .06, missingReference: true });
      await untilTime(cue.end + .4);
      const recording = await readDownload(() => click('#flight-save'));
      assert.equal(recording.meta.reason, 'manual');
      assert.ok(recording.meta.frames.every(frame => frame.capture.refInputFrames === 0 && frame.refRms === 0));
      assert.ok(recording.mic.some(sample => Math.abs(sample) > .03));
      const triggers = replayFlight(recording);
      assert.equal(triggers.length, 0, 'A missing reference must not let echo advance training: ' +
        JSON.stringify(triggers.map(note => ({ ...note, ...recording.meta.frames[note.frame] }))));
      console.log('PASS AudioWorklet | no self-trigger with missing reference and manual export');
      await assertCaptureStopped();
    } catch (error) {
      console.error('FAIL AudioWorklet | flight recorder with missing reference\n' + error.stack);
      process.exitCode = 1;
    }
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
