#!/usr/bin/env node
// Builds site/data/catalog.json from a GitHub repo laid out as
//   <DEPT>/<COURSE>/<Kind>/[...]/<Session><suffix>.<ext>
// e.g. INF/INF1015/Intra/A22.pdf
//
// Usage: node scripts/build-catalog.mjs [owner/repo] [branch]
// Set GITHUB_TOKEN to avoid API rate limits (the workflow does this for you).

import { writeFile, readFile, readdir, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const config = JSON.parse(await readFile(path.join(root, "site/data/config.json"), "utf8"));
const [owner, repo] = (process.argv[2] || `${config.source.owner}/${config.source.repo}`).split("/");
const branch = process.argv[3] || config.source.branch;

const headers = { Accept: "application/vnd.github+json", "User-Agent": "exam-hub-catalog" };
if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/git/trees/${branch}?recursive=1`, { headers });
if (!res.ok) throw new Error(`GitHub API ${res.status}: ${await res.text()}`);
const tree = await res.json();
if (tree.truncated) console.warn("warning: tree truncated by GitHub, some files may be missing");

const SEASONS = { A: "Automne", H: "Hiver", E: "Été" };
const KIND_ORDER = ["Intra", "Final", "Quiz", "TDs", "TPs"];

function parseName(file) {
  const ext = file.split(".").pop().toLowerCase();
  const base = file.slice(0, -(ext.length + 1));
  const m = base.match(/^([AHE])(\d{2})(.*)$/);
  let season = null, year = null, rest = base;
  if (m) { season = m[1]; year = 2000 + Number(m[2]); rest = m[3]; }
  const tags = [];
  const r = rest.replace(/^[-_ ]/, "");
  const t = (cond, tag) => { if (cond) tags.push(tag); };
  t(/cheat\s*sheet/i.test(r), "Aide-mémoire");
  t(/practice|pratique|prep|revision/i.test(r), "Pratique");
  t(/brouill/i.test(r), "Brouillon");
  t(/summary/i.test(r), "Résumé");
  t(/correction|solution|^S(\b|[-_\d]|_|$)|S$|QS/.test(r) || /^\d*S([-_]\d)?$/.test(r), "Solution");
  t(/^\d*Q(\d|_|$)|^Q$|QS|énoncé|enonce/i.test(r), "Énoncé");
  t(/QCM/i.test(r), "QCM");
  const label = season ? `${SEASONS[season]} ${year}` : base.replace(/[_-]+/g, " ");
  const sort = season ? year * 10 + { H: 1, E: 2, A: 3 }[season] : 0;
  return { ext, label, season, year, sort, tags, variant: r };
}

// Files you add yourself under site/exams/<DEPT>/<COURSE>/<Kind>/... are merged in.
async function walk(dir, rel = "") {
  let out = [];
  let entries = [];
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (e.name.startsWith(".")) continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out = out.concat(await walk(path.join(dir, e.name), r));
    else out.push({ type: "blob", path: r, size: (await stat(path.join(dir, e.name))).size, local: true });
  }
  return out;
}
const localFiles = await walk(path.join(root, "site/exams"));

const courses = new Map();
for (const node of [...tree.tree, ...localFiles]) {
  if (node.type !== "blob") continue;
  const parts = node.path.split("/");
  if (parts.length < 4) continue;
  const [dept, code, kindRaw, ...restParts] = parts;
  if (!/^[A-Z]{2,4}\d{3,4}[A-Z]?$/.test(code)) continue;
  const file = restParts.pop();
  const ext = file.split(".").pop().toLowerCase();
  if (!["pdf", "txt", "md", "png", "jpg", "xlsx"].includes(ext)) continue;
  const kind = kindRaw;
  const sub = restParts.join(" / ");
  if (!courses.has(code)) courses.set(code, { code, dept, items: [] });
  const info = parseName(file);
  courses.get(code).items.push({
    path: node.local ? `exams/${node.path}` : node.path,
    local: node.local || undefined,
    kind,
    sub: sub || null,
    size: node.size,
    ...info,
  });
}

const out = [...courses.values()]
  .map((c) => {
    c.items.sort((a, b) =>
      (KIND_ORDER.indexOf(a.kind) + 99) % 99 - (KIND_ORDER.indexOf(b.kind) + 99) % 99 ||
      a.kind.localeCompare(b.kind) || (a.sub || "").localeCompare(b.sub || "") ||
      b.sort - a.sort || a.path.localeCompare(b.path));
    c.counts = {};
    for (const it of c.items) c.counts[it.kind] = (c.counts[it.kind] || 0) + 1;
    return c;
  })
  .sort((a, b) => a.code.localeCompare(b.code));

const catalog = {
  source: { owner, repo, branch },
  generatedAt: new Date().toISOString(),
  courses: out,
};
await writeFile(path.join(root, "site/data/catalog.json"), JSON.stringify(catalog));
console.log(`local files: ${localFiles.length}`);
console.log(`catalog: ${out.length} courses, ${out.reduce((n, c) => n + c.items.length, 0)} files`);
