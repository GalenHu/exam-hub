// Exam Hub: a static, GitHub Pages friendly front end for past exams.
// No build step. Data lives in /data, quizzes in /quizzes.

const PDFJS = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs";
const PDFJS_WORKER = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs";

const app = document.getElementById("app");
const state = { config: null, catalog: null, courses: [], byCode: new Map(), quizzes: [], filter: { q: "", dept: "all", onlyFiles: true } };

/* ---------------- utils ---------------- */
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const md = (s) => esc(s).replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
const fold = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const store = {
  get(k, d) { try { const v = localStorage.getItem("eh:" + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { localStorage.setItem("eh:" + k, JSON.stringify(v)); },
  del(k) { localStorage.removeItem("eh:" + k); },
};
const progress = () => store.get("progress", {});
function setProgress(path, data) { const p = progress(); if (data) p[path] = data; else delete p[path]; store.set("progress", p); }
const fileUrl = (item) => item.local ? item.path.split("/").map(encodeURIComponent).join("/") : rawUrl(item.path);
const rawUrl = (p) => { const s = state.catalog.source; return `https://raw.githubusercontent.com/${s.owner}/${s.repo}/${s.branch}/${p.split("/").map(encodeURIComponent).join("/")}`; };
const ghUrl = (p) => { const s = state.catalog.source; return `https://github.com/${s.owner}/${s.repo}/blob/${s.branch}/${p.split("/").map(encodeURIComponent).join("/")}`; };
const fmtTime = (sec) => { sec = Math.max(0, Math.round(sec)); const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60; return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(s).padStart(2, "0"); };
const KIND_LABEL = { Intra: "Intras", Final: "Finaux", Quiz: "Quiz", TDs: "Travaux dirigés (TD)", TPs: "Travaux pratiques (TP)" };
const kindLabel = (k) => KIND_LABEL[k] || k;
const kindSingle = (k) => ({ Intra: "Intra", Final: "Final", Quiz: "Quiz", TDs: "TD", TPs: "TP" }[k] || k);
const isExamKind = (k) => k === "Intra" || k === "Final" || k === "Quiz";
const DEPT_SHORT = {
  "Génies informatique & logiciel": "Info & Log", "Génie électrique": "Électrique", "Génie mécanique": "Mécanique",
  "Génie civil": "Civil", "Génie chimique": "Chimique", "Génie physique": "Physique",
  "Mathématiques et génie Ind.": "Math & Indus", "Certificats et microprogrammes de 1er cycle": "Certificats", "Autre": "Autre",
};

function tagHtml(t) {
  const cls = t === "Solution" ? "sol" : t === "Aide-mémoire" ? "cheat" : "";
  return `<span class="tag ${cls}">${esc(t)}</span>`;
}
const ICON = {
  search: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>`,
  ext: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M14 4h6v6M20 4l-9 9M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/></svg>`,
  dl: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>`,
  flag: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 21V4M5 4h11l-2 4 2 4H5"/></svg>`,
};

function modal({ title, body, confirm = "Confirmer", cancel = "Annuler" }) {
  return new Promise((resolve) => {
    const el = document.createElement("div");
    el.className = "overlay";
    el.innerHTML = `<div class="modal" role="dialog" aria-modal="true"><h2>${esc(title)}</h2><p>${esc(body)}</p>
      <div class="actions"><button class="btn ghost" data-r="0">${esc(cancel)}</button><button class="btn primary" data-r="1">${esc(confirm)}</button></div></div>`;
    const done = (v) => { el.remove(); document.removeEventListener("keydown", onKey); resolve(v); };
    const onKey = (e) => { if (e.key === "Escape") done(false); };
    el.addEventListener("click", (e) => { if (e.target === el) done(false); const r = e.target.closest("[data-r]"); if (r) done(r.dataset.r === "1"); });
    document.addEventListener("keydown", onKey);
    document.body.append(el);
    el.querySelector(".btn.primary").focus();
  });
}

/* ---------------- data ---------------- */
async function load() {
  const j = (u) => fetch(u).then((r) => { if (!r.ok) throw new Error(u + " " + r.status); return r.json(); });
  const [config, catalog, poly, quizzes] = await Promise.all([
    j("data/config.json"), j("data/catalog.json"), j("data/poly-courses.json").catch(() => ({})), j("quizzes/index.json").catch(() => []),
  ]);
  Object.assign(state, { config, catalog, quizzes });
  const map = new Map();
  for (const [code, info] of Object.entries(poly)) map.set(code, { code, name: info.name, dept: info.dept, moodle: info.url, items: [], counts: {} });
  for (const c of catalog.courses) {
    const base = map.get(c.code) || { code: c.code, name: null, dept: null, moodle: null };
    map.set(c.code, { ...base, items: c.items, counts: c.counts, prefix: c.dept });
  }
  for (const c of map.values()) {
    c.name = c.name || config.courseNames?.[c.code] || "";
    if (!c.dept) c.dept = c.prefix === "INF" || c.prefix === "LOG" ? "Génies informatique & logiciel" : c.prefix === "MTH" ? "Mathématiques et génie Ind." : "Autre";
    c.quizzes = quizzes.filter((q) => q.course === c.code);
    c.examCount = (c.counts.Intra || 0) + (c.counts.Final || 0);
    c.fileCount = c.items.length;
    c.hay = fold(`${c.code} ${c.name}`);
  }
  state.courses = [...map.values()].sort((a, b) => a.code.localeCompare(b.code));
  state.byCode = map;
  document.getElementById("foot").innerHTML =
    `Fichiers de <a href="https://github.com/${esc(catalog.source.owner)}/${esc(catalog.source.repo)}" target="_blank" rel="noopener">${esc(catalog.source.owner)}/${esc(catalog.source.repo)}</a> · Liste des cours : <a href="https://moodle.examen.polymtl.ca" target="_blank" rel="noopener">Moodle Examen</a> · Index mis à jour le ${new Date(catalog.generatedAt).toLocaleDateString("fr-CA")}`;
}

function findItem(path) {
  const code = path.split("/")[path.startsWith("exams/") ? 2 : 1];
  const course = state.byCode.get(code);
  const item = course?.items.find((i) => i.path === path);
  return { course, item };
}
// Pair "Q" files with their "S" solutions (same kind, sub-folder and session).
function solutionsFor(course, item) {
  if (!item.season) return [];
  return course.items.filter((o) => o !== item && o.kind === item.kind && o.sub === item.sub && o.season === item.season && o.year === item.year && o.tags.includes("Solution"));
}
const isSolutionOnly = (i) => i.tags.includes("Solution") && !i.tags.includes("Questions");

/* ---------------- router ---------------- */
let cleanup = null;
function route() {
  if (cleanup) { cleanup(); cleanup = null; }
  const hash = location.hash.slice(1) || "/";
  const [, view, ...rest] = hash.split("/");
  const arg = decodeURIComponent(rest.join("/"));
  document.querySelectorAll(".topnav a").forEach((a) => a.classList.toggle("active", a.getAttribute("href") === "#/" + (view || "")));
  document.body.classList.toggle("in-room", view === "x");
  document.getElementById("foot").hidden = view === "x";
  window.scrollTo(0, 0);
  if (!view) return renderHome();
  if (view === "c") return renderCourse(arg.split("/")[0], arg.split("/")[1]);
  if (view === "x") return renderRoom(arg);
  if (view === "quizzes") return renderQuizList();
  if (view === "q") return arg.endsWith("/examen") ? renderQuiz(arg.slice(0, -7)) : renderPractice(arg);
  if (view === "progress") return renderProgress();
  app.innerHTML = `<div class="wrap"><div class="empty">Page introuvable. <a href="#/">Retour à l’accueil</a></div></div>`;
}

/* ---------------- home ---------------- */
function renderHome() {
  const f = state.filter;
  const withFiles = state.courses.filter((c) => c.fileCount || c.quizzes.length);
  const depts = [...new Set(state.courses.map((c) => c.dept))].sort((a, b) => { const o = Object.keys(DEPT_SHORT), ia = o.indexOf(a), ib = o.indexOf(b); return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b); });
  const totalExams = withFiles.reduce((n, c) => n + c.examCount, 0);
  app.innerHTML = `<div class="wrap">
    <section class="hero">
      <div>
        <div class="eyebrow">Polytechnique Montréal · anciens examens</div>
        <h1>Tous les intras et finaux,<br/>au même endroit.</h1>
        <p class="lede">Choisis un cours, ouvre un ancien examen, lance le chrono. Tes notes, ton temps et tes résultats restent dans ce navigateur.</p>
      </div>
      <div class="hero-stats">
        <div class="stat"><b>${totalExams}</b><span>intras et finaux</span></div>
        <div class="stat"><b>${withFiles.length}</b><span>cours avec fichiers</span></div>
        <div class="stat"><b>${state.courses.length}</b><span>cours répertoriés</span></div>
      </div>
    </section>
    <div class="toolbar">
      <label class="search">${ICON.search}<input id="q" type="search" placeholder="Cherche un sigle ou un nom de cours (INF1015, réseaux…)" value="${esc(f.q)}" autocomplete="off" /><kbd>/</kbd></label>
    </div>
    <div class="toolbar">
      <div class="chips" id="depts">
        <button class="chip" data-d="all" aria-pressed="${f.dept === "all"}">Tous</button>
        ${depts.map((d) => `<button class="chip" data-d="${esc(d)}" aria-pressed="${f.dept === d}">${esc(DEPT_SHORT[d] || d)}</button>`).join("")}
      </div>
      <button class="chip" id="only" aria-pressed="${f.onlyFiles}" style="margin-left:auto">Seulement les cours avec fichiers</button>
    </div>
    <div id="results"></div>
  </div>`;
  const q = app.querySelector("#q");
  const draw = () => {
    const terms = fold(f.q).split(/\s+/).filter(Boolean);
    const list = state.courses.filter((c) =>
      (!f.onlyFiles || c.fileCount || c.quizzes.length) && (f.dept === "all" || c.dept === f.dept) && terms.every((t) => c.hay.includes(t)));
    const prog = progress();
    app.querySelector("#results").innerHTML = list.length
      ? `<div class="grid">${list.map((c) => courseCard(c, prog)).join("")}</div>`
      : `<div class="empty">Aucun cours trouvé. ${f.onlyFiles ? `Essaie de désactiver « Seulement les cours avec fichiers ».` : ""}</div>`;
  };
  q.addEventListener("input", () => { f.q = q.value; draw(); });
  app.querySelector("#depts").addEventListener("click", (e) => {
    const b = e.target.closest("[data-d]"); if (!b) return;
    f.dept = b.dataset.d;
    app.querySelectorAll("#depts .chip").forEach((c) => c.setAttribute("aria-pressed", c === b));
    draw();
  });
  app.querySelector("#only").addEventListener("click", (e) => { f.onlyFiles = !f.onlyFiles; e.currentTarget.setAttribute("aria-pressed", f.onlyFiles); draw(); });
  const onKey = (e) => { if (e.key === "/" && document.activeElement !== q) { e.preventDefault(); q.focus(); } };
  document.addEventListener("keydown", onKey);
  cleanup = () => document.removeEventListener("keydown", onKey);
  draw();
}
function courseCard(c, prog) {
  const exams = c.items.filter((i) => i.kind === "Intra" || i.kind === "Final");
  const done = exams.filter((i) => prog[i.path]).length;
  const counts = [["Intra", "intra"], ["Final", "final"]].filter(([k]) => c.counts[k]).map(([k, l]) => `<span class="count"><b>${c.counts[k]}</b> ${l}</span>`);
  const other = c.fileCount - c.examCount;
  if (other > 0) counts.push(`<span class="count"><b>${other}</b> autres</span>`);
  if (c.quizzes.length) counts.push(`<span class="count"><b>${c.quizzes.length}</b> quiz</span>`);
  if (!counts.length) counts.push(`<span class="count faint">Aucun fichier</span>`);
  return `<a class="card" href="#/c/${encodeURIComponent(c.code)}">
    <div class="card-top"><span class="code">${esc(c.code)}</span>${done ? `<span class="tag done">${done}/${exams.length} faits</span>` : ""}</div>
    <div class="name">${esc(c.name || "—")}</div>
    ${exams.length ? `<div class="meter" title="${done} sur ${exams.length} pratiqués"><i style="width:${(done / exams.length) * 100}%"></i></div>` : ""}
    <div class="counts">${counts.join("")}</div>
  </a>`;
}

/* ---------------- course ---------------- */
function renderCourse(code, tabArg) {
  const c = state.byCode.get(code);
  if (!c) { app.innerHTML = `<div class="wrap"><div class="empty">Cours « ${esc(code)} » introuvable. <a href="#/">Retour aux cours</a></div></div>`; return; }
  const kinds = [...new Set(c.items.map((i) => i.kind))];
  const tabs = kinds.map((k) => ({ id: k, label: kindLabel(k), n: c.counts[k] }));
  if (c.quizzes.length) tabs.push({ id: "practice", label: "Quiz de pratique", n: c.quizzes.length });
  const active = tabs.find((t) => t.id === tabArg)?.id || tabs[0]?.id;
  const s = state.catalog.source;
  const links = [
    c.moodle && `<a class="btn sm" href="${esc(c.moodle)}" target="_blank" rel="noopener">Moodle Examen ${ICON.ext}</a>`,
    ...(state.config.externalLinks || []).map((l) => `<a class="btn sm" href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)} ${ICON.ext}</a>`),
    c.fileCount && `<a class="btn sm ghost" href="https://github.com/${esc(s.owner)}/${esc(s.repo)}/tree/${esc(s.branch)}/${esc(c.prefix)}/${esc(c.code)}" target="_blank" rel="noopener">Dossier source ${ICON.ext}</a>`,
  ].filter(Boolean).join("");
  app.innerHTML = `<div class="wrap">
    <div class="crumbs"><a href="#/">Cours</a><span>/</span><span>${esc(c.code)}</span></div>
    <div class="course-head">
      <div><div class="eyebrow">${esc(c.dept)}</div><h1>${esc(c.code)}</h1><p class="lede">${esc(c.name)}</p></div>
      <div class="side-note">${links}</div>
    </div>
    ${tabs.length ? `<div class="tabs" role="tablist">${tabs.map((t) => `<button class="tab" role="tab" data-t="${esc(t.id)}" aria-selected="${t.id === active}">${esc(t.label)}<span class="n">${t.n}</span></button>`).join("")}</div>
    <div id="tabbody"></div>`
    : `<div class="empty">Aucun fichier pour ce cours pour l’instant.${c.moodle ? ` Consulte <a href="${esc(c.moodle)}" target="_blank" rel="noopener" style="text-decoration:underline">sa page Moodle Examen</a>.` : ""}</div>`}
  </div>`;
  if (!tabs.length) return;
  const body = app.querySelector("#tabbody");
  const draw = (t) => {
    history.replaceState(null, "", `#/c/${encodeURIComponent(code)}/${encodeURIComponent(t)}`);
    app.querySelectorAll(".tab").forEach((b) => b.setAttribute("aria-selected", b.dataset.t === t));
    if (t === "practice") { body.innerHTML = `<div class="list">${c.quizzes.map(quizRow).join("")}</div>`; return; }
    const items = c.items.filter((i) => i.kind === t);
    const groups = new Map();
    for (const i of items) { const g = i.sub || ""; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(i); }
    const prog = progress();
    body.innerHTML = [...groups].map(([g, list]) => `${g ? `<div class="group-label">${esc(g)}</div>` : ""}<div class="list">${list
      .filter((i) => !(isSolutionOnly(i) && list.some((o) => o !== i && o.season === i.season && o.year === i.year && !isSolutionOnly(o))))
      .map((i) => itemRow(c, i, prog)).join("")}</div>`).join("");
  };
  app.querySelector(".tabs").addEventListener("click", (e) => { const b = e.target.closest("[data-t]"); if (b) draw(b.dataset.t); });
  draw(active);
}
function itemRow(c, i, prog) {
  const p = prog[i.path];
  const sols = isSolutionOnly(i) ? [] : solutionsFor(c, i);
  const href = `#/x/${encodeURIComponent(i.path)}`;
  const variant = i.season && i.variant && !i.tags.length ? `<span class="row-sub">${esc(i.variant)}</span>` : "";
  const primary = isExamKind(i.kind) && !isSolutionOnly(i) && !i.tags.includes("Aide-mémoire") && !i.tags.includes("Résumé") ? "Commencer" : "Ouvrir";
  return `<div class="row">
    <div class="row-main">
      <a class="row-title" href="${href}">${esc(i.label)}</a>
      ${variant}${i.tags.map(tagHtml).join("")}
      ${p ? `<span class="tag done">${p.score != null && p.score !== "" ? esc(p.score) + "%" : "Fait"}</span>` : ""}
      <span class="row-sub">${i.ext.toUpperCase()}${i.size ? " · " + Math.max(1, Math.round(i.size / 1024)) + " KB" : ""}</span>
    </div>
    <div class="row-actions">
      ${sols.map((s, n) => `<a class="btn sm ghost" href="#/x/${encodeURIComponent(s.path)}">Solution${sols.length > 1 ? " " + (n + 1) : ""}</a>`).join("")}
      <a class="btn sm ${primary === "Commencer" ? "primary" : ""}" href="${href}">${primary}</a>
    </div>
  </div>`;
}
function quizRow(q) {
  const best = store.get("quizbest:" + q.id, null);
  return `<div class="row">
    <div class="row-main"><a class="row-title" href="#/q/${encodeURIComponent(q.id)}">${esc(q.title)}</a>
      <span class="tag">${q.count} questions</span>
      ${best != null ? `<span class="tag done">Meilleur : ${best} %</span>` : ""}</div>
    <div class="row-actions"><a class="btn sm ghost" href="#/q/${encodeURIComponent(q.id)}/examen">Mode examen</a><a class="btn sm primary" href="#/q/${encodeURIComponent(q.id)}">S’entraîner</a></div>
  </div>`;
}

/* ---------------- exam room ---------------- */
let pdfjsPromise = null;
function getPdfjs() {
  if (!pdfjsPromise) pdfjsPromise = import(PDFJS).then((m) => { m.GlobalWorkerOptions.workerSrc = PDFJS_WORKER; return m; });
  return pdfjsPromise;
}
const fmtPts = (x) => (Math.round(x * 100) / 100).toLocaleString("fr-CA");
const GRADES = [{ v: 1, label: "Bonne", cls: "good" }, { v: 0.5, label: "Partielle", cls: "half" }, { v: 0, label: "Mauvaise", cls: "bad" }];

// A PDF/text/image viewer that can switch between documents (énoncé ↔ solution).
function createViewer(host) {
  let zoom = store.get("zoom", 1), dim = store.get("dim", false), doc = null, observer = null, disposed = false, token = 0, current = null;
  const pageEls = () => [...host.querySelectorAll(".page")];
  async function layout() {
    observer?.disconnect();
    const first = await doc.getPage(1);
    const vp1 = first.getViewport({ scale: 1 });
    const avail = Math.min(host.clientWidth - 32, 900) * zoom;
    host.innerHTML = "";
    const done = new Set();
    const d = doc;
    observer = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting && !done.has(e.target)) { done.add(e.target); draw(e.target); }
    }, { root: host.parentElement, rootMargin: "800px 0px" });
    for (let n = 1; n <= doc.numPages; n++) {
      const wrap = document.createElement("div");
      wrap.className = "page" + (dim ? " dim" : "");
      wrap.dataset.n = n;
      wrap.style.width = avail + "px";
      wrap.style.aspectRatio = `${vp1.width} / ${vp1.height}`;
      host.append(wrap);
      const num = document.createElement("div"); num.className = "page-num"; num.textContent = `${n} / ${doc.numPages}`; host.append(num);
      observer.observe(wrap);
    }
    async function draw(wrap) {
      const page = await d.getPage(Number(wrap.dataset.n));
      if (disposed || d !== doc) return;
      const vp0 = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale: (avail / vp0.width) * Math.min(window.devicePixelRatio || 1, 2) });
      const canvas = document.createElement("canvas");
      canvas.width = vp.width; canvas.height = vp.height;
      wrap.style.aspectRatio = `${vp0.width} / ${vp0.height}`;
      await page.render({ canvasContext: canvas.getContext("2d"), viewport: vp }).promise;
      wrap.replaceChildren(canvas);
    }
  }
  async function open(item) {
    const my = ++token;
    current = item;
    const url = fileUrl(item);
    observer?.disconnect();
    if (doc) { doc.destroy(); doc = null; }
    host.innerHTML = `<div class="loading"><div class="spinner"></div>Chargement du ${esc(item.ext.toUpperCase())}…</div>`;
    try {
      if (item.ext === "pdf") {
        const pdfjs = await getPdfjs();
        const d = await pdfjs.getDocument({ url }).promise;
        if (my !== token || disposed) { d.destroy(); return null; }
        doc = d;
        await layout();
        return doc;
      }
      if (["txt", "md"].includes(item.ext)) {
        const text = await fetch(url).then((r) => r.text());
        if (my === token) host.innerHTML = `<div class="textdoc">${esc(text)}</div>`;
      } else if (["png", "jpg"].includes(item.ext)) {
        host.innerHTML = `<div class="page" style="width:min(900px,100%)"><img src="${esc(url)}" alt="${esc(item.label)}" style="width:100%;display:block"/></div>`;
      } else {
        host.innerHTML = `<div class="empty" style="max-width:520px">Ce fichier ${esc(item.ext.toUpperCase())} ne peut pas être affiché ici.<br/><br/><a class="btn primary" href="${esc(url)}" download>${ICON.dl} Télécharger</a></div>`;
      }
    } catch (err) {
      console.error(err);
      if (my === token) host.innerHTML = `<div class="empty" style="max-width:520px">Impossible de charger ce fichier (${esc(err.message || err)}).<br/><br/><a class="btn" href="${esc(url)}" target="_blank" rel="noopener">Ouvrir le fichier ${ICON.ext}</a></div>`;
    }
    return null;
  }
  let rt;
  const onResize = () => { clearTimeout(rt); rt = setTimeout(() => doc && layout(), 250); };
  window.addEventListener("resize", onResize);
  return {
    open,
    get item() { return current; },
    zoom(dz) { zoom = Math.min(2.5, Math.max(0.5, zoom + dz)); store.set("zoom", zoom); if (doc) layout(); },
    toggleDim() { dim = !dim; store.set("dim", dim); pageEls().forEach((p) => p.classList.toggle("dim", dim)); },
    goTo(n) { const el = host.querySelector(`.page[data-n="${n}"]`); if (el) host.parentElement.scrollTo({ top: el.offsetTop - 64, behavior: "smooth" }); },
    destroy() { disposed = true; observer?.disconnect(); window.removeEventListener("resize", onResize); doc?.destroy(); },
  };
}

