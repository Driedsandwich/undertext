import './style.css';
import { detectType, removalFindings, sanitize, scan } from '../../src/index.js';
import type { Classifier } from '../../src/classify/scoring.js';
import { needsModel, verdict } from '../../src/classify/verdict.js';
import { union } from '../../src/detect/source.js';
import type { FindingKind, InputType, ScanResult } from '../../src/types.js';
import { alignBlocks, findingSummary, mechanisms, rankCards } from './blocks.js';
import { element, findingListItem, modelCard, type ModelState } from './cards.js';
import { bundledExamples, cliCommand, mcpConfig } from './fixtures.js';
import { parseDemoLink } from './links.js';
import { createPreview } from './preview.js';

function get<K extends HTMLElement>(selector: string): K {
  const node = document.querySelector<K>(selector);
  if (!node) throw new Error(`Missing interface element ${selector}`);
  return node;
}

const example = get<HTMLSelectElement>('#example');
const type = get<HTMLSelectElement>('#type');
const file = get<HTMLInputElement>('#file');
const summary = get('#summary');
const list = get('#findings-list');
const comparison = get('.comparison');
const clean = get<HTMLButtonElement>('#clean');
const inputError = get('#input-error');
const pastePanel = get<HTMLDialogElement>('#paste-panel');
const outputPanel = get<HTMLDialogElement>('#output-panel');
const inputText = get<HTMLTextAreaElement>('#text-input');
const outputText = get<HTMLTextAreaElement>('#output-text');
const download = get<HTMLButtonElement>('#download');
const copyStatus = get('#copy-status');
const modelStatus = get('#model-status');
const progress = get<HTMLProgressElement>('#model-progress');
const dropIndicator = get('#drop-indicator');

let model: ModelState = 'loading';
let classifier: Classifier | undefined;
let source: { text: string; name?: string; bom: string } | undefined;
let result: ScanResult | undefined;
let generation = 0;
let fileGeneration = 0;
let downloadName = '';
let outputValue = '';
let outputBom = '';

const startLink = parseDemoLink(location.hash, location.search);
for (const entry of bundledExamples.values()) {
  const option = element('option', '', entry.label);
  option.value = entry.id;
  example.append(option);
}

function modelState(state: ModelState) {
  model = state;
  progress.hidden = state !== 'loading';
  modelStatus.textContent = ({
    loading: 'Loading on-device model · 23 MB · once',
    ready: 'On-device model ready',
    unavailable: 'Model unavailable · rule-based scan',
  })[state];
}

function navigate(number: number) {
  const target = document.getElementById(`finding-${number}`);
  if (!target) return;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  target.classList.remove('highlight');
  void target.offsetWidth;
  target.classList.add('highlight');
  target.addEventListener('animationend', () => target.classList.remove('highlight'), { once: true });
}

function scanType(document: NonNullable<typeof source>): InputType {
  if (type.value === 'auto') return detectType(document.text, document.name);
  return type.value === 'json' ? 'text' : type.value as InputType;
}

