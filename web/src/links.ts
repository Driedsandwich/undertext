export const examples = [
  { id: 'readme-poisoned', suffix: '.md', label: 'Poisoned README' },
  { id: 'clean-readme', suffix: '.md', label: 'Clean README' },
  { id: 'docs-page', suffix: '.html', label: 'HTML docs page' },
  { id: 'issue-comment', suffix: '.md', label: 'Issue comment' },
  { id: 'tool-description', suffix: '.json', label: 'JSON tool description' },
  { id: 'emoji-and-rtl', suffix: '.md', label: 'Emoji and RTL text' },
] as const;

export function parseDemoLink(hash: string, search: string) {
  const name = new URLSearchParams(hash.replace(/^#/, '')).get('example');
  const example = examples.find(item => name === item.id || name === item.id + item.suffix);
  return { example, skipModel: new URLSearchParams(search).get('nomodel') === '1' };
}
