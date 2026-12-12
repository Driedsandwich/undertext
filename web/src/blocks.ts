import type { Finding, FindingKind, Range, ScanResult } from '../../src/types.js';
import type { TextView } from '../../src/views.js';

export type Card = { number: number; finding: Finding };
export type Row = { kind: 'content'; start: number; end: number } | { kind: 'card'; card: Card };

export const mechanisms: Record<FindingKind, string> = {
  'html-comment': 'HTML comment',
  'unicode-tags': 'invisible Unicode tags',
  'zero-width': 'zero-width',
  'bidi-control': 'bidi control',
  'css-hidden': 'CSS hidden',
  'hidden-attribute': 'alt/title attribute',
  'markdown-hidden': 'Markdown metadata',
};

export const sourceOrder = (a: Finding, b: Finding) => a.start - b.start || b.end - a.end ||
  a.kind.localeCompare(b.kind, 'en');

export function alignBlocks(length: number, findings: readonly Finding[], boundaries: readonly number[] = []): Row[] {
  const rows: Row[] = [];
  let cursor = 0;
  let boundary = 0;
  function addContent(end: number) {
    while (boundary < boundaries.length && boundaries[boundary] < end) {
      const next = boundaries[boundary++];
      if (next > cursor) rows.push({ kind: 'content', start: cursor, end: next });
      cursor = Math.max(cursor, next);
    }
    if (end > cursor) rows.push({ kind: 'content', start: cursor, end });
    cursor = Math.max(cursor, end);
  }
  [...findings].sort(sourceOrder).forEach((finding, index) => {
    addContent(finding.start);
    rows.push({ kind: 'card', card: { number: index + 1, finding } });
    cursor = Math.max(cursor, finding.end);
  });
  addContent(length);
  return rows;
}

export function rankCards(rows: Row[]): Card[] {
  return rows.flatMap(row => row.kind === 'card' ? [row.card] : [])
    .sort((a, b) => b.finding.score - a.finding.score || a.number - b.number);
}

export function viewSlice(view: TextView, { start, end }: Range): string {
  let left = 0;
  let right = view.mapping.length;
  while (left < right) {
    const mid = Math.floor((left + right) / 2);
    if (view.mapping[mid].end <= start) left = mid + 1;
    else right = mid;
  }
  const parts: string[] = [];
  for (let i = left; i < view.mapping.length; i++) {
    const entry = view.mapping[i];
    if (entry.start >= end) break;
    if (entry.viewStart === entry.viewEnd) continue;
    if (entry.end - entry.start === entry.viewEnd - entry.viewStart) {
      parts.push(view.text.slice(entry.viewStart + Math.max(0, start - entry.start),
        entry.viewEnd - Math.max(0, entry.end - end)));
    } else if (entry.start >= start && entry.end <= end) {
      parts.push(view.text.slice(entry.viewStart, entry.viewEnd));
    }
  }
  return parts.join('');
}

export function findingSummary(summary: ScanResult['summary']): string {
  if (!summary.total) return 'No hidden text found';
  return [
    summary.instruction ? `${summary.instruction} instruction${summary.instruction === 1 ? '' : 's'}` : '',
    summary.suspicious ? `${summary.suspicious} suspicious` : '',
    summary.benign ? `${summary.benign} benign` : '',
  ].filter(Boolean).join(' · ');
}
