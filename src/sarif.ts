import type { FindingKind, ScanResult } from './types.js';
import { Source } from './detect/source.js';

const names: Record<FindingKind, string> = {
  'unicode-tags': 'Unicode Tags',
  'zero-width': 'Invisible format characters',
  'bidi-control': 'Bidirectional text controls',
  'html-comment': 'HTML comment',
  'css-hidden': 'CSS-hidden text',
  'hidden-attribute': 'Hidden HTML attribute text',
  'markdown-hidden': 'Hidden Markdown text',
};

function artifactUri(name: string): string {
  const path = name.replace(/\\/g, '/');
  const encode = (value: string) => value.split('/').map(segment => encodeURIComponent(segment.replace(/[\uD800-\uDFFF]/gu, '\uFFFD'))).join('/');
  if (/^[a-z]:\//i.test(path)) return `file:///${path.slice(0, 2)}${encode(path.slice(2))}`;
  if (path.startsWith('//')) return `file:${encode(path)}`;
  if (path.startsWith('/')) return `file://${encode(path)}`;
  return encode(path);
}

export function toSarif(results: ScanResult[]): object {
  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [{
      tool: { driver: {
        name: 'undertext', version: results[0]?.tool.version ?? '0.1.0',
        rules: Object.entries(names).map(([id, text]) => ({ id, shortDescription: { text } })),
      } },
      columnKind: 'utf16CodeUnits',
      results: results.flatMap(result => result.findings.map(finding => {
        // Measure the exclusive end from the exact source slice, including CRLF.
        const end = new Source(finding.raw).position(finding.raw.length);
        return {
          ruleId: finding.kind,
          level: finding.verdict === 'instruction' ? 'error' : finding.verdict === 'suspicious' ? 'warning' : 'note',
          message: { text: `${names[finding.kind]} (${finding.verdict})${finding.decoded ? `: ${finding.decoded}` : ''}` },
          locations: [{ physicalLocation: {
            artifactLocation: { uri: artifactUri(result.input.name ?? 'input.txt') },
            region: {
              startLine: finding.line, startColumn: finding.column, endLine: finding.line + end.line - 1,
              endColumn: end.line === 1 ? finding.column + end.column - 1 : end.column,
              charOffset: finding.start, charLength: finding.end - finding.start,
            },
          } }],
          properties: { score: finding.score, verdict: finding.verdict, reasons: finding.reasons },
        };
      })),
    }],
  };
}
