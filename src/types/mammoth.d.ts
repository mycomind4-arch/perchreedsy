declare module 'mammoth' {
  interface MammothImage {
    contentType: string;
    read(encoding: 'base64'): Promise<string>;
  }

  interface MammothOptions {
    styleMap?: string[];
    convertImage?: (image: MammothImage) => Promise<{ src: string; alt?: string }>;
  }

  interface MammothResult {
    value: string;
    messages: Array<{ type?: string; message?: string }>;
  }

  export function convertToHtml(
    input: { arrayBuffer: ArrayBuffer },
    options?: MammothOptions,
  ): Promise<MammothResult>;
}
