// Minimal Node runtime globals for // @ts-check JSDoc modules without adding @types/node
declare const process: {
  env: Record<string, string | undefined>;
};

interface NodeBuffer extends Uint8Array {
  toString(encoding?: string): string;
}

declare const Buffer: {
  from(input: string, encoding?: string): NodeBuffer;
  concat(list: ReadonlyArray<Uint8Array>): NodeBuffer;
};

declare module 'crypto' {
  export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean;
  export function randomBytes(size: number): NodeBuffer;
  export function createHmac(
    algorithm: string,
    key: string
  ): {
    update(data: string): {
      digest(encoding: string): string;
    };
  };
  export function createHash(algorithm: string): {
    update(data: string): {
      digest(encoding?: string): NodeBuffer & string;
    };
  };
  export function createCipheriv(
    algorithm: string,
    key: Uint8Array,
    iv: Uint8Array
  ): {
    update(data: string, encoding?: string): NodeBuffer;
    final(): NodeBuffer;
    getAuthTag(): NodeBuffer;
  };
  export function createDecipheriv(
    algorithm: string,
    key: Uint8Array,
    iv: Uint8Array
  ): {
    setAuthTag(tag: Uint8Array): void;
    update(data: Uint8Array): NodeBuffer;
    final(): NodeBuffer;
  };
  const cryptoDefault: {
    timingSafeEqual: typeof timingSafeEqual;
    randomBytes: typeof randomBytes;
    createHmac: typeof createHmac;
    createHash: typeof createHash;
    createCipheriv: typeof createCipheriv;
    createDecipheriv: typeof createDecipheriv;
  };
  export default cryptoDefault;
}
