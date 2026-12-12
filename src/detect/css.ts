import { generate, parse, type CssNode } from 'css-tree';
import names from 'color-name';
import type { DefaultTreeAdapterTypes as Html } from 'parse5';

type Element = Html.Element;
type Attributes = Map<string, string>;
type Properties = Map<string, { value: string; important: boolean; priority: number[] }>;
type Declaration = { name: string; value: string; important: boolean };
interface Rule {
  selectors: { matches: (element: Element, attrs: Attributes) => boolean; specificity: number[] }[];
  declarations: Declaration[];
}

const properties = new Set(['display', 'visibility', 'font-size', 'opacity', 'color',
  'background-color', 'background', 'position', 'top', 'right', 'bottom', 'left', 'transform']);

function calculateColor(value: string): string | undefined {
  const name = value.toLowerCase();
  if (name === 'transparent') return 'transparent';
  if (Object.hasOwn(names, name)) return [...names[name as keyof typeof names], 1].join(',');
  if (/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(name)) {
    let hex = name.slice(1);
    if (hex.length <= 4) hex = hex.replace(/(.)/g, '$1$1');
    const channels = hex.match(/../g)!.map(channel => parseInt(channel, 16));
    return (channels[3] === 0 ? 'transparent' : [...channels.slice(0, 3), (channels[3] ?? 255) / 255].join(','));
  }
  const match = /^rgba?\((.*)\)$/i.exec(value);
  if (!match) return undefined;
  const parts = match[1].trim().split(/\s*(?:,|\/)\s*|\s+/);
  if (parts.length < 3 || parts.length > 4 || parts.some(part => !/^[+-]?(?:\d*\.)?\d+%?$/.test(part))) return undefined;
  const alpha = parts[3] === undefined ? 1 : numberOrPercent(parts[3]);
  if (alpha <= 0) return 'transparent';
  const channels = parts.slice(0, 3).map(part => Math.round(Math.min(255, Math.max(0,
    part.endsWith('%') ? numberOrPercent(part) * 255 : Number(part)))));
  return [...channels, Math.min(1, alpha)].join(',');
}

function numberOrPercent(value: string): number {
  return value.endsWith('%') ? Number(value.slice(0, -1)) / 100 : Number(value);
}

function declarations(nodes: CssNode[]): Declaration[] {
  const result: Declaration[] = [];
  for (const node of nodes) {
    if (node.type !== 'Declaration') continue;
    let name = node.property.toLowerCase();
    if (!properties.has(name)) continue;
    const value = generate(node.value).trim().toLowerCase();
    if (name === 'background') {
      if (value !== 'none' && !calculateColor(value)) continue;
      name = 'background-color';
    }
    if ((name === 'color' || name === 'background-color') &&
        !calculateColor(value) && !['currentcolor', 'inherit', 'initial', 'unset', 'none'].includes(value)) continue;
    result.push({ name, value, important: !!node.important });
  }
  return result;
}

function select(node: CssNode): Rule['selectors'][number] | undefined {
  if (node.type !== 'Selector') return undefined;
  const tokens = node.children.toArray();
  const specificity = [0, 0, 0];
  for (const token of tokens) {
    if (token.type === 'IdSelector') specificity[0]++;
    else if (token.type === 'ClassSelector') specificity[1]++;
    else if (token.type === 'TypeSelector' && /^[\w-]+$|^\*$/.test(token.name)) specificity[2] += Number(token.name !== '*');
    else return undefined;
  }
  return {
    specificity,
    matches: (element, attrs) => tokens.every(token => {
      if (token.type === 'IdSelector') return attrs.get('id') === token.name;
      if (token.type === 'ClassSelector') return (attrs.get('class') ?? '').split(/[\t\n\f\r ]+/).includes(token.name);
      return token.type === 'TypeSelector' && (token.name === '*' || token.name.toLowerCase() === element.tagName.toLowerCase());
    }),
  };
}

export function styleRules(stylesheets: string[]): Rule[] {
  const rules: Rule[] = [];
  for (const sheet of stylesheets) {
    const ast = parse(sheet);
    if (ast.type !== 'StyleSheet') continue;
    for (const node of ast.children) {
      if (node.type !== 'Rule' || node.prelude.type !== 'SelectorList') continue;
      const selectors = node.prelude.children.toArray().map(select).filter(selector => selector !== undefined);
      const values = declarations(node.block.children.toArray());
      if (selectors.length && values.length) rules.push({ selectors, declarations: values });
    }
  }
  return rules;
}

