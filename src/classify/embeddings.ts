import { pipeline } from '@huggingface/transformers';

type ProgressCallback = NonNullable<Parameters<typeof pipeline>[2]>['progress_callback'];

export const modelId = 'Xenova/all-MiniLM-L6-v2';
export const revision = 'cb3d680149bf9a3209564e1b27ab3bb355b65707';

const createExtractor = (progress_callback?: ProgressCallback) => pipeline('feature-extraction', modelId, {
  revision,
  dtype: 'q8',
  progress_callback,
  device: typeof window === 'undefined' && 'process' in globalThis ? 'cpu' : 'wasm',
});

let extractor: ReturnType<typeof createExtractor> | undefined;

export function normalizeText(text: string): string {
  return text.trim().replace(/^<!--\s*|\s*-->$/g, '').replace(/\s+/gu, ' ').trim();
}

export function loadExtractor(progress?: ProgressCallback) {
  extractor ??= createExtractor(progress).catch((error: unknown) => {
    extractor = undefined;
    throw new Error('Undertext could not load the embedding model. Check model access or use model-free scanning.', { cause: error });
  });
  return extractor;
}

export async function embed(texts: string[]): Promise<number[][]> {
  if (!texts.length) return [];
  const run = await loadExtractor();
  const vectors: number[][] = [];
  // Dynamic int8 quantization can depend on the batch's other texts.
  for (const text of texts) {
    const result = await run(normalizeText(text), { pooling: 'mean', normalize: true });
    const [vector] = result.tolist() as number[][];
    vectors.push(vector);
  }
  return vectors;
}
