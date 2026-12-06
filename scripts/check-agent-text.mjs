#!/usr/bin/env node
// Checks agent-facing text: AGENTS.md is the only instructions file, it carries the shared
// "Signatures and facts" block, local skills have valid frontmatter, and relative links in
// agent-facing markdown resolve. Usage: node scripts/check-agent-text.mjs [repo-root]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(process.argv[2] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), ".."));
// Agent-facing markdown beyond AGENTS.md and local skills (relative to the repo root).
const EXTRA = [];
const SKIP = new Set([".git", "node_modules", ".next", "dist", "build", ".build", "DerivedData", "Pods", ".vercel", "coverage", ".venv"]);

const errors = [];
const fail = (msg) => errors.push(msg);
const rel = (p) => path.relative(ROOT, p) || ".";

const submodules = [];
const gm = path.join(ROOT, ".gitmodules");
if (fs.existsSync(gm)) {
  for (const m of fs.readFileSync(gm, "utf8").matchAll(/^\s*path\s*=\s*(.+)$/gm)) submodules.push(path.join(ROOT, m[1].trim()));
}
const inSubmodule = (p) => submodules.some((s) => p === s || p.startsWith(s + path.sep));

const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (SKIP.has(e.name) || inSubmodule(p)) continue;
      walk(p);
    } else files.push(p);
  }
})(ROOT);

// 1. AGENTS.md is the only agent instructions file.
for (const f of files) {
  if (path.basename(f).toLowerCase() === "claude.md") fail(`${rel(f)} must not exist: AGENTS.md is the only agent instructions file. Move anything unique into AGENTS.md, then delete it.`);
}
const rootNames = fs.readdirSync(ROOT);
if (!rootNames.includes("AGENTS.md")) {
  fail(rootNames.some((n) => n.toLowerCase() === "agents.md") ? "Rename the root instructions file to exactly AGENTS.md." : "AGENTS.md is missing at the repo root.");
} else if (!/^## Signatures and facts \(shared rules/m.test(fs.readFileSync(path.join(ROOT, "AGENTS.md"), "utf8"))) {
  fail("AGENTS.md must keep the shared '## Signatures and facts (shared rules ...)' block verbatim; restore it from another repo.");
}

// 2. Local (non-vendored) skills: name matches the directory, description present.
const vendored = new Set();
for (const d of [".claude/skills", ".agents/skills"]) {
  const mf = path.join(ROOT, d, ".astrojams-skills.json");
  if (fs.existsSync(mf)) for (const n of Object.keys(JSON.parse(fs.readFileSync(mf, "utf8")).skills ?? {})) vendored.add(path.join(ROOT, d, n));
}
const skillFiles = files.filter((f) => path.basename(f) === "SKILL.md" && !vendored.has(path.dirname(f)));
for (const f of skillFiles) {
  const fm = fs.readFileSync(f, "utf8").match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!fm) { fail(`${rel(f)} needs YAML frontmatter with name and description.`); continue; }
  const name = fm[1].match(/^name:\s*(.+)$/m)?.[1].trim().replace(/^["']|["']$/g, "");
  if (name !== path.basename(path.dirname(f))) fail(`${rel(f)}: frontmatter name '${name}' must equal its directory name '${path.basename(path.dirname(f))}'.`);
  if (!/^description:\s*\S/m.test(fm[1])) fail(`${rel(f)}: frontmatter needs a non-empty description.`);
}

// 3. Relative links in agent-facing markdown resolve.
const docs = new Set();
if (rootNames.includes("AGENTS.md")) docs.add(path.join(ROOT, "AGENTS.md"));
for (const x of EXTRA) docs.add(path.join(ROOT, x));
for (const f of skillFiles) {
  const dir = path.dirname(f);
  for (const g of files) if (g.endsWith(".md") && g.startsWith(dir + path.sep)) docs.add(g);
}
for (const f of docs) {
  if (!fs.existsSync(f)) { fail(`${rel(f)} is listed as agent-facing but does not exist.`); continue; }
  const text = fs.readFileSync(f, "utf8").replace(/^(```|~~~)[\s\S]*?^\1/gm, "").replace(/`[^`\n]*`/g, "");
  for (const m of text.matchAll(/\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) {
    const target = m[1].split("#")[0].split("?")[0];
    if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("/")) continue;
    const abs = path.resolve(path.dirname(f), decodeURIComponent(target));
    if (inSubmodule(abs)) continue;
    if (!fs.existsSync(abs)) fail(`${rel(f)}: link target '${m[1]}' does not exist. Fix or remove the link.`);
  }
}

if (errors.length) {
  console.error("check-agent-text FAILED:\n" + errors.map((e) => "  - " + e).join("\n"));
  process.exit(1);
}
console.log(`check-agent-text ok (${docs.size} agent-facing markdown files, ${skillFiles.length} local skills)`);
