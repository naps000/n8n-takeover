#!/usr/bin/env node
// Usage: node src/cli.js <export.json | folder> [more files...] [-o report.md] [--json] [--no-diagrams]
import { readFileSync, statSync, readdirSync, writeFileSync } from 'node:fs';
import { join, basename } from 'node:path';
import { extractWorkflows, analyzeExport } from './analyze.js';
import { toMarkdown } from './report.js';

const args = process.argv.slice(2);
if (!args.length || args.includes('-h') || args.includes('--help')) {
  console.log(`n8n-takeover: turn n8n workflow exports into a takeover / handoff report.

  node src/cli.js workflows.json            # one file (single workflow or an array)
  node src/cli.js ./exported-folder         # every .json in a folder (n8n export:workflow --all --separate)
  node src/cli.js a.json b.json -o REPORT.md
  node src/cli.js ./folder --json           # raw analysis as JSON
  --no-diagrams                             # skip mermaid diagrams`);
  process.exit(0);
}
let outFile = null; let asJson = false; let diagrams = true; const inputs = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '-o') outFile = args[++i];
  else if (args[i] === '--json') asJson = true;
  else if (args[i] === '--no-diagrams') diagrams = false;
  else inputs.push(args[i]);
}
const files = [];
for (const p of inputs) {
  if (statSync(p).isDirectory()) for (const f of readdirSync(p).sort()) { if (f.endsWith('.json')) files.push(join(p, f)); }
  else files.push(p);
}
const workflows = []; const problems = [];
for (const f of files) {
  try {
    const found = extractWorkflows(JSON.parse(readFileSync(f, 'utf8')), basename(f));
    if (!found.length) problems.push(`${f}: no workflow found`);
    workflows.push(...found);
  } catch (e) { problems.push(`${f}: ${e.message}`); }
}
for (const p of problems) console.error(`warning: ${p}`);
if (!workflows.length) { console.error('No workflows found.'); process.exit(1); }
const rep = analyzeExport(workflows);
const out = asJson ? JSON.stringify(rep, null, 2) : toMarkdown(rep, { includeDiagrams: diagrams });
if (outFile) { writeFileSync(outFile, out); console.error(`Wrote ${outFile} (${rep.totals.workflows} workflows, ${rep.riskCounts.high} high-risk findings)`); }
else process.stdout.write(out + '\n');
