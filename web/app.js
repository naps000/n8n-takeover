import { extractWorkflows, analyzeExport, shortType } from '../src/analyze.js';
import { toMarkdown } from '../src/report.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const statusPill = (a) => (a === true ? '<span class="pill on">active</span>' : a === false ? '<span class="pill">inactive</span>' : '<span class="pill">unknown</span>');
let lastMarkdown = '';

function setStatus(text, kind = '') {
  const el = $('status');
  el.textContent = text || '';
  el.classList.toggle('is-busy', kind === 'busy');
  if (kind === 'error') { el.dataset.kind = 'error'; } else { delete el.dataset.kind; }
}
function setError(text) {
  const el = $('msg');
  el.textContent = text || '';
  if (text) el.dataset.kind = 'error'; else delete el.dataset.kind;
}

async function readFiles(fileList) {
  const files = [...fileList].filter((f) => f.name.toLowerCase().endsWith('.json'));
  if (![...fileList].length) { setError('No files dropped.'); return; }
  if (!files.length) { setError('No .json files in that drop. Export from n8n, or drop a folder of exports.'); return; }
  setError('');
  setStatus(`Reading ${files.length} file${files.length === 1 ? '' : 's'}…`, 'busy');
  const wfs = []; const problems = [];
  for (const f of files) {
    try {
      const found = extractWorkflows(JSON.parse(await f.text()), f.name);
      if (!found.length) problems.push(`${f.name}: no workflow inside`);
      wfs.push(...found);
    } catch (e) { problems.push(`${f.name}: ${e.message}`); }
  }
  run(wfs, problems, `${files.length} file${files.length === 1 ? '' : 's'}`, { scroll: true });
}

