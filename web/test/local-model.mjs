import { fileURLToPath } from 'node:url';
import { env } from '@huggingface/transformers';

env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = fileURLToPath(new URL('../public/models/', import.meta.url));