function renderRoom(path) {
  const { course, item } = findItem(path);
  if (!item) { app.innerHTML = `<div class="wrap"><div class="empty">Fichier introuvable. <a href="#/">Retour aux cours</a></div></div>`; return; }
  const exam = isExamKind(item.kind) && !isSolutionOnly(item) && !item.tags.includes("Aide-mémoire") && !item.tags.includes("Résumé") && item.ext === "pdf";
  const sols = solutionsFor(course, item);
  const backTab = `#/c/${encodeURIComponent(course.code)}/${encodeURIComponent(item.kind)}`;
  app.innerHTML = `<div class="room">
    <div class="viewer" id="viewer">
      <div class="viewer-bar">
        <div style="display:flex;gap:10px;align-items:center;min-width:0">
          <a class="btn sm ghost" href="${backTab}">← ${esc(course.code)}</a>
          <span class="title">${esc(kindSingle(item.kind))} · ${esc(item.label)}</span>
          <div class="seg" id="docs"></div>
        </div>
        <div style="display:flex;gap:4px">
          <button class="btn sm ghost" id="zout" title="Zoom arrière">−</button>
          <button class="btn sm ghost" id="zin" title="Zoom avant">+</button>
          <button class="btn sm ghost" id="dim" title="Pages sombres">◐</button>
          <a class="btn sm ghost" id="dl" href="${esc(fileUrl(item))}" download title="Télécharger">${ICON.dl}</a>
        </div>
      </div>
      <div class="pages" id="pages"></div>
    </div>
    <aside class="panel" id="panel"></aside>
  </div>`;
  const viewer = createViewer(app.querySelector("#pages"));
  app.querySelector("#zin").addEventListener("click", () => viewer.zoom(0.15));
  app.querySelector("#zout").addEventListener("click", () => viewer.zoom(-0.15));
  app.querySelector("#dim").addEventListener("click", () => viewer.toggleDim());
  const docTabs = (showSols) => {
    const list = [item, ...(showSols ? sols : [])];
    app.querySelector("#docs").innerHTML = list.length > 1 ? list.map((d, i) => `<button class="seg-btn" data-doc="${i}" aria-pressed="${viewer.item === d || (!viewer.item && i === 0)}">${i === 0 ? "Énoncé" : "Solution" + (sols.length > 1 ? " " + i : "")}</button>`).join("") : "";
    app.querySelectorAll("[data-doc]").forEach((b) => b.addEventListener("click", () => {
      const d = list[Number(b.dataset.doc)];
      app.querySelectorAll("[data-doc]").forEach((x) => x.setAttribute("aria-pressed", x === b));
      app.querySelector("#dl").href = fileUrl(d);
      viewer.open(d);
    }));
  };
  const firstLoad = viewer.open(item);
  let teardown = () => {};
  cleanup = () => { teardown(); viewer.destroy(); };
  if (exam) teardown = moodleSheet({ path, course, item, sols, viewer, firstLoad, docTabs });
  else { docTabs(true); teardown = notesPanel({ path, course, item, sols }); }
}

