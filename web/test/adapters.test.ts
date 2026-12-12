import assert from 'node:assert/strict';
import test from 'node:test';
import { alignBlocks, rankCards, viewSlice } from '../src/blocks.js';
import { parseDemoLink } from '../src/links.js';
import type { Finding } from '../../src/types.js';

const span = (start: number, end: number, score: number, kind: Finding['kind'] = 'html-comment'): Finding => ({
  id: `${kind}:${start}:${end}`,
  kind, start, end, score, line: 1, column: start + 1, raw: '', decoded: '', verdict: 'benign', reasons: [],
});

test('one finding row occupies the exact source interval between visible blocks', () => {
  const item = span(5, 10, 0.91);
  assert.deepEqual(alignBlocks(19, [item], [0, 3, 12]), [
    { kind: 'content', start: 0, end: 3 },
    { kind: 'content', start: 3, end: 5 },
    { kind: 'card', card: { number: 1, finding: item } },
    { kind: 'content', start: 10, end: 12 },
    { kind: 'content', start: 12, end: 19 },
  ]);
});

test('adjacent and overlapping findings have distinct cards with no duplicate visible ranges', () => {
  const outer = span(0, 8, 0.2);
  const inner = span(0, 4, 0.91, 'zero-width');
  const adjacent = span(8, 14, 0.91);
  const rows = alignBlocks(17, [adjacent, inner, outer], [2, 11]);
  assert.deepEqual(rows, [
    { kind: 'card', card: { number: 1, finding: outer } },
    { kind: 'card', card: { number: 2, finding: inner } },
    { kind: 'card', card: { number: 3, finding: adjacent } },
    { kind: 'content', start: 14, end: 17 },
  ]);
  assert.deepEqual(rankCards(rows).map(card => card.number), [2, 3, 1]);
});

test('empty results retain the visible document, and an empty document has no rows', () => {
  assert.deepEqual(alignBlocks(4, []), [{ kind: 'content', start: 0, end: 4 }]);
  assert.deepEqual(alignBlocks(0, []), []);
});

test('extracts visible ranges across a hidden gap and an atomic entity', () => {
  const view = { text: 'ab&cd', mapping: [
    { start: 0, end: 2, viewStart: 0, viewEnd: 2 },
    { start: 7, end: 12, viewStart: 2, viewEnd: 3 },
    { start: 12, end: 14, viewStart: 3, viewEnd: 5 },
  ] };
  assert.equal(viewSlice(view, { start: 1, end: 13 }), 'b&c');
  assert.equal(viewSlice(view, { start: 2, end: 7 }), '');
  assert.equal(viewSlice(view, { start: 10, end: 14 }), 'cd');
});

test('deep links accept encoded names and known filenames', () => {
  assert.equal(parseDemoLink('#example=readme%2Dpoisoned', '').example?.id, 'readme-poisoned');
  assert.equal(parseDemoLink('#example=docs-page.html', '?nomodel=1').example?.id, 'docs-page');
  assert.equal(parseDemoLink('#example=tool-description.json', '?foo=2&nomodel=1').skipModel, true);
});

test('deep links ignore unknown names, malformed escapes and nonmatching model flags', () => {
  for (const hash of ['#example=../docs-page', '#example=%ZZ', '#finding-4', '']) {
    assert.equal(parseDemoLink(hash, '?nomodel=true').example, undefined);
  }
  assert.equal(parseDemoLink('#example=clean-readme', '?nomodel=0').skipModel, false);
});
