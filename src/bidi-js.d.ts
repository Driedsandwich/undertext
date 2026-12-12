declare module 'bidi-js' {
  interface EmbeddingLevels {
    levels: Uint8Array;
    paragraphs: { start: number; end: number; level: number }[];
  }

  export default function createBidi(): {
    getEmbeddingLevels(text: string): EmbeddingLevels;
    getReorderedIndices(text: string, levels: EmbeddingLevels): number[];
    getMirroredCharactersMap(text: string, levels: EmbeddingLevels): Map<number, string>;
  };
}