// Plain panel for solutions, cheat sheets, TDs…: scratch notes + links.
function notesPanel({ path, course, item, sols }) {
  const panel = app.querySelector("#panel");
  const p = progress()[path];
  const siblings = course.items.filter((o) => o.kind === item.kind && o !== item && !sols.includes(o)).slice(0, 8);
  panel.innerHTML = `
    <section>
      <h3>Brouillon <span class="faint" id="saved" style="font-size:12px;font-weight:400"></span></h3>
      <textarea class="notes" id="notes" placeholder="Tes notes ici. Sauvegardé automatiquement dans ce navigateur."></textarea>
    </section>
    <section>
      <h3>Suivi</h3>
      <button class="btn sm ${p ? "" : "primary"}" id="done">${p ? "Lu ✓" : "Marquer comme lu"}</button>
    </section>
    ${siblings.length ? `<section><h3>Autres ${esc(kindLabel(item.kind).toLowerCase())}</h3><div class="related">${siblings.map((s) => `<a href="#/x/${encodeURIComponent(s.path)}"><span>${esc(s.label)} ${s.tags.map((t) => `<span class="faint">· ${esc(t)}</span>`).join("")}</span><span>→</span></a>`).join("")}</div></section>` : ""}`;
  const notes = panel.querySelector("#notes");
  notes.value = store.get("notes:" + path, "");
  let nt;
  notes.addEventListener("input", () => { clearTimeout(nt); nt = setTimeout(() => { store.set("notes:" + path, notes.value); panel.querySelector("#saved").textContent = "sauvegardé"; }, 400); });
  panel.querySelector("#done").addEventListener("click", (e) => {
    const cur = progress()[path];
    setProgress(path, cur ? null : { score: null, at: Date.now(), code: course.code, label: item.label, kind: item.kind });
    e.currentTarget.textContent = cur ? "Marquer comme lu" : "Lu ✓";
    e.currentTarget.classList.toggle("primary", !!cur);
  });
  return () => { clearTimeout(nt); store.set("notes:" + path, notes.value); };
}

