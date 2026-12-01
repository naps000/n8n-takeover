import { extractWorkflows, analyzeExport, shortType } from '../src/analyze.js';
import { toMarkdown } from '../src/report.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sevDot = { high: '●', medium: '●', low: '●', info: '○' };
const status = (a) => (a === true ? '<span class="pill" style="color:var(--ok)">active</span>' : a === false ? '<span class="pill">inactive</span>' : '<span class="pill">unknown</span>');
let lastMarkdown = '';

async function readFiles(fileList) {
  const wfs = []; const problems = [];
  for (const f of fileList) {
    if (!f.name.toLowerCase().endsWith('.json')) continue;
    try { const found = extractWorkflows(JSON.parse(await f.text()), f.name); if (!found.length) problems.push(`${f.name}: no workflow inside`); wfs.push(...found); }
    catch (e) { problems.push(`${f.name}: ${e.message}`); }
  }
  run(wfs, problems, `${fileList.length} file(s)`);
}

function run(wfs, problems = [], label = '') {
  $('msg').textContent = problems.join(' · ');
  if (!wfs.length) { $('msg').textContent = (problems.join(' · ') + ' No n8n workflows found.').trim(); return; }
  const rep = analyzeExport(wfs);
  lastMarkdown = toMarkdown(rep);
  render(rep, label);
}

