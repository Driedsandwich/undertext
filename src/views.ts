import { analyze } from './detect/index.js';
import { union } from './detect/source.js';
import type { Detection, InputType, Piece, Range } from './types.js';

export interface ViewMapping extends Range {
  viewStart: number;
  viewEnd: number;
}

export interface TextView {
  text: string;
  mapping: ViewMapping[];
}

function toView(pieces: Piece[]): TextView {
  const mapping: ViewMapping[] = [];
  const contents: string[] = [];
  let viewEnd = 0;
  let linearBefore = false;
  for (const { start, end, text, atomic } of pieces) {
    if (!text) continue;
    const last = mapping.at(-1);
    const viewStart = viewEnd;
    viewEnd += text.length;
    contents.push(text);
    const linear = !atomic && end - start === text.length;
    if (last && last.end === start && linearBefore && linear) {
      last.end = end;
      last.viewEnd = viewEnd;
    } else {
      mapping.push({ start, end, viewStart, viewEnd });
    }
    linearBefore = linear;
  }
  return { text: contents.join(''), mapping };
}

function without(pieces: Piece[], exclusions: Range[]): Piece[] {
  const result: Piece[] = [];
  let index = 0;
  for (const piece of pieces) {
    while (index < exclusions.length && exclusions[index].end <= piece.start) index++;
    if (index === exclusions.length || exclusions[index].start >= piece.end) {
      result.push(piece);
      continue;
    }
    if (piece.text.length !== piece.end - piece.start) continue;
    let cursor = piece.start;
    for (let next = index; next < exclusions.length && exclusions[next].start < piece.end; next++) {
      const { start, end } = exclusions[next];
      if (cursor < start) result.push({ ...piece, start: cursor, end: start,
        text: piece.text.slice(cursor - piece.start, start - piece.start) });
      cursor = Math.max(cursor, end);
    }
    if (cursor < piece.end) result.push({ ...piece, start: cursor, text: piece.text.slice(cursor - piece.start) });
  }
  return result;
}

function renderedHtml(pieces: (Piece & { pre?: boolean; lineBreak?: boolean })[]): Piece[] {
  const result: Piece[] = [];
  let pending: Piece | undefined;
  for (const piece of pieces) {
    if (piece.lineBreak) {
      if (result.length) pending = piece;
      continue;
    }
    if (piece.pre) {
      if (pending && result.length) result.push(pending);
      result.push(piece);
      pending = undefined;
      continue;
    }
    for (const match of piece.text.matchAll(/[\t\n\f\r ]+|[^\t\n\f\r ]+/g)) {
      const linear = piece.text.length === piece.end - piece.start;
      const start = linear ? piece.start + match.index : piece.start;
      const end = linear ? start + match[0].length : piece.end;
      if (/^[\t\n\f\r ]/.test(match[0])) {
        if (result.length) pending ??= { start, end, text: ' ' };
      } else {
        if (pending && result.length) result.push(pending);
        pending = undefined;
        result.push({ start, end, text: match[0] });
      }
    }
  }
  return result;
}

function anchorOmissions(view: TextView, findings: readonly Detection[]) {
  const entries = [...view.mapping];
  const anchors: ViewMapping[] = [];
  // Use source order to locate a caret even when rendering collapsed the intervening markup.
  for (const { start, end } of findings) {
    let low = 0;
    let high = entries.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (entries[middle].end <= start) low = middle + 1;
      else high = middle;
    }
    const next = entries[low];
    if (!next || end <= next.start) {
      const offset = next?.viewStart ?? view.text.length;
      anchors.push({ start, end, viewStart: offset, viewEnd: offset });
    }
  }
  for (const anchor of anchors) view.mapping.push(anchor);
  view.mapping.sort((a, b) => a.viewStart - b.viewStart || a.start - b.start);
}

function pointLabel(raw: string): string {
  const chars = [...new Set(raw)];
  return chars.map(character => `U+${character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`).join(' ') +
    (raw.length > chars.join('').length ? ` ×${[...raw].length}` : '');
}

export function createViews(input: string, type: InputType, result = analyze(input, type)) {
  const { document, findings, invisible } = result;
  const excluded = [...document.excluded, ...invisible.filter(finding => !finding.bidi?.preserve)];
  if (input.startsWith('\uFEFF')) excluded.push({ start: 0, end: 1 });
  const visible = without([...document.pieces].sort((a, b) => a.start - b.start), union(excluded));
  const projected = type === 'html' ? renderedHtml(visible) : visible.filter((piece, index) =>
    !piece.lineBreak || (!visible[index - 1]?.text.endsWith('\n') && !visible[index + 1]?.text.startsWith('\n')));
  const human = toView(projected);
  anchorOmissions(human, findings);

  const modelPieces: Piece[] = [];
  let cursor = 0;
  for (const { start, end, kind, raw, decoded, bidi } of invisible) {
    if (bidi?.preserve) continue;
    if (cursor < start) modelPieces.push({ start: cursor, end: start, text: input.slice(cursor, start) });
    modelPieces.push({ start, end, atomic: true, text: `⟦${kind !== 'bidi-control' && decoded ? decoded : pointLabel(raw)}⟧` });
    cursor = end;
  }
  if (cursor < input.length) modelPieces.push({ start: cursor, end: input.length, text: input.slice(cursor) });
  return { human, model: toView(modelPieces) };
}

export const humanView = (input: string, type: InputType): TextView => createViews(input, type).human;
export const modelView = (input: string, type: InputType): TextView => createViews(input, type).model;
