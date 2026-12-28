# TechCareers Nepal

A Chrome extension that lists IT and software jobs under two tabs, **Nepal** and **International**,
and keeps your saved LinkedIn searches. It never reads LinkedIn's pages or touches your login.

## Jobs
- Click a title or **Apply now** to open that job on its own site. One tab is reused for all jobs.
- The list is fetched when you open the panel, at most every 3 hours (Remotive every 6). **Refresh** fetches sooner,
  after 10 minutes, except for Remotive and Jobicy.
- Requests to one site go one at a time, 2 seconds apart. A site that answers with a rate limit or bot check is
  left alone for at least 6 hours.
- Search by title, company or location (part of a word is enough; one or two letters must be a whole word): type, then click the search icon or press Enter.
- The panel reopens on the tab, search and page you left. It shows when the list was last updated, marks jobs
  **New** or **Viewed**, and drops jobs past the expiry date their source gives.
- **QA jobs only** and **Hide senior and lead** filter by job title. A job that ends within 30 days shows the days left.
- International shows 10 jobs per page; use **Previous** and **Next**.
- **Open to Nepal** keeps jobs whose location says Nepal, Asia, APAC, worldwide or anywhere (but not "anywhere in" a single country outside Asia).

## Sources and their rules
Each job shows its source and links back to it. Do not pass these jobs on to other job boards.
- Nepal: links to the IT jobs on Merojob, JobsNepal, Kumari Job and Ramrojob, and to Verisk, F1Soft and Info Developers. Their jobs are not listed here,
  because none has given permission.
- International: Remotive, Jobicy, Himalayas, and company boards on Greenhouse, Lever, Ashby and Workable.

## Install in your Chrome
1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the `extension` folder.
4. Pin the extension from the puzzle-piece menu. Its icon opens a panel on the right side of Chrome.

After changing the code, click the reload icon on the extension's card.

## Good to know
- If a LinkedIn tab is open, the search replaces its page, so finish any unsent message there first.
- The `tabs` permission is used only to find that tab. Chrome describes it as "Read your browsing history".
- Reminders arrive only while Chrome is running, and need notifications enabled for Chrome in Windows.
- A reminder means "time to look". The extension does not know whether there are new jobs.
- The search link uses LinkedIn settings that are not documented and could change (`extension/lib/search.js`).

## Tests
- `node --test tests/*.test.mjs`
- `node tests/browser.mjs` (needs Playwright; set `PLAYWRIGHT_PATH` and `CHROMIUM_PATH` if they are not found)