function render(rep, label) {
  $('out').classList.remove('hidden');
  $('srcinfo').textContent = `Analyzed ${label}: ${rep.totals.workflows} workflow(s)`;
  const t = rep.totals; const rc = rep.riskCounts;
  $('cards').innerHTML = [
    ['Workflows', t.workflows], ['Marked active', t.active], ['Credentials', t.credentials],
    ['Public URLs', rep.webhooks.length], ['High risks', rc.high, 'sev-high'], ['Medium risks', rc.medium, 'sev-medium'],
  ].map(([k, v, c]) => `<div class="card"><b class="${c || ''}">${v}</b><span class="muted small">${k}</span></div>`).join('');

  const noErr = rep.workflows.filter((w) => w.risks.some((r) => r.code === 'no-error-workflow'));
  const secretWfs = rep.workflows.filter((w) => w.secrets.length);
  const open = rep.webhooks.filter((w) => !w.auth || w.auth === 'none');
  const items = [`Confirm who owns each of the <b>${t.credentials}</b> credentials below, starting with the most shared.`];
  if (noErr.length) items.push(`<b>${noErr.length}</b> automatic workflow(s) have no error workflow, so failures there are silent.`);
  if (secretWfs.length) items.push(`Possible hard-coded secrets in: ${secretWfs.map((w) => esc(w.name)).join(', ')}. Move them into credentials and rotate.`);
  if (open.length) items.push(`<b>${open.length}</b> public URL(s) with no auth.`);
  if (rep.missingRefs.length) items.push(`<b>${rep.missingRefs.length}</b> reference(s) to workflows not in this export: ${rep.missingRefs.map((m) => `${esc(m.workflow)} → ${esc(m.ref)}`).join('; ')}`);
  items.push('Write down what a <i>successful</i> run means for each workflow (rows written, emails sent), not just "green".');
  $('checklist').innerHTML = items.map((i) => `<li>${i}</li>`).join('');

  $('creds').innerHTML = rep.credentials.length ? `<table><tr><th>Credential</th><th>Type</th><th>Workflows that break</th><th>Active</th></tr>${rep.credentials.map((c) => `<tr><td><b>${esc(c.credName)}</b>${c.credId ? `<div class="small muted">${esc(c.credId)}</div>` : ''}</td><td class="small">${esc(c.credType)}</td><td>${c.workflows.map((w) => esc(w.name)).join('<br>')}</td><td>${c.activeCount}/${c.workflows.length}</td></tr>`).join('')}</table>` : '<div class="muted">No credentials referenced.</div>';

  const rows = [...rep.schedules.map((s) => `<tr><td>${esc(s.workflow)}</td><td>${esc(s.text)} <span class="small muted">${s.timezone ? esc(s.timezone) : 'instance tz'}</span></td><td>${status(s.active)}</td></tr>`),
    ...rep.webhooks.map((w) => `<tr><td>${esc(w.workflow)}</td><td><code>${esc(w.text)}</code> ${w.auth && w.auth !== 'none' ? `<span class="pill">auth: ${esc(w.auth)}</span>` : '<span class="pill sev-medium">no auth</span>'}</td><td>${status(w.active)}</td></tr>`)];
  $('sched').innerHTML = rows.length ? `<table><tr><th>Workflow</th><th>Runs</th><th>Status</th></tr>${rows.join('')}</table>` : '<div class="muted">No schedules or webhooks.</div>';

  $('wfs').innerHTML = rep.workflows.map((w) => {
    const creds = [...new Set(w.credentials.map((c) => c.credName))];
    const risks = w.risks.map((r) => `<div class="risk"><span class="sev-${r.severity}">${sevDot[r.severity]} ${esc(r.severity)}</span> <b>${esc(r.title)}</b>. <span class="muted">${esc(r.detail)}</span>${r.nodes.length ? ` <span class="small">(${r.nodes.slice(0, 8).map(esc).join(', ')}${r.nodes.length > 8 ? ' …' : ''})</span>` : ''}</div>`).join('');
    return `<div class="wf"><h3>${esc(w.name)} ${status(w.active)}</h3>
      <ul class="small">
        <li><b>Starts:</b> ${w.triggers.length ? w.triggers.map((t) => esc(t.text)).join('; ') : 'no trigger (called or clicked)'}</li>
        ${rep.calledBy[w.name] ? `<li><b>Called by:</b> ${rep.calledBy[w.name].map(esc).join(', ')}</li>` : ''}
        <li><b>Writes / sends:</b> ${w.writes.length ? w.writes.map((x) => `${esc(x.node)} <span class="muted">(${esc(shortType(x.type))}${x.op ? ' ' + esc(x.op) : ''}${x.target ? ': ' + esc(x.target) : ''})</span>`).join('; ') : '<span class="muted">nothing detected</span>'}</li>
        <li><b>Credentials:</b> ${creds.length ? creds.map(esc).join(', ') : 'none'}</li>
        ${w.aiModels.length ? `<li><b>AI:</b> ${w.aiModels.map((a) => esc(a.node + (a.model ? ` (${a.model})` : ''))).join(', ')}</li>` : ''}
        <li><b>Error workflow:</b> ${w.isErrorWorkflow ? 'this is one' : w.errorWorkflow ? esc(w.errorWorkflowName || w.errorWorkflow) : '<span class="sev-high">none</span>'}</li>
      </ul>${risks ? `<div style="margin-top:8px">${risks}</div>` : '<div class="small" style="color:var(--ok);margin-top:8px">No static risks found.</div>'}</div>`;
  }).join('');
  $('out').scrollIntoView({ behavior: 'smooth' });
}

const drop = $('drop');
$('pick').onclick = (e) => { e.stopPropagation(); $('file').click(); };
drop.onclick = () => $('file').click();
$('file').onchange = (e) => readFiles([...e.target.files]);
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
$('go').onclick = () => { try { run(extractWorkflows(JSON.parse($('paste').value), 'pasted'), [], 'pasted JSON'); } catch (e) { $('msg').textContent = `Couldn't parse: ${e.message}`; } };
$('sample').onclick = async (e) => { e.stopPropagation(); const r = await fetch('./examples/inherited-lumberyard.json'); run(extractWorkflows(await r.json(), 'sample'), [], 'the fictional sample'); };
$('dl').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([lastMarkdown], { type: 'text/markdown' })); a.download = 'n8n-takeover-report.md'; a.click(); };
$('copy').onclick = async () => { await navigator.clipboard.writeText(lastMarkdown); $('copy').textContent = 'Copied'; setTimeout(() => ($('copy').textContent = 'Copy markdown'), 1500); };
