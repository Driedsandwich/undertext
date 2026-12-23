import { defaultTreeAdapter, parse, type DefaultTreeAdapterTypes as Html } from 'parse5';
import { DecodingMode, EntityDecoder, htmlDecodeTree } from 'entities/decode';
import type { Detection, Piece, Range } from '../types.js';
import { Source, union } from './source.js';
import { elementStyle, hiddenReason, initialStyle, styleRules, type Style } from './css.js';

interface HtmlPiece extends Piece { pre?: boolean }
const ignored = new Set(['head', 'style', 'script', 'noscript', 'title']);
const rawText = new Set(['xmp', 'plaintext', 'iframe', 'noembed', 'noframes']);
const blocks = new Set('address article aside blockquote caption dd details dialog div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr li main nav ol p pre section summary table td th tr ul'.split(' '));

const isElement = (node: Html.Node): node is Html.Element => 'tagName' in node;
function children(node: Html.Node): Html.ChildNode[] {
  if (isElement(node) && node.tagName === 'template') return (node as Html.Template).content.childNodes;
  return 'childNodes' in node ? node.childNodes : [];
}

// parse5 can combine source-disjoint text when it moves loose text out of a table.
const locatedTextAdapter = {
  ...defaultTreeAdapter,
  insertText(parent: Html.ParentNode, text: string) {
    defaultTreeAdapter.appendChild(parent, defaultTreeAdapter.createTextNode(text));
  },
  insertTextBefore(parent: Html.ParentNode, text: string, reference: Html.ChildNode) {
    defaultTreeAdapter.insertBefore(parent, defaultTreeAdapter.createTextNode(text), reference);
  },
};

function mergeAdjacentText(nodes: Html.ChildNode[]): Html.ChildNode[] {
  const joined: Html.ChildNode[] = [];
  for (const node of nodes) {
    const previous = joined.at(-1);
    if (previous && 'value' in previous && 'value' in node && previous.sourceCodeLocation && node.sourceCodeLocation &&
        previous.sourceCodeLocation.endOffset === node.sourceCodeLocation.startOffset) {
      previous.value += node.value;
      const { endLine, endCol, endOffset } = node.sourceCodeLocation;
      Object.assign(previous.sourceCodeLocation, { endLine, endCol, endOffset });
    } else {
      joined.push(node);
    }
  }
  return joined;
}

export function htmlTextPieces(input: string, start: number, end: number, decode = true): Piece[] {
  const pieces: Piece[] = [];
  const fragment = input.slice(start, end);
  let decoded = '';
  let cursor = 0;
  const decoder = new EntityDecoder(htmlDecodeTree, code => { decoded += String.fromCodePoint(code); });
  for (const match of fragment.matchAll(decode ? /[&\r\0]/g : /[\r\0]/g)) {
    const index = match.index;
    if (index < cursor) continue;
    decoded = '';
    let consumed = 1;
    if (match[0] === '&') {
      decoder.startEntity(DecodingMode.Legacy);
      consumed = decoder.write(fragment, index + 1);
      if (consumed < 0) consumed = decoder.end();
    } else if (match[0] === '\r') {
      decoded = '\n';
      if (fragment[index + 1] === '\n') consumed = 2;
    } else {
      decoded = '\uFFFD';
    }
    if (!consumed) continue;
    if (index > cursor) pieces.push({ start: start + cursor, end: start + index, text: fragment.slice(cursor, index) });
    cursor = index + consumed;
    pieces.push({ start: start + index, end: start + cursor, text: decoded });
  }
  if (cursor < fragment.length) pieces.push({ start: start + cursor, end, text: fragment.slice(cursor) });
  return pieces;
}

