#!/usr/bin/env node
// Validates every site/quizzes/*.json and writes site/quizzes/index.json.
import { readdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const dir = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), "site/quizzes");
const TYPES = ["single", "multi", "tf", "short", "numeric", "match"];
const index = [];
let bad = 0;
for (const file of (await readdir(dir)).filter((f) => f.endsWith(".json") && f !== "index.json").sort()) {
  const q = JSON.parse(await readFile(path.join(dir, file), "utf8"));
  const err = (m) => { console.error(`${file}: ${m}`); bad++; };
  if (!q.id || !q.course || !q.title || !Array.isArray(q.questions)) { err("needs id, course, title, questions[]"); continue; }
  q.questions.forEach((x, n) => {
    if (!TYPES.includes(x.type)) err(`q${n + 1}: type must be one of ${TYPES.join(", ")}`);
    if (!x.prompt) err(`q${n + 1}: missing prompt`);
    if ((x.type === "single" || x.type === "multi") && !Array.isArray(x.choices)) err(`q${n + 1}: missing choices`);
    if (x.type === "multi" && !Array.isArray(x.answer)) err(`q${n + 1}: multi answer must be an array of indexes`);
    if (x.type === "tf" && ![0, 1].includes(x.answer)) err(`q${n + 1}: tf answer is 0 (true) or 1 (false)`);
    if (x.type === "match") { if (!Array.isArray(x.pairs) || !x.pairs.every((p) => Array.isArray(p) && p.length === 2)) err(`q${n + 1}: match needs pairs: [[left, right], ...]`); }
    else if (x.answer === undefined) err(`q${n + 1}: missing answer`);
    if ((x.type === "single" || x.type === "multi") && Array.isArray(x.choices)) {
      const idx = [].concat(x.answer);
      if (idx.some((i) => !Number.isInteger(i) || i < 0 || i >= x.choices.length)) err(`q${n + 1}: answer index out of range`);
    }
  });
  if (new Set(index.map((i) => i.id)).has(q.id)) err(`duplicate id ${q.id}`);
  index.push({ id: q.id, course: q.course, title: q.title, timeLimit: q.timeLimit || null, count: q.questions.length, file });
}
if (bad) process.exit(1);
await writeFile(path.join(dir, "index.json"), JSON.stringify(index, null, 2));
console.log(`quizzes: ${index.length}`);
