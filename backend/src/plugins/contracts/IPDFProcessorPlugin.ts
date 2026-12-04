export interface IPDFProcessorPlugin {
  extractText(buffer: Buffer): Promise<string>;
}
