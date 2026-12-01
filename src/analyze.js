// n8n-takeover: static analysis of n8n workflow exports.
// Pure ES module. No network, no dependencies. Runs in the browser and in Node >= 18.

const TRIGGER_HINT = /trigger$/i;

// Node types that write somewhere outside n8n, and which operations count as a write.
const WRITE_OPS = /^(append|appendOrUpdate|update|upsert|create|insert|send|sendAndWait|post|reply|delete|deleteRow|clear|upload|move|copy|share|executeQuery|publish|add|set|createOrUpdate|sendMessage|sendEmail|draft|createRecord|updateRecord)$/i;
const ALWAYS_WRITE_TYPES = new Set([
  'n8n-nodes-base.emailSend',
  'n8n-nodes-base.respondToWebhook',
]);
const NO_RESOURCE_TYPES = new Set([
  'n8n-nodes-base.stickyNote', 'n8n-nodes-base.set', 'n8n-nodes-base.if', 'n8n-nodes-base.switch',
  'n8n-nodes-base.merge', 'n8n-nodes-base.code', 'n8n-nodes-base.function', 'n8n-nodes-base.functionItem',
  'n8n-nodes-base.noOp', 'n8n-nodes-base.wait', 'n8n-nodes-base.filter', 'n8n-nodes-base.splitInBatches',
  'n8n-nodes-base.splitOut', 'n8n-nodes-base.aggregate', 'n8n-nodes-base.limit', 'n8n-nodes-base.sort',
  'n8n-nodes-base.removeDuplicates', 'n8n-nodes-base.dateTime', 'n8n-nodes-base.html',
  'n8n-nodes-base.extractFromFile', 'n8n-nodes-base.convertToFile', 'n8n-nodes-base.itemLists',
]);

