import { test } from 'node:test';
import assert from 'node:assert/strict';
import { refresh, makeGet } from '../extension/lib/feed.js';

const MIN = 60_000, HOUR = 60 * MIN, now = 1_000 * HOUR;
const fake = (id, minAgeMs = HOUR, load = async () => [{ title: id }]) => ({ id, minAgeMs, load });
const run = (source, cache, extra = {}) => refresh({ sources: [source], cache, now, force: false, save: async () => {}, get: null, ...extra });

test('a fresh cache is not fetched again', async () => {
  const old = { a: { tried: now - 59 * MIN, jobs: [], error: null } };
  assert.deepEqual((await run(fake('a'), old)).a.jobs, []);
  const stale = { a: { tried: now - 61 * MIN, jobs: [], error: null } };
  assert.equal((await run(fake('a'), stale)).a.jobs.length, 1);
});

test('refresh button refetches, but not a 6-hour source inside its interval', async () => {
  const cache = { a: { tried: now - 2 * HOUR, jobs: [], error: null }, b: { tried: now - 10 * MIN, jobs: [], error: null } };
  const result = await refresh({ sources: [fake('a', 6 * HOUR), fake('b')], cache, now, force: true, get: null, save: async () => {} });
  assert.equal(result.a.jobs.length, 0);
  assert.equal(result.b.jobs.length, 1);
});

test('a failure keeps the old jobs and records the error', async () => {
  const cache = { a: { tried: 0, jobs: [{ title: 'old' }], error: null } };
  const failing = fake('a', HOUR, async () => { throw new Error('HTTP 500'); });
  assert.deepEqual((await run(failing, cache)).a, { tried: now, jobs: [{ title: 'old' }], error: 'HTTP 500' });
});

test('finished sources are saved before a slow one ends', async () => {
  const saved = [];
  let release;
  const slow = fake('slow', HOUR, () => new Promise((resolve) => { release = resolve; }));
  const done = refresh({ sources: [slow, fake('fast')], cache: {}, now, force: false, get: null, save: async (c) => saved.push(c) });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(saved.at(-1).fast.jobs, [{ title: 'fast' }]);
  assert.equal(saved.at(-1).slow, undefined);
  release([]);
  await done;
  assert.deepEqual(Object.keys(saved.at(-1)).sort(), ['fast', 'slow']);
});

test('get rejects on an error status and on a timeout', async () => {
  await assert.rejects(makeGet(async () => new Response('', { status: 500 }))('https://a.test/'), /500/);
  const hang = (url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  const keepAlive = setTimeout(() => {}, 1000);
  await assert.rejects(makeGet(hang, 10)('https://a.test/'));
  clearTimeout(keepAlive);
  assert.equal(await makeGet(async () => new Response('ok'))('https://a.test/'), 'ok');
});

test('a limited source is recorded as pending before it answers', async () => {
  for (const source of [{ ...fake('a'), strict: true }, fake('a', 6 * HOUR)]) {
    const saved = [];
    refresh({ sources: [{ ...source, load: () => new Promise(() => {}) }], cache: {}, now, force: false, get: null, save: async (c) => saved.push(c) });
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(saved[0]?.a, { tried: now, jobs: [], error: null, pending: true });
  }
});

test('an unlimited source cut off mid-load is fetched again next time', async () => {
  const saved = [];
  refresh({ sources: [fake('a', HOUR, () => new Promise(() => {}))], cache: {}, now, force: false, get: null, save: async (c) => saved.push(c) });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(saved, []);
});

test('refresh does not skip the wait of a strict source', async () => {
  const cache = { a: { tried: now - 10 * MIN, jobs: [], error: null } };
  const result = await run({ ...fake('a'), strict: true }, cache, { force: true });
  assert.equal(result.a.jobs.length, 0);
});

test('a request that never got an answer does not count against the limit', async () => {
  const offline = fake('a', 6 * HOUR, async () => { throw new TypeError('Failed to fetch'); });
  const cache = { a: { tried: 5, jobs: [], error: null } };
  assert.deepEqual((await run(offline, cache)).a, { tried: 5, jobs: [], error: 'Failed to fetch' });
});

test('requests to one site go one at a time with a gap; other sites do not wait', async () => {
  const log = [];
  const get = makeGet(async (url) => { log.push([url, Date.now()]); return new Response('ok'); }, 1000, 60);
  const start = Date.now();
  await Promise.all([get('https://a.test/1'), get('https://a.test/2'), get('https://b.test/1')]);
  const at = Object.fromEntries(log.map(([url, time]) => [url, time - start]));
  assert.ok(at['https://a.test/2'] - at['https://a.test/1'] >= 55);
  assert.ok(at['https://b.test/1'] < 40);
});

test('a site that says slow down is not asked again, and is left alone for hours', async () => {
  for (const status of [429, 403]) {
    let calls = 0;
    const get = makeGet(async () => { calls += 1; return new Response('', { status }); }, 1000, 0);
    const source = (id) => ({ id, minAgeMs: 3 * HOUR, load: () => get(`https://a.test/${id}`) });
    const first = await refresh({ sources: [source('x'), source('y')], cache: {}, now, force: false, get, save: async () => {} });
    assert.equal(calls, 1, 'second request to the blocked site is not sent');
    for (const id of ['x', 'y']) assert.equal(first[id].retryAt, now + 6 * HOUR);
    const later = await refresh({ sources: [source('x')], cache: first, now: now + 5 * HOUR, force: true, get, save: async () => {} });
    assert.equal(later.x.retryAt, now + 6 * HOUR);
    assert.equal(calls, 1);
  }
});

test('a longer Retry-After is obeyed', async () => {
  const get = makeGet(async () => new Response('', { status: 429, headers: { 'retry-after': '86400' } }), 1000, 0);
  const result = await run(fake('a', HOUR, () => get('https://a.test/')), {});
  assert.equal(result.a.retryAt, now + 24 * HOUR);
});

test('Refresh waits at least 10 minutes', async () => {
  const cache = { a: { tried: now - 9 * MIN, jobs: [], error: null } };
  assert.equal((await run(fake('a', 3 * HOUR), cache, { force: true })).a.jobs.length, 0);
});

test('the time of the last success is kept through a failure', async () => {
  const good = await run(fake('a'), {});
  assert.equal(good.a.at, now);
  const bad = fake('a', HOUR, async () => { throw new Error('HTTP 500'); });
  const after = await refresh({ sources: [bad], cache: good, now: now + 2 * HOUR, force: false, get: null, save: async () => {} });
  assert.equal(after.a.at, now);
});
