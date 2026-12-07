// Director Jobs collector.
// Pulls current openings from public job APIs and employers' own career boards,
// screens out anything that looks like a scam, removes duplicates and expired
// posts, and writes public/data/jobs.json (+ sources.json with a per-source report).
//
// Run: node scripts/fetch-jobs.mjs
// Optional keys (GitHub repository secrets): JOOBLE_API_KEY, ADZUNA_APP_ID, ADZUNA_APP_KEY

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { classifyLocation, classifyCategory, classifyType, looksLikeScam, isClinical, stripHtml, toDate } from "./lib.mjs";

const OUT_DIR = new URL("../public/data/", import.meta.url);
const MAX_AGE_DAYS = 60;
const UA = "DirectorJobs/1.0 (+https://github.com/1324Sa/director-jobs)";
const env = process.env;

const report = {}; // source -> { ok, count, rejected, error }
const rejectedSamples = [];
const diagnostics = {};

async function getJSON(url, opts = {}, retry = true) {
  const res = await fetch(url, {
    ...opts,
    headers: { "User-Agent": UA, Accept: "application/json", ...(opts.headers || {}) },
    signal: AbortSignal.timeout(25000),
  });
  if (res.status === 429 && retry && !/jooble/.test(url)) { // asked to slow down: wait and try once more
    await new Promise((r) => setTimeout(r, 3000 + Math.random() * 3000));
    return getJSON(url, opts, false);
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function pool(items, size, fn) {
  const out = [];
  let i = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (i < items.length) { const idx = i++; out[idx] = await fn(items[idx]).catch(() => null); }
  }));
  return out;
}

// Each raw item -> { t, c, l, remote, ty, catHint, p, d, u, s, v, sal, text }
function make(raw) {
  const loc = classifyLocation(raw.l, raw.remote);
  return {
    id: createHash("sha1").update(raw.u).digest("hex").slice(0, 12),
    t: stripHtml(raw.t).slice(0, 160),
    c: stripHtml(raw.c || "").slice(0, 80),
    l: stripHtml(raw.l || (raw.remote ? "Remote" : "Not stated")).slice(0, 120),
    r: loc.region,
    ci: loc.city,
    ty: raw.ty || classifyType(raw.tyHint, raw.t),
    rm: raw.remote || loc.region === "REMOTE" ? 1 : 0,
    cat: classifyCategory(raw.t, raw.catHint),
    p: toDate(raw.p),
    d: toDate(raw.d),
    u: raw.u,
    s: raw.s,
    v: raw.v ? 1 : 0,
    ...(raw.sal ? { sal: String(raw.sal).slice(0, 60) } : {}),
    _text: stripHtml(raw.text || "").slice(0, 4000),
  };
}

// ---------------- Employer career boards (direct apply) ----------------

async function greenhouse(slug) {
  const j = await getJSON(`https://boards-api.greenhouse.io/v1/boards/${slug}/jobs?content=true`);
  const company = (await getJSON(`https://boards-api.greenhouse.io/v1/boards/${slug}`).catch(() => ({}))).name || slug;
  return (j.jobs || []).map((x) => ({
    t: x.title, c: company, l: x.location?.name, p: x.first_published || x.updated_at,
    u: x.absolute_url, s: "Greenhouse", v: true, catHint: x.departments?.[0]?.name,
    text: x.content?.replace(/&lt;/g, "<").replace(/&gt;/g, ">"),
    tyHint: (x.metadata || []).map((m) => m.value).join(" "),
  }));
}

async function lever(slug) {
  const j = await getJSON(`https://api.lever.co/v0/postings/${slug}?mode=json`);
  if (!Array.isArray(j)) return [];
  return j.map((x) => ({
    t: x.text, c: slug.charAt(0).toUpperCase() + slug.slice(1), l: x.categories?.location || x.country,
    remote: x.workplaceType === "remote", p: x.createdAt, u: x.applyUrl || x.hostedUrl,
    s: "Lever", v: true, catHint: x.categories?.team || x.categories?.department,
    tyHint: x.categories?.commitment, text: x.descriptionPlain,
  }));
}

async function ashby(slug) {
  const j = await getJSON(`https://api.ashbyhq.com/posting-api/job-board/${slug}?includeCompensation=true`);
  return (j.jobs || []).filter((x) => x.isListed !== false).map((x) => ({
    t: x.title, c: slug.charAt(0).toUpperCase() + slug.slice(1),
    l: [x.location, x.address?.postalAddress?.addressCountry].filter(Boolean).join(", "),
    remote: x.isRemote, p: x.publishedAt, u: x.applyUrl || x.jobUrl, s: "Ashby", v: true,
    catHint: x.department, tyHint: x.employmentType, text: x.descriptionPlain,
    sal: x.compensation?.compensationTierSummary,
  }));
}

