// Minimal Node runtime globals for // @ts-check JSDoc modules without adding @types/node
declare const process: {
  env: Record<string, string | undefined>;
};

declare const Buffer: {
  from(input: string, encoding?: string): Uint8Array;
};

declare module 'crypto' {
  export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean;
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
      digest(encoding: string): string;
    };
  };
  const cryptoDefault: {
    timingSafeEqual: typeof timingSafeEqual;
    createHmac: typeof createHmac;
    createHash: typeof createHash;
  };
  export default cryptoDefault;
}
