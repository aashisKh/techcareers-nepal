export const ALARM_PREFIX = 'remind:';

export const PERIODS = [
  { seconds: 3600, label: 'past hour' },
  { seconds: 86400, label: 'past 24 hours' },
  { seconds: 604800, label: 'past week' },
];

export const REMINDERS = [
  { hours: 0, label: 'Off' },
  { hours: 1, label: 'Every hour' },
  { hours: 3, label: 'Every 3 hours' },
  { hours: 6, label: 'Every 6 hours' },
];

export const COUNTRIES = [
  'Argentina', 'Australia', 'Austria', 'Bangladesh', 'Belgium', 'Brazil', 'Canada', 'Chile',
  'China', 'Colombia', 'Czechia', 'Denmark', 'Egypt', 'Finland', 'France', 'Germany', 'Greece',
  'Hong Kong', 'Hungary', 'India', 'Indonesia', 'Ireland', 'Israel', 'Italy', 'Japan', 'Kenya',
  'Malaysia', 'Mexico', 'Nepal', 'Netherlands', 'New Zealand', 'Nigeria', 'Norway', 'Pakistan',
  'Peru', 'Philippines', 'Poland', 'Portugal', 'Qatar', 'Romania', 'Saudi Arabia', 'Singapore',
  'South Africa', 'South Korea', 'Spain', 'Sri Lanka', 'Sweden', 'Switzerland', 'Taiwan',
  'Thailand', 'Turkey', 'Ukraine', 'United Arab Emirates', 'United Kingdom', 'United States',
  'Vietnam', 'Worldwide',
];

export function buildSearchUrl({ role, country, seconds }) {
  const params = new URLSearchParams({
    keywords: role,
    location: country,
    f_TPR: `r${seconds}`,
    sortBy: 'DD',
  });
  return `https://www.linkedin.com/jobs/search/?${params}`;
}

/** The open LinkedIn tab to reuse: a jobs page first, then the one in view. */
export function pickTab(tabs) {
  const score = (tab) => (new URL(tab.url).pathname.startsWith('/jobs') ? 2 : 0) + (tab.active ? 1 : 0);
  return [...tabs].sort((a, b) => score(b) - score(a))[0];
}

export function makeSearch({ role, country, seconds, remindHours }) {
  const cleanRole = role.trim();
  if (!cleanRole) return null;
  return {
    id: [cleanRole.toLowerCase(), country, seconds].join('|'),
    role: cleanRole,
    country,
    seconds: Number(seconds),
    remindHours: Number(remindHours),
  };
}

export function upsertSearch(list, search) {
  return list.some((s) => s.id === search.id)
    ? list.map((s) => (s.id === search.id ? search : s))
    : [...list, search];
}

export function describeSearch({ role, country, seconds }) {
  const period = PERIODS.find((p) => p.seconds === seconds);
  return `${role} · ${country} · ${period.label}`;
}

/** Which alarms to create and clear. Running ones are left alone so their timers are not reset. */
export function planAlarms(searches, alarms) {
  const wanted = new Map(
    searches
      .filter((s) => s.remindHours > 0)
      .map((s) => [ALARM_PREFIX + s.id, s.remindHours * 60]),
  );
  const running = new Map(alarms.map((a) => [a.name, a.periodInMinutes]));
  return {
    create: [...wanted]
      .filter(([name, period]) => running.get(name) !== period)
      .map(([name, periodInMinutes]) => ({ name, periodInMinutes })),
    clear: [...running.keys()].filter((name) => !wanted.has(name)),
  };
}
