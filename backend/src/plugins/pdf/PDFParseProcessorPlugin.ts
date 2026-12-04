import { IPDFProcessorPlugin } from '../contracts/IPDFProcessorPlugin';

type UnpdfModule = {
  extractText: (
    data: Uint8Array,
    options?: { mergePages?: boolean },
  ) => Promise<{ text: string }>;
};

export class PDFParseProcessorPlugin implements IPDFProcessorPlugin {
  public async extractText(buffer: Buffer): Promise<string> {
    const { extractText } = await (new Function('return import("unpdf")')() as Promise<UnpdfModule>);
    const { text } = await extractText(new Uint8Array(buffer), { mergePages: true });
    const trimmed = text?.trim() ?? '';
    if (!trimmed) {
      throw new Error('PDF contains no extractable text');
    }
    return trimmed;
  }
}
