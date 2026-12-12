import { analyze } from './detect/index.js';
import { Source, union } from './detect/source.js';
import { bidiControls, tags, zeroWidth } from './detect/unicode.js';
import { createViews } from './views.js';
import { needsModel, verdict } from './classify/verdict.js';
import type { Classifier } from './classify/scoring.js';
import type { Finding, InputType, ScanResult } from './types.js';

export type { Finding, FindingKind, InputType, ScanResult } from './types.js';
export { humanView, modelView } from './views.js';
export { toSarif } from './sarif.js';
export const version = '0.1.0';

const markdownName = /\.(?:md|markdown|mdown|mkd|mkdn)$/i;
const htmlName = /\.(?:html?|xhtml)$/i;
const textName = /\.(?:txt|text|jsonc?|ya?ml|toml|csv|log|xml)$/i;

export function detectType(input: string, name?: string): InputType {
  if (name && markdownName.test(name)) return 'markdown';
  if (name && htmlName.test(name)) return 'html';
  if (name && textName.test(name)) return 'text';
  const leading = input.trimStart();
  if (/^(?:<!doctype\s+html\b|<html[\s>]|<(?:head|body)[\s>])/i.test(leading)) return 'html';
  if (/^(?: {0,3}(?:#{1,6}[\t ]|[-+*][\t ]|>\s*|```|~~~|\[[^\]\n]+\]:)|[^\n]+\n[=-]{3,}\s*$)/m.test(input) ||
      /!?\[[^\]\n]+\]\([^\n)]+\)/.test(input)) return 'markdown';
  if (/<(?:!--|\/?[a-z][\w:-]*(?:[\s/>]))/i.test(input)) return 'html';
  return 'text';
}

function decodeHiddenContent(text: string): string {
  const source = new Source(text);
  const parts = [...tags(source), ...zeroWidth(source)].sort((a, b) => a.start - b.start);
  const decoded: string[] = [];
  let cursor = 0;
  for (const span of parts) {
    decoded.push(text.slice(cursor, span.start), span.decoded);
    cursor = span.end;
  }
  decoded.push(text.slice(cursor));
  return decoded.join('').replace(/[\u202A-\u202E\u2066-\u2069]/gu, '');
}

export async function scan(input: string, opts: { type?: InputType; name?: string; useModel?: boolean; classifier?: Classifier } = {}): Promise<ScanResult> {
  const type = opts.type ?? detectType(input, opts.name);
  const analyzed = analyze(input, type);
  const { human, model } = createViews(input, type, analyzed);
  const entries = analyzed.findings.map(finding => ({
    finding,
    text: decodeHiddenContent(finding.decoded),
  }));
  const candidates = entries.filter(({ finding, text }) => needsModel(finding) && text.trim()).map(entry => entry.text);
  const evaluated = opts.useModel !== false && candidates.length ?
    await (opts.classifier ?? (await import('./classify/index.js')).classify)(candidates) : [];
  const scores = new Map(candidates.map((text, index) => [text, evaluated[index]]));
  const summary = { total: entries.length, instruction: 0, suspicious: 0, benign: 0, maxScore: 0 };
  const findings = entries.map(({ finding, text }): Finding => {
    const { kind, start, end, line, column, raw } = finding;
    const decision = verdict(finding, text, scores.get(text));
    summary[decision.verdict]++;
    summary.maxScore = Math.max(summary.maxScore, decision.score);
    return { id: `${kind}:${start}:${end}`, kind, start, end, line, column, raw, decoded: text, ...decision };
  });
  return {
    tool: { name: 'undertext', version },
    input: { ...(opts.name !== undefined ? { name: opts.name } : {}), type, length: input.length },
    humanView: human.text, modelView: model.text, findings, summary,
  };
}

export function removalFindings(input: string, result: ScanResult, opts: { remove?: Finding['verdict'][] } = {}): Finding[] {
  const removal = new Set(opts.remove ?? ['instruction', 'suspicious']);
  const preserve = new Set(bidiControls(new Source(input)).filter(finding => finding.bidi?.preserve).map(finding => finding.start));
  return result.findings.filter(finding => {
    if (finding.start < 0 || finding.end > input.length || finding.start >= finding.end ||
        input.slice(finding.start, finding.end) !== finding.raw) return false;
    if (opts.remove !== undefined) return removal.has(finding.verdict);
    if (finding.kind === 'bidi-control') return !preserve.has(finding.start);
    return removal.has(finding.verdict) || finding.kind === 'unicode-tags' || finding.kind === 'zero-width';
  });
}

export function sanitize(input: string, result: ScanResult, opts: { remove?: Finding['verdict'][] } = {}): string {
  const selected = removalFindings(input, result, opts);
  const unquotedValues = new Map(selected.filter(finding => finding.kind === 'hidden-attribute' &&
    !/["']/.test(input[finding.start - 1] ?? '')).map(finding => [finding.start, finding.end]));
  const output: string[] = [];
  let offset = 0;
  for (const { start, end } of union(selected)) {
    output.push(input.slice(offset, start));
    if (unquotedValues.get(start) === end) output.push('""');
    offset = end;
  }
  return output.join('') + input.slice(offset);
}