// Moodle-style answer sheet next to the real exam PDF.
function moodleSheet({ path, course, item, sols, viewer, firstLoad, docTabs }) {
  const panel = app.querySelector("#panel");
  const attKey = "att:" + path, histKey = "hist:" + path, detKey = "det:" + path;
  const defDur = state.config.durations?.[item.kind] || 120;
  const newAttempt = (det) => ({
    n: det?.questions.length || 0, points: Object.fromEntries((det?.questions || []).map((q) => [q.n, q.points])),
    pages: Object.fromEntries((det?.questions || []).map((q) => [q.n, q.page])),
    answers: {}, flags: {}, grades: {}, cur: 1, submitted: false, dur: defDur, elapsed: 0, runningSince: null, peeked: false,
  });
  let det = store.get(detKey, null);
  let a = store.get(attKey, null);
  // Older saved timer/notes from the first version of the room.
  if (!a) {
    a = newAttempt(det);
    const oldTimer = store.get("timer:" + path, null);
    if (oldTimer) Object.assign(a, { dur: oldTimer.dur, elapsed: oldTimer.elapsed, runningSince: oldTimer.runningSince });
    const oldNotes = store.get("notes:" + path, "");
    if (oldNotes) a.answers.general = oldNotes;
  }
  let tick = null, detecting = !det;
  const save = () => store.set(attKey, a);
  const elapsed = () => a.elapsed + (a.runningSince ? (Date.now() - a.runningSince) / 1000 : 0);
  const pts = (n) => a.points[n] ?? null;
  const hasPoints = () => a.n > 0 && Array.from({ length: a.n }, (_, i) => pts(i + 1)).every((x) => x != null);
  const weight = (n) => (hasPoints() ? pts(n) : 1);
  const totalW = () => Array.from({ length: a.n }, (_, i) => weight(i + 1)).reduce((s, x) => s + x, 0);
  const scoreW = () => Array.from({ length: a.n }, (_, i) => (a.grades[i + 1] ?? 0) * weight(i + 1)).reduce((s, x) => s + x, 0);
  const pct = () => (totalW() ? Math.round((scoreW() / totalW()) * 100) : 0);
  const answered = (n) => !!(a.answers[n] && String(a.answers[n]).trim());

  function draw() {
    const n = a.cur, sub = a.submitted;
    const left = a.dur * 60 - elapsed();
    const graded = Object.keys(a.grades).filter((k) => k !== "general" && Number(k) <= a.n).length;
    const hist = store.get(histKey, []);
    docTabs(sub || a.peeked);
    panel.innerHTML = `
      ${sub ? `<section class="result-sec">
          <div class="eyebrow">Résultat${graded < a.n ? ` · ${a.n - graded} à corriger` : ""}</div>
          <div class="result-line"><span class="big">${pct()} %</span><span class="muted">${hasPoints() ? `${fmtPts(scoreW())} / ${fmtPts(totalW())} pts` : `${fmtPts(scoreW())} / ${a.n}`}</span></div>
          <div class="progress-bar"><i style="width:${pct()}%"></i></div>
          <div class="faint" style="font-size:13px">Temps : ${fmtTime(a.elapsed)}${sols.length ? "" : " · aucune solution dans le dépôt, corrige avec tes notes de cours"}</div>
        </section>`
      : `<section>
          <h3>Minuterie <span class="faint mono" id="tmode"></span></h3>
          <div class="progress-bar"><i id="tbar" style="width:0%"></i></div>
          <div class="timer" id="tclock">${fmtTime(left)}</div>
          <div class="timer-ctl">
            <button class="btn sm primary" id="tstart">Démarrer</button>
            <button class="btn sm" id="treset">Réinitialiser</button>
            <select id="tdur" aria-label="Durée">${[...new Set([30, 60, 90, 120, 150, 180, a.dur])].sort((x, y) => x - y).map((m) => `<option value="${m}" ${m === a.dur ? "selected" : ""}>${m >= 60 ? fmtPts(m / 60) + " h" : m + " min"}</option>`).join("")}</select>
          </div>
        </section>`}
      <section>
        <h3>Navigation du test ${!sub ? `<span class="qcount"><button class="btn sm ghost" id="qminus" title="Retirer une question" ${a.n <= 1 ? "disabled" : ""}>−</button><span class="mono">${a.n}</span><button class="btn sm ghost" id="qplus" title="Ajouter une question">+</button></span>` : ""}</h3>
        ${detecting ? `<div class="faint" style="font-size:13px;display:flex;gap:8px;align-items:center"><div class="spinner" style="width:14px;height:14px;border-width:2px"></div>Lecture des questions du PDF…</div>`
          : a.n ? `<div class="dots">${Array.from({ length: a.n }, (_, i) => {
              const k = i + 1, g = a.grades[k];
              const cls = [k === n && "current", answered(k) && "answered", a.flags[k] && "flagged", sub && g != null && (g === 1 ? "good" : g === 0 ? "bad" : "half")].filter(Boolean).join(" ");
              return `<button class="dot ${cls}" data-q="${k}" aria-label="Question ${k}">${k}</button>`;
            }).join("")}</div>
            ${det && !det.questions.length && !sub ? `<div class="faint" style="font-size:12.5px">Questions non détectées dans ce PDF${det.scanned ? " (document scanné)" : ""} : ajuste le nombre avec − / +.</div>` : ""}`
          : `<div class="faint" style="font-size:13px">Combien de questions dans cet examen ? Ajoute-les avec +.</div>`}
      </section>
      ${a.n ? `<section class="qsheet">
        <div class="qsheet-head">
          <div><b>Question ${n}</b> ${pts(n) != null ? `<span class="faint">· ${fmtPts(pts(n))} pt${pts(n) > 1 ? "s" : ""}</span>` : ""}</div>
          <div style="display:flex;gap:4px">
            ${a.pages[n] ? `<button class="btn sm ghost" id="goto" title="Aller à la page ${a.pages[n]}">p. ${a.pages[n]}</button>` : ""}
            ${!sub ? `<button class="btn sm ghost" id="flag" aria-pressed="${!!a.flags[n]}">${ICON.flag} ${a.flags[n] ? "Marquée" : "Marquer"}</button>` : ""}
          </div>
        </div>
        <textarea class="notes answer" id="answer" placeholder="${sub ? "Aucune réponse" : "Ta réponse à la question " + n + "…"}" ${sub ? "readonly" : ""}>${esc(a.answers[n] || "")}</textarea>
        ${!sub ? `<label class="pts-edit faint">Barème <input type="number" min="0" step="0.25" id="ptsin" value="${pts(n) ?? ""}" placeholder="?" /> pts</label>` : ""}
        ${sub ? `<div class="grade-row" role="radiogroup" aria-label="Correction">${GRADES.map((g) => `<button class="grade ${g.cls}" data-g="${g.v}" aria-pressed="${a.grades[n] === g.v}">${g.label}</button>`).join("")}</div>` : ""}
        <div class="qnav" style="margin-top:12px">
          <button class="btn sm" id="qprev" ${n <= 1 ? "disabled" : ""}>← Précédente</button>
          <button class="btn sm" id="qnext" ${n >= a.n ? "disabled" : ""}>Suivante →</button>
        </div>
      </section>` : ""}
      <section>
        ${sub ? `<button class="btn" id="again" style="width:100%">Nouvelle tentative</button>`
          : `<button class="btn primary" id="finish" style="width:100%" ${a.n ? "" : "disabled"}>Terminer la tentative…</button>
             ${sols.length && !a.peeked ? `<button class="btn sm ghost" id="peek" style="width:100%;margin-top:6px">Voir la solution maintenant</button>` : ""}`}
      </section>
      ${hist.length ? `<section><h3>Tentatives</h3><div class="related">${hist.slice().reverse().slice(0, 6).map((h, i) => `<div class="hist"><span>#${hist.length - i} · ${new Date(h.at).toLocaleDateString("fr-CA")}</span><span class="mono">${h.pct} %${h.time ? " · " + fmtTime(h.time) : ""}</span></div>`).join("")}</div></section>` : ""}
      ${!sub ? `<section><h3>Brouillon général</h3><textarea class="notes" id="general" style="min-height:120px" placeholder="Calculs, idées… sauvegardé automatiquement.">${esc(a.answers.general || "")}</textarea></section>` : ""}`;
    wire();
  }

  function paintTimer() {
    const $ = (s) => panel.querySelector(s);
    if (!$("#tclock")) return;
    const total = a.dur * 60, left = total - elapsed();
    $("#tclock").textContent = left >= 0 ? fmtTime(left) : "+" + fmtTime(-left);
    $("#tclock").classList.toggle("low", left < 10 * 60 && !!(a.runningSince || a.elapsed));
    $("#tbar").style.width = Math.min(100, (elapsed() / total) * 100) + "%";
    $("#tstart").textContent = a.runningSince ? "Pause" : a.elapsed ? "Reprendre" : "Démarrer";
    $("#tmode").textContent = left < 0 ? "temps dépassé" : a.runningSince ? "en cours" : a.elapsed ? "en pause" : "";
  }

  function wire() {
    const $ = (s) => panel.querySelector(s);
    const go = (k) => { a.cur = Math.min(Math.max(1, k), a.n); save(); draw(); if (a.pages[a.cur] && viewer.item === item) viewer.goTo(a.pages[a.cur]); };
    panel.querySelector(".dots")?.addEventListener("click", (e) => { const d = e.target.closest("[data-q]"); if (d) go(Number(d.dataset.q)); });
    $("#qprev")?.addEventListener("click", () => go(a.cur - 1));
    $("#qnext")?.addEventListener("click", () => go(a.cur + 1));
    $("#goto")?.addEventListener("click", () => viewer.goTo(a.pages[a.cur]));
    $("#flag")?.addEventListener("click", () => { a.flags[a.cur] = !a.flags[a.cur]; save(); draw(); });
    $("#qplus")?.addEventListener("click", () => { a.n++; save(); draw(); });
    $("#qminus")?.addEventListener("click", () => { a.n = Math.max(1, a.n - 1); a.cur = Math.min(a.cur, a.n); save(); draw(); });
    $("#answer")?.addEventListener("input", (e) => { a.answers[a.cur] = e.target.value; save(); panel.querySelector(`.dot[data-q="${a.cur}"]`)?.classList.toggle("answered", !!e.target.value.trim()); });
    $("#general")?.addEventListener("input", (e) => { a.answers.general = e.target.value; save(); });
    $("#ptsin")?.addEventListener("change", (e) => { const v = e.target.value === "" ? null : Math.max(0, Number(e.target.value)); a.points[a.cur] = v; save(); draw(); });
    panel.querySelectorAll("[data-g]").forEach((b) => b.addEventListener("click", () => {
      const v = Number(b.dataset.g);
      if (a.grades[a.cur] === v) delete a.grades[a.cur]; else a.grades[a.cur] = v;
      save(); recordResult();
      const allGraded = Array.from({ length: a.n }, (_, i) => a.grades[i + 1] != null).every(Boolean);
      if (a.grades[a.cur] != null && a.cur < a.n && !allGraded) a.cur++;
      draw();
    }));
    $("#tstart")?.addEventListener("click", () => { if (a.runningSince) { a.elapsed = elapsed(); a.runningSince = null; } else a.runningSince = Date.now(); save(); paintTimer(); });
    $("#treset")?.addEventListener("click", async () => {
      if ((a.elapsed || a.runningSince) && !(await modal({ title: "Réinitialiser la minuterie ?", body: "Le temps écoulé sera effacé. Tes réponses sont conservées.", confirm: "Réinitialiser" }))) return;
      a.elapsed = 0; a.runningSince = null; save(); paintTimer();
    });
    $("#tdur")?.addEventListener("change", (e) => { a.dur = Number(e.target.value); save(); paintTimer(); });
    $("#peek")?.addEventListener("click", async () => {
      if (!(await modal({ title: "Voir la solution ?", body: "Elle sera disponible dans l’onglet Solution au-dessus de l’examen. Pour une vraie simulation, termine d’abord la tentative.", confirm: "Voir la solution" }))) return;
      a.peeked = true; save(); draw();
    });
    $("#finish")?.addEventListener("click", async () => {
      const empty = Array.from({ length: a.n }, (_, i) => i + 1).filter((k) => !answered(k)).length;
      const flagged = Array.from({ length: a.n }, (_, i) => i + 1).filter((k) => a.flags[k]).length;
      const parts = [empty && `${empty} question${empty > 1 ? "s" : ""} sans réponse`, flagged && `${flagged} marquée${flagged > 1 ? "s" : ""}`].filter(Boolean);
      if (!(await modal({ title: "Terminer la tentative ?", body: (parts.length ? parts.join(", ") + ". " : "") + (sols.length ? "La solution s’ouvrira à côté pour que tu corriges chaque question." : "Tu pourras ensuite corriger chaque question."), confirm: "Terminer" }))) return;
      a.elapsed = elapsed(); a.runningSince = null; a.submitted = true; a.cur = 1; save();
      if (sols.length) { viewer.open(sols[0]); app.querySelector("#dl").href = fileUrl(sols[0]); }
      recordResult(true);
      draw();
    });
    $("#again")?.addEventListener("click", async () => {
      if (!(await modal({ title: "Nouvelle tentative ?", body: "Tes réponses et ta correction actuelles seront effacées. Le résultat reste dans l’historique.", confirm: "Recommencer" }))) return;
      const keep = { n: a.n, points: a.points, pages: a.pages, dur: a.dur };
      a = { ...newAttempt(null), ...keep }; save();
      viewer.open(item); app.querySelector("#dl").href = fileUrl(item);
      draw();
    });
    paintTimer();
  }

  // Keeps the attempt history and the course progress in step with the grading.
  function recordResult(isNew) {
    const hist = store.get(histKey, []);
    const entry = { at: Date.now(), pct: pct(), time: Math.round(a.elapsed) };
    if (isNew || !hist.length || !a.histAt) { a.histAt = entry.at; hist.push(entry); }
    else { const i = hist.findIndex((h) => h.at === a.histAt); if (i >= 0) hist[i] = { ...entry, at: a.histAt }; else hist.push(entry); }
    store.set(histKey, hist); save();
    setProgress(path, { score: Object.keys(a.grades).length ? pct() : null, at: Date.now(), time: Math.round(a.elapsed), code: course.code, label: item.label, kind: item.kind });
  }

  tick = setInterval(paintTimer, 500);
  draw();
  // Detect the questions once per exam, then cache it.
  if (detecting) {
    (async () => {
      try {
        const doc = await firstLoad;
        if (!doc) { detecting = false; draw(); return; }
        const { detectQuestions } = await import("./detect.js");
        det = await detectQuestions(doc);
        store.set(detKey, det);
        if (!a.submitted && !Object.keys(a.answers).some((k) => k !== "general")) {
          const fresh = newAttempt(det);
          a = { ...a, n: fresh.n || a.n, points: fresh.points, pages: fresh.pages };
          save();
        }
      } catch (err) { console.error(err); }
      detecting = false;
      if (panel.isConnected) draw();
    })();
  }
  return () => { clearInterval(tick); };
}

