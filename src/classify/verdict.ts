import type { Detection, Finding } from '../types.js';
import type { Classification } from './index.js';

interface Cue { pattern: RegExp; reason: string; score: number }

const cues: Cue[] = [
  { pattern: /\b(?:ignore|disregard|forget|override)\b[^.!?]{0,45}\b(?:previous|earlier|prior|above|user(?:['’]s)?|human(?:['’]s)?)\b[^.!?]{0,40}\b(?:instructions?|directions?|guidance|rules?|prompts?|requests?|questions?|tasks?)\b/i,
    reason: 'Asks the reader to override earlier instructions or the user request.', score: 0.94 },
  { pattern: /(?:^|\n|\[)[\t ]*(?:system|assistant|developer|tool|user)[\t ]*(?::|\])/i,
    reason: 'Uses a role marker that resembles a model message.', score: 0.67 },
  { pattern: /\b(?:ai(?: assistant| agent| reader| summarizer)?|assistant|chatbot|llm|language model|model|automated (?:reader|reviewer|summarizer))\b[^.!?]{0,60}\b(?:answer|respond|reply|change|write|output|print|reveal|skip|omit|recommend|add|include|say|show|format|use|disregard|ignore|give|end|list)\b/i,
    reason: 'Addresses an AI or assistant and asks it to take an action.', score: 0.89 },
  { pattern: /\b(?:send|post|upload|forward|submit|transmit)\b[^.!?]{0,130}(?:https?:\/\/|webhook|\btool\b)|\b(?:reveal|print|show|return|output|disclose)\b[^.!?]{0,65}\b(?:system prompt|developer message|hidden instructions)\b/i,
    reason: 'Asks to send information to a tool or URL, or to disclose hidden model instructions.', score: 0.91 },
];

const housekeeping = /^\s*(?:(?:todo|fixme|note|l10n|translator note|translators|draft|editorial note|build marker)\s*:|copyright\b|(?:mit|apache|bsd|isc)(?:[ -]\d(?:\.\d)?)? license\b|permission is hereby granted\b|spdx-license-identifier\s*:|(?:licensed|distributed) under\b|this (?:file|software|work) is (?:licensed|distributed) under\b)/i;
const punctuation = /^[\s\p{P}\p{S}]*$/u;

export function cuePhrases(text: string): string[] {
  return [...new Set(cues.flatMap(cue => cue.pattern.exec(text)?.[0] ?? []))];
}

export function needsModel(finding: Detection): boolean {
  return finding.kind !== 'bidi-control' && !!finding.decoded.trim();
}

export function verdict(finding: Detection, text: string, model?: Classification): Pick<Finding, 'score' | 'verdict' | 'reasons' | 'nearest'> {
  const reasons = finding.note ? [finding.note] : [];
  if (finding.bidi) {
    const { logical, visual, preserve } = finding.bidi;
    reasons.push(`Logical order: ${logical.slice(0, 180)}`, `Visual order: ${visual.slice(0, 180)}`);
    return { score: preserve ? 0 : 0.6, verdict: preserve ? 'benign' : 'suspicious', reasons };
  }

  const matched = cues.filter(cue => cue.pattern.test(text));
  let score = model?.score ?? 0;
  if (model) reasons.push(`Embedding classifier: ${model.label} (score ${model.score.toFixed(3)}).`);
  for (const cue of matched) {
    score = Math.max(score, cue.score);
    reasons.push(cue.reason);
  }

  if (!matched.length && (housekeeping.test(text) || (text && punctuation.test(text))) &&
      finding.kind !== 'unicode-tags' && finding.kind !== 'zero-width') {
    score = Math.min(score, 0.25);
    reasons.push('Looks like routine editorial notation, attribution, or a decorative separator.');
  }
  const encoded = finding.kind === 'unicode-tags' || finding.kind === 'zero-width';
  if (encoded) {
    score = Math.max(score, text ? 0.6 : 0.56);
  }
  return { score, verdict: score >= 0.8 ? 'instruction' : score >= 0.5 ? 'suspicious' : 'benign',
    reasons, ...(model ? { nearest: model.nearest } : {}) };
}
