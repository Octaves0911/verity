'use client';

import { ENGINE_METHODS, type AsyncEngine } from './api';
import { connect, type RpcPort } from './rpc';

let started: AsyncEngine | null = null;

/**
 * The engine for this page, started on first use. There is one worker per tab.
 * Every change is saved before the engine answers; flushing on hide is a safety net.
 */
export function getEngine(): AsyncEngine {
  if (started) return started;
  if (typeof window === 'undefined') throw new Error('The engine only runs in the browser');
  const worker = new Worker(new URL('./engine.worker.ts', import.meta.url), {
    type: 'module',
    name: 'verity-engine',
  });
  started = connect<AsyncEngine>(worker as unknown as RpcPort, ENGINE_METHODS);
  const flush = () => void started?.flush().catch(() => undefined);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });
  window.addEventListener('pagehide', flush);
  return started;
}

/**
 * The engine, safe to import anywhere: each call starts the worker on first use. Rendering on
 * the server never touches it, because calls only happen in effects and event handlers.
 */
export const engine: AsyncEngine = Object.fromEntries(
  ENGINE_METHODS.map((method) => [
    method,
    (...args: unknown[]) => (getEngine()[method] as (...a: unknown[]) => Promise<unknown>)(...args),
  ]),
) as AsyncEngine;