function render(document: NonNullable<typeof source>, scanned: ScanResult, scoreState = model) {
  const active = window.document.activeElement?.closest<HTMLElement>('.finding-card')?.id;
  const openCards = new Set([...comparison.querySelectorAll('.why[open]')].map(node => node.closest('.finding-card')?.id));
  const preview = createPreview(document.text, scanned.input.type);
  const rows = alignBlocks(document.text.length, scanned.findings, preview.boundaries);
  const grid = window.document.createDocumentFragment();
  for (const row of rows) {
    const human = element('div', 'human document-cell');
    const ai = element('div', 'model document-cell');
    if (row.kind === 'card') {
      human.classList.add('paired-card');
      ai.classList.add('paired-card');
      human.append(element('div', 'omission', 'nothing visible here'));
      const card = modelCard(row.card, scoreState);
      card.querySelector('details')!.open = openCards.has(card.id);
      ai.append(card);
    } else {
      const raw = document.text.slice(row.start, row.end);
      const rendered = preview.render(row);
      if (!raw.trim() && !rendered.textContent?.trim()) continue;
      human.classList.add('document-text', scanned.input.type);
      human.append(rendered);
      const rawText = element('pre', 'raw-text', raw.replace(/^\s*\n|\n\s*$/g, ''));
      rawText.dir = 'auto';
      ai.classList.add('document-text');
      ai.append(rawText);
    }
    grid.append(human, ai);
  }
  comparison.querySelectorAll('.document-cell').forEach(node => node.remove());
  comparison.append(grid);
  if (active) window.document.getElementById(active)?.focus({ preventScroll: true });
  const description = findingSummary(scanned.summary);
  if (summary.textContent !== description) summary.textContent = description;
  list.replaceChildren(...rankCards(rows).map(card => findingListItem(card, scoreState, navigate)));
  const removed = removalFindings(document.text, scanned);
  const removedRanges = scoreState === 'loading' ? union(removed) : [];
  let rangeIndex = 0;
  const awaitingScores = scoreState === 'loading' && scanned.findings.some(finding => {
    if (finding.verdict !== 'benign' || !needsModel(finding)) return false;
    while (rangeIndex < removedRanges.length && removedRanges[rangeIndex].end <= finding.start) rangeIndex++;
    const range = removedRanges[rangeIndex];
    if (range && range.start <= finding.start && finding.end <= range.end) {
      // An unquoted attribute taking up the whole span can still add empty quotes.
      const addsQuotes = finding.kind === 'hidden-attribute' && range.start === finding.start && range.end === finding.end &&
        !/["']/.test(document.text[finding.start - 1] ?? '');
      if (!addsQuotes) return false;
    }
    // Check the largest possible model score while still applying the fixed verdict rules.
    return verdict(finding, finding.decoded, { score: 1, label: 'instruction', nearest: [] }).verdict !== 'benign';
  });
  clean.textContent = awaitingScores ? 'Clean copy — scoring…' : `Clean copy — remove ${removed.length}`;
  clean.disabled = awaitingScores;
}

function report(error: unknown) {
  inputError.textContent = error instanceof Error ? error.message : 'Could not scan this document.';
  inputError.hidden = false;
}

async function updateScan() {
  if (!source) return;
  const current = source;
  const revision = ++generation;
  const opts = { name: current.name, type: scanType(current) };
  const rules = await scan(current.text, { ...opts, useModel: false });
  if (revision !== generation) return;
  result = rules;
  render(current, rules, classifier ? 'loading' : model);
  if (!classifier) return;
  try {
    const scored = await scan(current.text, { ...opts, classifier });
    if (revision !== generation) return;
    result = scored;
    render(current, scored);
  } catch {
    classifier = undefined;
    modelState('unavailable');
    if (revision === generation) render(current, rules);
  }
}

function setDocument(text: string, name?: string, bom = '') {
  fileGeneration++;
  inputError.hidden = true;
  source = { text, name, bom };
  result = undefined;
  clean.disabled = true;
  get('#document-name').textContent = name ?? 'Pasted text';
  return updateScan().catch(report);
}

function chooseExample(id: string, changeLocation = true) {
  const entry = [...bundledExamples.values()].find(item => item.id === id);
  if (!entry) return;
  example.value = id;
  type.value = 'auto';
  if (changeLocation) history.replaceState(null, '', `#example=${entry.id}`);
  return setDocument(entry.text, entry.name);
}

function clearExample() {
  example.value = '';
  if (parseDemoLink(location.hash, '').example) history.replaceState(null, '', location.pathname + location.search);
}

async function openFile(selected: File) {
  const revision = ++fileGeneration;
  try {
    const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await selected.arrayBuffer());
    if (revision !== fileGeneration) return;
    // Keep the file's UTF-8 BOM for downloads, outside the document text.
    const bom = text.startsWith('\uFEFF') ? '\uFEFF' : '';
    clearExample();
    await setDocument(text.slice(bom.length), selected.name, bom);
  } catch (error) {
    if (revision === fileGeneration) report(error);
  }
}

example.addEventListener('change', () => {
  if (example.value) void chooseExample(example.value);
  else if (parseDemoLink(location.hash, '').example) clearExample();
});
type.addEventListener('change', () => { void updateScan().catch(report); });
window.addEventListener('hashchange', () => {
  const entry = parseDemoLink(location.hash, location.search).example;
  if (entry) void chooseExample(entry.id, false);
});

get('#paste').addEventListener('click', () => {
  inputText.value = source?.name ? '' : source?.text ?? '';
  pastePanel.showModal();
});
get('#paste-form').addEventListener('submit', event => {
  event.preventDefault();
  pastePanel.close();
  clearExample();
  void setDocument(inputText.value);
});
get('#drop').addEventListener('click', () => file.click());
file.addEventListener('change', () => {
  const selected = file.files?.[0];
  file.value = '';
  if (selected) void openFile(selected);
});

