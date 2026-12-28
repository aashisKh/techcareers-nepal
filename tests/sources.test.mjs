import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SOURCES, NEPAL_LINKS } from '../extension/lib/sources.js';

const read = (name) => readFileSync(new URL(`fixtures/${name}`, import.meta.url), 'utf8');
const source = (id) => SOURCES.find((s) => s.id === id);
const load = (id, body) => source(id).load(async () => body);

const cases = [
  ['remotive', 'remotive.json', ['Senior React Full-stack Developer', 'Lemon.io', 'USA, Canada, South Africa, Morocco, Europe, APAC, Latin America (LATAM), Western Asia (Middle East)', 'https://remotive.com/remote-jobs/software-development/senior-react-full-stack-developer-2091138', '2026-12-18T17:17:18']],
  ['jobicy', 'jobicy.json', ['Security Engineer, Offensive Security', 'Dropbox', 'Mexico', 'https://jobicy.com/jobs/172109-security-engineer-offensive-security-3', '2026-12-27T07:32:07+00:00']],
  ['greenhouse:gitlab', 'greenhouse.json', ['Associate Backend Engineer', 'GitLab', 'Remote, United Kingdom', 'https://job-boards.greenhouse.io/gitlab/jobs/8955474002', '2026-12-08T19:03:42-05:00']],
  ['lever:palantir', 'lever.json', ['Backend Software Engineer - Application Development', 'Palantir', 'London, United Kingdom', 'https://jobs.lever.co/palantir/10dfc8bc-99ad-4ca2-ab76-853cb90a92c2', 1710188707256]],
  ['ashby:linear', 'ashby.json', ['Senior / Staff Fullstack Engineer', 'Linear', 'Europe', 'https://jobs.ashbyhq.com/linear/d3bc1ced-3ce4-4086-a050-555055dbb1ff', '2021-04-27T20:13:45.158+00:00']],
];

for (const [id, file, [title, company, location, url, date]] of cases) {
  test(`${id}: reads the IT job only`, async () => {
    const posted = typeof date === 'string' ? Date.parse(date) : date;
    const jobs = (await load(id, read(file))).map(({ expires, ...job }) => job);
    assert.deepEqual(jobs, [{ title, company, location, url, posted, source: source(id).name }]);
  });
}

test('himalayas: follows the cursor, keeps IT jobs, empty restrictions mean worldwide', async () => {
  const [sales] = JSON.parse(read('himalayas.json')).jobs;
  const dev = { ...sales, title: 'QA Engineer', locationRestrictions: [] };
  const urls = [];
  const jobs = await source('himalayas').load(async (url) => {
    urls.push(url);
    return JSON.stringify(urls.length === 1 ? { jobs: [sales], nextCursor: 'a b' } : { jobs: [dev], nextCursor: null });
  });
  assert.equal(urls.length, 2);
  assert.equal(new URL(urls[1]).searchParams.get('cursor'), 'a b');
  assert.deepEqual(jobs.map((j) => [j.title, j.location, j.url]), [['QA Engineer', 'Worldwide', sales.applicationLink]]);
});

test('himalayas stops after 5 requests', async () => {
  let calls = 0;
  await source('himalayas').load(async () => { calls += 1; return JSON.stringify({ jobs: [], nextCursor: 'x' }); });
  assert.equal(calls, 5);
});

test('a changed response shape is a failure, not an empty list', async () => {
  for (const s of SOURCES) {
    await assert.rejects(s.load(async () => '{}'), s.id);
  }
});

test('intervals, dropped sources and Nepal links', () => {
  assert.equal(source('remotive').minAgeMs, 6 * 3600_000);
  assert.equal(source('jobicy').minAgeMs, 3 * 3600_000);
  assert.ok(source('jobicy').strict);
  for (const dropped of ['jobsnepal', 'arbeitnow']) assert.equal(source(dropped), undefined, dropped);
  assert.equal(SOURCES.length, 17);
  assert.deepEqual(NEPAL_LINKS.map(([name]) => name), ['Merojob', 'JobsNepal', 'Kumari Job', 'Ramrojob', 'Verisk Nepal careers', 'F1Soft QA careers', 'Info Developers']);
});

test('entries whose fields changed are a failure; no entries is not', async () => {
  for (const s of SOURCES.filter((x) => x.id !== 'himalayas')) {
    const bad = [{ renamed: 1, isListed: true }];
    const body = (entries) => JSON.stringify(s.id.startsWith('lever') ? entries : { jobs: entries, data: entries });
    await assert.rejects(s.load(async () => body(bad)), s.id);
    assert.deepEqual(await s.load(async () => body([])), [], s.id);
  }
  await assert.rejects(load('himalayas', JSON.stringify({ jobs: [{ renamed: 1 }] })));
  await assert.rejects(load('ashby:linear', JSON.stringify({ jobs: [{ title: 'QA', jobUrl: 'https://x.test' }] })), 'isListed renamed');
});

test('himalayas keeps the pages it got when a later one fails', async () => {
  const [sales] = JSON.parse(read('himalayas.json')).jobs;
  let calls = 0;
  const jobs = await source('himalayas').load(async () => {
    calls += 1;
    if (calls > 1) throw new Error('HTTP 500');
    return JSON.stringify({ jobs: [{ ...sales, title: 'QA Engineer' }], nextCursor: 'x' });
  });
  assert.equal(jobs.length, 1);
  await assert.rejects(source('himalayas').load(async () => { throw new Error('HTTP 500'); }));
});

test('himalayas passes on a slow-down answer from a later page', async () => {
  let calls = 0;
  await assert.rejects(source('himalayas').load(async () => {
    calls += 1;
    if (calls > 1) throw Object.assign(new Error('HTTP 429'), { retryAfterMs: 1 });
    return JSON.stringify({ jobs: [], nextCursor: 'x' });
  }), /429/);
});

test('expiry dates are read from the sources that give one', async () => {
  const [job] = await load('jobicy', read('jobicy.json'));
  assert.equal(job.expires, Date.parse('2027-01-26T23:59:59+00:00'));
  const [sales] = JSON.parse(read('himalayas.json')).jobs;
  const body = JSON.stringify({ jobs: [{ ...sales, title: 'QA Engineer' }] });
  const [himalayan] = await load('himalayas', body);
  assert.equal(himalayan.expires, sales.expiryDate * 1000);
});

test('covergo and lever keep the locations needed for Open to Nepal', async () => {
  const [covergo] = await load('workable:covergo', JSON.stringify({ jobs: [
    { title: 'QA Engineer', url: 'https://x.test/c', city: 'Lalitpur', country: 'Nepal', telecommuting: true },
  ] }));
  assert.equal(covergo.location, 'Lalitpur, Nepal, Remote');
  const [binance] = await load('lever:binance', JSON.stringify([
    { text: 'Web/App Test Engineer', hostedUrl: 'https://x.test/b', categories: { location: 'Hong Kong', allLocations: ['Hong Kong', 'Asia'] } },
  ]));
  assert.equal(binance.location, 'Hong Kong, Asia');
});

test('himalayas search asks for jobs open to Nepal and shortens long country lists', async () => {
  let asked;
  const [job] = await source('himalayas:qa').load(async (url) => {
    asked = new URL(url);
    return JSON.stringify({ jobs: [{ title: 'QA Engineer', applicationLink: 'https://x.test/h', locationRestrictions: ['India', 'Nepal', 'Japan', 'Peru'] }] });
  });
  assert.equal(asked.searchParams.get('country'), 'NP');
  assert.equal(job.location, 'Nepal + 3 more');
});
