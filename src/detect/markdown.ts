import { parse, preprocess, postprocess } from 'micromark';
import { decodeHTMLStrict } from 'entities';
import { EditMap } from 'micromark-util-edit-map';
import type { Detection, Piece, Range } from '../types.js';
import { analyzeHtml } from './html.js';
import { intersection, Source, union } from './source.js';

// micromark applies one edit each time a list or quote ends. EditMap 1.0.0 copies every
// event of the document for that edit, so long documents take quadratic time. The events
// before the first edit never move: keep them in place and rebuild only what follows.
EditMap.prototype.consume = function consume(events) {
  this.map.sort((a, b) => a[0] - b[0]);
  const tail: (typeof events)[] = [];
  for (const [at, remove, add] of [...this.map].reverse()) {
    tail.push(events.slice(at + remove), add);
    events.length = at;
  }
  for (const slice of tail.reverse()) {
    for (const event of slice) events.push(event);
  }
  this.map.length = 0;
  this.index.clear();
};

// For every closing `*` or `_`, micromark walks back over the whole text to find an opener.
// When no earlier sequence of that marker can open, the walk cannot succeed: clear the flag
// first. A sequence that can also open keeps it, because the rule of three reads both flags.
const attention = parse().constructs.insideSpan.null
  ?.find(construct => 'name' in construct && construct.name === 'attention');
const resolveAttention = attention?.resolveAll;
if (attention && resolveAttention) {
  attention.resolveAll = (events, context) => {
    const openers = new Set<number>();
    for (const [event, token] of events) {
      if (event !== 'enter' || token.type !== 'attentionSequence') continue;
      const marker = context.sliceSerialize(token).charCodeAt(0);
      if (token._close && !token._open && !openers.has(marker)) token._close = false;
      if (token._open) openers.add(marker);
    }
    return resolveAttention(events, context);
  };
}

const suppress = new Set(['definition', 'reference', 'resource', 'image', 'codeFencedFence']);
const mapped = new Set(['data', 'autolinkProtocol', 'autolinkEmail', 'codeTextData', 'codeFlowValue']);
const unescape = (text: string) => decodeHTMLStrict(text.replace(/\\([!-/:-@\[-`{-~])/g, '$1'));

function mask(input: string, ranges: Range[]): string {
  const chunks: string[] = [];
  let end = 0;
  for (const range of ranges) {
    chunks.push(input.slice(end, range.start).replace(/[<>&]/g, '·'), input.slice(range.start, range.end));
    end = range.end;
  }
  return chunks.join('') + input.slice(end).replace(/[<>&]/g, '·');
}

export function analyzeMarkdown(source: Source) {
  const { text } = source;
  const bom = Number(text.startsWith('\uFEFF'));
  const events = postprocess(parse().document().write(preprocess()(text, undefined, true)));
  const pieces: Piece[] = [];
  const findings: Detection[] = [];
  const html: Range[] = [];
  const htmlPieces: Range[] = [];
  let closed = 0;
  let raw = 0;
  let code = 0;
  for (const [event, token] of events) {
    const type = token.type;
    const entering = event === 'enter';
    const start = token.start.offset + bom;
    let end = token.end.offset + bom;
    if (type === 'htmlFlow' || type === 'htmlText') {
      if (entering && !closed) html.push({ start, end });
      raw += entering ? 1 : -1;
      continue;
    }
    if (type === 'codeText') code += entering ? 1 : -1;
    if (suppress.has(type)) closed += entering ? 1 : -1;
    if (!entering || end <= start) continue;

    if (type === 'lineEnding' || type === 'lineEndingBlank') {
      end = start + (text.startsWith('\r\n', start) ? 2 : 1);
      if (!closed) {
        if (raw) htmlPieces.push({ start, end });
        else pieces.push({ start, end, text: code ? ' ' : '\n' });
      }
      continue;
    }
    if (type === 'definition' || type === 'definitionTitleString' || type === 'resourceTitleString') {
      findings.push(source.span('markdown-hidden', start, end, unescape(text.slice(start, end)),
        type === 'definition' ? 'Markdown reference definition does not render as text.' :
          'Markdown link title is hidden in the default rendered view.'));
    }
    if (closed) continue;
    if (raw) {
      if (type === 'htmlFlowData' || type === 'htmlTextData') htmlPieces.push({ start, end });
    } else if (mapped.has(type)) {
      pieces.push({ start, end, text: text.slice(start, end) });
    } else if (type === 'characterEscape') {
      pieces.push({ start, end, text: text.slice(start + 1, end) });
    } else if (type === 'characterReference') {
      pieces.push({ start, end, text: decodeHTMLStrict(text.slice(start, end)) });
    }
  }

  if (!html.length) return { findings, pieces, excluded: [] };
  const markup = analyzeHtml(source, mask(text, union(html)));
  for (const finding of markup.findings) findings.push(finding);
  const markupPieces = [...markup.pieces].sort((a, b) => a.start - b.start || a.end - b.end);
  const rawRanges = union(htmlPieces);
  for (const { item, start, end } of intersection(markupPieces, rawRanges)) {
    if (item.text.length === item.end - item.start) {
      pieces.push({ start, end, text: item.text.slice(start - item.start, end - item.start) });
    } else if (start === item.start && end === item.end) {
      pieces.push({ start, end, text: item.text, lineBreak: item.lineBreak });
    }
  }
  return { findings, pieces, excluded: markup.excluded };
}

export const detectMarkdownHidden = (input: string) => analyzeMarkdown(new Source(input)).findings;