function valueRange(source: string, location: { startOffset: number; endOffset: number }): Range {
  const raw = source.slice(location.startOffset, location.endOffset);
  const equals = raw.indexOf('=');
  if (equals === -1) return { start: location.endOffset, end: location.endOffset };
  // HT, LF, FF, CR, and space are the only HTML whitespace before an attribute value.
  const leading = /^[\t\n\f\r ]*/.exec(raw.slice(equals + 1))![0].length;
  const start = location.startOffset + equals + 1 + leading;
  return /^["']/.test(source[start] ?? '') ?
    { start: start + 1, end: location.endOffset - Number(source[location.endOffset - 1] === source[start]) } :
    { start, end: location.endOffset };
}

export function analyzeHtml(source: Source, input = source.text) {
  const document = parse(input, { sourceCodeLocationInfo: true, treeAdapter: locatedTextAdapter });
  const isMasked = input !== source.text;
  const sheets: string[] = [];
  const stack: Html.Node[] = [document];
  while (stack.length) {
    const node = stack.pop()!;
    if (isElement(node) && node.tagName === 'style') {
      const media = node.attrs.find(attr => attr.name === 'media')?.value.trim().toLowerCase();
      const type = node.attrs.find(attr => attr.name === 'type')?.value.trim().toLowerCase();
      if ((!media || media === 'all' || media === 'screen') && (!type || type === 'text/css')) {
        sheets.push(node.childNodes.map(child => 'value' in child ? child.value : '').join(''));
      }
    }
    // Styles in inert template contents have no effect on the live document.
    if (!(isElement(node) && node.tagName === 'template')) {
      for (const child of [...children(node)].reverse()) stack.push(child);
    }
  }
  const rules = styleRules(sheets);
  const findings: Detection[] = [];
  const excluded: Range[] = [];
  const pieces: HtmlPiece[] = [];
  const walk = [{ node: document as Html.Node, style: initialStyle, skip: false, exit: false }];
  while (walk.length) {
    const { node, style, skip, exit } = walk.pop()!;
    const location = node.sourceCodeLocation;
    if (isElement(node)) {
      const block = blocks.has(node.tagName) || node.tagName === 'br';
      if (exit) {
        const tag = node.sourceCodeLocation?.endTag;
        if (tag) pieces.push({ start: tag.startOffset, end: tag.endOffset, text: '\n', lineBreak: true });
        continue;
      }
      const attrs = new Map(node.attrs.map(attr => [attr.name, attr.value]));
      const local = elementStyle(node, attrs, style, rules);
      const suppressed = (skip && node.tagName !== 'template') || ignored.has(node.tagName);
      for (const [name, value] of attrs) {
        if (!(name === 'alt' || name === 'title' || name === 'aria-label' || name === 'aria-description' ||
            (name.startsWith('data-') && [...value].length > 40))) continue;
        const attrLoc = node.sourceCodeLocation?.attrs?.[name];
        if (!attrLoc || !value.trim()) continue;
        const { start, end } = valueRange(source.text, attrLoc);
        if (start < end) findings.push(source.span('hidden-attribute', start, end, value, `Text in the ${name} attribute.`));
      }
      if (block && !suppressed && !hiddenReason(local) && node.sourceCodeLocation?.startTag) {
        const tag = node.sourceCodeLocation.startTag;
        pieces.push({ start: tag.startOffset, end: tag.endOffset, text: '\n', lineBreak: true });
        walk.push({ node, style: local, skip: suppressed, exit: true });
      }
      for (const child of mergeAdjacentText(children(node)).reverse()) walk.push({ node: child, style: local, skip: suppressed, exit: false });
    } else if (location && 'data' in node && node.nodeName === '#comment') {
      const { startOffset: start, endOffset: end } = location;
      findings.push(source.span('html-comment', start, end, node.data.trim(), 'HTML comment omitted by rendering.'));
      excluded.push({ start, end });
    } else if (location && 'value' in node && node.nodeName === '#text') {
      const { startOffset: start, endOffset: end } = location;
      const reason = hiddenReason(style);
      if (skip || reason) {
        excluded.push({ start, end });
        if (!skip && node.value.trim()) {
          const raw = source.text.slice(start, end);
          const from = start + raw.length - raw.trimStart().length;
          const to = start + raw.trimEnd().length;
          if (from < to) {
            const decoded = isMasked ? htmlTextPieces(source.text, from, to).map(piece => piece.text).join('') : node.value.trim();
            findings.push(source.span('css-hidden', from, to, decoded, reason));
          }
        }
      } else {
        const raw = node.parentNode && isElement(node.parentNode) && rawText.has(node.parentNode.tagName);
        const textPieces = htmlTextPieces(input, start, end, !raw);
        const aligns = textPieces.map(piece => piece.text).join('') === node.value;
        if (aligns) for (const piece of textPieces) pieces.push({ ...piece, pre: style.pre });
        else pieces.push({ start, end, text: node.value, pre: style.pre });
      }
    } else {
      for (const child of mergeAdjacentText(children(node)).reverse()) walk.push({ node: child, style, skip, exit: false });
    }
  }
  return { findings, pieces, excluded: union(excluded) };
}

export const detectHtmlComments = (input: string) => getHtmlFindings(input, 'html-comment');
export const detectCssHidden = (input: string) => getHtmlFindings(input, 'css-hidden');
export const detectHiddenAttributes = (input: string) => getHtmlFindings(input, 'hidden-attribute');

function getHtmlFindings(input: string, kind: Detection['kind']): Detection[] {
  return analyzeHtml(new Source(input)).findings.filter(finding => finding.kind === kind);
}