async function workable(slug) {
  // Workable has two public job lists; some companies only publish one of them.
  const widget = await getJSON(`https://apply.workable.com/api/v1/widget/accounts/${slug}`).catch(() => null);
  if (widget?.jobs?.length) {
    return widget.jobs.map((x) => ({
      t: x.title, c: widget.name || slug,
      l: [x.city, x.state, x.country].filter(Boolean).join(", ") || (x.locations || []).map((l) => [l.city, l.country].filter(Boolean).join(", ")).join(" / "),
      remote: x.telecommuting, p: x.published_on || x.created_at, u: x.application_url || x.url,
      s: "Workable", v: true, catHint: x.department || x.function, tyHint: x.employment_type,
    }));
  }
  const out = [];
  let token;
  for (let page = 0; page < 10; page++) {
    const j = await getJSON(`https://apply.workable.com/api/v3/accounts/${slug}/jobs`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: "", location: [], department: [], worktype: [], remote: [], ...(token ? { token } : {}) }),
    });
    for (const x of j.results || []) {
      if (x.state && x.state !== "published") continue;
      const loc = x.location || x.locations?.[0] || {};
      out.push({
        t: x.title, c: widget?.name || slug,
        l: [loc.city, loc.region, loc.country].filter(Boolean).join(", "),
        remote: x.remote || x.workplace === "remote", p: x.published, s: "Workable", v: true,
        u: `https://apply.workable.com/${slug}/j/${x.shortcode}/apply`,
        catHint: [].concat(x.department || []).join(" "), tyHint: x.type,
      });
    }
    token = j.nextPage;
    if (!token) break;
  }
  if (out.length && (!widget || !widget.name)) {
    const acct = await getJSON(`https://apply.workable.com/api/v1/accounts/${slug}`).catch(() => null);
    if (acct?.name) for (const o of out) o.c = acct.name;
  }
  return out;
}

async function smartrecruiters(slug) {
  const j = await getJSON(`https://api.smartrecruiters.com/v1/companies/${slug}/postings?limit=100`);
  // SmartRecruiters answers for unknown names too, so keep only postings from the company itself.
  return (j.content || []).filter((x) => (x.company?.identifier || "").toLowerCase() === slug.toLowerCase()).map((x) => ({
    t: x.name, c: x.company?.name || slug,
    l: x.location?.fullLocation || [x.location?.city, x.location?.country?.toUpperCase()].filter(Boolean).join(", "),
    remote: x.location?.remote, p: x.releasedDate,
    u: `https://jobs.smartrecruiters.com/${x.company?.identifier || slug}/${x.id}`,
    s: "SmartRecruiters", v: true, catHint: x.department?.label || x.function?.label, tyHint: x.typeOfEmployment?.label,
  }));
}

async function recruitee(slug) {
  const j = await getJSON(`https://${slug}.recruitee.com/api/offers/`);
  return (j.offers || []).filter((x) => !x.status || x.status === "published").map((x) => ({
    t: x.title, c: x.company_name || slug, l: x.location || [x.city, x.country].filter(Boolean).join(", "),
    remote: x.remote, p: x.published_at || x.created_at, u: x.careers_apply_url || x.careers_url,
    s: "Recruitee", v: true, catHint: x.department, tyHint: x.employment_type_code, text: x.description,
  }));
}

// ---------------- Public job boards ----------------

async function remotive() {
  const j = await getJSON("https://remotive.com/api/remote-jobs");
  return (j.jobs || []).map((x) => ({
    t: x.title, c: x.company_name, l: `Remote — ${x.candidate_required_location || "Worldwide"}`, remote: true,
    p: x.publication_date, u: x.url, s: "Remotive", catHint: x.category, tyHint: x.job_type, sal: x.salary, text: x.description,
  }));
}

async function arbeitnow() {
  const all = [];
  for (let page = 1; page <= 5; page++) {
    const j = await getJSON(`https://www.arbeitnow.com/api/job-board-api?page=${page}`);
    for (const x of j.data || []) all.push({
      t: x.title, c: x.company_name, l: x.location, remote: x.remote, p: x.created_at, u: x.url,
      s: "Arbeitnow", catHint: (x.tags || []).join(" "), tyHint: (x.job_types || []).join(" "), text: x.description,
    });
    if (!j.links?.next) break;
  }
  return all;
}

