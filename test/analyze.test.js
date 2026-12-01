import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { extractWorkflows, analyzeExport, analyzeWorkflow, describeCron, describeTrigger, looksLikePlaceholder } from '../src/analyze.js';
import { toMarkdown } from '../src/report.js';

const sample = JSON.parse(readFileSync(new URL('../examples/inherited-lumberyard.json', import.meta.url)));

test('extractWorkflows handles single, array, {data:[]} and template shapes', () => {
  const one = sample[0];
  assert.equal(extractWorkflows(one).length, 1);
  assert.equal(extractWorkflows(sample).length, 7);
  assert.equal(extractWorkflows({ data: sample }).length, 7);
  assert.equal(extractWorkflows({ workflow: { name: 'x', workflow: { nodes: [], connections: {} } } }).length, 1);
  assert.equal(extractWorkflows({ hello: 'world' }).length, 0);
});

test('cron descriptions', () => {
  assert.equal(describeCron('0 7 * * 1-5'), 'weekdays at 07:00');
  assert.equal(describeCron('0 8 * * *'), 'every day at 08:00');
  assert.equal(describeCron('*/15 * * * *'), 'every 15 minutes');
  assert.equal(describeCron('0 6 * * 1'), 'every Monday at 06:00');
  assert.equal(describeCron('30 0 1 * *'), 'monthly on day 1 at 00:30');
  assert.equal(describeCron('0 0 9 * * *'), 'every day at 09:00'); // 6-field with seconds
  assert.match(describeCron('5 4 * 2 *'), /cron/);
});

test('schedule trigger rules', () => {
  const t = (rule) => describeTrigger({ type: 'n8n-nodes-base.scheduleTrigger', parameters: { rule: { interval: [rule] } } }).text;
  assert.equal(t({ triggerAtHour: 12 }), 'every day at 12:00');
  assert.equal(t({ field: 'hours', hoursInterval: 6 }), 'every 6 hour(s) at :00');
  assert.equal(t({ field: 'weeks', triggerAtDay: [1], triggerAtHour: 7 }), 'every Monday at 07:00');
  assert.equal(t({ daysInterval: 2, triggerAtHour: 6, triggerAtMinute: 5 }), 'every 2 days at 06:05');
  assert.equal(t({ field: 'minutes', minutesInterval: 10 }), 'every 10 minutes');
});

test('placeholders are not treated as secrets', () => {
  for (const v of ['Bearer YOUR_TOKEN_HERE', '<your-api-key>', '[YOUR_SERPAPI_KEY]', 'DUBLAB_API_KEY', 'enter-your-key']) assert.ok(looksLikePlaceholder(v), v);
  assert.ok(!looksLikePlaceholder('Bearer sk-proj-DEMOnotArealKEY0000000000000000000000'));
});

test('sample export: credential blast radius', () => {
  const rep = analyzeExport(sample);
  const sheets = rep.credentials.find((c) => c.credId === 'cr02');
  assert.equal(sheets.workflows.length, 4);
  assert.equal(sheets.activeCount, 3);
  assert.equal(rep.credentials[0].credId, 'cr02', 'most-shared credential first');
});

test('sample export: expected risks fire', () => {
  const rep = analyzeExport(sample);
  const codes = (name) => rep.workflows.find((w) => w.name === name).risks.map((r) => r.code);
  assert.ok(!codes('PO intake: Gmail → Sheets').includes('no-error-workflow'));
  assert.ok(codes('PO intake: Gmail → Sheets').includes('green-but-empty'));
  assert.ok(codes('Website quote requests → Slack').includes('swallowed-errors'));
  assert.ok(codes('Website quote requests → Slack').includes('open-webhook'));
  assert.ok(codes('Overdue invoice reminders').includes('hardcoded-secret'));
  assert.ok(codes('Delivery-day SMS to customers').includes('always-output-data'));
  assert.ok(codes('AI inbox triage (drafts replies)').includes('agent-tool-errors'));
  assert.ok(codes('AI inbox triage (drafts replies)').includes('pinned-data'));
  assert.ok(!codes('Error handler → Slack').includes('no-error-workflow'), 'error workflows do not need an error workflow');
  assert.ok(!codes('Weekly stock report').includes('http-no-retry'));
});

test('missing sub-workflow references are reported', () => {
  const wf = { id: 'a', name: 'A', nodes: [{ name: 'Call', type: 'n8n-nodes-base.executeWorkflow', parameters: { workflowId: { __rl: true, value: 'zzz', cachedResultName: 'Gone' } } }], connections: {} };
  const rep = analyzeExport([wf]);
  assert.equal(rep.missingRefs.length, 1);
  assert.match(rep.missingRefs[0].ref, /Gone/);
});

test('report escapes table-breaking characters and renders', () => {
  const wf = { id: 'x', name: 'Pipe | name', nodes: [{ name: 'T', type: 'n8n-nodes-base.manualTrigger', parameters: {} }], connections: {} };
  const md = toMarkdown(analyzeExport([wf]));
  assert.match(md, /Pipe \\\| name/);
});

test('empty and odd workflows do not crash', () => {
  assert.doesNotThrow(() => analyzeWorkflow({ nodes: [], connections: {} }));
  assert.doesNotThrow(() => analyzeWorkflow({ nodes: [{ name: 'x', type: 'n8n-nodes-base.httpRequest' }], connections: { x: { main: [null, [null]] } } }));
});

// Optional: run against public templates in fixtures/templates (not committed; see README)
const tdir = new URL('../fixtures/templates/', import.meta.url);
test('public n8n templates corpus parses without errors', { skip: !existsSync(tdir) }, () => {
  const files = readdirSync(tdir).filter((f) => f.endsWith('.json'));
  const wfs = files.flatMap((f) => extractWorkflows(JSON.parse(readFileSync(new URL(f, tdir))), f));
  assert.equal(wfs.length, files.length);
  const rep = analyzeExport(wfs);
  assert.equal(rep.workflows.length, files.length);
  assert.ok(toMarkdown(rep).length > 1000);
});