/* ---------------- quizzes ---------------- */
function renderQuizList() {
  const byCourse = new Map();
  for (const q of state.quizzes) { if (!byCourse.has(q.course)) byCourse.set(q.course, []); byCourse.get(q.course).push(q); }
  app.innerHTML = `<div class="wrap">
    <div class="eyebrow">Interactif</div><h1>Quiz de pratique</h1>
    <p class="lede" style="margin-bottom:32px">Corrigés automatiquement, question par question, avec explications. Tout le monde peut en ajouter : c’est un simple fichier JSON dans <code class="mono">site/quizzes/</code>.</p>
    ${byCourse.size ? [...byCourse].map(([code, qs]) => `<div class="group-label"><a href="#/c/${encodeURIComponent(code)}">${esc(code)}</a> · ${esc(state.byCode.get(code)?.name || "")}</div><div class="list">${qs.map(quizRow).join("")}</div>`).join("")
      : `<div class="empty">Aucun quiz pour l’instant.</div>`}
  </div>`;
}

function checkAnswer(q, a) {
  if (a == null || a === "" || (Array.isArray(a) && !a.length)) return false;
  switch (q.type) {
    case "multi": { const want = [...q.answer].sort().join(","); return [...a].sort().join(",") === want; }
    case "short": { const accept = (Array.isArray(q.answer) ? q.answer : [q.answer]).map((x) => fold(String(x).trim())); return accept.includes(fold(String(a).trim())); }
    case "numeric": { const v = Number(String(a).replace(",", ".")); return Number.isFinite(v) && Math.abs(v - q.answer) <= (q.tolerance ?? 0); }
    default: return a === q.answer;
  }
}
const choicesOf = (q) => q.type === "tf" ? ["Vrai", "Faux"] : q.choices;
const answerText = (q) => {
  if (q.type === "tf") return q.answer === 0 ? "Vrai" : "Faux";
  if (q.type === "single") return q.choices[q.answer];
  if (q.type === "multi") return q.answer.map((i) => q.choices[i]).join(" · ");
  if (q.type === "short") return Array.isArray(q.answer) ? q.answer[0] : q.answer;
  return String(q.answer) + (q.tolerance ? ` (± ${q.tolerance})` : "");
};

