import { Readable } from 'node:stream';
import { parseStream } from 'fast-csv';
import { ICSVParserPlugin, ParsedCSVRow } from '../contracts/ICSVParserPlugin';

export class FastCSVParserPlugin implements ICSVParserPlugin {
  public async *parseStream(input: Readable): AsyncIterable<ParsedCSVRow> {
    const parser = parseStream<Record<string, string>, Record<string, string>>(input, {
      headers: true,
      ignoreEmpty: true,
      trim: true,
      strictColumnHandling: true,
    });

    const pendingInvalid: ParsedCSVRow[] = [];
    let rowCounter = 0;

    parser.on('data-invalid', (row: unknown, rowNumber: number) => {
      pendingInvalid.push({
        rowNumber,
        data:
          row && typeof row === 'object' && !Array.isArray(row)
            ? (row as Record<string, string>)
            : { raw: String(row) },
        isMalformed: true,
        errorMessage: 'Malformed CSV row: column count mismatch',
      });
    });

    for await (const row of parser) {
      while (pendingInvalid.length > 0) {
        const invalid = pendingInvalid.shift();
        if (invalid) {
          rowCounter = Math.max(rowCounter + 1, invalid.rowNumber);
          yield invalid;
        }
      }

      rowCounter += 1;
      yield {
        rowNumber: rowCounter,
        data: row,
        isMalformed: false,
      };
    }

    while (pendingInvalid.length > 0) {
      const invalid = pendingInvalid.shift();
      if (invalid) {
        yield invalid;
      }
    }
  }
}
