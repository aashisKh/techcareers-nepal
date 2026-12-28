// One adapter per job source. load(get) resolves to Jobs, and throws when the
// response is not the expected shape, so a change is never shown as "no jobs".
import { makeJob, isItTitle } from './jobs.js';

const HOUR = 3600_000;
const USUAL_WAIT = 3 * HOUR;

// Nepal sites are links only: none has given permission to list its jobs.
export const NEPAL_LINKS = [
  ['Merojob', 'https://merojob.com/category/it-telecommunication'],
  ['JobsNepal', 'https://www.jobsnepal.com/category/information-technology-jobs'],
  ['Kumari Job', 'https://www.kumarijob.com/job-listing/it-jobs-in-nepal'],
  ['Ramrojob', 'https://www.ramrojob.com/'],
  ['Verisk Nepal careers', 'https://fa-ewmy-saasfaprod1.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1'],
  ['F1Soft QA careers', 'https://career.f1soft.com/categories/quality-assurance'],
  ['Info Developers', 'https://www.infodev.com.np/'],
];

function list(value) {
  if (!Array.isArray(value)) throw new Error('unexpected response');
  return value;
}

/** Turns raw entries into Jobs credited to `name`, dropping unusable and non-IT ones. */
function collect(name, entries, read) {
  const jobs = entries.map((entry) => makeJob({ ...read(entry), source: name })).filter(Boolean);
  // Entries we cannot read at all mean the source changed its fields.
  if (entries.length && !jobs.length) throw new Error('unexpected response');
  return jobs.filter((job) => isItTitle(job.title));
}

/** A source that answers one request with a list of jobs. */
function api(id, name, url, pick, read, { minAgeMs = USUAL_WAIT, strict = false } = {}) {
  return {
    id, name, minAgeMs, strict,
    load: async (get) => collect(name, list(pick(JSON.parse(await get(url)))), read),
  };
}

// Some jobs list over a hundred countries: name Nepal and count the rest.
function places(countries) {
  if (!countries?.length) return 'Worldwide';
  return countries.length > 3 && countries.includes('Nepal')
    ? `Nepal + ${countries.length - 1} more`
    : countries.join(', ');
}

const readHimalayas = (j) => ({
  title: j.title,
  company: j.companyName,
  location: places(j.locationRestrictions),
  url: j.applicationLink,
  posted: j.pubDate,
  expires: j.expiryDate,
});

// The newest 100 jobs hold few QA ones, so also search for them among jobs open to Nepal.
const himalayasSearch = (id, q) => api(
  id, 'Himalayas',
  `https://himalayas.app/jobs/api/search?${new URLSearchParams({ q, country: 'NP', sort: 'recent' })}`,
  (body) => body.jobs,
  readHimalayas,
);

// Himalayas returns at most 20 jobs a request: read the newest 100.
const himalayas = {
  id: 'himalayas',
  name: 'Himalayas',
  minAgeMs: USUAL_WAIT,
  async load(get) {
    const entries = [];
    let cursor = '';
    for (let request = 0; request < 5; request += 1) {
      const query = new URLSearchParams(cursor ? { limit: 20, cursor } : { limit: 20 });
      try {
        const body = JSON.parse(await get(`https://himalayas.app/jobs/api?${query}`));
        entries.push(...list(body.jobs));
        cursor = body.nextCursor;
      } catch (error) {
        if (!request || error.retryAfterMs) throw error;
        break; // keep the newer pages already read
      }
      if (!cursor) break;
    }
    return collect('Himalayas', entries, readHimalayas);
  },
};

const greenhouse = ([board, company]) => api(
  `greenhouse:${board}`, company,
  `https://boards-api.greenhouse.io/v1/boards/${board}/jobs`,
  (body) => body.jobs,
  (j) => ({ title: j.title, company, location: j.location?.name, url: j.absolute_url, posted: j.first_published }),
);

const lever = ([board, company]) => api(
  `lever:${board}`, company,
  `https://api.lever.co/v0/postings/${board}?mode=json`,
  (body) => body,
  (j) => ({ title: j.text, company, location: j.categories?.allLocations?.join(', ') || j.categories?.location, url: j.hostedUrl, posted: j.createdAt }),
);

const ashby = ([board, company]) => api(
  `ashby:${board}`, company,
  `https://api.ashbyhq.com/posting-api/job-board/${board}`,
  (body) => {
    const jobs = list(body.jobs);
    if (jobs.some((j) => typeof j.isListed !== 'boolean')) throw new Error('unexpected response');
    return jobs.filter((j) => j.isListed);
  },
  (j) => ({ title: j.title, company, location: j.location, url: j.jobUrl, posted: j.publishedAt }),
);

export const SOURCES = [
  api(
    'remotive', 'Remotive', 'https://remotive.com/api/remote-jobs?limit=100', (body) => body.jobs,
    (j) => ({ title: j.title, company: j.company_name, location: j.candidate_required_location, url: j.url, posted: j.publication_date }),
    { minAgeMs: 6 * HOUR },
  ),
  api(
    'jobicy', 'Jobicy', 'https://jobicy.com/api/jobs?count=100', (body) => body.jobs,
    (j) => ({ title: j.jobTitle, company: j.companyName, location: j.jobGeo, url: j.url, posted: j.pubDate, expires: j.expiryDate }),
    { strict: true }, // Jobicy limits how often it may be asked.
  ),
  himalayas,
  himalayasSearch('himalayas:qa', 'QA'),
  himalayasSearch('himalayas:sdet', 'SDET'),
  api(
    'workable:covergo', 'CoverGo', 'https://apply.workable.com/api/v1/widget/accounts/covergo',
    (body) => body.jobs,
    (j) => ({
      title: j.title, company: 'CoverGo', url: j.url, posted: j.published_on,
      location: [j.city, j.country, j.telecommuting && 'Remote'].filter(Boolean).join(', '),
    }),
  ),
  ...[
    ['gitlab', 'GitLab'], ['canonical', 'Canonical'], ['vercel', 'Vercel'],
    ['cloudflare', 'Cloudflare'], ['elastic', 'Elastic'], ['mozilla', 'Mozilla'],
  ].map(greenhouse),
  ...[['palantir', 'Palantir'], ['binance', 'Binance']].map(lever),
  ...[['supabase', 'Supabase'], ['linear', 'Linear'], ['posthog', 'PostHog']].map(ashby),
];