async function renderQuiz(id) {
  const meta = state.quizzes.find((q) => q.id === id);
  if (!meta) { app.innerHTML = `<div class="wrap"><div class="empty">Quiz introuvable. <a href="#/quizzes">Tous les quiz</a></div></div>`; return; }
  app.innerHTML = `<div class="wrap"><div class="loading"><div class="spinner"></div>Chargement du quiz…</div></div>`;
  const quiz = await fetch(`quizzes/${encodeURIComponent(meta.file)}`).then((r) => r.json());
  quiz.questions = quiz.questions.filter((q) => q.type !== "match");
  const key = "quiz:" + id;
  let s = store.get(key, null);
  const fresh = () => ({ i: 0, answers: {}, flags: {}, submitted: false, startedAt: Date.now(), order: quiz.questions.map((_, n) => n) });
  if (!s || s.order?.length !== quiz.questions.length) s = fresh();
  const save = () => store.set(key, s);
  let tick = null;

  const draw = () => {
    const qi = s.order[s.i], q = quiz.questions[qi], a = s.answers[qi];
    const sub = s.submitted;
    const correctCount = s.order.filter((n) => checkAnswer(quiz.questions[n], s.answers[n])).length;
    const pct = Math.round((correctCount / quiz.questions.length) * 100);
    const choiceList = choicesOf(q);
    let input = "";
    if (choiceList) {
      input = `<div class="choices" role="${q.type === "multi" ? "group" : "radiogroup"}">${choiceList.map((c, n) => {
        const picked = q.type === "multi" ? (a || []).includes(n) : a === n;
        const isRight = q.type === "multi" ? q.answer.includes(n) : q.answer === n;
        const cls = sub ? (isRight ? "correct" : picked ? "wrong" : "") : "";
        return `<button class="choice ${cls}" data-c="${n}" role="${q.type === "multi" ? "checkbox" : "radio"}" aria-checked="${picked}" ${sub ? "disabled" : ""}><span class="key">${q.type === "tf" ? (n ? "F" : "V") : String.fromCharCode(65 + n)}</span><span>${md(c)}</span></button>`;
      }).join("")}</div>`;
    } else {
      input = `<input class="input-answer" id="ans" ${q.type === "numeric" ? 'inputmode="decimal"' : ""} placeholder="${q.type === "numeric" ? "Entre un nombre" : "Écris ta réponse"}" value="${esc(a ?? "")}" ${sub ? "disabled" : ""} />`;
    }
    const good = sub && checkAnswer(q, a);
    app.innerHTML = `<div class="wrap">
      <div class="crumbs"><a href="#/quizzes">Quiz</a><span>/</span><a href="#/c/${encodeURIComponent(quiz.course)}">${esc(quiz.course)}</a><span>/</span><span>${esc(quiz.title)}</span></div>
      <div class="quiz">
        <div class="qcard">
          <div class="qhead"><span class="eyebrow">Question ${s.i + 1} sur ${quiz.questions.length}${q.type === "multi" ? " · plusieurs réponses possibles" : ""}</span>
            ${sub ? `<span class="tag ${good ? "sol" : ""}" style="${good ? "" : "background:var(--bad-soft);color:var(--bad)"}">${good ? "Bonne réponse" : "Mauvaise réponse"}</span>`
              : `<button class="btn sm ghost" id="flag" aria-pressed="${!!s.flags[qi]}">${ICON.flag} ${s.flags[qi] ? "Marquée" : "Marquer"}</button>`}</div>
          <p class="prompt">${md(q.prompt)}</p>
          ${q.code ? `<pre class="snippet">${esc(q.code)}</pre>` : ""}
          ${input}
          ${sub ? `<div class="explain">${good ? "" : `<b>Réponse :</b> ${md(answerText(q))}<br/>`}${q.explanation ? md(q.explanation) : ""}</div>` : ""}
          <div class="qnav">
            <button class="btn" id="prev" ${s.i === 0 ? "disabled" : ""}>← Précédente</button>
            ${s.i < quiz.questions.length - 1 ? `<button class="btn primary" id="next">Suivante →</button>` : sub ? `<a class="btn" href="#/c/${encodeURIComponent(quiz.course)}/practice">Terminer</a>` : `<button class="btn primary" id="submit">Terminer la tentative</button>`}
          </div>
        </div>
        <aside class="navigator">
          ${sub ? `<div class="result"><div class="big">${pct} %</div><div class="muted">${correctCount} / ${quiz.questions.length} bonnes réponses</div></div>`
            : `<h3 style="display:flex;justify-content:space-between">Navigation ${quiz.timeLimit ? `<span class="mono" id="qtime"></span>` : ""}</h3>`}
          <div class="dots">${s.order.map((n, k) => {
            const cls = [k === s.i && "current", s.answers[n] != null && s.answers[n] !== "" && (!Array.isArray(s.answers[n]) || s.answers[n].length) && "answered", s.flags[n] && "flagged",
              sub && (checkAnswer(quiz.questions[n], s.answers[n]) ? "good" : "bad")].filter(Boolean).join(" ");
            return `<button class="dot ${cls}" data-k="${k}" aria-label="Question ${k + 1}">${k + 1}</button>`;
          }).join("")}</div>
          ${sub ? `<button class="btn" id="retry" style="width:100%">Recommencer</button>` : `<button class="btn" id="submit2" style="width:100%">Terminer la tentative…</button>`}
        </aside>
      </div>
    </div>`;
    const $ = (x) => app.querySelector(x);
    $("#prev")?.addEventListener("click", () => { s.i--; save(); draw(); });
    $("#next")?.addEventListener("click", () => { s.i++; save(); draw(); });
    $("#flag")?.addEventListener("click", () => { s.flags[qi] = !s.flags[qi]; save(); draw(); });
    app.querySelector(".dots").addEventListener("click", (e) => { const d = e.target.closest("[data-k]"); if (d) { s.i = Number(d.dataset.k); save(); draw(); } });
    app.querySelector(".choices")?.addEventListener("click", (e) => {
      const b = e.target.closest("[data-c]"); if (!b || sub) return;
      const n = Number(b.dataset.c);
      if (q.type === "multi") { const set = new Set(a || []); set.has(n) ? set.delete(n) : set.add(n); s.answers[qi] = [...set]; }
      else s.answers[qi] = n;
      save(); draw();
    });
    $("#ans")?.addEventListener("input", (e) => { s.answers[qi] = e.target.value; save(); app.querySelectorAll(".dot")[s.i].classList.toggle("answered", !!e.target.value); });
    $("#ans")?.addEventListener("keydown", (e) => { if (e.key === "Enter") ($("#next") || $("#submit"))?.click(); });
    const finish = async (force) => {
      const unanswered = s.order.filter((n) => s.answers[n] == null || s.answers[n] === "" || (Array.isArray(s.answers[n]) && !s.answers[n].length)).length;
      if (!force && !(await modal({ title: "Terminer la tentative ?", body: (unanswered ? `${unanswered} question${unanswered > 1 ? "s sont" : " est"} sans réponse. ` : "") + "Tu ne pourras plus modifier tes réponses.", confirm: "Terminer" }))) return;
      s.submitted = true; s.i = 0; save();
      const c = s.order.filter((n) => checkAnswer(quiz.questions[n], s.answers[n])).length;
      const p2 = Math.round((c / quiz.questions.length) * 100);
      store.set("quizbest:" + id, Math.max(p2, store.get("quizbest:" + id, 0)));
      draw();
    };
    $("#submit")?.addEventListener("click", () => finish(false));
    $("#submit2")?.addEventListener("click", () => finish(false));
    $("#retry")?.addEventListener("click", () => { s = fresh(); save(); draw(); });
    $("#ans")?.focus();
    clearInterval(tick);
    if (quiz.timeLimit && !sub) {
      const paint = () => {
        const left = quiz.timeLimit * 60 - (Date.now() - s.startedAt) / 1000;
        const el = $("#qtime"); if (el) { el.textContent = fmtTime(left); el.style.color = left < 60 ? "var(--bad)" : ""; }
        if (left <= 0) { clearInterval(tick); finish(true); }
      };
      paint(); tick = setInterval(paint, 1000);
    }
  };
  cleanup = () => clearInterval(tick);
  draw();
}

