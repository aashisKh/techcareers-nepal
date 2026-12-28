import { SOURCES, NEPAL_LINKS } from './lib/sources.js';
import { refresh, makeGet } from './lib/feed.js';
import { tidy, filterJobs, openToNepal, paginate, unexpired, isNew, ago, isQaTitle, isSeniorTitle, closesIn } from './lib/jobs.js';

const $ = (id) => document.getElementById(id);
let section = 'nepal';
let cache = {};
let loading = false;
let page = 1;
let query = '';
let opened = new Set(); // links the user has clicked
let seen = new Set(); // links that were listed on an earlier visit

const remember = () => chrome.storage.local.set({
  view: {
    section, query, page,
    openNepal: $('open-nepal').checked, qaOnly: $('qa-only').checked, hideSenior: $('hide-senior').checked,
  },
});

/** A link that shows `url` in the extension's one job tab. */
function link(text, url, className = '', onOpen = () => {}) {
  const a = document.createElement('a');
  a.textContent = text;
  a.href = url;
  a.className = className;
  const show = (event) => {
    if (event.button > 1) return; // the right button keeps its menu
    event.preventDefault();
    chrome.runtime.sendMessage({ type: 'job', url });
    onOpen();
  };
  a.addEventListener('click', show);
  a.addEventListener('auxclick', show); // middle button: same tab, not a new one
  return a;
}

/** Remembers the last 500 opened jobs. */
function markOpened(url) {
  opened.add(url);
  chrome.storage.local.set({ opened: [...opened].slice(-500) });
  render();
}

function badge(text) {
  const span = document.createElement('span');
  span.className = 'badge';
  span.textContent = text;
  return span;
}

function row(job) {
  const details = document.createElement('small');
  const date = job.posted && new Date(job.posted).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  details.textContent = [job.company, job.location, date, job.source, job.expires && closesIn(job.expires, Date.now())].filter(Boolean).join(' · ');
  const item = document.createElement('div');
  item.className = opened.has(job.url) ? 'job viewed' : 'job';
  const open = () => markOpened(job.url);
  item.append(link(job.title, job.url, 'title', open), details, link('Apply now', job.url, '', open));
  if (opened.has(job.url)) item.append(badge('Viewed'));
  else if (isNew(job, seen)) item.append(badge('New'));
  return item;
}

function render() {
  for (const name of ['nepal', 'international']) $(`tab-${name}`).setAttribute('aria-pressed', String(name === section));
  // The Nepal tab is only links; the list and its controls belong to International.
  const nepal = section === 'nepal';
  $('nepal-links').hidden = !nepal;
  for (const id of ['tools', 'filters', 'status', 'jobs']) $(id).hidden = nepal;
  $('pager').hidden = true;

  let all = unexpired(SOURCES.flatMap((s) => cache[s.id]?.jobs ?? []), Date.now());
  // Filtered before repeats are removed, so a copy open to Nepal is not lost to one that is not.
  if ($('open-nepal').checked) all = all.filter(openToNepal);
  if ($('qa-only').checked) all = all.filter((job) => isQaTitle(job.title));
  if ($('hide-senior').checked) all = all.filter((job) => !isSeniorTitle(job.title));
  const jobs = filterJobs(tidy(all), query);
  const broken = SOURCES.filter((s) => cache[s.id]?.error || (!loading && cache[s.id]?.pending));
  const failed = [...new Set(broken.map((s) => s.name))];

  const updated = Math.max(0, ...SOURCES.map((s) => cache[s.id]?.at ?? 0));
  $('status').textContent = [
    loading && 'Loading...',
    !loading && updated && `Updated ${ago(updated, Date.now())}.`,
    failed.length && `Could not load: ${failed.join(', ')}`,
  ].filter(Boolean).join(' ');
  const shown = paginate(jobs, page);
  page = shown.page;
  $('pager').hidden = nepal || shown.pages === 1;
  $('page-info').textContent = `Page ${shown.page} of ${shown.pages} (${jobs.length} jobs)`;
  $('prev').disabled = shown.page === 1;
  $('next').disabled = shown.page === shown.pages;

  if (jobs.length) {
    $('jobs').replaceChildren(...shown.items.map(row));
  } else {
    // Blank only while there is nothing to filter yet.
    $('jobs').replaceChildren(all.length || (!loading && broken.length < SOURCES.length) ? 'No matching jobs' : '');
  }
}

async function load(force) {
  loading = true;
  $('refresh').disabled = true;
  render();
  try {
    cache = await refresh({
      sources: SOURCES,
      cache,
      get: makeGet(),
      now: Date.now(),
      force,
      save: async (next) => {
        cache = next;
        await chrome.storage.local.set({ jobs: next });
        render();
      },
    });
  } finally {
    // Also after a failed save, so "Loading..." never sticks.
    loading = false;
    $('refresh').disabled = false;
    render();
    // What is listed now is no longer new on the next visit.
    const urls = SOURCES.flatMap((s) => cache[s.id]?.jobs ?? []).map((job) => job.url);
    if (urls.length) await chrome.storage.local.set({ seen: urls });
  }
}

/** A new tab or filter starts again at page 1; a background refresh does not. */
function restart() {
  page = 1;
  render();
  remember();
}

function turn(by) {
  page += by;
  render();
  remember();
  $('tab-international').scrollIntoView();
}

for (const name of ['nepal', 'international']) {
  $(`tab-${name}`).addEventListener('click', () => {
    section = name;
    restart();
  });
}
// Searches the jobs already fetched, so it sends nothing to any site.
function search() {
  query = $('filter').value;
  restart();
}
$('search').addEventListener('submit', (event) => {
  event.preventDefault();
  search();
});
// Emptying the box brings the full list back without another click.
$('filter').addEventListener('input', () => { if (!$('filter').value) search(); });
for (const id of ['open-nepal', 'qa-only', 'hide-senior']) $(id).addEventListener('change', restart);
$('prev').addEventListener('click', () => turn(-1));
$('next').addEventListener('click', () => turn(1));
$('refresh').addEventListener('click', () => load(true));
NEPAL_LINKS.forEach(([name, url]) => $('nepal-links').append(link(name, url)));

// A side panel stays open for hours: check again now and then. refresh() keeps to each source's limit.
setInterval(() => { if (!loading) load(false); }, 5 * 60_000);
// Keeps the "Updated ... ago" line true while nothing else changes.
setInterval(() => { if (!loading) render(); }, 60_000);

// Put the panel back the way it was left.
const stored = await chrome.storage.local.get(['jobs', 'view', 'opened', 'seen']);
cache = stored.jobs ?? {};
opened = new Set(stored.opened);
seen = new Set(stored.seen);
({ section = 'nepal', query = '', page = 1 } = stored.view ?? {});
$('filter').value = query;
$('open-nepal').checked = Boolean(stored.view?.openNepal);
$('qa-only').checked = Boolean(stored.view?.qaOnly);
$('hide-senior').checked = Boolean(stored.view?.hideSenior);
await load(false);
