import createBidi from 'bidi-js';
import type { Detection } from '../types.js';
import { Source } from './source.js';

const bidi = createBidi();
const rtl = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u;
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const controls = /[\u202A-\u202E\u2066-\u2069]/gu;

export function tags(source: Source): Detection[] {
  const findings: Detection[] = [];
  for (const match of source.text.matchAll(/[\u{E0000}-\u{E007F}]+/gu)) {
    let decoded = '';
    for (const character of match[0]) {
      const code = character.codePointAt(0)! - 0xE0000;
      if (code >= 0x20 && code <= 0x7E) decoded += String.fromCharCode(code);
    }
    if (source.text.slice(match.index - 2, match.index) === '🏴' &&
        /^(gbeng|gbsct|gbwls)$/.test(decoded) && [...match[0]].length === 6 &&
        match[0].endsWith('\u{E007F}')) continue;
    findings.push(source.span('unicode-tags', match.index, match.index + match[0].length, decoded,
      decoded ? 'Unicode Tags encode printable ASCII.' : 'Unicode Tags are invisible format characters.'));
  }
  return findings;
}

function printableBits(raw: string): string {
  const alphabet = [...new Set(raw)].sort();
  if (alphabet.length !== 2 || raw.length % 8 || raw.includes('\u00AD')) return '';
  for (const zero of alphabet) {
    let text = '';
    for (let offset = 0; offset < raw.length; offset += 8) {
      let byte = 0;
      for (let index = offset; index < offset + 8; index++) byte = (byte << 1) | Number(raw[index] !== zero);
      if (byte < 32 || byte > 126) break;
      text += String.fromCharCode(byte);
    }
    if (text.length === raw.length / 8) return text;
  }
  return '';
}

function legitimateSingle(raw: string, before: string, after: string): boolean {
  if (raw === '\u200D' &&
      /\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})*$/u.test(before) &&
      /^\p{Extended_Pictographic}/u.test(after)) return true;
  if (raw === '\u00AD' && /\p{L}\p{M}*$/u.test(before) && /^\p{L}/u.test(after)) return true;
  if ((raw === '\u200C' || raw === '\u200D') &&
      /[\p{Script=Arabic}\p{Script=Syriac}]\p{M}*$/u.test(before) &&
      /^[\p{Script=Arabic}\p{Script=Syriac}]/u.test(after)) return true;
  if ((raw === '\u200C' || raw === '\u200D') &&
      /[\u094D\u09CD\u0A4D\u0ACD\u0B4D\u0BCD\u0C4D\u0CCD\u0D4D\u0DCA]$/u.test(before) &&
      /^\p{L}/u.test(after)) return true;
  return (raw === '\u200E' || raw === '\u200F') && (rtl.test(before) || rtl.test(after));
}

export function zeroWidth(source: Source): Detection[] {
  const findings: Detection[] = [];
  for (const match of source.text.matchAll(/[\u200B-\u200F\u2060-\u2064\uFEFF\u180E\u00AD]+/gu)) {
    const start = match.index + Number(match.index === 0 && match[0][0] === '\uFEFF');
    const end = match.index + match[0].length;
    if (start === end) continue;
    const raw = source.text.slice(start, end);
    const before = source.text.slice(Math.max(0, start - 32), start).split(/[\r\n]/u).at(-1)!;
    const after = source.text.slice(end, end + 32).split(/[\r\n]/u)[0];
    if (raw.length === 1 && legitimateSingle(raw, before, after)) continue;
    const decoded = printableBits(raw);
    findings.push(source.span('zero-width', start, end, decoded,
      decoded ? 'Two invisible characters encode printable 8-bit ASCII.' : 'Invisible format characters outside recognized text uses.'));
  }
  return findings;
}

const selector = /[\uFE00-\uFE0F\u{E0100}-\u{E01EF}]+/gu;

function variationSelectors(source: Source): Detection[] {
  const findings: Detection[] = [];
  for (const match of source.text.matchAll(selector)) {
    const marks = [...match[0]].map(character => character.codePointAt(0)!);
    const before = source.text.slice(Math.max(0, match.index - 2), match.index);
    // One selector picks a glyph for the character before it. The supplementary ones belong to
    // ideographs, and editors sometimes repeat the text or emoji style selector.
    const repeatedStyle = marks.length < 8 && marks.every(mark => mark === 0xFE0E || mark === 0xFE0F);
    const ideograph = /[\p{Script=Han}\p{Unified_Ideograph}]$/u.test(before);
    if (repeatedStyle || (marks.length === 1 && (marks[0] < 0xE0100 || ideograph))) continue;
    const bytes = Uint8Array.from(marks, mark => mark < 0xE0100 ? mark - 0xFE00 : mark - 0xE0100 + 16);
    const text = new TextDecoder().decode(bytes);
    const decoded = /^[^\p{C}\uFFFD]+$/u.test(text.replace(/[\t\r\n]/g, ' ')) ? text : '';
    findings.push(source.span('zero-width', match.index, match.index + match[0].length, decoded,
      decoded ? 'Variation selectors encode readable text.' : 'Variation selectors outside recognized text uses.'));
  }
  return findings;
}

