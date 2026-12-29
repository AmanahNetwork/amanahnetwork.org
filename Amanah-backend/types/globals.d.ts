// Minimal Node runtime globals for checkJs JSDoc modules without adding @types/node
declare const process: {
  env: Record<string, string | undefined>;
  uptime(): number;
  cwd(): string;
  exit(code?: number): never;
  on(event: string, listener: (...args: unknown[]) => void): unknown;
};

interface NodeBuffer extends Uint8Array {
  toString(encoding?: string, start?: number, end?: number): string;
  writeBigUInt64BE(value: bigint, offset?: number): number;
}

declare const Buffer: {
  from(input: string | Uint8Array | ArrayLike<number>, encoding?: string): NodeBuffer;
  alloc(size: number, fill?: string | number | Uint8Array): NodeBuffer;
  concat(list: ReadonlyArray<Uint8Array>): NodeBuffer;
  isBuffer(obj: unknown): obj is NodeBuffer;
  byteLength(input: string | Uint8Array, encoding?: string): number;
};

declare module 'fs' {
  export function existsSync(filePath: string): boolean;
  export function readFileSync(filePath: string, encoding: string): string;
  const fsDefault: {
    existsSync: typeof existsSync;
    readFileSync: typeof readFileSync;
  };
  export default fsDefault;
}

declare module 'path' {
  export function resolve(...paths: string[]): string;
  export function join(...paths: string[]): string;
  export function dirname(p: string): string;
  export function extname(p: string): string;
  export function basename(p: string, suffix?: string): string;
  const pathDefault: {
    resolve: typeof resolve;
    join: typeof join;
    dirname: typeof dirname;
    extname: typeof extname;
    basename: typeof basename;
  };
  export default pathDefault;
}

declare module 'crypto' {
  export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean;
  export function randomBytes(size: number): NodeBuffer;
  export function randomUUID(): string;
  export function randomInt(min: number, max: number): number;
  export function createHmac(
    algorithm: string,
    key: string | Uint8Array
  ): {
    update(data: string | Uint8Array): {
      digest(encoding?: string): NodeBuffer & string;
    };
  };
  export function createHash(algorithm: string): {
    update(data: string | Uint8Array): {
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
    randomUUID: typeof randomUUID;
    randomInt: typeof randomInt;
    createHmac: typeof createHmac;
    createHash: typeof createHash;
    createCipheriv: typeof createCipheriv;
    createDecipheriv: typeof createDecipheriv;
  };
  export default cryptoDefault;
}
