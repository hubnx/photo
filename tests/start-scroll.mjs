/* global fetch, AbortSignal */
// With ChromeDriver running locally, run against dev and the production build, e.g.
// pnpm exec node tests/start-scroll.mjs http://localhost:4181/
import assert from 'node:assert/strict';
import { argv } from 'node:process';
import { test } from 'node:test';

async function driver(path, data) {
  const response = await fetch('http://localhost:9515/session' + path, {
    method: data ? 'POST' : 'DELETE', body: JSON.stringify(data),
    headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20_000),
  });
  const { value } = await response.json();
  assert.ok(response.ok, value?.message);
  return value;
}

for (const input of ['wheel', 'touch']) test(`reaches the words by ${input}`, async () => {
  const touch = input === 'touch';
  const options = touch ? { mobileEmulation: { deviceMetrics: { width: 390, height: 844, pixelRatio: 2, touch: true } } }
    : { args: ['--window-size=1440,900'] };
  const { sessionId } = await driver('', { capabilities: { alwaysMatch: { 'goog:chromeOptions': options, timeouts: { script: 10_000 } } } });
  const session = '/' + sessionId;
  try {
    await driver(session + '/url', { url: argv[2] });
    const run = (script, ...args) => driver(session + '/execute/sync', { script, args });
    assert.ok(await run(`return document.readyState === 'complete' && document.querySelectorAll('main').length === 1
      && document.querySelector('.shell-start').checkVisibility()
      && document.querySelector('.start-words h1').getBoundingClientRect().top >= innerHeight`));
    const action = touch ? { type: 'pointer', parameters: { pointerType: 'touch' }, actions: [
      { type: 'pointerMove', x: 195, y: 680 }, { type: 'pointerDown', button: 0 },
      { type: 'pointerMove', x: 195, y: 120, duration: 600 }, { type: 'pointerUp', button: 0 },
    ] } : { type: 'wheel', actions: [{ type: 'scroll', x: 720, y: 450, deltaX: 0, deltaY: 560 }] };
    await driver(session + '/actions', { actions: [{ id: input, ...action }] });
    const visibleText = selector => driver(session + '/execute/async', { args: [selector], script: `
      const [selector, done] = arguments;
      const observer = new IntersectionObserver(([entry]) => {
        if (entry.intersectionRatio >= 0.9 && entry.target.checkVisibility()) { observer.disconnect(); done(entry.target.innerText); }
      }, { threshold: 0.9 });
      observer.observe(document.querySelector(selector));
    ` });
    assert.ok(await visibleText('.start-words h1'));
    await run(`
      const dataTransfer = new DataTransfer();
      const size = new Uint8Array(arguments[0]);
      dataTransfer.items.add(new File(['GIF89a', size], 'drop.gif', { type: 'image/gif' }));
      document.querySelector('.start-words h1').dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true }));
    `, touch ? [] : [0x10, 0x27, 0x70, 0x17]);
    assert.match(await visibleText('.shell-start-error'), touch ? /damaged/ : /Open anyway/);
  } finally {
    await driver(session);
  }
});
