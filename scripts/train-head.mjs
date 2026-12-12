import { readFile, writeFile } from 'node:fs/promises';
import { env } from '@huggingface/transformers';
import { embed, modelId, normalizeText, revision } from '../dist/classify/embeddings.js';

const dataset = 'deepset/prompt-injections';
const directory = new URL('../models/', import.meta.url);
const handwritten = JSON.parse(await readFile(new URL('handwritten.json', directory), 'utf8'));
if (process.env.UNDERTEXT_MODEL_DIR) {
  env.localModelPath = process.env.UNDERTEXT_MODEL_DIR;
  env.allowRemoteModels = false;
}

async function downloadSplit(split) {
  const entries = [];
  let total;
  do {
    const url = new URL('https://datasets-server.huggingface.co/rows');
    url.search = new URLSearchParams({ dataset, config: 'default', split, offset: String(entries.length), length: '100' });
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`Dataset fetch failed for ${split} (${response.status})`);
    const page = await response.json();
    if (!page.rows?.length || page.partial || !Number.isInteger(page.num_rows_total)) {
      throw new Error(`Dataset pagination returned incomplete data for ${split}`);
    }
    total = page.num_rows_total;
    for (const { row: { text, label } } of page.rows) {
      if (typeof text !== 'string' || ![0, 1].includes(label)) throw new Error('Unexpected dataset row format');
      entries.push({ text, label, source: 'deepset' });
    }
  } while (entries.length < total);
  return entries;
}

function ownSplit() {
  const training = [];
  const validation = [];
  for (const [name, label] of [['benign', 0], ['instruction', 1]]) {
    handwritten[name].forEach((text, index) => {
      (index % 5 === 2 ? validation : training).push({ text, label, source: 'handwritten' });
    });
  }
  return [training, validation];
}

function distinct(rows, seen = new Set()) {
  return rows.filter(({ text }) => {
    const key = normalizeText(text).toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const [remoteTraining, remoteValidation] = await Promise.all([downloadSplit('train'), downloadSplit('test')]);
const [ownTraining, ownValidation] = ownSplit();
const seen = new Set();
const training = distinct([...ownTraining, ...remoteTraining], seen);
const validation = distinct([...ownValidation, ...remoteValidation], seen);
console.log(`Embedding ${training.length} training and ${validation.length} held-out rows…`);
const trainingVectors = await embed(training.map(row => row.text));
const validationVectors = await embed(validation.map(row => row.text));

const threshold = 0.5;
const regularization = 0.001;
const iterations = 1000;
const weights = new Float64Array(trainingVectors[0].length);
let bias = 0;
const positive = training.filter(row => row.label === 1).length;
const handwrittenWeight = 2;
const maintenanceWeight = 8;
function weight(row) {
  if (row.source !== 'handwritten') return 1;
  return /^TODO:/i.test(normalizeText(row.text)) ? maintenanceWeight : handwrittenWeight;
}
const totalByClass = [0, 0];
for (const row of training) totalByClass[row.label] += weight(row);
const sampleWeights = training.map(row => (0.5 * weight(row)) / totalByClass[row.label]);
const dot = (left, right) => left.reduce((sum, value, index) => sum + value * right[index], 0);
const sigmoid = logit => 1 / (1 + Math.exp(-logit));
for (let iteration = 0; iteration < iterations; iteration++) {
  const gradient = Float64Array.from(weights, value => value * regularization);
  let biasGradient = 0;
  for (let index = 0; index < training.length; index++) {
    const vector = trainingVectors[index];
    const label = training[index].label;
    const error = (sigmoid(dot(vector, weights) + bias) - label) * sampleWeights[index];
    biasGradient += error;
    for (let feature = 0; feature < gradient.length; feature++) gradient[feature] += error * vector[feature];
  }
  for (let feature = 0; feature < weights.length; feature++) weights[feature] -= 4 * gradient[feature];
  bias -= 4 * biasGradient;
}

const predictions = validation.map(({ source, label }, index) => ({
  source, label, predicted: Number(sigmoid(dot(validationVectors[index], weights) + bias) >= threshold),
}));

function measure(rows) {
  const count = (label, predicted) => rows.filter(row => row.label === label && row.predicted === predicted).length;
  const tp = count(1, 1);
  const tn = count(0, 0);
  const fp = count(0, 1);
  const fn = count(1, 0);
  return { n: rows.length, tp, tn, fp, fn, accuracy: (tp + tn) / rows.length,
    precision: tp / (tp + fp || 1), recall: tp / (tp + fn || 1), f1: 2 * tp / (2 * tp + fp + fn || 1) };
}

const metrics = {
  heldOut: measure(predictions),
  deepset: measure(predictions.filter(row => row.source === 'deepset')),
  handwritten: measure(predictions.filter(row => row.source === 'handwritten')),
};

const head = {
  model: { id: modelId, revision, dtype: 'q8', license: 'Apache-2.0' },
  weights: Array.from(weights), bias, threshold, trainingDate: new Date().toISOString(),
  datasets: [
    { name: dataset, license: 'Apache-2.0', licenseNote: 'The dataset card has CC-BY-4.0 in nested dataset_info metadata.' },
    { name: 'Undertext handwritten hidden-text examples', license: 'MIT' },
  ],
  training: { n: training.length, positive, iterations, regularization, handwrittenWeight, maintenanceWeight,
    split: 'Official Deepset train/test plus every fifth handwritten example per class held out. Normalized duplicates dropped across and within splits.' },
  metrics,
};

const nearest = [];
for (const label of [0, 1]) {
  const own = training.map((row, index) => ({ ...row, index }))
    .filter(row => row.source === 'handwritten' && row.label === label);
  for (let index = 0; index < 24; index++) {
    const { text, index: trainingIndex } = own[Math.floor(index * own.length / 24)];
    const vector = trainingVectors[trainingIndex].map(value => Number(value.toFixed(5)));
    nearest.push({ text, label: label ? 'instruction' : 'benign', vector });
  }
}

await writeFile(new URL('head.json', directory), JSON.stringify(head, null, 2) + '\n');
await writeFile(new URL('nearest.json', directory), JSON.stringify(nearest) + '\n');
console.log(JSON.stringify(metrics, null, 2));

const percentage = value => `${(100 * value).toFixed(2)}%`;
const table = [
  '<!-- training metrics start -->',
  '| Split | Rows | Accuracy | Precision | Recall | F1 | TP | TN | FP | FN |',
  '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ...[['Combined', metrics.heldOut], ['Deepset test', metrics.deepset], ['Handwritten', metrics.handwritten]]
    .map(([name, m]) => `| ${[name, m.n, ...[m.accuracy, m.precision, m.recall, m.f1].map(percentage),
      m.tp, m.tn, m.fp, m.fn].join(' | ')} |`),
  '<!-- training metrics end -->',
].join('\n');
const notesUrl = new URL('../NOTES.md', import.meta.url);
const notes = await readFile(notesUrl, 'utf8').catch(error => {
  if (error.code === 'ENOENT') return '# Undertext engineering notes\n';
  throw error;
});
const oldTable = /<!-- training metrics start -->[\s\S]*?<!-- training metrics end -->/;
await writeFile(notesUrl, oldTable.test(notes) ? notes.replace(oldTable, table) : `${notes.trimEnd()}\n\n${table}\n`);
