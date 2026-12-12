import type { InputType } from '../types.js';
import { Source } from './source.js';
import { invisibleFindings } from './unicode.js';
import { analyzeHtml } from './html.js';
import { analyzeMarkdown } from './markdown.js';

export { detectTags, detectZeroWidth, detectBidiControls } from './unicode.js';
export { detectHtmlComments, detectCssHidden, detectHiddenAttributes } from './html.js';
export { detectMarkdownHidden } from './markdown.js';
export type { Detection } from '../types.js';

export function analyze(input: string, type: InputType) {
  const source = new Source(input);
  const invisible = invisibleFindings(source);
  const document = type === 'html' ? analyzeHtml(source) :
    type === 'markdown' ? analyzeMarkdown(source) :
      { findings: [], pieces: [{ start: 0, end: input.length, text: input }], excluded: [] };
  const findings = [...invisible, ...document.findings]
    .sort((a, b) => a.start - b.start || b.end - a.end || a.kind.localeCompare(b.kind, 'en'));
  return { document, invisible, findings };
}

export const detect = (input: string, type: InputType) => analyze(input, type).findings;