async function jobicy() {
  const j = await getJSON("https://jobicy.com/api/v2/remote-jobs?count=100");
  return (j.jobs || []).map((x) => ({
    t: x.jobTitle, c: x.companyName, l: `Remote — ${x.jobGeo || "Anywhere"}`, remote: true, p: x.pubDate, u: x.url,
    s: "Jobicy", catHint: [].concat(x.jobIndustry || []).join(" "), tyHint: [].concat(x.jobType || []).join(" "),
    sal: x.annualSalaryMin ? `${x.annualSalaryMin}–${x.annualSalaryMax || ""} ${x.salaryCurrency || ""}/yr` : null, text: x.jobExcerpt,
  }));
}

async function himalayas() {
  const all = [];
  for (let offset = 0; offset < 600; offset += 20) {
    const j = await getJSON(`https://himalayas.app/jobs/api?limit=20&offset=${offset}`);
    const jobs = j.jobs || [];
    for (const x of jobs) all.push({
      t: x.title, c: x.companyName,
      l: `Remote — ${(x.locationRestrictions || []).join(", ") || "Worldwide"}`, remote: true,
      p: x.pubDate, d: x.expiryDate, u: x.applicationLink || x.guid, s: "Himalayas",
      catHint: (x.categories || []).join(" "), tyHint: x.employmentType,
      sal: x.minSalary ? `${x.minSalary}–${x.maxSalary || ""} ${x.currency || ""}` : null, text: x.excerpt,
    });
    if (jobs.length < 20) break;
  }
  return all;
}

async function remoteok() {
  const j = await getJSON("https://remoteok.com/api");
  return (Array.isArray(j) ? j : []).filter((x) => x && x.id && x.position).map((x) => ({
    t: x.position, c: x.company, l: `Remote — ${x.location || "Worldwide"}`, remote: true, p: x.date,
    u: x.apply_url || x.url, s: "Remote OK", catHint: (x.tags || []).join(" "),
    sal: x.salary_min ? `${x.salary_min}–${x.salary_max || ""} USD/yr` : null, text: x.description,
  }));
}

async function themuse() {
  const all = [];
  for (let page = 0; page < 40; page++) {
    const j = await getJSON(`https://www.themuse.com/api/public/jobs?page=${page}&descending=true`);
    for (const x of j.results || []) all.push({
      t: x.name, c: x.company?.name, l: (x.locations || []).map((l) => l.name).join(" / "),
      remote: (x.locations || []).some((l) => /remote/i.test(l.name)), p: x.publication_date,
      u: x.refs?.landing_page, s: "The Muse", catHint: (x.categories || []).map((c) => c.name).join(" "),
      tyHint: (x.levels || []).map((l) => l.name).join(" ") + " " + (x.type || ""), text: x.contents,
    });
    if (page + 1 >= (j.page_count || 0)) break;
  }
  return all;
}

// Optional, needs a free key: wide coverage of Saudi Arabia, the Gulf and other countries.
// Jooble's free key allows 100 requests a day and is shared with 0 Developer. The site updates every 2 hours,
// so Jooble is searched only once every JOOBLE_EVERY_HOURS (about twice a day), spending at most JOOBLE_BUDGET
// requests per key; in between, the Jooble jobs from the last search are kept.
const JOOBLE_BUDGET = 20;
const JOOBLE_EVERY_HOURS = 11;
// On Jooble's Saudi site the search must name something (an empty search is rejected), so use cities and fields.
const SAUDI_SEARCHES = [["", "Riyadh"], ["", "Jeddah"], ["", "Dammam"], ["", "Khobar"], ["", "Makkah"], ["", "Madinah"],
  ["engineer", ""], ["nurse", ""], ["accountant", ""], ["sales", ""], ["teacher", ""], ["driver", ""]];
const OTHER_SEARCHES = [["", "Kuwait"], ["", "London"], ["", "Manchester"], ["", "Toronto"], ["", "Vancouver"], ["", "Berlin"],
  ["", "Munich"], ["", "Sydney"], ["", "Melbourne"], ["", "Dublin"], ["", "Amsterdam"], ["", "Singapore"], ["", "Auckland"],
  ["", "Kuala Lumpur"], ["", "Istanbul"], ["", "Cairo"], ["", "Paris"]];

let previousJobs = null; // the list currently on the website, loaded once in main()

