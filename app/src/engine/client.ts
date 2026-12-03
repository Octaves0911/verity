'use client';

import { ENGINE_METHODS, type AsyncEngine } from './api';
import { connect, type RpcPort } from './rpc';

let engine: AsyncEngine | null = null;

/**
 * The engine for this page, started on first use. There is one worker per tab.
 * Pending edits are saved when the tab is hidden or closed.
 */
export function getEngine(): AsyncEngine {
  if (engine) return engine;
  if (typeof window === 'undefined') throw new Error('The engine only runs in the browser');
  const worker = new Worker(new URL('./engine.worker.ts', import.meta.url), {
    type: 'module',
    name: 'verity-engine',
  });
  engine = connect<AsyncEngine>(worker as unknown as RpcPort, ENGINE_METHODS);
  const flush = () => void engine?.flush().catch(() => undefined);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });
  window.addEventListener('pagehide', flush);
  return engine;
}