// Patterns that look like real secrets pasted into parameters. Kept conservative on purpose.
const SECRET_PATTERNS = [
  ['OpenAI-style key', /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}/],
  ['Anthropic key', /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['GitHub token', /\b(?:ghp|gho|ghs|github_pat)_[A-Za-z0-9_]{20,}/],
  ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['Stripe secret key', /\b(?:sk|rk)_live_[0-9a-zA-Z]{20,}/],
  ['Telegram bot token', /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/],
  ['Bearer token', /Bearer\s+(?!\{\{)[A-Za-z0-9._~+/-]{24,}=*/],
  ['Private key block', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
];
const SECRET_KEY_NAMES = /^(api[_-]?key|apikey|token|access[_-]?token|secret|client[_-]?secret|password|passwd|x-api-key|authorization)$/i;

// Values that are obviously template placeholders, not real secrets.
export function looksLikePlaceholder(v) {
  const s = String(v).replace(/^Bearer\s+/i, '').trim();
  return /your|<[^>]+>|\[[^\]]+\]|enter[-_ ]|replace|placeholder|xxxx|example|changeme|^\*+$/i.test(s) || /^[A-Z][A-Z0-9_]*(KEY|TOKEN|SECRET|PASSWORD)$/.test(s);
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// ---------- input normalisation ----------

/** Accepts a parsed JSON value and returns an array of workflow objects. */
export function extractWorkflows(value, sourceName = 'input') {
  const out = [];
  const visit = (v, label) => {
    if (!v || typeof v !== 'object') return;
    if (Array.isArray(v)) { v.forEach((x, i) => visit(x, `${label}[${i}]`)); return; }
    if (Array.isArray(v.nodes) && v.connections && typeof v.connections === 'object') {
      out.push({ ...v, __source: label });
      return;
    }
    // n8n public API list shape {data: [...]}, template API shape {workflow: {...}}
    if (Array.isArray(v.data)) { visit(v.data, label); return; }
    if (v.workflow && typeof v.workflow === 'object') { visit({ name: v.name, id: v.id, ...v.workflow }, label); return; }
  };
  visit(value, sourceName);
  return out;
}

// ---------- helpers ----------

const shortType = (t = '') => t.replace(/^@?n8n\/n8n-nodes-langchain\./, 'ai.').replace(/^n8n-nodes-base\./, '').replace(/^@[^/]+\//, '');
const isSticky = (n) => n.type === 'n8n-nodes-base.stickyNote';
const isTrigger = (n) => TRIGGER_HINT.test(n.type) || n.type === 'n8n-nodes-base.webhook' || n.type === 'n8n-nodes-base.cron' || n.type === 'n8n-nodes-base.interval' || /\.chatTrigger$/.test(n.type);
const isExpr = (s) => typeof s === 'string' && (s.startsWith('=') || s.includes('{{'));
const pad2 = (n) => String(n).padStart(2, '0');
const hourStr = (h = 0, m = 0) => `${pad2(h)}:${pad2(m)}`;
const rlValue = (v) => (v && typeof v === 'object' && '__rl' in v) ? (v.cachedResultName || v.value || '') : v;

function walkStrings(obj, fn, path = []) {
  if (typeof obj === 'string') { fn(obj, path); return; }
  if (!obj || typeof obj !== 'object') return;
  for (const [k, v] of Object.entries(obj)) walkStrings(v, fn, path.concat(k));
}

function hostOf(url) {
  if (typeof url !== 'string') return null;
  let u = url.trim();
  if (u.startsWith('=')) u = u.slice(1);
  const m = u.match(/^(https?):\/\/([^/{}?#\s]+)/i);
  if (!m) return null;
  return m[2].toLowerCase();
}

// ---------- schedules in plain English ----------

export function describeCron(expr) {
  if (typeof expr !== 'string') return 'custom cron';
  const parts = expr.trim().split(/\s+/);
  // n8n accepts 5 or 6 fields (optional seconds first)
  const f = parts.length === 6 ? parts.slice(1) : parts;
  if (f.length !== 5) return `cron \`${expr}\``;
  const [min, hour, dom, mon, dow] = f;
  const num = (s) => /^\d+$/.test(s);
  if (num(min) && num(hour) && dom === '*' && mon === '*' && dow === '*') return `every day at ${hourStr(+hour, +min)}`;
  if (num(min) && num(hour) && dom === '*' && mon === '*' && /^[\d,-]+$/.test(dow)) {
    const days = expandList(dow).map((d) => DAY_NAMES[d % 7]).filter(Boolean);
    if (dow === '1-5') return `weekdays at ${hourStr(+hour, +min)}`;
    return `every ${days.join(', ')} at ${hourStr(+hour, +min)}`;
  }
  if (num(min) && num(hour) && num(dom) && mon === '*' && dow === '*') return `monthly on day ${dom} at ${hourStr(+hour, +min)}`;
  if (/^\*\/\d+$/.test(min) && hour === '*' && dom === '*' && mon === '*' && dow === '*') return `every ${min.slice(2)} minutes`;
  if (num(min) && /^\*\/\d+$/.test(hour) && dom === '*' && mon === '*' && dow === '*') return `every ${hour.slice(2)} hours at :${pad2(+min)}`;
  if (num(min) && hour === '*' && dom === '*' && mon === '*' && dow === '*') return `every hour at :${pad2(+min)}`;
  if (min === '*' && hour === '*' && dom === '*' && mon === '*' && dow === '*') return 'every minute';
  return `cron \`${expr}\``;
}

function expandList(s) {
  const out = [];
  for (const part of s.split(',')) {
    const [a, b] = part.split('-').map(Number);
    if (Number.isFinite(a) && Number.isFinite(b)) for (let i = a; i <= b; i++) out.push(i);
    else if (Number.isFinite(a)) out.push(a);
  }
  return out;
}

function describeScheduleRule(r = {}) {
  const field = r.field || 'days';
  const at = hourStr(r.triggerAtHour ?? 0, r.triggerAtMinute ?? 0);
  switch (field) {
    case 'seconds': return `every ${r.secondsInterval ?? 30} seconds`;
    case 'minutes': return `every ${r.minutesInterval ?? 5} minutes`;
    case 'hours': return `every ${r.hoursInterval ?? 1} hour(s) at :${pad2(r.triggerAtMinute ?? 0)}`;
    case 'days': return (r.daysInterval && r.daysInterval > 1) ? `every ${r.daysInterval} days at ${at}` : `every day at ${at}`;
    case 'weeks': {
      const days = (Array.isArray(r.triggerAtDay) ? r.triggerAtDay : [r.triggerAtDay ?? 0]).map((d) => DAY_NAMES[d] || d);
      const every = r.weeksInterval && r.weeksInterval > 1 ? `every ${r.weeksInterval} weeks on` : 'every';
      return `${every} ${days.join(', ')} at ${at}`;
    }
    case 'months': return `every ${r.monthsInterval ?? 1} month(s) on day ${r.triggerAtDayOfMonth ?? 1} at ${at}`;
    case 'cronExpression': return describeCron(r.expression);
    default: return `schedule (${field})`;
  }
}

function describePollTimes(pt) {
  const items = pt?.item || [];
  if (!items.length) return 'polls every minute (n8n default)';
  return items.map((i) => {
    const mode = String(i.mode || '').replace(/^=/, '');
    switch (mode) {
      case 'everyMinute': return 'polls every minute';
      case 'everyHour': return `polls every hour at :${pad2(i.minute ?? 0)}`;
      case 'everyDay': return `polls every day at ${hourStr(i.hour ?? 0, i.minute ?? 0)}`;
      case 'everyWeek': return `polls every ${DAY_NAMES[i.weekday] || 'week'} at ${hourStr(i.hour ?? 0, i.minute ?? 0)}`;
      case 'everyX': return `polls every ${i.value ?? '?'} ${i.unit ?? 'minutes'}`;
      case 'custom': return describeCron(i.cronExpression);
      default: return `polls (${mode || 'custom'})`;
    }
  }).join('; ');
}

export function describeTrigger(n) {
  const p = n.parameters || {};
  const t = n.type;
  if (t === 'n8n-nodes-base.scheduleTrigger') {
    const rules = p.rule?.interval || [{}];
    return { kind: 'schedule', text: rules.map(describeScheduleRule).join('; ') };
  }
  if (t === 'n8n-nodes-base.cron') {
    const items = p.triggerTimes?.item || [];
    const text = items.map((i) => {
      if (i.mode === 'everyDay') return `every day at ${hourStr(i.hour ?? 14, i.minute ?? 0)}`;
      if (i.mode === 'everyHour') return `every hour at :${pad2(i.minute ?? 0)}`;
      if (i.mode === 'everyWeek') return `every ${DAY_NAMES[i.weekday] || 'week'} at ${hourStr(i.hour ?? 14, i.minute ?? 0)}`;
      if (i.mode === 'everyMinute') return 'every minute';
      if (i.mode === 'custom') return describeCron(i.cronExpression);
      return i.mode || 'custom';
    }).join('; ') || 'every day at 14:00 (n8n default)';
    return { kind: 'schedule', text };
  }
  if (t === 'n8n-nodes-base.interval') return { kind: 'schedule', text: `every ${p.interval ?? 1} ${p.unit ?? 'seconds'}` };
  if (t === 'n8n-nodes-base.webhook') {
    const auth = p.authentication || 'none';
    return { kind: 'webhook', text: `${p.httpMethod || 'GET'} /webhook/${p.path || n.webhookId || '?'}`, auth, method: p.httpMethod || 'GET', path: p.path || n.webhookId || '' };
  }
  if (t === 'n8n-nodes-base.formTrigger') return { kind: 'form', text: `form "${p.formTitle || n.name}"`, auth: p.authentication || 'none' };
  if (/\.chatTrigger$/.test(t)) return { kind: 'chat', text: p.public ? 'public chat page' : 'chat (n8n editor / embedded)', auth: p.public ? (p.authentication || 'none') : 'n8n' };
  if (t === 'n8n-nodes-base.manualTrigger') return { kind: 'manual', text: 'manual only (someone clicks "Execute")' };
  if (t === 'n8n-nodes-base.errorTrigger') return { kind: 'error', text: 'runs when another workflow fails (error workflow)' };
  if (t === 'n8n-nodes-base.executeWorkflowTrigger') return { kind: 'subworkflow', text: 'called by another workflow' };
  if (p.pollTimes) return { kind: 'poll', text: `${shortType(t).replace(/Trigger$/, '')}: ${describePollTimes(p.pollTimes)}` };
  return { kind: 'app', text: `${shortType(t).replace(/Trigger$/i, '')} event` };
}

// ---------- graph helpers ----------

function buildGraph(wf) {
  const out = new Map(); // name -> Set(name)
  const inbound = new Map();
  for (const [from, byType] of Object.entries(wf.connections || {})) {
    for (const [ctype, outputs] of Object.entries(byType || {})) {
      for (const output of outputs || []) {
        for (const c of output || []) {
          if (!c || !c.node) continue;
          if (!out.has(from)) out.set(from, new Set());
          out.get(from).add(c.node);
          if (!inbound.has(c.node)) inbound.set(c.node, []);
          inbound.get(c.node).push({ from, type: ctype });
        }
      }
    }
  }
  return { out, inbound };
}

function isWriteNode(n) {
  if (ALWAYS_WRITE_TYPES.has(n.type)) return true;
  if (NO_RESOURCE_TYPES.has(n.type) || isTrigger(n) || isSticky(n)) return false;
  if (/Tool$/.test(n.type)) return false; // tools are judged as part of an agent
  if (/langchain\.(lm|embeddings|memory|outputParser|textSplitter|documentDefault|vectorStore|chain|agent|openAi|googleGemini|anthropic|tool)/i.test(n.type)) return false;
  const op = n.parameters?.operation;
  if (typeof op === 'string') return WRITE_OPS.test(op);
  if (n.type === 'n8n-nodes-base.httpRequest') {
    const m = (n.parameters?.method || n.parameters?.requestMethod || 'GET').toUpperCase();
    return m !== 'GET' && m !== 'HEAD';
  }
  // Node with credentials and no explicit operation: many default to create/send (Slack, Telegram, ...)
  if (n.credentials && /telegram|slack|discord|whatsapp|twilio|mattermost/i.test(n.type)) return true;
  return false;
}

function writeTarget(n) {
  const p = n.parameters || {};
  const bits = [];
  const doc = rlValue(p.documentId); const sheet = rlValue(p.sheetName);
  if (doc) bits.push(`doc ${doc}`);
  if (sheet) bits.push(`sheet ${sheet}`);
  const base = rlValue(p.base); const table = rlValue(p.table) || rlValue(p.tableId) || p.tableName;
  if (base) bits.push(`base ${base}`);
  if (table) bits.push(`table ${typeof table === 'string' ? table : ''}`);
  if (p.channel || p.channelId) bits.push(`channel ${rlValue(p.channelId) || p.channel}`);
  const show = (v) => (isExpr(v) ? '(from the data)' : v);
  if (p.toEmail || p.sendTo || p.to) bits.push(`to ${show(p.toEmail || p.sendTo || p.to)}`);
  if (p.chatId) bits.push(`chat ${show(p.chatId)}`);
  if (n.type === 'n8n-nodes-base.httpRequest') bits.push(`${(p.method || 'POST').toUpperCase()} ${hostOf(p.url) || (isExpr(p.url) ? '(URL built from an expression)' : p.url || '?')}`);
  return bits.filter((b) => b && !/^(doc|sheet|base|table|channel|to|chat) =?$/.test(b)).join(', ');
}

// ---------- per-workflow analysis ----------

export function analyzeWorkflow(wf) {
  const nodes = (wf.nodes || []).filter((n) => n && n.type);
  const live = nodes.filter((n) => !isSticky(n));
  const enabled = live.filter((n) => !n.disabled);
  const { out, inbound } = buildGraph(wf);
  const settings = wf.settings || {};
  const id = wf.id != null ? String(wf.id) : '';
  const name = wf.name || id || wf.__source || 'Untitled workflow';

  const triggers = enabled.filter(isTrigger).map((n) => ({ node: n.name, type: n.type, ...describeTrigger(n) }));

  const credentials = [];
  for (const n of live) {
    for (const [ctype, c] of Object.entries(n.credentials || {})) {
      credentials.push({ node: n.name, nodeType: n.type, credType: ctype, credId: c?.id ? String(c.id) : '', credName: c?.name || '(unnamed)', disabled: !!n.disabled });
    }
  }

  const hosts = new Map();
  for (const n of enabled) {
    if (!/httpRequest/.test(n.type)) continue;
    const url = n.parameters?.url;
    const h = hostOf(url) || (isExpr(url) ? '(built from an expression)' : null);
    if (!h) continue;
    if (!hosts.has(h)) hosts.set(h, []);
    hosts.get(h).push(n.name);
  }

  const writes = enabled.filter(isWriteNode).map((n) => ({ node: n.name, type: n.type, op: n.parameters?.operation || '', target: writeTarget(n) }));

  const subworkflows = enabled.filter((n) => n.type === 'n8n-nodes-base.executeWorkflow' || n.type === '@n8n/n8n-nodes-langchain.toolWorkflow').map((n) => {
    const w = n.parameters?.workflowId;
    return { node: n.name, workflowId: String(rlValue(typeof w === 'object' ? { ...w, cachedResultName: undefined } : w) || ''), workflowName: (w && w.cachedResultName) || '' , source: n.parameters?.source || 'database' };
  });

  const ai = enabled.filter((n) => /langchain/.test(n.type)).map((n) => {
    const p = n.parameters || {};
    const model = rlValue(p.model) || rlValue(p.modelId) || p.modelName || p.options?.model || '';
    return { node: n.name, type: shortType(n.type), model: typeof model === 'string' ? model : '' };
  });
  const aiModels = ai.filter((a) => /^ai\.(lmChat|lm|openAi|googleGemini|anthropic|embeddings)/.test(a.type));
  const agents = enabled.filter((n) => /langchain\.agent$/.test(n.type));

  const notes = nodes.filter(isSticky).map((n) => (n.parameters?.content || '').trim()).filter(Boolean);

  // ---- risks ----
  const risks = [];
  const add = (severity, code, title, detail, nodesList = []) => risks.push({ severity, code, title, detail, nodes: nodesList });

  const autoTriggers = triggers.filter((t) => !['manual', 'subworkflow', 'error'].includes(t.kind));
  const isErrorWorkflow = triggers.some((t) => t.kind === 'error');

  if (autoTriggers.length && !settings.errorWorkflow && !isErrorWorkflow) {
    add('high', 'no-error-workflow', 'No error workflow set',
      'If this fails at 3am nobody gets told. Set Workflow settings → Error workflow. Note: error workflows only fire for runs that start and fail. A trigger that stops firing, or a green run with 0 items, will still be silent.');
  }

  const http = enabled.filter((n) => n.type === 'n8n-nodes-base.httpRequest' || n.type === 'n8n-nodes-base.httpRequestTool');
  const noRetry = http.filter((n) => !n.retryOnFail);
  if (noRetry.length) add('medium', 'http-no-retry', `${noRetry.length} HTTP node(s) without Retry On Fail`, 'One timeout or 429 kills the run. If the API is paid or creates things, add an Idempotency-Key before turning retries on, or a retry can charge or create twice.', noRetry.map((n) => n.name));
  const noTimeout = http.filter((n) => !n.parameters?.options?.timeout);
  if (noTimeout.length) add('low', 'http-no-timeout', `${noTimeout.length} HTTP node(s) with no timeout`, 'A hung API can hold the execution open for a long time. Set Options → Timeout.', noTimeout.map((n) => n.name));

  const swallow = enabled.filter((n) => n.continueOnFail || n.onError === 'continueRegularOutput');
  if (swallow.length) add('high', 'swallowed-errors', `${swallow.length} node(s) continue on error into the normal path`, 'An error here turns into a normal item and the run goes green. Downstream nodes then write or send based on an error object. Prefer "Continue (using error output)" and handle that branch.', swallow.map((n) => n.name));
  const errOut = enabled.filter((n) => n.onError === 'continueErrorOutput');
  const deadErr = errOut.filter((n) => {
    const outs = wf.connections?.[n.name]?.main || [];
    return !(outs[1] && outs[1].length);
  });
  if (deadErr.length) add('high', 'error-output-unconnected', `${deadErr.length} node(s) send errors to an output that goes nowhere`, 'Errors are routed to the error output, but nothing is connected to it, so failures vanish and the run stays green.', deadErr.map((n) => n.name));

  const always = enabled.filter((n) => n.alwaysOutputData);
  if (always.length) add('medium', 'always-output-data', `${always.length} node(s) have Always Output Data on`, 'When the node finds nothing it emits one empty item, so the next steps still run (for example appending a blank row or sending an empty message).', always.map((n) => n.name));

  const openHooks = triggers.filter((t) => (t.kind === 'webhook' || t.kind === 'form' || t.kind === 'chat') && (t.auth === 'none' || !t.auth));
  if (openHooks.length) add('medium', 'open-webhook', `${openHooks.length} public entry point(s) with no authentication`, 'Anyone who finds the URL can trigger it. Fine for some forms; risky if it writes data or spends API credits.', openHooks.map((t) => t.node));

  const secrets = [];
  const authInNode = [];
  for (const n of live) {
    walkStrings(n.parameters, (s, path) => {
      for (const [label, re] of SECRET_PATTERNS) {
        if (re.test(s)) { secrets.push({ node: n.name, label, where: path.join('.') }); return; }
      }
      const key = path[path.length - 1];
      if (SECRET_KEY_NAMES.test(String(key)) && s.length >= 12 && !isExpr(s) && !looksLikePlaceholder(s)) {
        secrets.push({ node: n.name, label: `value of "${key}"`, where: path.join('.') });
      }
    });
    // header/query parameter pairs: {name: 'Authorization', value: '...'}
    const pairs = [];
    const collect = (o) => {
      if (!o || typeof o !== 'object') return;
      if (Array.isArray(o)) { o.forEach(collect); return; }
      if (typeof o.name === 'string' && typeof o.value === 'string') pairs.push(o);
      Object.values(o).forEach(collect);
    };
    collect(n.parameters);
    for (const p of pairs) {
      if (SECRET_KEY_NAMES.test(p.name.trim()) && p.value.length >= 8 && !isExpr(p.value)) {
        if (looksLikePlaceholder(p.value)) authInNode.push(n.name);
        else if (!secrets.some((s) => s.node === n.name)) secrets.push({ node: n.name, label: `header/param "${p.name}"`, where: 'parameters' });
      }
    }
    if (n.type === 'n8n-nodes-base.code' || n.type === 'n8n-nodes-base.function') {
      const code = n.parameters?.jsCode || n.parameters?.functionCode || n.parameters?.pythonCode || '';
      if (/(api[_-]?key|token|secret|password)\s*[:=]\s*['"][^'"\s]{12,}['"]/i.test(code) && !secrets.some((s) => s.node === n.name)) {
        secrets.push({ node: n.name, label: 'string assigned to a key/token/password variable in code', where: 'code' });
      }
    }
  }
  if (secrets.length) add('high', 'hardcoded-secret', `${secrets.length} possible hard-coded secret(s)`, 'A key pasted into a node travels with every export and copy of this workflow, and rotating it means editing nodes. Move it into an n8n credential. (Pattern match only: double-check before panicking.)', [...new Set(secrets.map((s) => s.node))]);

  const authOnly = [...new Set(authInNode)].filter((x) => !secrets.some((s) => s.node === x));
  if (authOnly.length) add('low', 'auth-in-node', `${authOnly.length} node(s) expect a key typed straight into a header`, 'Right now it is a placeholder, but whoever fills it in will paste a real key into the node, where it travels with every export. Use a Header Auth credential instead.', authOnly);

  const pinned = Object.keys(wf.pinData || {}).filter((k) => (wf.pinData[k] || []).length);
  if (pinned.length) add('medium', 'pinned-data', `Pinned test data on ${pinned.length} node(s)`, 'Pinned data replaces real output in manual runs and may contain real customer data inside the export.', pinned);

  const disabled = live.filter((n) => n.disabled);
  if (disabled.length) add('low', 'disabled-nodes', `${disabled.length} disabled node(s)`, 'Disabled nodes are skipped. Either someone switched off a step on purpose or forgot to switch it back on. Ask.', disabled.map((n) => n.name));

  // filter/IF feeding a write: a green run can quietly do nothing
  const filterTypes = new Set(['n8n-nodes-base.filter', 'n8n-nodes-base.if', 'n8n-nodes-base.switch', 'n8n-nodes-base.removeDuplicates', 'n8n-nodes-base.limit']);
  const byName = new Map(nodes.map((n) => [n.name, n]));
  const zeroPaths = [];
  for (const w of writes) {
    // walk upstream up to 4 hops for a filtering node
    const seen = new Set(); let frontier = [w.node]; let found = null;
    for (let hop = 0; hop < 4 && frontier.length && !found; hop++) {
      const next = [];
      for (const name of frontier) {
        for (const e of inbound.get(name) || []) {
          if (seen.has(e.from)) continue; seen.add(e.from);
          const nn = byName.get(e.from);
          if (nn && filterTypes.has(nn.type)) { found = nn.name; break; }
          next.push(e.from);
        }
        if (found) break;
      }
      frontier = next;
    }
    if (found) zeroPaths.push(`${found} → ${w.node}`);
  }
  if (zeroPaths.length && autoTriggers.length) add('medium', 'green-but-empty', 'Can finish green with nothing written', 'A filter or IF sits before a write. If an upstream field gets renamed, everything gets filtered out, the write never runs, and n8n still marks the run Success. Consider a count check that raises an error, or an outside "did it write today?" check.', zeroPaths);

  const agentsWithTools = agents.filter((a) => (inbound.get(a.name) || []).some((e) => e.type === 'ai_tool'));
  if (agentsWithTools.length) add('medium', 'agent-tool-errors', `${agentsWithTools.length} AI agent(s) with tools`, 'When a tool call fails, the agent can still finish green and fill the gap with a guess. Check tool results, or ask the agent to output an explicit status you can test.', agentsWithTools.map((a) => a.name));

  if (wf.active === false && autoTriggers.length) add('info', 'inactive', 'Workflow is not active', 'It has automatic triggers but is switched off in this export. Confirm whether it is meant to be running.');

  const order = { high: 0, medium: 1, low: 2, info: 3 };
  risks.sort((a, b) => order[a.severity] - order[b.severity]);

  return {
    id, name, source: wf.__source || '', active: wf.active, tags: (wf.tags || []).map((t) => t.name || t),
    nodeCount: live.length, disabledCount: disabled.length,
    timezone: settings.timezone || '', errorWorkflow: settings.errorWorkflow || '', isErrorWorkflow,
    triggers, credentials, hosts: [...hosts.entries()].map(([host, nodesList]) => ({ host, nodes: nodesList })),
    writes, subworkflows, ai, aiModels, notes, risks, secrets,
    nodes: live.map((n) => ({ name: n.name, type: n.type, disabled: !!n.disabled })),
    edges: [...out.entries()].flatMap(([from, tos]) => [...tos].map((to) => [from, to])),
  };
}

// ---------- whole-export analysis ----------

export function analyzeExport(workflows) {
  const results = workflows.map(analyzeWorkflow);
  const byId = new Map(results.filter((r) => r.id).map((r) => [r.id, r]));

  const credMap = new Map();
  for (const r of results) {
    for (const c of r.credentials) {
      const key = `${c.credType}:${c.credId ? `id:${c.credId}` : `name:${c.credName}`}`;
      if (!credMap.has(key)) credMap.set(key, { key, credId: c.credId, credName: c.credName, credType: c.credType, workflows: new Map() });
      const e = credMap.get(key);
      if (!e.workflows.has(r.name)) e.workflows.set(r.name, { name: r.name, id: r.id, active: r.active, nodes: [] });
      e.workflows.get(r.name).nodes.push(c.node);
    }
  }
  const credentials = [...credMap.values()].map((c) => ({
    ...c,
    workflows: [...c.workflows.values()],
    activeCount: [...c.workflows.values()].filter((w) => w.active === true).length,
  })).sort((a, b) => b.workflows.length - a.workflows.length || b.activeCount - a.activeCount || a.credName.localeCompare(b.credName));

  const webhooks = results.flatMap((r) => r.triggers.filter((t) => ['webhook', 'form', 'chat'].includes(t.kind)).map((t) => ({ workflow: r.name, active: r.active, ...t })));
  const schedules = results.flatMap((r) => r.triggers.filter((t) => t.kind === 'schedule' || t.kind === 'poll').map((t) => ({ workflow: r.name, active: r.active, timezone: r.timezone, ...t })));

  const missingRefs = [];
  for (const r of results) {
    if (r.errorWorkflow && !byId.has(String(r.errorWorkflow))) missingRefs.push({ workflow: r.name, kind: 'error workflow', ref: r.errorWorkflow });
    for (const s of r.subworkflows) {
      if (s.source === 'database' && s.workflowId && !isExpr(s.workflowId) && !byId.has(s.workflowId)) missingRefs.push({ workflow: r.name, kind: 'sub-workflow', ref: s.workflowName ? `${s.workflowName} (${s.workflowId})` : s.workflowId });
    }
  }
  const calledBy = new Map();
  for (const r of results) for (const s of r.subworkflows) {
    const target = byId.get(s.workflowId);
    if (target) { if (!calledBy.has(target.name)) calledBy.set(target.name, new Set()); calledBy.get(target.name).add(r.name); }
  }

  const hosts = new Map();
  for (const r of results) for (const h of r.hosts) { if (!hosts.has(h.host)) hosts.set(h.host, new Set()); hosts.get(h.host).add(r.name); }

  for (const r of results) {
    const target = r.errorWorkflow ? byId.get(String(r.errorWorkflow)) : null;
    r.errorWorkflowName = target ? target.name : '';
  }

  const riskCounts = { high: 0, medium: 0, low: 0, info: 0 };
  for (const r of results) for (const k of r.risks) riskCounts[k.severity]++;

  return {
    workflows: results,
    credentials,
    webhooks,
    schedules,
    missingRefs,
    calledBy: Object.fromEntries([...calledBy.entries()].map(([k, v]) => [k, [...v]])),
    hosts: [...hosts.entries()].map(([host, ws]) => ({ host, workflows: [...ws] })).sort((a, b) => b.workflows.length - a.workflows.length),
    riskCounts,
    totals: {
      workflows: results.length,
      active: results.filter((r) => r.active === true).length,
      nodes: results.reduce((s, r) => s + r.nodeCount, 0),
      credentials: credentials.length,
    },
  };
}

export { shortType };
