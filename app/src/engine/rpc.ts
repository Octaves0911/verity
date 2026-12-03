/**
 * A small typed request/response protocol over postMessage, used between the page and the
 * engine worker. Works with Web Workers, MessagePorts (browser or Node) and `self` inside a worker.
 */

export interface RpcPort {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  removeEventListener?(type: 'message', listener: (event: { data: unknown }) => void): void;
  start?(): void;
}

interface Request {
  rpc: 'verity/1';
  id: number;
  method: string;
  args: unknown[];
}

interface SerializedError {
  name: string;
  message: string;
  code?: string;
}

type Response =
  | { rpc: 'verity/1'; id: number; ok: true; result: unknown }
  | { rpc: 'verity/1'; id: number; ok: false; error: SerializedError };

/** An error thrown inside the engine, recreated on the calling side. `code` is the engine's code. */
export class EngineError extends Error {
  constructor(
    message: string,
    public readonly code: string | undefined,
    public readonly kind: string,
  ) {
    super(message);
    this.name = 'EngineError';
  }
}

function serializeError(error: unknown): SerializedError {
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    return {
      name: error.name,
      message: error.message,
      ...(typeof code === 'string' ? { code } : {}),
    };
  }
  return { name: 'Error', message: String(error) };
}

const isRequest = (data: unknown): data is Request =>
  typeof data === 'object' &&
  data !== null &&
  (data as Request).rpc === 'verity/1' &&
  typeof (data as Request).id === 'number' &&
  typeof (data as Request).method === 'string' &&
  Array.isArray((data as Request).args);

const isResponse = (data: unknown): data is Response =>
  typeof data === 'object' &&
  data !== null &&
  (data as Response).rpc === 'verity/1' &&
  'ok' in data;

/**
 * Answers requests by calling methods on `target`. Only names in `allowed` are called, so a
 * message can never reach `constructor`, prototype methods or private helpers.
 */
export function serve<T extends object>(
  target: T,
  port: RpcPort,
  allowed: ReadonlyArray<keyof T & string>,
): () => void {
  const permitted = new Set<string>(allowed);
  const listener = async (event: { data: unknown }) => {
    const data = event.data;
    if (!isRequest(data)) return;
    let response: Response;
    try {
      if (!permitted.has(data.method)) throw new Error(`Unknown engine method: ${data.method}`);
      const method = (target as Record<string, unknown>)[data.method];
      if (typeof method !== 'function') throw new Error(`Unknown engine method: ${data.method}`);
      const result = await (method as (...args: unknown[]) => unknown).apply(target, data.args);
      response = { rpc: 'verity/1', id: data.id, ok: true, result };
    } catch (error) {
      response = { rpc: 'verity/1', id: data.id, ok: false, error: serializeError(error) };
    }
    port.postMessage(response);
  };
  port.addEventListener('message', listener);
  port.start?.();
  return () => port.removeEventListener?.('message', listener);
}

/** A proxy whose methods send requests over `port` and resolve with the replies. */
export function connect<T extends object>(port: RpcPort, methods: ReadonlyArray<string>): T {
  let nextId = 1;
  const pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: unknown) => void }
  >();
  port.addEventListener('message', (event) => {
    const data = event.data;
    if (!isResponse(data)) return;
    const call = pending.get(data.id);
    if (!call) return;
    pending.delete(data.id);
    if (data.ok) call.resolve(data.result);
    else call.reject(new EngineError(data.error.message, data.error.code, data.error.name));
  });
  port.start?.();

  const client: Record<string, (...args: unknown[]) => Promise<unknown>> = {};
  for (const method of methods) {
    client[method] = (...args: unknown[]) =>
      new Promise((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject });
        const request: Request = { rpc: 'verity/1', id, method, args };
        try {
          port.postMessage(request);
        } catch (error) {
          pending.delete(id);
          reject(error);
        }
      });
  }
  return client as unknown as T;
}
