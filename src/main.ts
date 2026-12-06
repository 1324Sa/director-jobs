import "./style.css";
import { Capacitor } from "@capacitor/core";
import { Browser } from "@capacitor/browser";
import { STRINGS, type Lang, type Strings } from "./i18n";

type Job = {
  id: string; t: string; c: string; l: string; r: "SA" | "GULF" | "REMOTE" | "INTL"; ci: string | null;
  ty: string; rm: 0 | 1; cat: string; p: string | null; d: string | null; u: string; s: string; v: 0 | 1; sal?: string;
};
type Data = { updated: string; total: number; jobs: Job[] };
type Employer = { g: string; en: string; ar: string; url: string; note?: string; noteAr?: string; kind?: "site"; feed?: boolean };
type Section = { id: string; en: string; ar: string; icon?: string; intro?: string; introAr?: string;
  groups: { id: string; en: string; ar: string }[]; employers: Employer[] };

const LIVE_URL = "https://1324sa.github.io/director-jobs/data/";
const LIVE_ROOT = "https://1324sa.github.io/director-jobs/";
const native = Capacitor.isNativePlatform();
const PAGE = 40;

const CITY_AR: Record<string, string> = {
  Riyadh: "الرياض", Jeddah: "جدة", Makkah: "مكة المكرمة", Madinah: "المدينة المنورة", Dammam: "الدمام",
  Khobar: "الخبر", Dhahran: "الظهران", Jubail: "الجبيل", "Al Ahsa": "الأحساء", Qatif: "القطيف", Yanbu: "ينبع",
  Taif: "الطائف", Tabuk: "تبوك", Abha: "أبها", "Khamis Mushait": "خميس مشيط", Jazan: "جازان", Najran: "نجران",
  Hail: "حائل", Buraidah: "بريدة / القصيم", "Al Kharj": "الخرج", NEOM: "نيوم", "KAEC / Rabigh": "رابغ / مدينة الملك عبدالله",
  "Al Ula": "العلا", "Thuwal (KAUST)": "ثول (كاوست)",
};

const store = {
  get<T>(k: string, fallback: T): T { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fallback; } catch { return fallback; } },
  set(k: string, v: unknown) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked */ } },
};

const state = {
  lang: store.get<Lang>("dj.lang", navigator.language?.startsWith("ar") ? "ar" : "en"),
  data: null as Data | null,
  error: false,
  q: "",
  region: store.get<string>("dj.region", "all"),
  city: "", cat: "", type: "",
  sort: "new" as "new" | "deadline",
  direct: false,
  savedOnly: false,
  saved: new Set<string>(store.get<string[]>("dj.saved", [])),
  savedJobs: store.get<Record<string, Job>>("dj.savedJobs", {}),
  shown: PAGE,
  view: store.get<string>("dj.view", "jobs"),
  sections: null as Section[] | null,
  eq: "",
};

let S: Strings = STRINGS[state.lang];
const app = document.getElementById("app")!;
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const todayStr = () => new Date().toISOString().slice(0, 10);
const dayDiff = (a: string, b: string) => Math.round((Date.parse(a) - Date.parse(b)) / 864e5);
const catName = (c: string) => S.catNames[c] || c;
const typeName = (t: string) => S.typeNames[t] || t;
const cityName = (c: string) => (state.lang === "ar" && CITY_AR[c]) || c;

