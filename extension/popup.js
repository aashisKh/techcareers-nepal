import {
  PERIODS, REMINDERS, COUNTRIES, makeSearch, upsertSearch, describeSearch,
} from './lib/search.js';

const $ = (id) => document.getElementById(id);

function fill(select, options, selected) {
  select.append(...options.map(([value, label]) => new Option(label, value)));
  select.value = selected;
}

fill($('country'), COUNTRIES.map((c) => [c, c]), 'Nepal');
fill($('period'), PERIODS.map((p) => [p.seconds, p.label]), 86400);
fill($('remind'), REMINDERS.map((r) => [r.hours, r.label]), 0);

async function getSearches() {
  const { searches = [] } = await chrome.storage.local.get('searches');
  return searches;
}

/** Reads the form; shows the browser's "fill in this field" hint when the role is blank. */
function readForm() {
  const search = makeSearch({
    role: $('role').value,
    country: $('country').value,
    seconds: Number($('period').value),
    remindHours: $('remind').value,
  });
  if (!search) {
    $('role').value = '';
    $('form').reportValidity();
  }
  return search;
}

const openSearch = (search) => chrome.runtime.sendMessage({ type: 'open', search });

function button(text, label, onClick) {
  const el = document.createElement('button');
  el.type = 'button';
  el.textContent = text;
  el.setAttribute('aria-label', label);
  el.addEventListener('click', onClick);
  return el;
}

async function render() {
  const searches = await getSearches();
  $('empty').hidden = searches.length > 0;
  $('list').replaceChildren(...searches.map((search) => {
    const name = describeSearch(search);
    const text = document.createElement('span');
    text.textContent = name;
    const reminder = document.createElement('small');
    reminder.textContent = `Reminder: ${REMINDERS.find((r) => r.hours === search.remindHours).label}`;
    text.append(reminder);

    const item = document.createElement('li');
    item.append(
      text,
      button('Open', `Open ${name}`, () => openSearch(search)),
      button('✕', `Delete ${name}`, async () => {
        const rest = (await getSearches()).filter((s) => s.id !== search.id);
        await chrome.storage.local.set({ searches: rest });
        await render();
      }),
    );
    return item;
  }));
}

$('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const search = readForm();
  if (!search) return;
  await chrome.storage.local.set({ searches: upsertSearch(await getSearches(), search) });
  await render();
});

$('open').addEventListener('click', () => {
  const search = readForm();
  if (search) openSearch(search);
});

render();