async function jooble() {
  const keys = [...new Set([env.JOOBLE_API_KEY_SA, env.JOOBLE_API_KEY].filter(Boolean))];
  if (!keys.length) throw new Error("skipped: add a JOOBLE_API_KEY secret to enable");
  const last = previousJobs?.joobleFetchedAt ? Date.parse(previousJobs.joobleFetchedAt) : 0;
  if (env.FORCE_JOOBLE !== "1" && last && Date.now() - last < JOOBLE_EVERY_HOURS * 36e5) {
    throw new Error(`waiting: searched ${Math.round((Date.now() - last) / 36e5)}h ago, searches every ${JOOBLE_EVERY_HOURS}h (previous results kept)`);
  }
  const all = [];
  const log = {};
  const used = new Map(keys.map((k) => [k, 0]));
  const blocked = new Set();
  const pickKey = () => keys.find((k) => !blocked.has(k) && used.get(k) < JOOBLE_BUDGET);

  async function search(host, keywords, location, label) {
    const key = pickKey();
    if (!key) { log[label] = "skipped (daily limit)"; return -1; }
    used.set(key, used.get(key) + 1);
    await new Promise((r) => setTimeout(r, 700));
    try {
      const j = await getJSON(`https://${host}/api/${key}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ keywords, location, page: "1" }),
      });
      const jobs = j.jobs || [];
      for (const x of jobs) all.push({
        t: x.title, c: x.company, l: x.location || location, p: x.updated, u: x.link,
        s: x.source ? `Jooble · ${x.source}` : "Jooble", tyHint: x.type, sal: x.salary, text: x.snippet,
      });
      log[label] = jobs.length;
      return jobs.length;
    } catch (e) {
      log[label] = String(e.message);
      if (/429/.test(e.message)) blocked.add(key);
      return -1;
    }
  }

  // Jooble's Saudi site would add many Saudi jobs but has so far refused this key, so check it once per update
  // and only search it if it answers. The main site has only a handful of Saudi jobs, so one search covers them.
  const saOk = (await search("sa.jooble.org", "", "Riyadh", "Saudi site check (Riyadh)")) > 0;
  if (saOk) {
    for (const [kw, loc] of SAUDI_SEARCHES.slice(1)) await search("sa.jooble.org", kw, loc, `Saudi: ${kw || loc} @sa.jooble.org`);
  } else {
    await search("jooble.org", "", "Saudi Arabia", "Saudi Arabia @jooble.org");
  }
  for (const [kw, loc] of OTHER_SEARCHES) await search("jooble.org", kw, loc, `${loc} @jooble.org`);
  log.requestsUsed = [...used.values()].reduce((a, b) => a + b, 0);
  diagnostics.jooble = log;
  return all;
}

const ADZUNA_COUNTRIES = ["gb", "us", "ca", "au", "de", "nl", "sg", "in"];
async function adzuna() {
  const id = env.ADZUNA_APP_ID, key = env.ADZUNA_APP_KEY;
  if (!id || !key) throw new Error("skipped: add ADZUNA_APP_ID and ADZUNA_APP_KEY secrets to enable");
  const all = [];
  for (const cc of ADZUNA_COUNTRIES) {
    for (let page = 1; page <= 3; page++) {
      const j = await getJSON(`https://api.adzuna.com/v1/api/jobs/${cc}/search/${page}?app_id=${id}&app_key=${key}&results_per_page=50&max_days_old=30`).catch(() => ({}));
      for (const x of j.results || []) all.push({
        t: x.title, c: x.company?.display_name, l: x.location?.display_name, p: x.created, u: x.redirect_url,
        s: "Adzuna", catHint: x.category?.label, tyHint: `${x.contract_time || ""} ${x.contract_type || ""}`,
        sal: x.salary_min ? `${Math.round(x.salary_min)}–${Math.round(x.salary_max || x.salary_min)}` : null, text: x.description,
      });
    }
  }
  return all;
}

// ---------------- Run ----------------

async function runSource(name, fn) {
  try {
    const items = await fn();
    report[name] = { ok: true, found: items.length };
    return items;
  } catch (e) {
    report[name] = { ok: false, found: 0, error: String(e.message || e).slice(0, 120) };
    return [];
  }
}

async function main() {
  const { slugs } = JSON.parse(await readFile(new URL("../sources/employers.json", import.meta.url), "utf8"));
  const boardFns = { Greenhouse: greenhouse, Lever: lever, Ashby: ashby, Workable: workable, SmartRecruiters: smartrecruiters, Recruitee: recruitee };
  const employerHits = [];
  const tasks = [];
  for (const slug of slugs) for (const [ats, fn] of Object.entries(boardFns)) tasks.push({ slug, ats, fn });
  const employerResults = await pool(tasks, 6, async ({ slug, ats, fn }) => {
    const items = await fn(slug).catch(() => []);
    if (items.length) employerHits.push(`${ats}:${slug} (${items.length})`);
    return items;
  });
  const employerItems = employerResults.flat().filter(Boolean);
  report["Employer career boards"] = { ok: true, found: employerItems.length, boards: employerHits.sort() };

  try { previousJobs = await getJSON("https://1324sa.github.io/director-jobs/data/jobs.json"); } catch { /* first run */ }
  const boards = await Promise.all([
    runSource("Remotive", remotive), runSource("Arbeitnow", arbeitnow), runSource("Jobicy", jobicy),
    runSource("Himalayas", himalayas), runSource("Remote OK", remoteok), runSource("The Muse", themuse),
    runSource("Jooble", jooble), runSource("Adzuna", adzuna),
  ]);

  const raws = [...employerItems, ...boards.flat()];
  const today = new Date().toISOString().slice(0, 10);
  const cutoff = new Date(Date.now() - MAX_AGE_DAYS * 864e5).toISOString().slice(0, 10);
  const seenUrl = new Set(), seenKey = new Map();
  const jobs = [];
  const rejected = {};

  for (const raw of raws) {
    if (!raw || !raw.u || !raw.t) continue;
    let job;
    try { job = make(raw); } catch { continue; }
    const reason = (isClinical(job.t) ? "medical or nursing role" : null) ||
      looksLikeScam(job, job._text) ||
      (job.d && job.d < today ? "deadline passed" : null) ||
      (!job.v && job.p && job.p < cutoff ? "older than 60 days" : null); // employer boards only list open jobs
    if (reason) {
      rejected[reason.split(":")[0]] = (rejected[reason.split(":")[0]] || 0) + 1;
      if (rejectedSamples.length < 40 && reason.startsWith("scam")) rejectedSamples.push({ t: job.t, c: job.c, s: job.s, reason });
      continue;
    }
    delete job._text;
    if (seenUrl.has(job.u)) continue;
    seenUrl.add(job.u);
    const key = `${job.t.toLowerCase().replace(/[^a-z0-9؀-ۿ]+/g, "")}|${job.c.toLowerCase().replace(/[^a-z0-9]+/g, "")}|${job.r}`;
    const prev = seenKey.get(key);
    if (prev !== undefined) {
      if (job.v && !jobs[prev].v) jobs[prev] = job; // prefer the employer's own page
      continue;
    }
    seenKey.set(key, jobs.length);
    jobs.push(job);
  }

  // If Jooble's daily limit stopped this update, keep the Jooble jobs from the previous update.
  if (!(report.Jooble?.found > 0)) {
    try {
      const prev = previousJobs || (await getJSON("https://1324sa.github.io/director-jobs/data/jobs.json"));
      let kept = 0;
      for (const j of prev.jobs || []) {
        if (!String(j.s).startsWith("Jooble") || isClinical(j.t) || seenUrl.has(j.u) || (j.p && j.p < cutoff) || (j.d && j.d < today)) continue;
        seenUrl.add(j.u); jobs.push(j); kept++;
      }
      diagnostics.joobleKeptFromLastUpdate = kept;
    } catch { /* first run or site unreachable */ }
  }

  // Health check: if the list suddenly shrinks, stop before publishing so the site keeps the last good list
  // and GitHub emails the repo owner that the update failed.
  const previousTotal = previousJobs?.total || 0;
  // Remember when Jooble last answered, so the next updates wait before searching again.
  const joobleFetchedAt = report.Jooble?.ok && report.Jooble.found > 0 ? new Date().toISOString() : previousJobs?.joobleFetchedAt || null;
  const health = jobs.length < 500 ? `only ${jobs.length} jobs found`
    : previousTotal && jobs.length < previousTotal * 0.5 ? `jobs dropped from ${previousTotal} to ${jobs.length}` : null;

  const regionRank = { SA: 0, GULF: 1, REMOTE: 2, INTL: 3 };
  jobs.sort((a, b) => regionRank[a.r] - regionRank[b.r] || (b.p || "").localeCompare(a.p || ""));

  const counts = jobs.reduce((m, j) => ((m[j.r] = (m[j.r] || 0) + 1), m), {});
  const meta = { updated: new Date().toISOString(), total: jobs.length, byRegion: counts, joobleFetchedAt };
  await mkdir(OUT_DIR, { recursive: true });
  await writeFile(new URL("jobs.json", OUT_DIR), JSON.stringify({ ...meta, jobs }));
  await writeFile(new URL("sources.json", OUT_DIR), JSON.stringify({ ...meta, sources: report, rejected, diagnostics, rejectedSamples }, null, 1));
  console.log(JSON.stringify({ ...meta, sources: report, rejected, diagnostics }, null, 1));
  if (health) {
    console.error(`HEALTH CHECK FAILED: ${health}. The website keeps its previous list. Check the sources above.`);
    process.exit(2);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
