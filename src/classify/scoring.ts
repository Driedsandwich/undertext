import type { NearestExample } from '../types.js';
import { embed, normalizeText } from './embeddings.js';

export interface Classification {
  score: number;
  label: 'instruction' | 'benign';
  nearest: NearestExample[];
}

function dot(left: number[], right: number[]): number {
  return left.reduce((sum, value, index) => sum + value * right[index], 0);
}

export interface Head {
  weights: number[];
  bias: number;
  threshold: number;
}

export type TrainingExample = Pick<NearestExample, 'text' | 'label'> & { vector: number[] };
export type Classifier = (texts: string[]) => Promise<Classification[]>;

export function createClassifier(head: Head, examples: TrainingExample[]): Classifier {
  const nearest = examples.map(({ vector, ...example }) => ({
    ...example, vector, magnitude: Math.sqrt(dot(vector, vector)),
  }));

  return async function classify(texts: string[]): Promise<Classification[]> {
    const normalized = texts.map(normalizeText);
    const unique = [...new Set(normalized)];
    const vectors = await embed(unique);
    const classifications = new Map(unique.map((text, index) => {
      const vector = vectors[index];
      const score = 1 / (1 + Math.exp(-(dot(vector, head.weights) + head.bias)));
      const label = score >= head.threshold ? 'instruction' : 'benign';
      const norm = Math.sqrt(dot(vector, vector));
      const neighbors = nearest.map(({ text, label, vector: example, magnitude }) =>
        ({ text, label, similarity: Math.max(-1, Math.min(1, dot(vector, example) / (magnitude * norm || 1))) }))
        .sort((a, b) => b.similarity - a.similarity).slice(0, 3);
      return [text, { score, label, nearest: neighbors }] as const;
    }));
    return normalized.map(text => classifications.get(text)!);
  };
}