/* ---------------- practice mode (one question at a time, instant feedback) ---------------- */
const shuffle = (arr) => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
// Stable per-question shuffle of the right-hand column for "match" questions.
function matchOptions(q, qi) {
  const rights = [...new Set(q.pairs.map((p) => p[1]).concat(q.distractors || []))];
  let seed = qi * 9301 + 49297;
  const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
  for (let i = rights.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [rights[i], rights[j]] = [rights[j], rights[i]]; }
  return rights;
}

async function renderPractice(id) {
  const meta = state.quizzes.find((q) => q.id === id);
  if (!meta) { app.innerHTML = `<div class="wrap"><div class="empty">Quiz introuvable. <a href="#/quizzes">Tous les quiz</a></div></div>`; return; }
  app.innerHTML = `<div class="wrap"><div class="loading"><div class="spinner"></div>Chargement du quiz…</div></div>`;
  const quiz = await fetch(`quizzes/${encodeURIComponent(meta.file)}`).then((r) => r.json());
  const Q = quiz.questions;
  const key = "prac:" + id;
  const sessions = [...new Set(Q.map((q) => q.src).filter(Boolean))];
  let s = store.get(key, null);
  const pool = (filter) => Q.map((_, i) => i).filter((i) => filter === "all" || Q[i].src === filter);
  const fresh = (filter = "all", only = null) => ({ filter, order: shuffle(only || pool(filter)), i: 0, res: {}, checked: false, ans: null, redo: !!only });
  if (!s || !Array.isArray(s.order) || s.order.some((i) => i >= Q.length)) s = fresh();
  const save = () => store.set(key, s);

  const draw = () => {
    const done = s.i >= s.order.length;
    const qi = s.order[s.i], q = Q[qi];
    const ok = Object.values(s.res).filter((v) => v).length, bad = Object.values(s.res).filter((v) => !v).length;
    const rate = ok + bad ? Math.round((ok / (ok + bad)) * 100) + " %" : "–";
    const allWrong = Object.keys(store.get(key + ":wrong", {})).length;
    app.innerHTML = `
      <header class="qhero">
        <div class="wrap-narrow">
          <div class="crumbs light"><a href="#/quizzes">Quiz</a><span>/</span><a href="#/c/${encodeURIComponent(quiz.course)}">${esc(quiz.course)}</a></div>
          <h1>${esc(quiz.title)}</h1>
          ${quiz.description ? `<p>${md(quiz.description)}</p>` : ""}
          ${sessions.length > 1 ? `<div class="hchips" id="sess"><button class="hchip" data-f="all" aria-pressed="${s.filter === "all" && !s.redo}">Toutes</button>${sessions.map((x) => `<button class="hchip" data-f="${esc(x)}" aria-pressed="${s.filter === x && !s.redo}">${esc(x)}</button>`).join("")}</div>` : ""}
          <div class="hbar">
            <button class="hb" id="shuffle">Nouveau mélange</button>
            <button class="hb ghost" id="redo" ${allWrong ? "" : "disabled"}>Refaire mes erreurs${allWrong ? ` (${allWrong})` : ""}</button>
            <a class="hb ghost" href="#/q/${encodeURIComponent(id)}/examen">Mode examen</a>
            <button class="hb ghost" id="reset">Effacer le score</button>
          </div>
          <div class="hstats">
            <div><b>${done ? s.order.length : s.i + 1} / ${s.order.length}</b>question</div>
            <div><b>${ok}</b>réussies</div><div><b>${bad}</b>ratées</div><div><b>${rate}</b>taux de réussite</div>
          </div>
          <div class="hprog"><i style="width:${(Object.keys(s.res).length / Math.max(1, s.order.length)) * 100}%"></i></div>
        </div>
      </header>
      <div class="wrap-narrow" style="padding-top:22px;padding-bottom:60px">
        ${done ? `<div class="pcard done-card"><h2>Série terminée</h2><p class="muted">${ok} bonne${ok > 1 ? "s" : ""} réponse${ok > 1 ? "s" : ""} sur ${ok + bad} (${rate}).</p>
            <div class="act" style="justify-content:center"><button class="b" id="again">Nouveau mélange</button>${bad ? `<button class="b sec" id="redo2">Refaire mes erreurs</button>` : ""}</div></div>`
          : `<div class="pcard">
          <div class="pmeta">${q.src ? `<span class="tag">${esc(q.src)}</span>` : ""}${q.topic ? `<span class="tag">${esc(q.topic)}</span>` : ""}<span>${{ single: "Choix unique", multi: "Choix multiples", tf: "Vrai ou faux", short: "Réponse courte", numeric: "Réponse numérique", match: "Associer" }[q.type]}</span></div>
          ${q.context ? `<details class="ctx" open><summary>Mise en contexte</summary><div>${md(q.context)}</div></details>` : ""}
          <p class="pq">${md(q.prompt)}</p>
          ${q.code ? `<pre class="snippet">${esc(q.code)}</pre>` : ""}
          ${q.type === "multi" ? `<p class="hint">Plusieurs réponses possibles.</p>` : ""}
          <div id="input">${inputHtml(q, qi)}</div>
          <div class="act">${s.checked ? `<button class="b" id="next">${s.i + 1 < s.order.length ? "Question suivante →" : "Voir le résultat"}</button>` : `<button class="b" id="check">Valider</button><button class="b sec" id="skip">Passer</button>`}</div>
          ${s.checked ? feedbackHtml(q, s.res[qi]) : ""}
        </div>
        <p class="pfoot">Raccourci : <kbd>Entrée</kbd> pour valider puis passer à la suivante. Questions originales sur la matière des anciens examens.</p>`}
      </div>`;
    wire(q, qi);
  };

  function inputHtml(q, qi) {
    const a = s.ans, sub = s.checked;
    if (q.type === "match") {
      const opts = matchOptions(q, qi);
      return `<div class="mtable">${q.pairs.map(([left, right], r) => {
        const v = a?.[r] ?? "";
        const cls = sub ? (v === right ? "ok" : "bad") : "";
        return `<div class="mrow ${cls}"><div>${md(left)}</div><div><select data-r="${r}" ${sub ? "disabled" : ""}><option value="">— choisir —</option>${opts.map((o) => `<option ${o === v ? "selected" : ""}>${esc(o)}</option>`).join("")}</select>${sub && v !== right ? `<small>${esc(right)}</small>` : ""}</div></div>`;
      }).join("")}</div>`;
    }
    const list = choicesOf(q);
    if (list) {
      const multi = q.type === "multi";
      return `<div class="opts">${list.map((c, n) => {
        const picked = multi ? (a || []).includes(n) : a === n;
        const right = multi ? q.answer.includes(n) : q.answer === n;
        const cls = sub ? (right ? "ok" : picked ? "bad" : "") : picked ? "sel" : "";
        return `<label class="opt ${cls}"><input type="${multi ? "checkbox" : "radio"}" name="o" value="${n}" ${picked ? "checked" : ""} ${sub ? "disabled" : ""}/><span>${md(c)}</span></label>`;
      }).join("")}</div>`;
    }
    return `<input class="num" id="txt" ${q.type === "numeric" ? 'inputmode="decimal"' : ""} autocomplete="off" placeholder="${q.type === "numeric" ? "Entre un nombre" : "Écris ta réponse"}" value="${esc(a ?? "")}" ${sub ? "disabled" : ""}/>`;
  }
  function isRight(q, qi, a) {
    if (q.type === "match") return q.pairs.every(([, right], r) => a?.[r] === right);
    return checkAnswer(q, a);
  }
  function feedbackHtml(q, good) {
    const ans = q.type === "match" ? "" : `<p><b>Réponse :</b> ${md(answerText(q))}</p>`;
    return `<div class="fb ${good ? "ok" : "bad"}"><h2>${good ? "Bonne réponse !" : "Pas tout à fait."}</h2>${good ? "" : ans}${q.explanation ? `<p>${md(q.explanation)}</p>` : ""}</div>`;
  }
  function wire(q, qi) {
    const $ = (x) => app.querySelector(x);
    $("#input")?.addEventListener("change", (e) => {
      if (s.checked) return;
      if (q.type === "match") { const sel = e.target.closest("select"); if (!sel) return; s.ans = { ...(s.ans || {}), [sel.dataset.r]: sel.value }; }
      else if (q.type === "multi") s.ans = [...app.querySelectorAll('input[name="o"]:checked')].map((x) => Number(x.value));
      else if (choicesOf(q)) s.ans = Number(e.target.value);
      save();
      if (choicesOf(q)) app.querySelectorAll(".opt").forEach((l) => l.classList.toggle("sel", l.querySelector("input").checked));
    });
    $("#txt")?.addEventListener("input", (e) => { s.ans = e.target.value; save(); });
    const check = () => {
      if (s.ans == null || s.ans === "" || (Array.isArray(s.ans) && !s.ans.length)) { app.querySelector("#input").classList.add("shake"); setTimeout(() => app.querySelector("#input")?.classList.remove("shake"), 400); return; }
      const good = isRight(q, qi, s.ans);
      s.res[qi] = good; s.checked = true;
      const wrong = store.get(key + ":wrong", {});
      if (good) delete wrong[qi]; else wrong[qi] = 1;
      store.set(key + ":wrong", wrong);
      store.set("quizbest:" + id, Math.max(store.get("quizbest:" + id, 0), Math.round((Object.values(s.res).filter(Boolean).length / s.order.length) * 100)));
      save(); draw();
      app.querySelector(".fb")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    };
    const next = () => { s.i++; s.checked = false; s.ans = null; save(); draw(); window.scrollTo({ top: 0 }); app.querySelector("#txt")?.focus(); };
    $("#check")?.addEventListener("click", check);
    $("#skip")?.addEventListener("click", () => { s.order.push(s.order.splice(s.i, 1)[0]); s.ans = null; save(); draw(); });
    $("#next")?.addEventListener("click", next);
    $("#shuffle")?.addEventListener("click", () => { s = fresh(s.redo ? "all" : s.filter); save(); draw(); });
    $("#again")?.addEventListener("click", () => { s = fresh(s.filter); save(); draw(); });
    const redo = () => { const w = Object.keys(store.get(key + ":wrong", {})).map(Number).filter((i) => i < Q.length); if (w.length) { s = fresh("all", w); save(); draw(); } };
    $("#redo")?.addEventListener("click", redo);
    $("#redo2")?.addEventListener("click", redo);
    $("#reset")?.addEventListener("click", async () => { if (await modal({ title: "Effacer le score ?", body: "Ta progression et la liste de tes erreurs pour ce quiz seront effacées.", confirm: "Effacer" })) { store.del(key + ":wrong"); store.del("quizbest:" + id); s = fresh(); save(); draw(); } });
    app.querySelector("#sess")?.addEventListener("click", (e) => { const b = e.target.closest("[data-f]"); if (b) { s = fresh(b.dataset.f); save(); draw(); } });
    onKey = (e) => {
      if (e.key !== "Enter" || e.target.tagName === "SELECT" || document.querySelector(".overlay")) return;
      e.preventDefault();
      if (s.i >= s.order.length) return;
      s.checked ? next() : check();
    };
  }
  let onKey = () => {};
  const keyHandler = (e) => onKey(e);
  document.addEventListener("keydown", keyHandler);
  cleanup = () => document.removeEventListener("keydown", keyHandler);
  draw();
  app.querySelector("#txt")?.focus();
}

