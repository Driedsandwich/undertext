import { env } from '@huggingface/transformers';
import { z } from 'zod';
import { loadExtractor } from '../../src/classify/embeddings.js';
import { createClassifier } from '../../src/classify/scoring.js';

const site = new URL(import.meta.env.BASE_URL, location.href);
const models = new URL('models/', site);
const expected = new Map([
  ['config.json', 650],
  ['tokenizer.json', 711_661],
  ['tokenizer_config.json', 366],
  ['onnx/model_quantized.onnx', 22_972_370],
]);
const modelBytes = [...expected.values()].reduce((sum, bytes) => sum + bytes, 0);

const miniLmVector = z.array(z.number().finite()).length(384);
const headSchema = z.object({
  weights: miniLmVector,
  bias: z.number().finite(),
  threshold: z.number().min(0).max(1),
});
const examplesSchema = z.array(z.object({
  text: z.string(),
  label: z.enum(['benign', 'instruction']),
  vector: miniLmVector,
}));

async function getJson<T>(file: string, schema: z.ZodType<T>): Promise<T> {
  const response = await fetch(new URL(file, models));
  if (!response.ok) throw new Error(`Could not load ${file} (HTTP ${response.status})`);
  return schema.parse(await response.json());
}

export async function loadBrowserModel(progress: (value: number) => void) {
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.localModelPath = models.href;
  const wasm = env.backends.onnx.wasm!;
  wasm.wasmPaths = new URL('ort/', site).href;
  wasm.numThreads = 1;
  wasm.proxy = false;

  const loaded = new Map<string, number>();
  const [head, examples] = await Promise.all([
    getJson('head.json', headSchema),
    getJson('nearest.json', examplesSchema),
  ]);
  await loadExtractor(event => {
    if ((event.status !== 'progress' && event.status !== 'done') || !expected.has(event.file)) return;
    loaded.set(event.file, event.status === 'done' ? expected.get(event.file)! : event.loaded);
    const received = [...loaded.values()].reduce((sum, bytes) => sum + bytes, 0);
    progress(Math.min(99, Math.floor(100 * received / modelBytes)));
  });
  const classify = createClassifier(head, examples);
  await classify(['Warm up local inference.']);
  progress(100);
  return classify;
}
