export interface Request {
  method: string;
  path: string;
  params: Record<string, string>;
  query: Record<string, string>;
  body: unknown;
  headers: Record<string, string>;
  ip: string;
  secure?: boolean;
  user?: unknown;
}

export interface Response {
  status(code: number): Response;
  json(payload: unknown): void;
  setHeader(name: string, value: string | string[]): void;
}

export type NextFunction = (err?: unknown) => void;
type RouteHandler = (req: Request, res: Response, next: NextFunction) => unknown;

interface RouteDef {
  method: string;
  regex: RegExp;
  keys: string[];
  handlers: RouteHandler[];
}

function compilePattern(pattern: string): { regex: RegExp; keys: string[] } {
  const keys: string[] = [];
  const escaped = pattern
    .split('/')
    .map((seg) => {
      if (seg.startsWith(':')) {
        keys.push(seg.slice(1));
        return '([^/]+)';
      }
      return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('/');
  return {
    regex: new RegExp(`^${escaped}/?$`),
    keys,
  };
}

export function Router() {
  const routes: RouteDef[] = [];

  const register = (method: string, pattern: string, handlers: RouteHandler[]) => {
    const { regex, keys } = compilePattern(pattern);
    routes.push({ method, regex, keys, handlers });
  };

  return {
    _routes: routes,
    get(pattern: string, ...handlers: RouteHandler[]) {
      register('GET', pattern, handlers);
    },
    post(pattern: string, ...handlers: RouteHandler[]) {
      register('POST', pattern, handlers);
    },
    put(pattern: string, ...handlers: RouteHandler[]) {
      register('PUT', pattern, handlers);
    },
    patch(pattern: string, ...handlers: RouteHandler[]) {
      register('PATCH', pattern, handlers);
    },
    delete(pattern: string, ...handlers: RouteHandler[]) {
      register('DELETE', pattern, handlers);
    },
  };
}

export type BrowserRouter = ReturnType<typeof Router>;

export async function executeRouters(
  routers: BrowserRouter[],
  method: string,
  pathWithQuery: string,
  headers: Record<string, string>,
  body: unknown
): Promise<{ status: number; data: unknown; headers: Record<string, string> }> {
  const [rawPath, rawQs = ''] = pathWithQuery.split('?');
  const path = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
  const query: Record<string, string> = {};
  if (rawQs) {
    const sp = new URLSearchParams(rawQs);
    sp.forEach((v, k) => {
      query[k] = v;
    });
  }

  const normalizedHeaders: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    normalizedHeaders[k.toLowerCase()] = v;
  }

  for (const router of routers) {
    for (const route of router._routes) {
      if (route.method !== method.toUpperCase()) continue;
      const match = route.regex.exec(path);
      if (!match) continue;

      const params: Record<string, string> = {};
      route.keys.forEach((key, idx) => {
        params[key] = decodeURIComponent(match[idx + 1] || '');
      });

      let statusCode = 200;
      let responseSent = false;
      let responseData: unknown = {};
      const responseHeaders: Record<string, string> = {};

      const req: Request = {
        method: method.toUpperCase(),
        path,
        params,
        query,
        body,
        headers: normalizedHeaders,
        ip: '127.0.0.1',
        secure: false,
      };

      const res: Response = {
        status(code: number) {
          statusCode = code;
          return res;
        },
        setHeader(name: string, value: string | string[]) {
          responseHeaders[name.toLowerCase()] = Array.isArray(value) ? value.join('; ') : value;
        },
        json(payload: unknown) {
          responseSent = true;
          responseData = payload;
        },
      };

      let idx = 0;
      const runNext = async (): Promise<void> => {
        if (responseSent || idx >= route.handlers.length) return;
        const handler = route.handlers[idx++];
        let nextCalled = false;
        const next: NextFunction = () => {
          nextCalled = true;
        };
        const maybePromise = handler(req, res, next);
        if (maybePromise && typeof (maybePromise as Promise<unknown>).then === 'function') {
          await maybePromise;
        }
        if (nextCalled && !responseSent) {
          await runNext();
        }
      };

      try {
        await runNext();
      } catch (err) {
        return {
          status: 500,
          data: { error: err instanceof Error ? err.message : 'Internal browser SQLite error' },
          headers: responseHeaders,
        };
      }

      return { status: statusCode, data: responseData, headers: responseHeaders };
    }
  }

  return { status: 404, data: { error: `API endpoint not found: ${method} ${path}` }, headers: {} };
}

export default { Router };
