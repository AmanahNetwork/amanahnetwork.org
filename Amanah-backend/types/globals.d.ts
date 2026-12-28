// Minimal Node runtime global for // @ts-check JSDoc modules without adding @types/node
declare const process: {
  env: Record<string, string | undefined>;
};
