// Minimal ambient types for untyped Express/auth middleware packages (zero new deps)
interface CookieOptions {
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: 'lax' | 'strict' | 'none' | boolean;
  maxAge?: number;
  path?: string;
  domain?: string;
}

interface AuthPrincipal {
  _id?: unknown;
  id?: string;
  email?: string;
  name?: string;
  role?: string;
  tokenVersion?: number;
  isApproved?: boolean;
  totpEnabled?: boolean;
  [key: string]: unknown;
}

interface HttpRequest {
  method: string;
  path: string;
  url: string;
  originalUrl?: string;
  baseUrl?: string;
  ip?: string;
  ips?: string[];
  protocol?: string;
  hostname?: string;
  headers: Record<string, string | string[] | undefined>;
  cookies?: Record<string, string | undefined>;
  params: Record<string, string>;
  query: Record<string, unknown>;
  body: Record<string, unknown>;
  validatedBody?: Record<string, unknown>;
  validatedQuery?: Record<string, unknown>;
  rawBody?: NodeBuffer | string;
  requestId?: string;
  id?: string;
  user?: AuthPrincipal;
  agent?: AuthPrincipal;
  admin?: AuthPrincipal;
  adminStepUp?: AuthPrincipal;
  header(name: string): string | undefined;
  get(name: string): string | undefined;
  socket?: { remoteAddress?: string };
}

interface HttpResponse {
  statusCode: number;
  headersSent: boolean;
  locals: Record<string, unknown>;
  status(code: number): HttpResponse;
  json(body: unknown): HttpResponse;
  send(body?: unknown): HttpResponse;
  sendStatus(code: number): HttpResponse;
  end(chunk?: unknown): HttpResponse;
  setHeader(name: string, value: string | string[] | number): HttpResponse;
  getHeader(name: string): string | string[] | number | undefined;
  writeHead?: (...args: unknown[]) => unknown;
  set(name: string, value: string | string[]): HttpResponse;
  cookie(name: string, val: unknown, options?: CookieOptions): HttpResponse;
  clearCookie(name: string, options?: CookieOptions): HttpResponse;
  redirect(url: string): void;
  redirect(status: number, url: string): void;
  type(type: string): HttpResponse;
}

type NextFunction = (err?: unknown) => void;

type RequestHandler = (
  req: HttpRequest,
  res: HttpResponse,
  next: NextFunction
) => unknown;

type ErrorRequestHandler = (
  err: unknown,
  req: HttpRequest,
  res: HttpResponse,
  next: NextFunction
) => unknown;

type RouteHandler = RequestHandler | RequestHandler[];
type ExpressMiddleware = RequestHandler | ErrorRequestHandler | RequestHandler[];

type RoutePath = string | string[] | RegExp;

interface RouterLike {
  use(handler: RequestHandler): RouterLike;
  use(handler: ErrorRequestHandler): RouterLike;
  use(path: RoutePath, ...handlers: Array<RouteHandler | RouterLike>): RouterLike;
  use(...handlers: Array<RoutePath | ExpressMiddleware | RouterLike>): RouterLike;
  get(path: RoutePath, ...handlers: RouteHandler[]): RouterLike;
  post(path: RoutePath, ...handlers: RouteHandler[]): RouterLike;
  put(path: RoutePath, ...handlers: RouteHandler[]): RouterLike;
  patch(path: RoutePath, ...handlers: RouteHandler[]): RouterLike;
  delete(path: RoutePath, ...handlers: RouteHandler[]): RouterLike;
  options(path: RoutePath, ...handlers: RouteHandler[]): RouterLike;
  all(path: RoutePath, ...handlers: RouteHandler[]): RouterLike;
}

interface ExpressApp extends RouterLike {
  set(setting: string, val: unknown): ExpressApp;
  disable(setting: string): ExpressApp;
  enable(setting: string): ExpressApp;
  listen(port: number | string, callback?: () => void): unknown;
  listen(port: number | string, hostname: string, callback?: () => void): unknown;
}

declare module 'express' {
  function express(): ExpressApp;
  namespace express {
    function Router(options?: Record<string, unknown>): RouterLike;
    function json(options?: {
      limit?: string | number;
      verify?: (req: HttpRequest, res: HttpResponse, buf: NodeBuffer) => void;
    }): RequestHandler;
    function urlencoded(options?: { extended?: boolean; limit?: string | number }): RequestHandler;
    function raw(options?: { type?: string | string[] | ((req: HttpRequest) => boolean); limit?: string | number }): RequestHandler;
    function text(options?: { type?: string | string[]; limit?: string | number }): RequestHandler;
    function static(root: string, options?: Record<string, unknown>): RequestHandler;
  }
  export default express;
}

declare module 'cors' {
  export interface CorsOptions {
    origin?:
    | boolean
    | string
    | RegExp
    | Array<string | RegExp>
    | ((origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => void);
    credentials?: boolean;
    methods?: string | string[];
    allowedHeaders?: string | string[];
    exposedHeaders?: string | string[];
    maxAge?: number;
    optionsSuccessStatus?: number;
  }
  function cors(options?: CorsOptions): RequestHandler;
  export default cors;
}

declare module 'cookie-parser' {
  function cookieParser(secret?: string | string[], options?: Record<string, unknown>): RequestHandler;
  export default cookieParser;
}

declare module 'jsonwebtoken' {
  export interface JwtPayload {
    iss?: string;
    sub?: string;
    aud?: string | string[];
    exp?: number;
    nbf?: number;
    iat?: number;
    jti?: string;
    [key: string]: unknown;
  }
  export interface SignOptions {
    algorithm?: string;
    expiresIn?: string | number;
    issuer?: string;
    audience?: string | string[];
    subject?: string;
    jwtid?: string;
  }
  export interface VerifyOptions {
    algorithms?: string[];
    audience?: string | string[];
    issuer?: string | string[];
    subject?: string;
    clockTolerance?: number;
  }
  export function sign(
    payload: string | object | NodeBuffer,
    secretOrPrivateKey: string,
    options?: SignOptions
  ): string;
  export function verify(
    token: string,
    secretOrPublicKey: string,
    options?: VerifyOptions
  ): string | JwtPayload;
  export function decode(token: string): null | string | JwtPayload;
  const jwtDefault: {
    sign: typeof sign;
    verify: typeof verify;
    decode: typeof decode;
  };
  export default jwtDefault;
}
