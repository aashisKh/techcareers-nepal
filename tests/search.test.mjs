import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSearchUrl, makeSearch, upsertSearch, describeSearch, planAlarms, pickTab,
} from '../extension/lib/search.js';

const qa = { role: 'QA', country: 'Nepal', seconds: 86400, remindHours: 3 };

test('builds a newest-first LinkedIn search link', () => {
  assert.equal(
    buildSearchUrl(qa),
    'https://www.linkedin.com/jobs/search/?keywords=QA&location=Nepal&f_TPR=r86400&sortBy=DD',
  );
});

test('special characters in a role survive', () => {
  for (const role of ['C++', 'R&D', 'C# developer', '.NET']) {
    const url = new URL(buildSearchUrl({ ...qa, role }));
    assert.equal(url.searchParams.get('keywords'), role);
    assert.equal(url.searchParams.get('sortBy'), 'DD');
  }
});

test('a blank role is rejected', () => {
  assert.equal(makeSearch({ ...qa, role: '   ' }), null);
});

test('saving the same search again updates it', () => {
  const first = upsertSearch([], makeSearch(qa));
  const second = upsertSearch(first, makeSearch({ ...qa, role: ' qa ', remindHours: 6 }));
  assert.equal(second.length, 1);
  assert.equal(second[0].remindHours, 6);
});

test('describes a search', () => {
  assert.equal(describeSearch(makeSearch(qa)), 'QA · Nepal · past 24 hours');
});

test('creates a missing reminder', () => {
  const search = makeSearch(qa);
  assert.deepEqual(planAlarms([search], []), {
    create: [{ name: `remind:${search.id}`, periodInMinutes: 180 }],
    clear: [],
  });
});

test('leaves a running reminder alone', () => {
  const search = makeSearch(qa);
  const alarms = [{ name: `remind:${search.id}`, periodInMinutes: 180 }];
  assert.deepEqual(planAlarms([search], alarms), { create: [], clear: [] });
});

test('recreates a reminder whose interval changed', () => {
  const search = makeSearch({ ...qa, remindHours: 1 });
  const alarms = [{ name: `remind:${search.id}`, periodInMinutes: 180 }];
  assert.equal(planAlarms([search], alarms).create[0].periodInMinutes, 60);
});

test('clears reminders for deleted or switched-off searches', () => {
  const off = makeSearch({ ...qa, remindHours: 0 });
  const alarms = [{ name: `remind:${off.id}`, periodInMinutes: 180 }, { name: 'remind:gone', periodInMinutes: 60 }];
  assert.deepEqual(planAlarms([off], alarms).clear, [`remind:${off.id}`, 'remind:gone']);
});

test('reuses a LinkedIn jobs tab before any other LinkedIn tab', () => {
  const feed = { id: 1, url: 'https://www.linkedin.com/feed/', active: true };
  const jobs = { id: 2, url: 'https://np.linkedin.com/jobs/qa-jobs-nepal', active: false };
  assert.equal(pickTab([feed, jobs]).id, 2);
  assert.equal(pickTab([feed]).id, 1);
  assert.equal(pickTab([]), undefined);
});

test('among jobs tabs, the one in view wins', () => {
  const url = 'https://www.linkedin.com/jobs/search/';
  assert.equal(pickTab([{ id: 1, url, active: false }, { id: 2, url, active: true }]).id, 2);
});