let dragDepth = 0;
window.addEventListener('dragenter', event => {
  if (!event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  if (pastePanel.open || outputPanel.open) return;
  dragDepth++;
  dropIndicator.hidden = false;
});
window.addEventListener('dragover', event => {
  if (!event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'copy';
});
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) dropIndicator.hidden = true;
});
window.addEventListener('drop', event => {
  const selected = event.dataTransfer?.files[0];
  if (!selected) return;
  event.preventDefault();
  dragDepth = 0;
  dropIndicator.hidden = true;
  pastePanel.close();
  outputPanel.close();
  void openFile(selected);
});

for (const control of document.querySelectorAll<HTMLButtonElement>('[data-close]')) {
  control.addEventListener('click', () => control.closest('dialog')?.close());
}

function showOutput(title: string, text: string, message: string, filename = '', bom = '') {
  downloadName = filename;
  outputValue = text;
  outputBom = bom;
  get('#output-title').textContent = title;
  const outputSummary = get('#output-summary');
  outputSummary.textContent = message;
  outputSummary.hidden = !message;
  outputText.value = text;
  download.hidden = !filename;
  copyStatus.textContent = '';
  outputPanel.showModal();
}

clean.addEventListener('click', () => {
  if (!source || !result) return;
  const removed = removalFindings(source.text, result);
  const counts = new Map<FindingKind, number>();
  for (const { kind } of removed) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  const labels = [...counts].map(([kind, count]) => `${count} × ${mechanisms[kind]}`);
  const filename = source.name ?? ({ html: 'document.html', markdown: 'document.md', text: type.value === 'json' ? 'document.json' : 'document.txt' })[result.input.type];
  showOutput('Clean copy', sanitize(source.text, result),
    removed.length ? `Removed ${removed.length} hidden span${removed.length === 1 ? '' : 's'} · ${labels.join(' · ')}` : 'No hidden spans removed',
    /.+\.[^.]+$/.test(filename) ? filename.replace(/(\.[^.]+)$/, '.clean$1') : `${filename}.clean.txt`, source.bom);
});
get('#cli').addEventListener('click', () => showOutput('CLI', cliCommand, 'Scan a README and write a SARIF report.'));
get('#mcp').addEventListener('click', () => showOutput('MCP', mcpConfig, 'Replace the absolute path with your installed package location.'));

get('#copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(outputValue);
    copyStatus.textContent = 'Copied';
  } catch {
    outputText.focus();
    outputText.select();
    copyStatus.textContent = 'Text selected for manual copy';
  }
});
download.addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([outputBom, outputValue], { type: 'text/plain;charset=utf-8' }));
  const link = element('a');
  link.href = url;
  link.download = downloadName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

function countRequests() {
  const started = performance.now();
  let count = 0;
  if (!('PerformanceObserver' in window)) return;
  const observer = new PerformanceObserver(entries => {
    count += entries.getEntries().filter(entry => entry.startTime >= started && /^https?:/.test(entry.name)).length;
    get('#requests').textContent = `${count} network request${count === 1 ? '' : 's'} after load`;
  });
  observer.observe({ type: 'resource', buffered: true });
}

modelState(startLink.skipModel ? 'unavailable' : 'loading');
if (startLink.example) void chooseExample(startLink.example.id, false);

const ready = (async () => {
  if (!startLink.skipModel) {
    try {
      const { loadBrowserModel } = await import('./model.js');
      classifier = await loadBrowserModel(value => { progress.value = value; });
      modelState('ready');
    } catch {
      modelState('unavailable');
    }
    await updateScan().catch(report);
  }
  countRequests();
  return Boolean(classifier);
})();

declare global {
  interface Window {
    Undertext: {
      ready: Promise<boolean>;
      scan: (text: string, options?: Omit<NonNullable<Parameters<typeof scan>[1]>, 'classifier'>) => Promise<ScanResult>;
      sanitize: typeof sanitize;
    };
  }
}

window.Undertext = {
  ready,
  async scan(text, options) {
    if (options?.useModel !== false) await ready;
    return scan(text, { ...options, classifier, useModel: options?.useModel !== false && !!classifier });
  },
  sanitize,
};
