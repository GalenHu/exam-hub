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
  if (view === "q") return renderQuiz(arg);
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
      <span class="tag">${q.count} questions</span>${q.timeLimit ? `<span class="tag">${q.timeLimit} min</span>` : ""}
      ${best != null ? `<span class="tag done">Meilleur : ${best} %</span>` : ""}</div>
    <div class="row-actions"><a class="btn sm primary" href="#/q/${encodeURIComponent(q.id)}">Commencer</a></div>
  </div>`;
}

/* ---------------- exam room ---------------- */
let pdfjsPromise = null;
function getPdfjs() {
  if (!pdfjsPromise) pdfjsPromise = import(PDFJS).then((m) => { m.GlobalWorkerOptions.workerSrc = PDFJS_WORKER; return m; });
  return pdfjsPromise;
}
function renderRoom(path) {
  const { course, item } = findItem(path);
  if (!item) { app.innerHTML = `<div class="wrap"><div class="empty">Fichier introuvable. <a href="#/">Retour aux cours</a></div></div>`; return; }
  const timed = isExamKind(item.kind) && !isSolutionOnly(item) && !item.tags.includes("Aide-mémoire");
  const sols = solutionsFor(course, item);
  const siblings = course.items.filter((o) => o.kind === item.kind && o !== item && !sols.includes(o)).slice(0, 8);
  const p = progress()[path];
  const backTab = `#/c/${encodeURIComponent(course.code)}/${encodeURIComponent(item.kind)}`;
  app.innerHTML = `<div class="room">
    <div class="viewer" id="viewer">
      <div class="viewer-bar">
        <div style="display:flex;gap:10px;align-items:center;min-width:0">
          <a class="btn sm ghost" href="${backTab}">← ${esc(course.code)}</a>
          <span class="title">${esc(kindSingle(item.kind))} · ${esc(item.label)}</span>
          ${item.tags.map(tagHtml).join("")}
        </div>
        <div style="display:flex;gap:4px">
          <button class="btn sm ghost" id="zout" title="Zoom arrière">−</button>
          <button class="btn sm ghost" id="zin" title="Zoom avant">+</button>
          <button class="btn sm ghost" id="dim" title="Pages sombres">◐</button>
          <a class="btn sm ghost" href="${esc(fileUrl(item))}" download title="Télécharger">${ICON.dl}</a>
        </div>
      </div>
      <div class="pages" id="pages"><div class="loading"><div class="spinner"></div>Chargement du ${esc(item.ext.toUpperCase())}…</div></div>
    </div>
    <aside class="panel">
      ${timed ? `<section>
        <h3>Minuterie <span class="faint mono" id="tmode"></span></h3>
        <div class="progress-bar"><i id="tbar" style="width:0%"></i></div>
        <div class="timer" id="tclock">0:00</div>
        <div class="timer-ctl">
          <button class="btn sm primary" id="tstart">Démarrer</button>
          <button class="btn sm" id="treset">Réinitialiser</button>
          <select id="tdur" aria-label="Durée">${[30, 60, 90, 120, 150, 180].map((m) => `<option value="${m}">${m >= 60 ? m / 60 + " h" : m + " min"}</option>`).join("")}</select>
        </div>
      </section>` : ""}
      <section>
        <h3>Brouillon <span class="faint" id="saved" style="font-size:12px;font-weight:400"></span></h3>
        <textarea class="notes" id="notes" placeholder="Fais tes calculs ici. Sauvegardé automatiquement dans ce navigateur."></textarea>
      </section>
      <section>
        <h3>Auto-évaluation</h3>
        <div class="score-row">
          <input id="score" type="number" min="0" max="100" placeholder="—" value="${esc(p?.score ?? "")}" aria-label="Note en pourcentage" /><span class="muted">%</span>
          <button class="btn sm ${p ? "" : "primary"}" id="done">${p ? "Terminé ✓" : "Marquer comme terminé"}</button>
        </div>
        ${p ? `<div class="faint" style="font-size:13px;margin-top:8px">Terminé le ${new Date(p.at).toLocaleDateString("fr-CA")}${p.time ? " en " + fmtTime(p.time) : ""}</div>` : ""}
      </section>
      ${sols.length ? `<section><h3>Solutions</h3><div class="related">${sols.map((s) => `<a href="#/x/${encodeURIComponent(s.path)}"><span>${esc(s.label)} ${s.variant ? `<span class="faint mono">${esc(s.variant)}</span>` : ""}</span><span>→</span></a>`).join("")}</div></section>` : ""}
      ${siblings.length ? `<section><h3>Autres ${esc(kindLabel(item.kind).toLowerCase())}</h3><div class="related">${siblings.map((s) => `<a href="#/x/${encodeURIComponent(s.path)}"><span>${esc(s.label)} ${s.tags.map((t) => `<span class="faint">· ${esc(t)}</span>`).join("")}</span><span>→</span></a>`).join("")}</div></section>` : ""}
    </aside>
  </div>`;

  // notes
  const notes = app.querySelector("#notes");
  notes.value = store.get("notes:" + path, "");
  let nt;
  notes.addEventListener("input", () => { clearTimeout(nt); nt = setTimeout(() => { store.set("notes:" + path, notes.value); app.querySelector("#saved").textContent = "sauvegardé"; }, 400); });

  // timer
  let tick = null, timerState = null;
  if (timed) {
    const key = "timer:" + path;
    const def = state.config.durations?.[item.kind] || 120;
    timerState = store.get(key, { dur: def, elapsed: 0, runningSince: null });
    const $ = (id) => app.querySelector(id);
    $("#tdur").value = String(timerState.dur);
    if (!$("#tdur").value) { $("#tdur").insertAdjacentHTML("beforeend", `<option value="${timerState.dur}">${timerState.dur} min</option>`); $("#tdur").value = String(timerState.dur); }
    const elapsed = () => timerState.elapsed + (timerState.runningSince ? (Date.now() - timerState.runningSince) / 1000 : 0);
    const paint = () => {
      const total = timerState.dur * 60, left = total - elapsed();
      $("#tclock").textContent = left >= 0 ? fmtTime(left) : "+" + fmtTime(-left);
      $("#tclock").classList.toggle("low", left < 10 * 60 && (timerState.runningSince || timerState.elapsed));
      $("#tbar").style.width = Math.min(100, (elapsed() / total) * 100) + "%";
      $("#tstart").textContent = timerState.runningSince ? "Pause" : timerState.elapsed ? "Reprendre" : "Démarrer";
      $("#tmode").textContent = left < 0 ? "temps dépassé" : timerState.runningSince ? "en cours" : timerState.elapsed ? "en pause" : "";
    };
    const save = () => store.set(key, timerState);
    $("#tstart").addEventListener("click", () => {
      if (timerState.runningSince) { timerState.elapsed = elapsed(); timerState.runningSince = null; }
      else timerState.runningSince = Date.now();
      save(); paint();
    });
    $("#treset").addEventListener("click", async () => {
      if (timerState.elapsed || timerState.runningSince) { if (!(await modal({ title: "Réinitialiser la minuterie ?", body: "Le temps écoulé pour cet examen sera effacé. Tes notes sont conservées.", confirm: "Réinitialiser" }))) return; }
      timerState = { dur: timerState.dur, elapsed: 0, runningSince: null }; save(); paint();
    });
    $("#tdur").addEventListener("change", (e) => { timerState.dur = Number(e.target.value); save(); paint(); });
    tick = setInterval(paint, 500);
    paint();
    timerState.elapsedFn = elapsed;
  }

  // completion
  app.querySelector("#done").addEventListener("click", () => {
    const score = app.querySelector("#score").value;
    const time = timerState?.elapsedFn ? Math.round(timerState.elapsedFn()) : null;
    if (timerState?.runningSince) { timerState.elapsed = timerState.elapsedFn(); timerState.runningSince = null; const { elapsedFn, ...t } = timerState; store.set("timer:" + path, t); }
    setProgress(path, { score: score === "" ? null : Math.max(0, Math.min(100, Number(score))), at: Date.now(), time, code: course.code, label: item.label, kind: item.kind });
    renderRoom(path);
  });
  app.querySelector("#score").addEventListener("change", (e) => {
    const cur = progress()[path]; if (cur) setProgress(path, { ...cur, score: e.target.value === "" ? null : Math.max(0, Math.min(100, Number(e.target.value))) });
  });

  // viewer
  const pages = app.querySelector("#pages");
  let zoom = store.get("zoom", 1), dim = store.get("dim", false), doc = null, observer = null, disposed = false;
  const applyDim = () => pages.querySelectorAll(".page").forEach((p) => p.classList.toggle("dim", dim));
  app.querySelector("#dim").addEventListener("click", () => { dim = !dim; store.set("dim", dim); applyDim(); });
  const setZoom = (z) => { zoom = Math.min(2.5, Math.max(0.5, z)); store.set("zoom", zoom); if (doc) layoutPdf(); };
  app.querySelector("#zin").addEventListener("click", () => setZoom(zoom + 0.15));
  app.querySelector("#zout").addEventListener("click", () => setZoom(zoom - 0.15));

  async function layoutPdf() {
    observer?.disconnect();
    const first = await doc.getPage(1);
    const vp1 = first.getViewport({ scale: 1 });
    const avail = Math.min(pages.clientWidth - 32, 900) * zoom;
    pages.innerHTML = "";
    const rendered = new Map();
    observer = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting && !rendered.has(e.target)) { rendered.set(e.target, true); drawPage(e.target); }
    }, { root: app.querySelector("#viewer"), rootMargin: "800px 0px" });
    for (let n = 1; n <= doc.numPages; n++) {
      const wrap = document.createElement("div");
      wrap.className = "page" + (dim ? " dim" : "");
      wrap.dataset.n = n;
      wrap.style.width = avail + "px";
      wrap.style.aspectRatio = `${vp1.width} / ${vp1.height}`;
      pages.append(wrap);
      const num = document.createElement("div"); num.className = "page-num"; num.textContent = `${n} / ${doc.numPages}`; pages.append(num);
      observer.observe(wrap);
    }
    async function drawPage(wrap) {
      const page = await doc.getPage(Number(wrap.dataset.n));
      if (disposed) return;
      const vp0 = page.getViewport({ scale: 1 });
      const scale = (avail / vp0.width) * Math.min(window.devicePixelRatio || 1, 2);
      const vp = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = vp.width; canvas.height = vp.height;
      wrap.style.aspectRatio = `${vp0.width} / ${vp0.height}`;
      await page.render({ canvasContext: canvas.getContext("2d"), viewport: vp }).promise;
      wrap.replaceChildren(canvas);
    }
  }

  (async () => {
    const url = fileUrl(item);
    try {
      if (item.ext === "pdf") {
        const pdfjs = await getPdfjs();
        doc = await pdfjs.getDocument({ url }).promise;
        if (!disposed) await layoutPdf();
      } else if (["txt", "md"].includes(item.ext)) {
        const text = await fetch(url).then((r) => r.text());
        pages.innerHTML = `<div class="textdoc">${esc(text)}</div>`;
      } else if (["png", "jpg"].includes(item.ext)) {
        pages.innerHTML = `<div class="page" style="width:min(900px,100%)"><img src="${esc(url)}" alt="${esc(item.label)}" style="width:100%;display:block"/></div>`;
      } else {
        pages.innerHTML = `<div class="empty" style="max-width:520px">Ce fichier ${esc(item.ext.toUpperCase())} ne peut pas être affiché ici.<br/><br/><a class="btn primary" href="${esc(url)}" download>${ICON.dl} Télécharger</a> ${item.local ? "" : `<a class="btn" href="${esc(ghUrl(path))}" target="_blank" rel="noopener">Voir sur GitHub</a>`}</div>`;
      }
    } catch (err) {
      console.error(err);
      pages.innerHTML = `<div class="empty" style="max-width:520px">Impossible de charger ce fichier (${esc(err.message || err)}).<br/><br/><a class="btn" href="${esc(fileUrl(item))}" target="_blank" rel="noopener">Ouvrir le fichier ${ICON.ext}</a></div>`;
    }
  })();

  let rt;
  const onResize = () => { clearTimeout(rt); rt = setTimeout(() => doc && layoutPdf(), 250); };
  window.addEventListener("resize", onResize);
  cleanup = () => {
    disposed = true; clearInterval(tick); observer?.disconnect(); window.removeEventListener("resize", onResize); doc?.destroy();
    if (notes.value !== store.get("notes:" + path, "")) store.set("notes:" + path, notes.value);
  };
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