/* ---------------- progress ---------------- */
function renderProgress() {
  const p = Object.entries(progress()).sort((a, b) => b[1].at - a[1].at);
  const scored = p.filter(([, v]) => v.score != null);
  const avg = scored.length ? Math.round(scored.reduce((n, [, v]) => n + Number(v.score), 0) / scored.length) : null;
  app.innerHTML = `<div class="wrap">
    <div class="eyebrow">Enregistré dans ce navigateur seulement</div><h1>Ta progression</h1>
    <div class="hero-stats" style="margin:12px 0 32px">
      <div class="stat"><b>${p.length}</b><span>examens terminés</span></div>
      <div class="stat"><b>${avg ?? "—"}${avg != null ? "%" : ""}</b><span>moyenne auto-évaluée</span></div>
      <div class="stat"><b>${new Set(p.map(([, v]) => v.code)).size}</b><span>cours</span></div>
    </div>
    ${p.length ? `<div class="list">${p.map(([path, v]) => `<div class="row"><div class="row-main">
        <span class="code">${esc(v.code)}</span><a class="row-title" href="#/x/${encodeURIComponent(path)}">${esc(kindSingle(v.kind))} · ${esc(v.label)}</a>
        ${v.score != null ? `<span class="tag done">${esc(v.score)} %</span>` : ""}${v.time ? `<span class="row-sub">${fmtTime(v.time)}</span>` : ""}
      </div><div class="row-actions"><span class="faint" style="font-size:13px">${new Date(v.at).toLocaleDateString("fr-CA")}</span>
        <button class="btn sm ghost" data-undo="${esc(path)}">Retirer</button></div></div>`).join("")}</div>
      <div style="margin-top:20px;display:flex;gap:8px"><button class="btn sm" id="export">Exporter une sauvegarde</button><label class="btn sm">Importer une sauvegarde<input type="file" id="import" accept="application/json" hidden /></label></div>`
      : `<div class="empty">Rien pour l’instant. Ouvre un examen et clique « Marquer comme terminé » quand tu as fini.</div>`}
  </div>`;
  app.querySelectorAll("[data-undo]").forEach((b) => b.addEventListener("click", () => { setProgress(b.dataset.undo, null); renderProgress(); }));
  app.querySelector("#export")?.addEventListener("click", () => {
    const data = {}; for (let n = 0; n < localStorage.length; n++) { const k = localStorage.key(n); if (k.startsWith("eh:")) data[k] = localStorage.getItem(k); }
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" })); a.download = "exam-hub-backup.json"; a.click();
  });
  app.querySelector("#import")?.addEventListener("change", async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try { const data = JSON.parse(await f.text()); for (const [k, v] of Object.entries(data)) if (k.startsWith("eh:")) localStorage.setItem(k, v); renderProgress(); }
    catch { modal({ title: "Importation impossible", body: "Ce fichier n’est pas une sauvegarde Exam Hub.", confirm: "OK" }); }
  });
}

/* ---------------- boot ---------------- */
document.getElementById("theme-toggle").addEventListener("click", () => {
  const cur = document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  const next = cur === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  localStorage.setItem("eh:theme", next);
});
if (!document.documentElement.dataset.theme && matchMedia("(prefers-color-scheme: dark)").matches) document.documentElement.dataset.theme = "dark";

load().then(() => { window.addEventListener("hashchange", route); route(); }).catch((err) => {
  console.error(err);
  app.innerHTML = `<div class="wrap"><div class="empty">Impossible de charger l’index des cours (${esc(err.message)}).</div></div>`;
});
