import { Readable } from 'node:stream';

export interface ParsedCSVRow {
  rowNumber: number;
  data: Record<string, string>;
  isMalformed: boolean;
  errorMessage?: string;
}

export interface ICSVParserPlugin {
  parseStream(input: Readable): AsyncIterable<ParsedCSVRow>;
}