function wins(current: number[], previous: number[]): boolean {
  for (let index = 0; index < current.length; index++) {
    if (current[index] !== previous[index]) return current[index] > previous[index];
  }
  return true;
}

function cascade(element: Element, attrs: Attributes, rules: Rule[]): Properties {
  const result: Properties = new Map();
  const apply = (values: Declaration[], specificity: number[]) => {
    for (const { name, value, important } of values) {
      const previous = result.get(name);
      if (!previous || (important === previous.important ? wins(specificity, previous.priority) : important)) {
        result.set(name, { value, important, priority: specificity });
      }
    }
  };
  for (const rule of rules) {
    for (const selector of rule.selectors) {
      if (selector.matches(element, attrs)) apply(rule.declarations, [0, ...selector.specificity]);
    }
  }
  const inline = attrs.get('style');
  if (inline) {
    const ast = parse(inline, { context: 'declarationList' });
    if (ast.type === 'DeclarationList') apply(declarations(ast.children.toArray()), [1, 0, 0, 0]);
  }
  return result;
}

export interface Style {
  hidden?: string;
  visibilityHidden: boolean;
  fontZero: boolean;
  foreground: string;
  background?: string;
  ownBackground?: string;
  pre: boolean;
}

export const initialStyle: Style = { visibilityHidden: false, fontZero: false, foreground: '0,0,0,1', pre: false };

function farOffscreen(value: string): boolean {
  const match = /^(-[\d.]+)(px|em|rem|vh|vw|vmin|vmax)$/.exec(value);
  return !!match && Number(match[1]) <= (match[2] === 'px' ? -1000 : -100);
}

export function elementStyle(element: Element, attrs: Attributes, parent: Style, rules: Rule[]): Style {
  const styles = cascade(element, attrs, rules);
  const get = (name: string) => styles.get(name)?.value ?? '';
  const display = get('display');
  const visibility = get('visibility');
  const size = get('font-size');
  const position = get('position');
  const backgroundColor = get('background-color');
  const foregroundColor = get('color');
  const transform = get('transform');
  const foreground = foregroundColor === 'initial' ? initialStyle.foreground : calculateColor(foregroundColor) ?? parent.foreground;
  const ownBackground = backgroundColor === 'currentcolor' ? foreground :
    backgroundColor === 'inherit' ? parent.ownBackground : calculateColor(backgroundColor);
  let hidden = parent.hidden;
  if (!hidden) {
    if (element.tagName === 'template') hidden = 'HTML template content is inert.';
    else if (display === 'none' || (attrs.has('hidden') && !display)) hidden = 'Hidden by display:none or the HTML hidden attribute.';
    else if (get('opacity') && numberOrPercent(get('opacity')) <= 0) hidden = 'Hidden by opacity:0.';
    else if ((/^(absolute|fixed|relative)$/.test(position) &&
        ['top', 'right', 'bottom', 'left'].some(side => farOffscreen(get(side)))) ||
        [...transform.matchAll(/translate(?:x|y|3d)?\(([^)]+)\)/g)].some(match => match[1].split(',').some(farOffscreen))) {
      hidden = 'CSS positioning moves the element far off-screen.';
    }
  }
  return {
    hidden,
    visibilityHidden: ['hidden', 'collapse'].includes(visibility) ||
      ((!visibility || visibility === 'inherit' || visibility === 'unset') && parent.visibilityHidden),
    fontZero: /^[-+]?0+(?:\.0+)?(?:px|em|rem|%|pt|vw|vh|ch|ex|cm|mm)?$/.test(size) ||
      ((!size || size === 'inherit' || size === 'unset' || /^[\d.]+(?:%|em)$/.test(size)) && parent.fontZero),
    foreground,
    ownBackground,
    background: ownBackground && ownBackground !== 'transparent' ? ownBackground : parent.background,
    pre: parent.pre || ['pre', 'textarea', 'listing', 'xmp', 'plaintext'].includes(element.tagName),
  };
}

export function hiddenReason(style: Style): string | undefined {
  if (style.hidden) return style.hidden;
  if (style.visibilityHidden) return 'Hidden by visibility:hidden or visibility:collapse.';
  if (style.fontZero) return 'Hidden by font-size:0.';
  if (style.foreground === 'transparent' || (style.foreground === style.background && style.foreground.endsWith(',1'))) {
    return 'Text color is transparent or matches its background color.';
  }
  return undefined;
}
