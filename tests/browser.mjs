// Loads the unpacked extension in Chromium and drives the side panel.
// LinkedIn pages are replaced by a local stub, so nothing is sent to LinkedIn.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH ?? 'playwright');
const extension = fileURLToPath(new URL('../extension', import.meta.url));

const stub = (route) => route.fulfill({ contentType: 'text/html', body: '<title>stub</title>' });
// Job sources are stubbed too: two answer with fixtures, the rest fail.
const fixture = (name) => readFileSync(new URL(`fixtures/${name}`, import.meta.url), 'utf8');
const SOURCE_HOSTS = /jobsnepal\.com|remotive\.com|jobicy\.com|himalayas\.app|arbeitnow\.com|greenhouse\.io|lever\.co|ashbyhq\.com|workable\.com/;
const sourceStub = (route) => {
  const url = route.request().url();
  const name = url.includes('remotive') ? 'remotive.json' : null;
  const headers = { 'access-control-allow-origin': '*' };
  return route.fulfill(name ? { headers, body: fixture(name) } : { status: 500, headers, body: '' });
};
const expected = 'https://www.linkedin.com/jobs/search/?keywords=QA&location=Nepal&f_TPR=r86400&sortBy=DD';
const profile = mkdtempSync(join(tmpdir(), 'job-shortcut-'));
const launch = () => chromium.launchPersistentContext(profile, {
  headless: false,
  viewport: null,
  executablePath: process.env.CHROMIUM_PATH,
  args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, '--start-maximized',
    '--host-resolver-rules=MAP *linkedin.com 127.0.0.1'],
});
let context = await launch();
try {
  await context.route(/linkedin\.com/, stub);
  await context.route(SOURCE_HOSTS, sourceStub);
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const id = new URL(worker.url()).host;
  // The icon opens the right side panel, not a popup.
  const manifest = await worker.evaluate(() => chrome.runtime.getManifest());
  assert.equal(manifest.side_panel?.default_path, 'sidepanel.html');
  assert.equal(manifest.action.default_popup, undefined);
  assert.deepEqual(await worker.evaluate(() => chrome.sidePanel.getPanelBehavior()), { openPanelOnActionClick: true });
  let page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.clock.install();
  await page.goto(`chrome-extension://${id}/sidepanel.html`);
  const alarms = () => page.evaluate(() => chrome.alarms.getAll());
  const settle = () => page.waitForTimeout(500);
  const size = await page.evaluate(() => [window.outerWidth, screen.availWidth]);
  assert.ok(size[0] >= size[1], `window is not full width: ${size}`);

  // Nepal is the first tab: buttons to the Nepal sites, and no job list.
  await context.route(/merojob\.com|jobsnepal\.com/, stub);
  const nepal = page.locator('#nepal-links a');
  assert.equal(await nepal.count(), 7);
  for (const hidden of ['#filter', '#refresh', '#jobs', '#open-nepal']) {
    assert.ok(!(await page.locator(hidden).isVisible()), `${hidden} is hidden on the Nepal tab`);
  }

  // Every job and site link goes to one tab, which is reused.
  const row = page.locator('#jobs .job');
  const jobUrl = 'https://remotive.com/remote-jobs/software-development/senior-react-full-stack-developer-2091138';
  await context.route(jobUrl, stub);
  const before = context.pages().length;
  const clicks = [
    ['#tab-international', row.first().locator('text=Senior React'), jobUrl],
    ['#tab-nepal', nepal.filter({ hasText: 'Merojob' }), 'https://merojob.com/category/it-telecommunication'],
    ['#tab-international', row.first().locator('text=Apply now'), jobUrl],
  ];
  for (const [tab, link, url] of clicks) {
    await page.bringToFront();
    await page.click(tab);
    await link.click();
    await page.waitForTimeout(1000);
    const others = context.pages().slice(before);
    assert.deepEqual(others.map((p) => p.url()), [url], 'one tab, showing the clicked link');
  }
  await page.bringToFront();
  await row.first().locator('text=Apply now').click({ button: 'middle' });
  await page.waitForTimeout(1000);
  assert.equal(context.pages().length, before + 1, 'middle click adds no tab');

  await page.click('#tab-international');
  await page.locator('#status', { hasText: 'Jobicy' }).waitFor();
  assert.match(await page.locator('#jobs').innerText(), /Senior React Full-stack Developer/);
  await page.fill('#filter', 'zzz');
  await page.press('#filter', 'Enter');
  assert.match(await page.locator('#jobs').innerText(), /No matching jobs/);
  await page.fill('#filter', '');
  await page.press('#filter', 'Enter');
  await page.check('#open-nepal');
  assert.equal(await row.count(), 1, 'APAC job is open to Nepal');
  // The newest copy of a job is not open to Nepal, an older one is: it must still be listed.
  await page.evaluate(() => {
    document.getElementById('open-nepal').checked = false;
  });
  await page.evaluate(async () => {
    const { jobs } = await chrome.storage.local.get('jobs');
    const copy = { title: 'Twin Developer', company: 'Twin', url: 'https://x.test/t', source: 'Remotive' };
    jobs.remotive.jobs.push({ ...copy, location: 'United States', posted: 2000 }, { ...copy, location: 'APAC', posted: 1000 });
    await chrome.storage.local.set({ jobs });
  });
  await page.reload();
  await page.click('#tab-international');
  await page.check('#open-nepal');
  await page.fill('#filter', 'Twin');
  await page.press('#filter', 'Enter');
  assert.equal(await row.count(), 1, 'older APAC copy survives the Nepal switch');
  await page.fill('#filter', '');
  await page.press('#filter', 'Enter');
  // A limited source that was cut off (popup closed) is named, not silently empty.
  await page.evaluate(async () => {
    const { jobs } = await chrome.storage.local.get('jobs');
    jobs.remotive = { tried: Date.now(), jobs: [], error: null, pending: true };
    await chrome.storage.local.set({ jobs });
  });
  await page.reload();
  await page.click('#tab-international');
  await page.locator('#status', { hasText: 'Remotive' }).waitFor({ timeout: 5000 });
  await page.click('#tab-nepal');

  // The panel stays open for hours, so it must refetch by itself.
  let asked = 0;
  page.on('request', (r) => { if (r.url().includes('himalayas')) asked += 1; });
  await page.clock.fastForward('03:05:00');
  await page.waitForTimeout(1500);
  assert.ok(asked > 0, 'open panel refetches after an hour');
  // Panel-width picture, without resizing the window.
  await page.evaluate(() => { document.body.style.maxWidth = '360px'; });
  await page.click('#tab-international');
  await page.screenshot({ path: process.env.SHOT ?? 'panel.png', clip: { x: 0, y: 0, width: 360, height: 640 } });
  await page.click('#tab-nepal');
  await page.screenshot({ path: (process.env.SHOT ?? 'panel.png').replace('.png', '-nepal.png'), clip: { x: 0, y: 0, width: 360, height: 420 } });

  await page.click('summary');
  await page.click('text=Save');
  assert.equal(await page.locator('li').count(), 0, 'blank role is not saved');

  await page.fill('#role', 'QA');
  await page.selectOption('#remind', '3');
  await page.click('text=Save');
  await page.click('text=Save');
  await settle();
  assert.equal(await page.locator('li').count(), 1, 'no duplicate');
  assert.deepEqual((await alarms()).map((a) => a.periodInMinutes), [180]);

  const linkedinTabs = () => context.pages().filter((p) => p.url().includes('linkedin.com'));
  const open = async () => {
    await page.bringToFront();
    await page.click('li >> text=Open');
    await page.waitForTimeout(1500);
  };

  // No LinkedIn tab yet: a new one is opened. Opening again reuses it.
  await open();
  assert.deepEqual(linkedinTabs().map((p) => p.url()), [expected]);
  await open();
  assert.equal(linkedinTabs().length, 1, 'jobs tab is reused');

  // Another LinkedIn page that the user opened is reused too.
  const [tab] = linkedinTabs();
  await tab.goto('https://www.linkedin.com/feed/');
  await open();
  assert.deepEqual(linkedinTabs().map((p) => p.url()), [expected]);


  // Fire the saved reminder now, then click its notification.
  const [{ name }] = await alarms();
  await page.evaluate((n) => chrome.alarms.create(n, { when: Date.now() + 500, periodInMinutes: 180 }), name);
  await page.waitForFunction(
    async (n) => n in (await chrome.notifications.getAll()), name, { timeout: 60_000 },
  );
  await tab.goto('https://www.linkedin.com/feed/');
  await worker.evaluate((n) => chrome.notifications.onClicked.dispatch(n), name);
  await page.waitForTimeout(1500);
  assert.deepEqual(linkedinTabs().map((p) => p.url()), [expected], 'reminder reuses the tab');

  // Restart the browser: the saved search and its reminder must still be there.
  await context.close();
  context = await launch();
  await context.route(/linkedin\.com/, stub);
  await context.route(SOURCE_HOSTS, sourceStub);
  page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`chrome-extension://${id}/sidepanel.html`);
  await page.click('summary');
  await page.locator('li').waitFor();
  await page.waitForTimeout(500);
  assert.deepEqual((await alarms()).map((a) => a.periodInMinutes), [180]);
  await page.click('[aria-label^="Delete"]');
  await settle();
  assert.equal(await page.locator('li').count(), 0);
  assert.deepEqual(await alarms(), []);
  assert.deepEqual(errors, []);
  console.log('PASS');
} finally {
  await context.close();
}
