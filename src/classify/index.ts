import head from '../../models/head.json';
import examples from '../../models/nearest.json';
import { createClassifier } from './scoring.js';

export type { Classification } from './scoring.js';
export const classify = createClassifier(head, examples);
