import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeJob, isItTitle, openToNepal, tidy, filterJobs, paginate, unexpired, isNew, ago } from '../extension/lib/jobs.js';

const base = { title: 'QA Engineer', company: 'Acme', location: 'Nepal', url: 'https://x.test/1', source: 'S', posted: null };

test('decodes entities', () => assert.equal(makeJob({ ...base, title: 'R&amp;D Developer ' }).title, 'R&D Developer'));
test('drops unsafe links and missing titles', () => {
  assert.equal(makeJob({ ...base, url: 'javascript:alert(1)' }), null);
  assert.equal(makeJob({ ...base, title: '  ' }), null);
});
test('reads each date form', () => {
  const ms = Date.parse('2026-12-27T00:00:00Z');
  for (const posted of ['2026-12-27T00:00:00Z', ms / 1000, String(ms / 1000), ms]) {
    assert.equal(makeJob({ ...base, posted }).posted, ms, String(posted));
  }
  assert.equal(makeJob({ ...base, posted: 'soon' }).posted, null);
});
test('keeps only IT titles', () => {
  for (const t of ['QA Engineer', 'Frontend Developer', 'DevOps Lead', 'IT Officer', 'Data Analyst']) assert.ok(isItTitle(t), t);
  for (const t of ['Account Executive', 'Head of Finance', 'Civil Engineer', 'Sales Engineer']) assert.ok(!isItTitle(t), t);
});
test('open to Nepal', () => {
  for (const location of ['Nepal', 'APAC', 'Worldwide', 'Anywhere', 'Asia']) assert.ok(openToNepal({ location }), location);
  for (const location of ['Remote', 'Europe', 'United States', 'Caucasia']) assert.ok(!openToNepal({ location }), location);
});
test('dedupes and sorts newest first, undated last', () => {
  const list = tidy([base, { ...base, title: 'Dev', posted: 2 }, { ...base, title: 'qa engineer' }, { ...base, title: 'Ops', posted: 5 }]);
  assert.deepEqual(list.map((j) => j.title), ['Ops', 'Dev', 'QA Engineer']);
});
test('text filter matches title or company', () => {
  assert.equal(filterJobs([base], 'acme').length, 1);
  assert.equal(filterJobs([base], ' qa ').length, 1);
  assert.equal(filterJobs([base], 'zzz').length, 0);
});

test('out-of-range dates are treated as no date', () => {
  for (const posted of [1e17, '99999999999999999']) assert.equal(makeJob({ ...base, posted }).posted, null, String(posted));
});
test('of two copies the newest is kept', () => {
  const [kept] = tidy([{ ...base, posted: 1, location: 'old' }, { ...base, posted: 9, location: 'new' }]);
  assert.equal(kept.location, 'new');
});

test('decodes punctuation and accent entities, leaves unknown ones', () => {
  const title = (t) => makeJob({ ...base, title: t }).title;
  assert.equal(title('Developer&rsquo;s Lead &hellip; Caf&eacute;'), 'Developer’s Lead … Café');
  assert.equal(title('QA &constructor; &bogus;'), 'QA &constructor; &bogus;');
});
test('drops a link with no site', () => assert.equal(makeJob({ ...base, url: 'https://' }), null));
test('IT titles that were missed or wrongly kept', () => {
  for (const t of ['UX Designer', 'UI/UX Designer', 'IT Specialist', 'Network Administrator', 'Systems Administrator', 'Security Engineer']) assert.ok(isItTitle(t), t);
  for (const t of ['Security Guard', 'Security Officer', 'Structural Engineer', 'Interior Designer']) assert.ok(!isItTitle(t), t);
});

test('splits jobs into pages of 10 and keeps the page in range', () => {
  const jobs = Array.from({ length: 23 }, (_, i) => i);
  assert.deepEqual(paginate(jobs, 1), { items: jobs.slice(0, 10), page: 1, pages: 3 });
  assert.deepEqual(paginate(jobs, 3), { items: [20, 21, 22], page: 3, pages: 3 });
  assert.equal(paginate(jobs, 9).page, 3);
  assert.equal(paginate(jobs, 0).page, 1);
  assert.deepEqual(paginate([], 1), { items: [], page: 1, pages: 1 });
});

test('search matches part of a title, company or location, ignoring case', () => {
  const jobs = [{ title: 'Senior QA Engineer', company: 'Acme Labs', location: 'Kathmandu' }];
  for (const text of ['qa', 'ENGIN', 'nior q', 'cme', 'mandu']) assert.equal(filterJobs(jobs, text).length, 1, text);
  assert.equal(filterJobs(jobs, 'python').length, 0);
});

test('reads an expiry date and drops expired jobs', () => {
  const now = Date.parse('2026-12-27T00:00:00Z');
  const old = makeJob({ ...base, expires: '2026-12-26T00:00:00Z' });
  const open = makeJob({ ...base, expires: now / 1000 + 60 });
  const none = makeJob(base);
  assert.equal(old.expires, now - 86400_000);
  assert.ok(!('expires' in none));
  assert.deepEqual(unexpired([old, open, none], now), [open, none]);
});
test('a job is new only if an earlier visit did not have it', () => {
  assert.equal(isNew(base, new Set()), false, 'first visit: nothing is new');
  assert.equal(isNew(base, new Set(['https://x.test/other'])), true);
  assert.equal(isNew(base, new Set([base.url])), false);
});
test('says how long ago', () => {
  const now = 10 * 86400_000;
  assert.equal(ago(now - 20_000, now), 'just now');
  assert.equal(ago(now - 60_000, now), '1 minute ago');
  assert.equal(ago(now - 45 * 60_000, now), '45 minutes ago');
  assert.equal(ago(now - 2 * 3600_000, now), '2 hours ago');
  assert.equal(ago(now - 3 * 86400_000, now), '3 days ago');
});

test('test job titles count as IT', () => {
  for (const t of ['Senior SDET', 'SDET II', 'Test Analyst', 'Test Automation Analyst', 'Test Lead']) assert.ok(isItTitle(t), t);
});
test('anywhere inside one country is not open to Nepal', () => {
  for (const location of ['Anywhere in the United States', 'Remote, anywhere in the US', 'Anywhere within Canada']) {
    assert.ok(!openToNepal({ location }), location);
  }
  for (const location of ['Anywhere in the World', 'Anywhere in Asia', 'Anywhere']) assert.ok(openToNepal({ location }), location);
});
test('a search of one or two letters matches whole words only', () => {
  assert.equal(filterJobs([{ title: 'Developer', company: 'Acme', location: 'Qatar' }], 'qa').length, 0);
  for (const title of ['QA Engineer', 'Engineer (QA)', 'Manual/QA Tester']) {
    assert.equal(filterJobs([{ title, company: 'Acme', location: 'Nepal' }], 'qa').length, 1, title);
  }
});

test('QA, senior and closing-date helpers', async () => {
  const { isQaTitle, isSeniorTitle, closesIn } = await import('../extension/lib/jobs.js');
  for (const t of ['QA Engineer', 'SDET II', 'Software Engineer in Test']) assert.ok(isQaTitle(t), t);
  assert.ok(!isQaTitle('Backend Developer'));
  for (const t of ['Senior QA Engineer', 'Sr. SDET', 'Test Lead']) assert.ok(isSeniorTitle(t), t);
  assert.ok(!isSeniorTitle('QA Engineer'));
  assert.equal(closesIn(3 * 86_400_000, 0), 'Closes in 3 days');
  assert.equal(closesIn(90 * 86_400_000, 0), '');
});
