import { ALARM_PREFIX, buildSearchUrl, describeSearch, planAlarms, pickTab } from './lib/search.js';

// The toolbar icon opens the side panel.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);

async function getSearches() {
  const { searches = [] } = await chrome.storage.local.get('searches');
  return searches;
}

async function findByAlarm(name) {
  return (await getSearches()).find((s) => ALARM_PREFIX + s.id === name);
}

/** Shows the search in an open LinkedIn tab, or in a new tab if there is none. */
async function openSearch(search) {
  const url = buildSearchUrl(search);
  const open = pickTab(await chrome.tabs.query({ url: '*://*.linkedin.com/*' }));
  const tab = open
    ? await chrome.tabs.update(open.id, { url, active: true })
    : await chrome.tabs.create({ url });
  // Bring Chrome to the front; it may be minimised or in another window.
  await chrome.windows.update(tab.windowId, { focused: true });
}

/** Shows a job or job site in the one tab kept for that, opening it only if it is gone. */
async function openJob(url) {
  const { jobTab } = await chrome.storage.session.get('jobTab');
  let tab = jobTab && await chrome.tabs.update(jobTab, { url, active: true }).catch(() => null);
  if (!tab) {
    tab = await chrome.tabs.create({ url });
    await chrome.storage.session.set({ jobTab: tab.id });
  }
  await chrome.windows.update(tab.windowId, { focused: true });
}

// One at a time, so two quick clicks cannot open two tabs.
let opening = Promise.resolve();

// The side panel asks here, so tabs are handled in one place.
chrome.runtime.onMessage.addListener((message) => {
  if (message.type === 'open') openSearch(message.search);
  if (message.type === 'job') opening = opening.then(() => openJob(message.url)).catch(console.error);
});

async function syncAlarms() {
  const { create, clear } = planAlarms(await getSearches(), await chrome.alarms.getAll());
  await Promise.all(clear.map((name) => chrome.alarms.clear(name)));
  await Promise.all(
    create.map(({ name, periodInMinutes }) => chrome.alarms.create(name, { periodInMinutes })),
  );
}

chrome.runtime.onInstalled.addListener(syncAlarms);
chrome.runtime.onStartup.addListener(syncAlarms);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.searches) syncAlarms();
});

chrome.alarms.onAlarm.addListener(async ({ name }) => {
  const search = await findByAlarm(name);
  if (!search) return;
  await chrome.notifications.create(name, {
    type: 'basic',
    iconUrl: 'icons/icon128.png',
    title: 'Time to check for new jobs',
    message: describeSearch(search),
  });
});

chrome.notifications.onClicked.addListener(async (name) => {
  const search = await findByAlarm(name);
  if (search) await openSearch(search);
  await chrome.notifications.clear(name);
});
