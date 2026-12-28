// Fetching and caching. Cache is { [sourceId]: { tried, jobs, error, retryAt? } }.
// Kept deliberately gentle: a burst of requests looks like a bot and gets blocked.
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const USUAL_WAIT = 3 * HOUR;
const BLOCKED_WAIT = 6 * HOUR;
const REFRESH_WAIT = 10 * MINUTE;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Returns get(url). Requests to one site go one at a time, `gapMs` apart. Once a
 * site answers 429 or 403 (rate limit or bot check), it gets no further requests.
 */
export function makeGet(fetchFn = fetch, timeoutMs = 15_000, gapMs = 2_000) {
  const queues = new Map();
  const blocked = new Map();

  async function request(url, host) {
    if (blocked.has(host)) throw blocked.get(host);
    const response = await fetchFn(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (response.ok) return response.text();
    const error = new Error(`HTTP ${response.status}`);
    if (response.status === 429 || response.status === 403) {
      const asked = Number(response.headers.get('retry-after')) * 1000 || 0;
      error.retryAfterMs = Math.max(BLOCKED_WAIT, asked);
      blocked.set(host, error);
    }
    throw error;
  }

  return (url) => {
    const { host } = new URL(url);
    const previous = queues.get(host);
    const answer = (previous ?? Promise.resolve())
      .then(() => previous && !blocked.has(host) && sleep(gapMs))
      .then(() => request(url, host));
    queues.set(host, answer.catch(() => {}));
    return answer;
  };
}

/**
 * Fetches the sources that are due and calls save(cache) as each one finishes.
 * `force` (the Refresh button) shortens the usual wait, but never a longer or
 * strict limit, and never the wait after a site has told us to slow down.
 */
export async function refresh({ sources, cache, get, now, force, save }) {
  const next = { ...cache };
  const due = sources.filter(({ id, minAgeMs, strict }) => {
    if (now < (next[id]?.retryAt ?? 0)) return false;
    const age = now - (next[id]?.tried ?? 0);
    return age >= minAgeMs || (force && !strict && minAgeMs <= USUAL_WAIT && age >= REFRESH_WAIT);
  });
  await Promise.all(due.map(async (source) => {
    const before = next[source.id] ?? { tried: 0, jobs: [], error: null };
    // The panel can close mid-answer. A source with a hard limit is recorded first,
    // so it is not asked again; `pending` marks one that never finished.
    if (source.strict || source.minAgeMs > USUAL_WAIT) {
      next[source.id] = { ...before, tried: now, pending: true };
      await save({ ...next });
    }
    try {
      next[source.id] = { tried: now, jobs: await source.load(get), error: null, at: now };
    } catch (error) {
      // fetch throws TypeError when no answer arrived (offline), so that does not count.
      const tried = error instanceof TypeError ? before.tried : now;
      next[source.id] = { tried, jobs: before.jobs, error: error.message, ...(before.at && { at: before.at }) };
      if (error.retryAfterMs) next[source.id].retryAt = now + error.retryAfterMs;
    }
    await save({ ...next });
  }));
  return next;
}
