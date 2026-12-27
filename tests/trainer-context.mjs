import assert from 'node:assert/strict';
import { Script, createContext } from 'node:vm';

const expectedIds = [
  'training-model', 'pitch-analysis', 'browser-audio',
  'flight-recorder', 'testsuite-engine', 'application',
];

export function createTrainerContext(html, { compileApplication = false } = {}) {
  const blocks = [...html.matchAll(/<script id="([^"]+)">([\s\S]*?)<\/script>/g)];
  assert.deepEqual(blocks.map(match => match[1]), expectedIds);
  const context = createContext();
  for (const [, id, source] of blocks) {
    if (id === 'application' && !compileApplication) continue;
    const script = new Script(source, { filename: id });
    if (id !== 'application') script.runInContext(context);
  }
  return context;
}
