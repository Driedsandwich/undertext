import type { Detection, FindingKind, Range } from '../types.js';

export class Source {
  readonly lines = [0];

  constructor(readonly text: string) {
    for (const match of text.matchAll(/\r\n?|\n/g)) {
      this.lines.push(match.index + match[0].length);
    }
  }

  position(offset: number): { line: number; column: number } {
    let low = 0;
    let high = this.lines.length;
    while (low + 1 < high) {
      const middle = Math.floor((low + high) / 2);
      if (this.lines[middle] <= offset) low = middle;
      else high = middle;
    }
    return { line: low + 1, column: offset - this.lines[low] + 1 };
  }

  span(kind: FindingKind, start: number, end: number, decoded: string, note?: string): Detection {
    return {
      kind, start, end, ...this.position(start), raw: this.text.slice(start, end), decoded,
      ...(note ? { note } : {}),
    };
  }
}

export function union(ranges: readonly Range[]): Range[] {
  const merged: Range[] = [];
  for (const { start, end } of [...ranges].sort((a, b) => a.start - b.start || a.end - b.end)) {
    const last = merged.at(-1);
    if (last && start <= last.end) last.end = Math.max(end, last.end);
    else if (start < end) merged.push({ start, end });
  }
  return merged;
}

export function intersection<T extends Range>(items: readonly T[], ranges: readonly Range[]): { item: T; start: number; end: number }[] {
  const output: { item: T; start: number; end: number }[] = [];
  let index = 0;
  for (const item of items) {
    while (index < ranges.length && ranges[index].end <= item.start) index++;
    for (let next = index; next < ranges.length && ranges[next].start < item.end; next++) {
      output.push({ item, start: Math.max(item.start, ranges[next].start), end: Math.min(item.end, ranges[next].end) });
    }
  }
  return output;
}
