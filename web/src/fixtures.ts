import { examples } from './links.js';
import readme from '../../README.md?raw';

const bundle = import.meta.glob('../../examples/*.{md,html,json}', { eager: true, query: '?raw', import: 'default' });

export const bundledExamples = new Map(examples.map(item => {
  const name = item.id + item.suffix;
  return [item.id, { ...item, name, text: bundle[`../../examples/${name}`] as string }] as const;
}));

function extract(section: string, pattern: RegExp): string {
  const heading = readme.indexOf(`\n## ${section}\n`);
  const body = heading < 0 ? '' : readme.slice(heading + section.length + 4).split('\n## ')[0];
  const match = body.match(pattern);
  if (!match) throw new Error(`Missing ${section} example in README.md`);
  return match[1];
}

export const cliCommand = extract('CLI', /^(node bin\/undertext\.mjs scan README\.md --sarif out\.sarif)$/m);
export const mcpConfig = extract('MCP', /```json\n([\s\S]+?)\n```/);