function legitimateBidi(line: string): Set<number> {
  const preserve = new Set<number>();
  const stack: { mark: string; index: number }[] = [];
  for (const match of line.matchAll(controls)) {
    const mark = match[0];
    if (mark !== '\u202C' && mark !== '\u2069') {
      stack.push({ mark, index: match.index });
      continue;
    }
    const top = stack.at(-1);
    if (!top || (mark === '\u2069') !== (top.mark >= '\u2066')) continue;
    stack.pop();
    if (top.mark === '\u202E' || top.mark === '\u202D') continue;
    const content = line.slice(top.index + 1, match.index);
    if (/[\u202D\u202E]/u.test(content)) continue;
    const surrounding = line.slice(0, top.index) + line.slice(match.index + 1);
    const leftOrFirst = /^[\u202A\u2066\u2068]$/.test(top.mark);
    const matchingText = leftOrFirst ? /[\p{L}\p{Nd}]/u : /[\p{Script=Latin}\d]/u;
    if (rtl.test(content) || (matchingText.test(content) && (leftOrFirst || rtl.test(surrounding)))) {
      preserve.add(top.index);
      preserve.add(match.index);
    }
  }
  return preserve;
}

function visualText(line: string): string {
  // bidi-js works on code units. Give each astral character one unit during reordering.
  const characters = Array.from(line);
  const proxy = characters.map(character => character.length === 1 ? character :
    (rtl.test(character) ? 'א' : /\p{L}/u.test(character) ? 'A' : '\uFFFC')).join('');
  const levels = bidi.getEmbeddingLevels(proxy);
  const mirrored = bidi.getMirroredCharactersMap(proxy, levels.levels);
  const clusterId: number[] = [];
  const clusters: string[] = [];
  for (const { segment } of graphemes.segment(line)) {
    const id = clusters.length;
    let text = '';
    for (const character of segment) {
      text += mirrored.get(clusterId.length) ?? character;
      clusterId.push(id);
    }
    clusters.push(text);
  }
  const emitted = new Set<number>();
  const visual: string[] = [];
  for (const index of bidi.getReorderedIndices(proxy, levels)) {
    const id = clusterId[index];
    if (!emitted.has(id)) visual.push(clusters[id]);
    emitted.add(id);
  }
  return visual.join('').replace(controls, '');
}

export function bidiControls(source: Source): Detection[] {
  const findings: Detection[] = [];
  let previousLine = 0;
  let lineOffset = 0;
  let logical = '';
  let visual = '';
  let preserve = new Set<number>();
  for (const match of source.text.matchAll(controls)) {
    const { line } = source.position(match.index);
    if (line !== previousLine) {
      previousLine = line;
      lineOffset = source.lines[line - 1];
      const rawLine = source.text.slice(lineOffset, source.lines[line]).replace(/[\r\n]+$/, '');
      logical = rawLine.replace(controls, '');
      visual = visualText(rawLine);
      preserve = legitimateBidi(rawLine);
    }
    const keep = preserve.has(match.index - lineOffset);
    const finding = source.span('bidi-control', match.index, match.index + 1, visual,
      keep ? 'Paired directional formatting around bidirectional text.' : 'Bidirectional control can change the displayed order.');
    finding.bidi = { logical, visual, preserve: keep };
    findings.push(finding);
  }
  return findings;
}

export const detectTags = (input: string) => tags(new Source(input));
export const detectZeroWidth = (input: string) => {
  const source = new Source(input);
  return [...zeroWidth(source), ...variationSelectors(source)].sort((a, b) => a.start - b.start);
};
export const detectBidiControls = (input: string) => bidiControls(new Source(input));

export function invisibleFindings(source: Source): Detection[] {
  return [...tags(source), ...zeroWidth(source), ...variationSelectors(source), ...bidiControls(source)].sort((a, b) => a.start - b.start);
}
