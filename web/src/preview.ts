import DOMPurify from 'dompurify';
import type { RootContent } from 'hast';
import { fromHtml } from 'hast-util-from-html';
import { raw } from 'hast-util-raw';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { toHast } from 'mdast-util-to-hast';
import { VFile } from 'vfile';
import type { InputType, Range } from '../../src/types.js';
import { humanView } from '../../src/views.js';
import { viewSlice } from './blocks.js';

const tags = 'a abbr article aside b bdi bdo blockquote br caption cite code dd del div dl dt em figcaption figure h1 h2 h3 h4 h5 h6 hr i kbd li mark ol p pre q s samp section small span strong sub sup table tbody td th thead tfoot tr u ul var wbr'.split(' ');
const allowed = new Set(tags);
const drop = new Set('head style script noscript template iframe title textarea button select svg math'.split(' '));
const voidTags = new Set(['br', 'hr', 'wbr']);
const blockTags = new Set('blockquote dl figure h1 h2 h3 h4 h5 h6 hr ol p pre table ul'.split(' '));
type PreviewNode = RootContent | { type: 'root'; children: RootContent[] };

function offsets(node: PreviewNode, offset = 0): Range | undefined {
  const start = 'position' in node ? node.position?.start.offset : undefined;
  const end = 'position' in node ? node.position?.end.offset : undefined;
  return start === undefined || end === undefined ? undefined : { start: start + offset, end: end + offset };
}

function appendPreview(node: PreviewNode, parent: Node, range: Range, mapped: ReturnType<typeof humanView>, offset: number, inherited?: Range) {
  const ownRange = node.type === 'root' ? undefined : offsets(node, offset);
  if (ownRange && (ownRange.start >= range.end || ownRange.end <= range.start)) return;
  const bounds = ownRange ?? inherited;
  if (node.type === 'text' && bounds) {
    const syntheticCode = !ownRange && parent.nodeName === 'CODE';
    if (!ownRange && !syntheticCode) return;
    const { start, end } = bounds;
    const visible = viewSlice(mapped, { start: Math.max(start, range.start), end: Math.min(end, range.end) });
    let text = visible;
    if (syntheticCode) {
      const code = node.value;
      // Fenced and indented code have a synthetic text child in the Markdown tree.
      text = range.start <= start && range.end >= end && visible.trim() === code.trim() ? code : visible;
    }
    if (text) parent.appendChild(document.createTextNode(text));
    return;
  }
  if (node.type === 'root') {
    for (const child of node.children) appendPreview(child, parent, range, mapped, offset, bounds);
    return;
  }
  if (node.type !== 'element' || drop.has(node.tagName)) return;
  const element = node;
  if (!allowed.has(element.tagName)) {
    for (const child of element.children) appendPreview(child, parent, range, mapped, offset, bounds);
    return;
  }
  const container = document.createElement(element.tagName);
  for (const child of element.children) appendPreview(child, container, range, mapped, offset, bounds);
  if (container.hasChildNodes() || (ownRange && ownRange.start >= range.start && voidTags.has(element.tagName))) {
    parent.appendChild(container);
  }
}

function htmlBoundaries(node: PreviewNode, boundaries: number[]): void {
  if (node.type === 'element' && drop.has(node.tagName)) return;
  if (node.type === 'element' && blockTags.has(node.tagName)) {
    const range = offsets(node);
    if (range) boundaries.push(range.start);
    return;
  }
  if (node.type === 'root' || node.type === 'element') {
    for (const child of node.children) htmlBoundaries(child, boundaries);
  }
}

export function createPreview(input: string, type: InputType) {
  const mapped = humanView(input, type);
  mapped.mapping = mapped.mapping.filter(item => item.viewEnd > item.viewStart).sort((a, b) => a.start - b.start);
  const markdown = type === 'markdown' ? fromMarkdown(input) : undefined;
  // Markdown positions omit a leading BOM, but view mappings and findings count it.
  const bom = markdown && input.startsWith('\uFEFF') ? 1 : 0;
  const tree = markdown ? raw(toHast(markdown, { allowDangerousHtml: true }), { file: new VFile(input.slice(bom)) }) : type === 'html' ? fromHtml(input) : undefined;
  let boundaries: number[];
  if (markdown) {
    boundaries = markdown.children.flatMap(node => {
      const start = node.position?.start.offset;
      if (start === undefined) return [];
      // Keep the BOM in the source row for a block that starts immediately after it.
      return start === 0 ? 0 : start + bom;
    });
  } else if (tree) {
    boundaries = [];
    htmlBoundaries(tree, boundaries);
    boundaries.sort((a, b) => a - b);
  } else {
    boundaries = [...input.matchAll(/\n[\t \r]*\n/g)].map(match => match.index + match[0].length);
  }
  return {
    boundaries,
    render(range: Range): Node {
      if (!tree) return document.createTextNode(viewSlice(mapped, range));
      const fragment = document.createElement('div');
      appendPreview(tree, fragment, range, mapped, bom);
      return DOMPurify.sanitize(fragment.innerHTML, {
        ALLOWED_TAGS: tags,
        ALLOWED_ATTR: [],
        ALLOW_ARIA_ATTR: false,
        ALLOW_DATA_ATTR: false,
        RETURN_DOM_FRAGMENT: true,
      }) ?? document.createDocumentFragment();
    },
  };
}
