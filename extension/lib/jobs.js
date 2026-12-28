// Pure helpers. A Job is { title, company, location, url, source, posted }.
// `source` is the name shown as credit; `posted` is epoch milliseconds or null.

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', hellip: '…', bull: '•', middot: '·',
  eacute: 'é', egrave: 'è', aacute: 'á', oacute: 'ó', uacute: 'ú', iacute: 'í', ntilde: 'ñ', ccedil: 'ç',
  auml: 'ä', ouml: 'ö', uuml: 'ü', szlig: 'ß' };

function decode(text) {
  return String(text ?? '')
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, code) => {
      if (code[0] !== '#') return Object.hasOwn(ENTITIES, code) ? ENTITIES[code] : match;
      const point = Number(code[1].toLowerCase() === 'x' ? `0${code.slice(1)}` : code.slice(1));
      return point <= 0x10ffff ? String.fromCodePoint(point) : match;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

/** Accepts ISO text, epoch seconds or epoch milliseconds. */
function toTime(value) {
  if (!value) return null;
  const number = Number(value);
  const time = Number.isNaN(number) ? Date.parse(value) : number < 1e11 ? number * 1000 : number;
  // Dates that cannot be shown (for example microseconds) count as missing.
  return Number.isNaN(new Date(time).getTime()) || time > 4e12 ? null : time;
}

function isWebLink(url) {
  return /^https?:\/\//i.test(url) && URL.canParse(url);
}

export function makeJob({ title, company, location, url, source, posted, expires }) {
  const job = {
    title: decode(title),
    company: decode(company),
    location: decode(location),
    url: String(url ?? ''),
    source,
    posted: toTime(posted),
  };
  if (toTime(expires)) job.expires = toTime(expires);
  return job.title && isWebLink(job.url) ? job : null;
}

const IT = /\b(developers?|engineer(s|ing)?|software|devops|sre|qa|sdet|quality assurance|tester|test (analyst|automation|lead|manager)|programmer|data (scientist|analyst|engineer)|machine learning|front[- ]?end|back[- ]?end|full[- ]?stack|android|ios|web|cloud|cyber ?security|(information|application|network|product) security|security (analyst|architect|researcher)|u[ix] designer|(network|systems?) administrator|sysadmin|database|it (officer|support|manager|specialist|administrator))\b/i;
const NOT_IT = /\b(civil|mechanical|electrical|chemical|sales|structural) engineer/i;

export const isItTitle = (title) => IT.test(title) && !NOT_IT.test(title);

// "Anywhere in the United States" means one country only, so it does not count.
const OPEN = /\b(nepal|asia|apac|worldwide)\b|\banywhere\b(?!\s+(in|within)\s+(?!(the\s+)?world\b))/i;

export const openToNepal = (job) => OPEN.test(job.location);

const QA = /\b(qa|sdet|quality assurance|quality engineer(ing)?|tester|test (analyst|automation|lead|manager|engineer)|engineer in test)\b/i;
const SENIOR = /\b(senior|sr|lead|principal|staff|head|director|manager)\b/i;

export const isQaTitle = (title) => QA.test(title);
export const isSeniorTitle = (title) => SENIOR.test(title);

/** "Closes in 3 days" for a job that ends within a month, otherwise nothing. */
export function closesIn(expires, now) {
  const days = Math.ceil((expires - now) / 86_400_000);
  if (!(days >= 1 && days <= 30)) return '';
  return days === 1 ? 'Closes within a day' : `Closes in ${days} days`;
}

/** Puts the newest first (undated last) and removes older repeats of the same title and company. */
export function tidy(jobs) {
  const unique = new Map();
  for (const job of [...jobs].sort((a, b) => (b.posted ?? 0) - (a.posted ?? 0))) {
    const key = `${job.title}|${job.company}`.toLowerCase();
    if (!unique.has(key)) unique.set(key, job);
  }
  return [...unique.values()];
}

export function filterJobs(jobs, text) {
  const wanted = text.trim().toLowerCase();
  // One or two letters must be a whole word, so "qa" does not find Qatar.
  const short = /^[a-z0-9]{1,2}$/.test(wanted) && new RegExp(`\\b${wanted}\\b`);
  return jobs.filter((job) => {
    const haystack = `${job.title} ${job.company} ${job.location}`.toLowerCase();
    return short ? short.test(haystack) : haystack.includes(wanted);
  });
}

/** One page of the list. A page number outside the list is brought back into it. */
export function paginate(items, page, size = 10) {
  const pages = Math.max(1, Math.ceil(items.length / size));
  const current = Math.min(Math.max(1, page), pages);
  return { items: items.slice((current - 1) * size, current * size), page: current, pages };
}

export const unexpired = (jobs, now) => jobs.filter((job) => !job.expires || job.expires > now);

/** `seen` holds the links from earlier visits; it is empty on the first one. */
export const isNew = (job, seen) => seen.size > 0 && !seen.has(job.url);

export function ago(time, now) {
  const minutes = Math.floor((now - time) / 60_000);
  if (minutes < 1) return 'just now';
  const [count, unit] = minutes < 60 ? [minutes, 'minute']
    : minutes < 1440 ? [Math.floor(minutes / 60), 'hour']
      : [Math.floor(minutes / 1440), 'day'];
  return `${count} ${unit}${count === 1 ? '' : 's'} ago`;
}
