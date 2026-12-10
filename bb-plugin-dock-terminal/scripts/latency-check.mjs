import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const browser = await chromium.launch({ executablePath: process.env.BB_CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await page.goto(process.env.BB_SERVER_URL);
  await page.locator('a[href*="' + process.env.BB_THREAD_ID + '"]').first().click();
  await page.getByRole('button', { name: 'Terminal', exact: true }).first().click();
  const dock = page.getByRole('region', { name: 'Dock terminal', exact: true });
  await dock.waitFor();
  const before = await dock.locator('button[data-session]').evaluateAll(nodes => nodes.map(node => node.dataset.session));
  await page.evaluate(() => {
    window.dockSamples = [];
    const until = performance.now() + 1000;
    const sample = () => {
      const root = document.querySelector('[aria-label="Dock terminal"]');
      const screen = root?.querySelector('.dt-screen');
      const viewport = root?.querySelector('.xterm-viewport, .xterm-scrollable-element');
      const selected = root?.querySelector('button[data-session][aria-pressed="true"]');
      if (screen && selected) window.dockSamples.push({ id: selected.dataset.session, height: screen.clientHeight, top: viewport?.scrollTop ?? 0 });
      if (performance.now() < until) requestAnimationFrame(sample);
    };
    sample();
  });
  await dock.getByLabel('Shell for new terminal').selectOption('bash');
  await dock.getByLabel('New terminal', { exact: true }).click();
  await page.waitForFunction(ids => {
    const node = document.querySelector('[aria-label="Dock terminal"] button[data-session][aria-pressed="true"]');
    return node && !ids.includes(node.dataset.session);
  }, before);
  const id = await dock.locator('button[data-session][aria-pressed="true"]').getAttribute('data-session');
  const endpoint = new URL('/api/v1/terminals/' + id, process.env.BB_SERVER_URL).href;
  await page.waitForTimeout(1000);
  const geometry = await page.evaluate(id => {
    const samples = window.dockSamples.filter(sample => sample.id === id);
    let previous = 0;
    let reversals = 0;
    for (let index = 1; index < samples.length; index++) {
      const direction = Math.sign(samples[index].top - samples[index - 1].top);
      if (direction && previous && direction !== previous) reversals++;
      if (direction) previous = direction;
    }
    return { frames: samples.length, heights: [...new Set(samples.map(sample => sample.height))], scrollReversals: reversals };
  }, id);
  console.log('STARTUP_GEOMETRY', JSON.stringify(geometry));
  assert.ok(geometry.frames > 0);
  assert.equal(geometry.heights.length, 1, 'Startup terminal height stays fixed');
  assert.equal(geometry.scrollReversals, 0, 'No up/down startup scrolling');
  const timings = [];
  for (let index = 0; index < 10; index++) {
    const suffix = 'BENCH' + index;
    const marker = 'BB_PERF_' + suffix;
    const received = page.waitForResponse(async response => {
      if (!response.url().includes('/terminals/' + id + '/output')) return false;
      try {
        const result = await response.json();
        return Buffer.concat(result.chunks.map(chunk => Buffer.from(chunk.dataBase64, 'base64'))).toString('utf8').includes(marker);
      } catch { return false; }
    }, { timeout: 5000 });
    const start = performance.now();
    const input = await page.request.post(endpoint + '/input', { data: { dataBase64: Buffer.from("printf 'BB_PERF_%s\\n' " + suffix + '\r').toString('base64') } });
    assert.ok(input.ok());
    await received;
    timings.push(Math.round(performance.now() - start));
    await page.waitForTimeout(300);
  }
  timings.sort((a,b)=>a-b);
  console.log(JSON.stringify({ samples: timings, medianMs: timings[5], p90Ms: timings[9] }));
  await dock.getByLabel('Terminate session and its running commands').click();
  await dock.getByLabel('Hide terminal, keep commands running').click();
} finally { await browser.close(); }
