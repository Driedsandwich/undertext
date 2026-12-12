export type InputType = 'markdown' | 'html' | 'text';
export type FindingKind = 'unicode-tags' | 'zero-width' | 'bidi-control' | 'html-comment' |
  'css-hidden' | 'hidden-attribute' | 'markdown-hidden';

export interface NearestExample { text: string; label: string; similarity: number }

export interface Finding {
  id: string;
  kind: FindingKind;
  start: number;
  end: number;
  line: number;
  column: number;
  raw: string;
  decoded: string;
  score: number;
  verdict: 'instruction' | 'suspicious' | 'benign';
  reasons: string[];
  nearest?: NearestExample[];
}

export interface ScanResult {
  tool: { name: 'undertext'; version: string };
  input: { name?: string; type: InputType; length: number };
  humanView: string;
  modelView: string;
  findings: Finding[];
  summary: { total: number; instruction: number; suspicious: number; benign: number; maxScore: number };
}

export interface Range { start: number; end: number }

export interface Detection extends Range {
  kind: FindingKind;
  line: number;
  column: number;
  raw: string;
  decoded: string;
  note?: string;
  bidi?: { logical: string; visual: string; preserve: boolean };
}

export interface Piece extends Range { text: string; atomic?: boolean; lineBreak?: boolean }
