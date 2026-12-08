// Read-only: parses schema.prisma, lists relations (with onDelete) and FK columns lacking a leading index.
import fs from "node:fs";
const src = fs.readFileSync("packages/database/prisma/schema.prisma", "utf8");
const models = {};
let cur = null;
for (const line of src.split(/\r?\n/)) {
  const m = /^model\s+(\w+)\s*\{/.exec(line);
  if (m) { cur = { name: m[1], fields: [], idx: [], uniq: [], pk: [] }; models[cur.name] = cur; continue; }
  if (cur && /^\}/.test(line)) { cur = null; continue; }
  if (!cur) continue;
  const t = line.trim();
  if (!t || t.startsWith("//")) continue;
  let r;
  if ((r = /^@@index\(\[([^\]]+)\]/.exec(t))) cur.idx.push(r[1].split(",").map((s) => s.trim().replace(/\(.*\)/, "")));
  else if ((r = /^@@unique\(\[([^\]]+)\]/.exec(t))) cur.uniq.push(r[1].split(",").map((s) => s.trim()));
  else if ((r = /^@@id\(\[([^\]]+)\]/.exec(t))) cur.pk.push(r[1].split(",").map((s) => s.trim()));
  else if (!t.startsWith("@@")) {
    const f = /^(\w+)\s+(\w+)(\[\])?(\?)?\s*(.*)$/.exec(t);
    if (!f) continue;
    const [, name, type, list, opt, rest] = f;
    const fld = { name, type, list: !!list, opt: !!opt, rest };
    if (/@id\b/.test(rest)) cur.pk.push([name]);
    if (/@unique\b/.test(rest)) cur.uniq.push([name]);
    const rel = /@relation\((?:"[^"]*",\s*)?fields:\s*\[([^\]]+)\],\s*references:\s*\[([^\]]+)\](?:,\s*onDelete:\s*(\w+))?/.exec(rest);
    if (rel) { fld.rel = { fk: rel[1].split(",").map((s) => s.trim()), ref: rel[2], onDelete: rel[3] || "(default)" }; }
    cur.fields.push(fld);
  }
}
const rels = [];
for (const m of Object.values(models)) for (const f of m.fields) if (f.rel) {
  const lead = (arr) => arr.map((a) => a[0]);
  const indexed = [...lead(m.idx), ...lead(m.uniq), ...lead(m.pk)].includes(f.rel.fk[0]);
  const oneToOne = [...m.uniq, ...m.pk].some((a) => a.length === 1 && a[0] === f.rel.fk[0]);
  rels.push({ from: m.name, field: f.name, to: f.type, fk: f.rel.fk.join(","), nullable: f.opt, onDelete: f.rel.onDelete, indexed, kind: oneToOne ? "1:1" : "1:N" });
}
// non-FK uuid-ish id columns (soft refs)
const soft = [];
for (const m of Object.values(models)) for (const f of m.fields) {
  if (!f.rel && /Id$/.test(f.name) && f.type === "String" && !m.fields.some((x) => x.rel && x.rel.fk.includes(f.name)) && !m.pk.flat().includes(f.name))
    soft.push(`${m.name}.${f.name}`);
}
console.log(JSON.stringify({ modelCount: Object.keys(models).length, relationCount: rels.length, rels, softRefs: soft, unindexedFks: rels.filter((r) => !r.indexed).map((r) => `${r.from}.${r.fk}`) }, null, 1));
