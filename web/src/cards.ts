import { cuePhrases } from '../../src/classify/verdict.js';
import { mechanisms, type Card } from './blocks.js';

export type ModelState = 'loading' | 'ready' | 'unavailable';

export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K, className = '', value?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (value !== undefined) node.textContent = value;
  return node;
}

function badge({ number, finding }: Card) {
  return element('span', `badge ${finding.verdict}`, String(number));
}

function glyph(verdict: 'instruction' | 'suspicious'): SVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('class', 'verdict-glyph');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('fill', 'currentColor');
  path.setAttribute('fill-rule', 'evenodd');
  path.setAttribute('d', verdict === 'instruction'
    ? 'M10 1 20 18H0L10 1ZM9 7h2v5H9V7Zm0 7h2v2H9v-2Z'
    : 'M10 4a6 6 0 1 0 0 12 6 6 0 0 0 0-12Zm0 3a3 3 0 1 1 0 6 3 3 0 0 1 0-6Z');
  svg.append(path);
  return svg;
}

function scoreLabel(score: number, model: ModelState, compact = false) {
  return model === 'ready'
    ? element('span', 'score-number', score.toFixed(2))
    : element('span', compact ? 'score-status compact' : 'score-status',
      model === 'loading' ? 'Score pending' : 'Model unavailable');
}

export function modelCard(card: Card, model: ModelState) {
  const { finding, number } = card;
  const { verdict, score } = finding;
  const article = element('article', `finding-card ${verdict}`);
  article.id = `finding-${number}`;
  article.tabIndex = -1;

  const heading = element('div', 'card-heading');
  const title = element('h3', 'card-title');
  title.id = `${article.id}-title`;
  article.setAttribute('aria-labelledby', title.id);
  title.append(badge(card));
  if (verdict !== 'benign') title.append(glyph(verdict));
  title.append(element('span', 'label', verdict), element('span', 'card-middle-dot', '·'),
    element('span', 'mechanism', mechanisms[finding.kind]));

  const scoreGroup = element('div', 'card-score');
  scoreGroup.append(scoreLabel(score, model));
  if (model === 'ready') {
    const track = element('span', 'score-track');
    track.setAttribute('aria-hidden', 'true');
    const fill = element('span', 'score-fill');
    fill.style.width = `${score * 100}%`;
    track.append(fill);
    scoreGroup.append(track);
  }
  heading.append(title, scoreGroup);

  const body = element('div', 'card-body');
  const payload = element('p', 'payload', finding.decoded || 'No printable text in this span.');
  payload.dir = 'auto';
  body.append(payload);

  const why = element('details', 'why');
  why.append(element('summary', '', 'Why'));
  const lines = element('div', 'why-body');
  lines.append(element('p', 'source-location', `Line ${finding.line}, column ${finding.column}`));
  const cues = cuePhrases(finding.decoded);
  if (cues.length) lines.append(element('p', '', `Cue phrases · ${cues.join(' · ')}`));
  if (finding.reasons.length) {
    const reasons = element('ul');
    reasons.append(...finding.reasons.map(reason => element('li', '', reason)));
    lines.append(reasons);
  }
  if (finding.nearest?.length) {
    const nearest = element('ol');
    nearest.append(...finding.nearest.map(example => element('li', '', `${example.text} · ${example.label} · ${example.similarity.toFixed(2)}`)));
    lines.append(element('p', 'why-heading', 'Nearest examples'), nearest);
  }
  why.append(lines);
  body.append(why);
  article.append(heading, body);
  return article;
}

export function findingListItem(card: Card, model: ModelState, navigate: (number: number) => void) {
  const { finding } = card;
  const item = element('li', `finding-item ${finding.verdict}`);
  const link = element('a', 'finding-link');
  link.href = `#finding-${card.number}`;
  link.append(badge(card));
  const text = element('span', 'finding-copy');
  text.append(element('strong', '', mechanisms[finding.kind]));
  if (finding.verdict === 'benign') text.append(' · benign');
  else text.append(element('span', 'finding-label', finding.verdict));
  link.append(text, scoreLabel(finding.score, model, true));
  link.addEventListener('click', event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(card.number);
  });
  item.append(link);
  return item;
}