function run(wfs, problems = [], label = '', { scroll = false } = {}) {
  if (problems.length && !wfs.length) {
    setStatus('');
    setError(problems.join(' · ') + ' No n8n workflows found.');
    return;
  }
  if (problems.length) setError(problems.join(' · ')); else setError('');
  if (!wfs.length) {
    setStatus('');
    setError('No n8n workflows found in that input.');
    return;
  }
  const rep = analyzeExport(wfs);
  lastMarkdown = toMarkdown(rep);
  render(rep, label);
  setStatus(`Loaded ${rep.totals.workflows} workflow${rep.totals.workflows === 1 ? '' : 's'} from ${label}.`, '');
  if (scroll && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    $('out').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function render(rep, label) {
  $('out').classList.remove('hidden');
  const t = rep.totals; const rc = rep.riskCounts;
  $('srcinfo').textContent = `From ${label}`;
  $('summary').innerHTML = `<b>${t.workflows}</b> workflow${t.workflows === 1 ? '' : 's'} · <b>${t.active}</b> active · <b>${t.credentials}</b> credential${t.credentials === 1 ? '' : 's'} · <b>${rep.webhooks.length}</b> public URL${rep.webhooks.length === 1 ? '' : 's'} · <span class="sev-high">${rc.high} high</span> · <span class="sev-medium">${rc.medium} medium</span> · ${rc.low} low`;

  const noErr = rep.workflows.filter((w) => w.risks.some((r) => r.code === 'no-error-workflow'));
  const secretWfs = rep.workflows.filter((w) => w.secrets.length);
  const open = rep.webhooks.filter((w) => !w.auth || w.auth === 'none');
  const items = [`Confirm who owns each of the ${t.credentials} credentials below, starting with the most shared.`];
  if (noErr.length) items.push(`${noErr.length} automatic workflow(s) have no error workflow, so failures there are silent.`);
  if (secretWfs.length) items.push(`Possible hard-coded secrets in: ${secretWfs.map((w) => esc(w.name)).join(', ')}. Move them into credentials and rotate them.`);
  if (open.length) items.push(`${open.length} public URL(s) with no auth.`);
  if (rep.missingRefs.length) items.push(`${rep.missingRefs.length} reference(s) to workflows not in this export: ${rep.missingRefs.map((m) => `${esc(m.workflow)} → ${esc(m.ref)}`).join('; ')}`);
  items.push('Write down what a successful run means for each workflow (rows written, emails sent), not just “green”.');
  $('checklist').innerHTML = items.map((i) => `<li>${i}</li>`).join('');

  $('creds').innerHTML = rep.credentials.length
    ? `<table><thead><tr><th>Credential</th><th>Type</th><th>Workflows that break</th><th>Active</th></tr></thead><tbody>${rep.credentials.map((c) => `<tr><td><b>${esc(c.credName)}</b>${c.credId ? `<div class="muted mono">${esc(c.credId)}</div>` : ''}</td><td class="mono">${esc(c.credType)}</td><td>${c.workflows.map((w) => esc(w.name)).join('<br>')}</td><td class="mono">${c.activeCount}/${c.workflows.length}</td></tr>`).join('')}</tbody></table>`
    : '<p class="muted">No credentials referenced.</p>';

  const rows = [
    ...rep.schedules.map((s) => `<tr><td>${esc(s.workflow)}</td><td>${esc(s.text)} <span class="muted">${s.timezone ? esc(s.timezone) : 'instance tz'}</span></td><td>${statusPill(s.active)}</td></tr>`),
    ...rep.webhooks.map((w) => `<tr><td>${esc(w.workflow)}</td><td><code>${esc(w.text)}</code> ${w.auth && w.auth !== 'none' ? `<span class="pill">${esc(w.auth)}</span>` : '<span class="pill sev-medium">no auth</span>'}</td><td>${statusPill(w.active)}</td></tr>`),
  ];
  $('sched').innerHTML = rows.length
    ? `<table><thead><tr><th>Workflow</th><th>Runs</th><th>Status</th></tr></thead><tbody>${rows.join('')}</tbody></table>`
    : '<p class="muted">No schedules or webhooks.</p>';

  $('wfs').innerHTML = rep.workflows.map((w) => {
    const creds = [...new Set(w.credentials.map((c) => c.credName))];
    const risks = w.risks.map((r) => `<div class="risk"><span class="tag sev-${r.severity}">${esc(r.severity)}</span><b>${esc(r.title)}</b> <span class="muted">${esc(r.detail)}</span>${r.nodes.length ? ` <span class="muted">(${r.nodes.slice(0, 8).map(esc).join(', ')}${r.nodes.length > 8 ? ' …' : ''})</span>` : ''}</div>`).join('');
    return `<article class="wf"><h3>${esc(w.name)} ${statusPill(w.active)}</h3>
      <dl>
        <dt>Starts</dt><dd>${w.triggers.length ? w.triggers.map((t) => esc(t.text)).join('; ') : 'No trigger (called or clicked)'}</dd>
        ${rep.calledBy[w.name] ? `<dt>Called by</dt><dd>${rep.calledBy[w.name].map(esc).join(', ')}</dd>` : ''}
        <dt>Writes / sends</dt><dd>${w.writes.length ? w.writes.map((x) => `${esc(x.node)} <span class="muted">(${esc(shortType(x.type))}${x.op ? ' ' + esc(x.op) : ''}${x.target ? ': ' + esc(x.target) : ''})</span>`).join('; ') : '<span class="muted">Nothing detected</span>'}</dd>
        <dt>Credentials</dt><dd>${creds.length ? creds.map(esc).join(', ') : 'None'}</dd>
        ${w.aiModels.length ? `<dt>AI</dt><dd>${w.aiModels.map((a) => esc(a.node + (a.model ? ` (${a.model})` : ''))).join(', ')}</dd>` : ''}
        <dt>Error workflow</dt><dd>${w.isErrorWorkflow ? 'This is one' : w.errorWorkflow ? esc(w.errorWorkflowName || w.errorWorkflow) : '<span class="sev-high">None</span>'}</dd>
      </dl>${risks || '<div class="risk muted">No static risks found.</div>'}</article>`;
  }).join('');
}

async function loadSample({ scroll = false } = {}) {
  setError('');
  setStatus('Loading the sample…', 'busy');
  $('sample').disabled = true;
  try {
    const r = await fetch('./examples/inherited-lumberyard.json');
    if (!r.ok) throw new Error(`Could not load the sample (${r.status})`);
    run(extractWorkflows(await r.json(), 'sample'), [], 'the fictional sample', { scroll });
  } catch (e) {
    setStatus('');
    setError(`Could not load the sample. ${e.message}. You can still drop your own export.`);
  } finally {
    $('sample').disabled = false;
  }
}

/* theme */
const themeBtn = $('theme');
function systemTheme() { return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'; }
function applyTheme(mode) {
  const root = document.documentElement;
  if (!mode) { delete root.dataset.theme; mode = systemTheme(); }
  else root.dataset.theme = mode;
  const next = mode === 'light' ? 'Dark' : 'Light';
  themeBtn.textContent = next;
  themeBtn.setAttribute('aria-pressed', mode === 'light' ? 'true' : 'false');
  themeBtn.setAttribute('aria-label', `Switch to ${next.toLowerCase()} theme`);
}
applyTheme(localStorage.getItem('n8n-takeover-theme') || '');
themeBtn.onclick = () => {
  const current = document.documentElement.dataset.theme || systemTheme();
  const next = current === 'light' ? 'dark' : 'light';
  localStorage.setItem('n8n-takeover-theme', next);
  applyTheme(next);
};

const drop = $('drop');
$('pick').onclick = (e) => { e.stopPropagation(); $('file').click(); };
drop.onclick = (e) => { if (e.target.closest('button')) return; $('file').click(); };
drop.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('file').click(); } };
$('file').onchange = (e) => readFiles(e.target.files);
drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
drop.ondragleave = () => drop.classList.remove('over');
drop.ondrop = async (e) => {
  e.preventDefault(); drop.classList.remove('over');
  const files = [];
  const walk = (entry) => new Promise((res) => {
    if (entry.isFile) entry.file((f) => { files.push(f); res(); });
    else if (entry.isDirectory) entry.createReader().readEntries(async (ents) => { await Promise.all(ents.map(walk)); res(); });
    else res();
  });
  const entries = [...e.dataTransfer.items].map((i) => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
  if (entries.length) await Promise.all(entries.map(walk)); else files.push(...e.dataTransfer.files);
  readFiles(files);
};
$('go').onclick = () => {
  const raw = $('paste').value.trim();
  if (!raw) { setError('Paste a workflow JSON export first.'); return; }
  try { run(extractWorkflows(JSON.parse(raw), 'pasted'), [], 'pasted JSON', { scroll: true }); }
  catch (e) { setStatus(''); setError(`Could not parse that JSON. ${e.message}`); }
};
$('sample').onclick = (e) => { e.stopPropagation(); loadSample({ scroll: true }); };
$('dl').onclick = () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([lastMarkdown], { type: 'text/markdown' }));
  a.download = 'n8n-takeover-report.md';
  a.click();
};
$('copy').onclick = async () => {
  await navigator.clipboard.writeText(lastMarkdown);
  $('copy').textContent = 'Copied';
  setTimeout(() => { $('copy').textContent = 'Copy markdown'; }, 1500);
};

loadSample({ scroll: false });
