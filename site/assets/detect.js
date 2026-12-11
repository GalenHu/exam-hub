// Finds the question numbers (and their points, when written) in an exam PDF.
// Works on a PDF.js document; runs entirely in the browser.
// Returns { questions: [{ n, page, points }], total, scanned } — questions is empty when nothing reliable was found.

const NUM = "(\\d+(?:[.,]\\d+)?)";
const HEADER = /^(?:question|exercice|probl[eè]me|q)\s*(?:n[o°º]\.?\s*|#\s*)?(\d{1,2})(?![\d.,]*\s*%)\b/i;
const TABLE_ROW = new RegExp(`^(?:question|q)?\\s*(\\d{1,2})\\s*[:|]?\\s+${NUM}(?:\\s*(?:pts?|points?))?$`, "i");
const POINTS = [
  new RegExp(`not[ée]e?\\s+de\\s+[-\\d.,]+\\s+sur\\s+${NUM}`, "i"),
  new RegExp(`\\(\\s*${NUM}\\s*(?:points?|pts?|pt)\\s*\\)`, "i"),
  new RegExp(`${NUM}\\s*(?:points?|pts?)\\b`, "i"),
  new RegExp(`not[ée]e?\\s+sur\\s+${NUM}`, "i"),
  new RegExp(`\\/\\s*${NUM}\\s*\\)?\\s*$`),
];
const num = (s) => Number(String(s).replace(",", "."));

async function pageLines(page) {
  const content = await page.getTextContent();
  const rows = new Map();
  for (const it of content.items) {
    if (!it.str || !it.str.trim()) continue;
    const y = Math.round(it.transform[5] / 3) * 3;
    if (!rows.has(y)) rows.set(y, []);
    rows.get(y).push({ x: it.transform[4], s: it.str });
  }
  return [...rows.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([, items]) => items.sort((a, b) => a.x - b.x).map((i) => i.s).join(" ").replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

export async function detectQuestions(doc, { maxPages = 40 } = {}) {
  const found = new Map(); // n -> { n, page, points }
  const table = new Map(); // n -> points, from a cover-page grading table
  let chars = 0, inTable = false;
  const pages = Math.min(doc.numPages, maxPages);
  for (let p = 1; p <= pages; p++) {
    const lines = await pageLines(await doc.getPage(p));
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      chars += line.length;
      if (/^(?:question|q|no|#)\s*(?:points?|pts|bar[eè]me|note)/i.test(line)) { inTable = true; continue; }
      if (inTable) {
        const t = line.match(TABLE_ROW);
        if (t && num(t[1]) > 0) { table.set(num(t[1]), num(t[2])); continue; }
        if (/^total/i.test(line) || table.size) inTable = false;
      }
      const h = line.match(HEADER);
      if (!h) continue;
      const n = num(h[1]);
      if (n < 1 || n > 40 || found.has(n)) continue;
      let points = null;
      const near = [line.slice(h[0].length), lines[i + 1] || "", lines[i + 2] || ""];
      outer: for (const chunk of near) for (const re of POINTS) {
        const m = chunk.match(re);
        if (m && num(m[1]) > 0 && num(m[1]) <= 100) { points = num(m[1]); break outer; }
      }
      found.set(n, { n, page: p, points });
    }
  }
  // Keep a plausible run 1..k (allowing a few gaps), so stray "Q12" mentions don't inflate the count.
  const nums = [...new Set([...found.keys(), ...table.keys()])].sort((a, b) => a - b);
  let k = 0;
  for (const n of nums) { const have = nums.filter((x) => x <= n).length; if (have >= Math.max(1, n * 0.6)) k = n; }
  const questions = [];
  let lastPage = 1;
  for (let n = 1; n <= k; n++) {
    const f = found.get(n);
    if (f) lastPage = f.page;
    questions.push({ n, page: f?.page ?? lastPage, points: table.get(n) ?? f?.points ?? null });
  }
  const total = questions.every((q) => q.points != null) && questions.length ? questions.reduce((s, q) => s + q.points, 0) : null;
  return { questions: k >= 2 ? questions : [], total, scanned: chars < 200 * pages * 0.2 };
}