// ---------- data ----------
async function fetchJSON(url: string) {
  const res = await fetch(`${url}?h=${Math.floor(Date.now() / 36e5)}`, { cache: "no-cache" });
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

async function load() {
  state.error = false;
  render();
  const urls = native ? [LIVE_URL + "jobs.json", "./data/jobs.json"] : ["./data/jobs.json", LIVE_URL + "jobs.json"];
  for (const u of urls) {
    try {
      const d = (await fetchJSON(u)) as Data;
      if (d && Array.isArray(d.jobs)) { state.data = d; render(); return; }
    } catch { /* try next */ }
  }
  state.error = true;
  render();
}

async function loadSections() {
  const tries: [string, (d: any) => Section[] | null][] = [];
  const dir = (d: any) => (Array.isArray(d?.sections) ? d.sections : null);
  const legacy = (d: any) => (Array.isArray(d?.employers) ? [{ id: "employers", en: "Major employers", ar: "كبرى الشركات", icon: "🏢", groups: d.groups, employers: d.employers }] : null);
  const roots = native ? [LIVE_ROOT, "./"] : ["./", LIVE_ROOT];
  for (const r of roots) tries.push([r + "directory.json", dir]);
  for (const r of roots) tries.push([r + "employers.json", legacy]);
  for (const [u, pick] of tries) {
    try {
      const secs = pick(await fetchJSON(u));
      if (secs && secs.length) { state.sections = secs; render(); return; }
    } catch { /* try next */ }
  }
}

// ---------- filtering ----------
function baseFiltered(): Job[] {
  if (!state.data) return [];
  if (state.savedOnly) {
    const live = new Map(state.data.jobs.map((j) => [j.id, j]));
    return [...state.saved].map((id) => live.get(id) || state.savedJobs[id]).filter(Boolean) as Job[];
  }
  const q = state.q.trim().toLowerCase();
  const words = q ? q.split(/\s+/) : [];
  const today = todayStr();
  let list = state.data.jobs.filter((j) => {
    if (j.d && j.d < today) return false;
    if (state.direct && !j.v) return false;
    if (state.cat && j.cat !== state.cat) return false;
    if (state.type && j.ty !== state.type) return false;
    if (words.length) {
      const hay = `${j.t} ${j.c} ${j.l} ${j.ci ? CITY_AR[j.ci] || "" : ""} ${S.catNames[j.cat] || j.cat}`.toLowerCase();
      if (!words.every((w) => hay.includes(w))) return false;
    }
    return true;
  });
  if (state.sort === "deadline") {
    list = [...list].sort((a, b) => (a.d || "9999").localeCompare(b.d || "9999") || (b.p || "").localeCompare(a.p || ""));
  } else {
    list = [...list].sort((a, b) => (b.p || "").localeCompare(a.p || ""));
  }
  return list;
}

function regionFiltered(list: Job[]) {
  if (state.savedOnly) return list;
  return list.filter((j) => (state.region === "all" || j.r === state.region) && (!state.city || j.ci === state.city));
}

// ---------- rendering ----------
function timeAgo(iso: string) {
  const mins = Math.round((Date.now() - Date.parse(iso)) / 6e4);
  const rtf = new Intl.RelativeTimeFormat(state.lang, { numeric: "auto" });
  if (mins < 60) return rtf.format(-mins, "minute");
  if (mins < 1440) return rtf.format(-Math.round(mins / 60), "hour");
  return rtf.format(-Math.round(mins / 1440), "day");
}

function card(j: Job) {
  const today = todayStr();
  const ago = j.p ? dayDiff(today, j.p) : null;
  const posted = ago === null ? "" : ago <= 0 ? S.today : S.daysAgo(ago);
  let deadline = `<span class="dl none">${S.noDeadline}</span>`;
  if (j.d) {
    const left = dayDiff(j.d, today);
    deadline = `<span class="dl ${left <= 7 ? "soon" : ""}">${S.deadline}: ${esc(j.d)} · ${S.daysLeft(left)}</span>`;
  }
  const saved = state.saved.has(j.id);
  const loc = j.ci && state.lang === "ar" ? `${cityName(j.ci)} · ${j.l}` : j.l;
  return `
  <article class="job" data-id="${esc(j.id)}">
    <div class="job-top">
      <div class="job-main">
        <h3 class="title">${esc(j.t)}</h3>
        <div class="company">${esc(j.c)}</div>
      </div>
      <button class="icon save ${saved ? "on" : ""}" data-save="${esc(j.id)}" aria-label="${saved ? S.unsave : S.save}" title="${saved ? S.unsave : S.save}">${saved ? "★" : "☆"}</button>
    </div>
    <div class="chips">
      <span class="chip loc">📍 ${esc(loc)}</span>
      <span class="chip">${esc(typeName(j.ty))}${j.rm && j.r !== "REMOTE" ? ` · ${S.REMOTE}` : ""}</span>
      <span class="chip">${esc(catName(j.cat))}</span>
      ${j.sal ? `<span class="chip sal">💰 ${esc(j.sal)}</span>` : ""}
    </div>
    <div class="job-foot">
      <div class="dates">
        ${posted ? `<span>${S.posted} ${posted}</span>` : ""}
        ${deadline}
        <span class="src ${j.v ? "verified" : ""}">${j.v ? `✔ ${S.employer}` : `${S.via} ${esc(j.s)}`}</span>
      </div>
      <a class="apply" href="${esc(j.u)}" target="_blank" rel="noopener noreferrer" data-apply="${esc(j.id)}">${S.apply} ↗</a>
    </div>
  </article>`;
}

function options(values: string[], current: string, label: string, name: (v: string) => string) {
  return `<option value="">${label}</option>` + values.map((v) => `<option value="${esc(v)}" ${v === current ? "selected" : ""}>${esc(name(v))}</option>`).join("");
}

function sectionView() {
  const d = state.sections?.find((x) => x.id === state.view);
  if (!d) return `<div class="state"><div class="spinner"></div>${S.loading}</div>`;
  const q = state.eq.trim().toLowerCase();
  const ar = state.lang === "ar";
  const match = (e: Employer) => !q || `${e.en} ${e.ar} ${e.note || ""} ${e.noteAr || ""}`.toLowerCase().includes(q);
  const blocks = d.groups.map((g) => {
    const list = d.employers.filter((e) => e.g === g.id && match(e));
    if (!list.length) return "";
    return `
    <section class="emp-group">
      <h2>${esc(ar ? g.ar : g.en)}</h2>
      <div class="emp-grid">
        ${list.map((e) => `
        <a class="emp" href="${esc(e.url)}" target="_blank" rel="noopener noreferrer" data-apply="emp">
          <div class="emp-name">${esc(ar ? e.ar : e.en)}<span>${esc(ar ? e.en : e.ar)}</span></div>
          ${e.note ? `<p>${esc(ar ? e.noteAr || e.note : e.note)}</p>` : ""}
          ${e.feed ? `<span class="emp-feed">✔ ${S.inFeed}</span>` : ""}
          <div class="emp-link">${e.kind === "site" ? S.openSite : S.openCareers} ↗</div>
        </a>`).join("")}
      </div>
    </section>`;
  }).join("");
  return `
  <section class="controls emp-controls">
    <p class="emp-intro">${esc((ar ? d.introAr : d.intro) || S.empIntro)}</p>
    <div class="searchbox">
      <span aria-hidden="true">⌕</span>
      <input id="eq" type="search" placeholder="${S.empSearch}" value="${esc(state.eq)}" autocomplete="off" />
    </div>
  </section>
  <main class="emp-list">${blocks || `<div class="state">${S.empNone}</div>`}</main>`;
}

function render() {
  S = STRINGS[state.lang];
  document.documentElement.lang = state.lang;
  document.documentElement.dir = state.lang === "ar" ? "rtl" : "ltr";
  const focusedId = (document.activeElement as HTMLElement | null)?.id;
  const caret = (document.activeElement as HTMLInputElement | null)?.selectionStart ?? null;

  const base = baseFiltered();
  const list = regionFiltered(base);
  const counts: Record<string, number> = { all: base.length, SA: 0, GULF: 0, REMOTE: 0, INTL: 0 };
  for (const j of base) counts[j.r]++;

  const all = state.data?.jobs || [];
  const cats = [...new Set(all.map((j) => j.cat))].sort((a, b) => (a === "Other" ? 1 : b === "Other" ? -1 : catName(a).localeCompare(catName(b))));
  const types = ["Full-time", "Part-time", "Contract", "Internship"].filter((t) => all.some((j) => j.ty === t));
  const cityCounts = new Map<string, number>();
  for (const j of base) if (j.ci) cityCounts.set(j.ci, (cityCounts.get(j.ci) || 0) + 1);
  const cities = [...cityCounts.keys()].sort((a, b) => cityCounts.get(b)! - cityCounts.get(a)!);

  let body: string;
  if (state.error && !state.data) body = `<div class="state">${S.failed}<br><button class="btn" id="retry">${S.retry}</button></div>`;
  else if (!state.data) body = `<div class="state"><div class="spinner"></div>${S.loading}</div>`;
  else if (!list.length) body = `<div class="state">${state.savedOnly ? S.emptySaved : S.empty}</div>`;
  else body = list.slice(0, state.shown).map(card).join("") + (list.length > state.shown ? `<button class="btn more" id="more">${S.more}</button>` : "");

  const regions = ["all", "SA", "GULF", "REMOTE", "INTL"];
  app.innerHTML = `
  <header class="top">
    <div class="brand">
      <div class="logo" aria-hidden="true">D</div>
      <div>
        <h1>Director <span>Jobs</span></h1>
        <p class="tag">${S.tagline}</p>
      </div>
    </div>
    <div class="top-actions">
      <button class="btn ghost" id="about">${S.about}</button>
      <button class="btn ghost" id="lang">${state.lang === "ar" ? "EN" : "عربي"}</button>
    </div>
  </header>
  <nav class="tabs" role="tablist">
    <button class="tab ${state.view === "jobs" ? "on" : ""}" data-view="jobs" role="tab">${S.tabJobs}</button>
    ${(state.sections || [{ id: "employers", en: S.tabEmployers, ar: S.tabEmployers, icon: "🏢" } as Section]).map((x) =>
      `<button class="tab ${state.view === x.id ? "on" : ""}" data-view="${esc(x.id)}" role="tab">${x.icon ? x.icon + " " : ""}${esc(state.lang === "ar" ? x.ar : x.en)}</button>`).join("")}
  </nav>
  ${state.view !== "jobs" ? sectionView() + '<dialog id="aboutDlg"></dialog>' : `
  <section class="controls">
    <div class="searchbox">
      <span aria-hidden="true">⌕</span>
      <input id="q" type="search" placeholder="${S.search}" value="${esc(state.q)}" autocomplete="off" />
    </div>
    <div class="regions" role="tablist">
      ${regions.map((r) => `<button class="pill ${!state.savedOnly && state.region === r ? "on" : ""}" data-region="${r}">${(S as any)[r]} <b>${(counts[r] || 0).toLocaleString(state.lang)}</b></button>`).join("")}
      <button class="pill saved ${state.savedOnly ? "on" : ""}" id="savedTab">★ ${S.saved} <b>${state.saved.size}</b></button>
    </div>
    <div class="filters">
      ${state.region === "SA" && cities.length && !state.savedOnly ? `<select id="city">${options(cities, state.city, S.anyCity, (c) => `${cityName(c)} (${cityCounts.get(c)})`)}</select>` : ""}
      <select id="cat">${options(cats, state.cat, S.anyCategory, catName)}</select>
      <select id="type">${options(types, state.type, S.anyType, typeName)}</select>
      <select id="sort">
        <option value="new" ${state.sort === "new" ? "selected" : ""}>${S.sortNew}</option>
        <option value="deadline" ${state.sort === "deadline" ? "selected" : ""}>${S.sortDeadline}</option>
      </select>
      <label class="toggle"><input type="checkbox" id="direct" ${state.direct ? "checked" : ""}/> <span>${S.directOnly}</span></label>
    </div>
    <div class="meta">
      <span>${state.data ? S.results(list.length) : ""}</span>
      <span>${state.data ? S.updated(timeAgo(state.data.updated)) : ""}</span>
    </div>
  </section>

  <main class="list">${body}</main>
  <dialog id="aboutDlg"></dialog>`}`;

  if (focusedId) {
    const el = document.getElementById(focusedId) as HTMLInputElement | null;
    if (el) { el.focus(); if (caret !== null && "setSelectionRange" in el && el.type === "search") el.setSelectionRange(caret, caret); }
  }
}

async function showAbout() {
  const dlg = document.getElementById("aboutDlg") as HTMLDialogElement;
  let rows = "";
  try {
    const rep = await fetchJSON((native ? LIVE_URL : "./data/") + "sources.json");
    rows = Object.entries(rep.sources as Record<string, { ok: boolean; found: number; error?: string }>)
      .map(([name, r]) => `<li><span>${esc(name)}</span><span class="${r.ok ? "ok" : "off"}">${r.ok ? r.found.toLocaleString(state.lang) : esc(r.error || "—")}</span></li>`).join("");
  } catch { /* offline */ }
  dlg.innerHTML = `
    <div class="dlg">
      <h2>${S.aboutTitle}</h2>
      <p>${S.aboutBody}</p>
      <h3>${S.safetyTitle}</h3>
      <ul class="safety">${S.safety.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>
      ${rows ? `<h3>${S.sourceReport}</h3><ul class="sources">${rows}</ul>` : ""}
      <button class="btn" id="closeDlg">${S.close}</button>
    </div>`;
  dlg.showModal();
  dlg.querySelector("#closeDlg")!.addEventListener("click", () => dlg.close());
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
}

function toggleSave(id: string) {
  const job = state.data?.jobs.find((j) => j.id === id) || state.savedJobs[id];
  if (state.saved.has(id)) { state.saved.delete(id); delete state.savedJobs[id]; }
  else if (job) { state.saved.add(id); state.savedJobs[id] = job; }
  store.set("dj.saved", [...state.saved]);
  store.set("dj.savedJobs", state.savedJobs);
  render();
}

// ---------- events ----------
let qTimer: number | undefined;
app.addEventListener("input", (e) => {
  const t = e.target as HTMLInputElement;
  if (t.id === "eq") { state.eq = t.value; render(); return; }
  if (t.id === "q") {
    clearTimeout(qTimer);
    qTimer = window.setTimeout(() => { state.q = t.value; state.shown = PAGE; render(); }, 180);
  }
});

app.addEventListener("change", (e) => {
  const t = e.target as HTMLInputElement;
  if (t.id === "city") state.city = t.value;
  else if (t.id === "cat") state.cat = t.value;
  else if (t.id === "type") state.type = t.value;
  else if (t.id === "sort") state.sort = t.value as "new" | "deadline";
  else if (t.id === "direct") state.direct = t.checked;
  else return;
  state.shown = PAGE;
  render();
});

app.addEventListener("click", async (e) => {
  const el = (e.target as HTMLElement).closest("button, a") as HTMLElement | null;
  if (!el) return;
  if (el.dataset.view) {
    state.view = el.dataset.view;
    state.eq = "";
    store.set("dj.view", state.view);
    render(); window.scrollTo({ top: 0 });
  } else if (el.dataset.region) {
    state.region = el.dataset.region; state.savedOnly = false; state.city = ""; state.shown = PAGE;
    store.set("dj.region", state.region); render(); window.scrollTo({ top: 0 });
  } else if (el.id === "savedTab") { state.savedOnly = !state.savedOnly; state.shown = PAGE; render(); }
  else if (el.dataset.save) toggleSave(el.dataset.save);
  else if (el.id === "more") { state.shown += PAGE; render(); }
  else if (el.id === "retry") load();
  else if (el.id === "lang") { state.lang = state.lang === "ar" ? "en" : "ar"; store.set("dj.lang", state.lang); render(); }
  else if (el.id === "about") showAbout();
  else if (el.dataset.apply && native) {
    e.preventDefault();
    await Browser.open({ url: (el as HTMLAnchorElement).href, toolbarColor: "#0a0c10" });
  }
});

if (!native && "serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(() => {});
load();
loadSections();

// ---------- automatic refresh ----------
// New jobs are published every 6 hours. The app fetches them on start, every 30 minutes while open,
// and whenever it comes back to the screen (e.g. reopening it from the phone's recent apps).
let lastRefresh = Date.now();
function refresh(force = false) {
  if (!force && Date.now() - lastRefresh < 5 * 60 * 1000) return;
  lastRefresh = Date.now();
  load();
  loadSections();
}
setInterval(() => { if (document.visibilityState === "visible") refresh(true); }, 30 * 60 * 1000);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") refresh(); });
window.addEventListener("focus", () => refresh());

// ---------- new app version notice (Android) ----------
// New jobs never need a reinstall; only changes to the app itself do. When a newer APK is published, a banner offers it.
declare const __APP_RUN__: number;
async function checkAppUpdate() {
  if (!native || !__APP_RUN__) return;
  try {
    const res = await fetch("https://api.github.com/repos/1324Sa/director-jobs/releases/latest", { headers: { Accept: "application/vnd.github+json" } });
    if (!res.ok) return;
    const rel = await res.json();
    const latest = Number(String(rel.tag_name || "").split(".").pop());
    if (latest > __APP_RUN__) {
      const bar = document.createElement("a");
      bar.className = "update-bar";
      bar.href = "https://github.com/1324Sa/director-jobs/releases/latest/download/DirectorJobs.apk";
      bar.textContent = state.lang === "ar" ? "يتوفر إصدار جديد من التطبيق — اضغط للتحديث" : "A new version of the app is available — tap to update";
      bar.addEventListener("click", (e) => { e.preventDefault(); Browser.open({ url: bar.href, toolbarColor: "#0a0c10" }); });
      document.body.prepend(bar);
    }
  } catch { /* offline */ }
}
checkAppUpdate();
