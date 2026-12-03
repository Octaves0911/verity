import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import { ENGINE_METHODS, type AsyncEngine } from '../src/engine/api';
import { VerityDatabase } from '../src/engine/persist';
import { connect, serve, type RpcPort } from '../src/engine/rpc';
import { EngineService, type EngineServiceOptions } from '../src/engine/service';

let counter = 0;

/** A fresh, isolated database (in memory, through fake-indexeddb). */
export function freshDatabaseName(): string {
  counter++;
  return `verity-test-${process.pid}-${counter}`;
}

export function openDatabase(name: string): VerityDatabase {
  return new VerityDatabase(name, { indexedDB, IDBKeyRange });
}

export interface Tab {
  engine: AsyncEngine;
  service: EngineService;
  db: VerityDatabase;
  close(): void;
}

/**
 * Something like a browser tab: an engine service behind the real RPC layer, connected through a
 * MessageChannel so every call crosses a structured-clone boundary, as it does with a Worker.
 */
export function openTab(dbName: string, options: EngineServiceOptions = {}): Tab {
  const db = openDatabase(dbName);
  const service = new EngineService(db, { autosaveDelayMs: 20, ...options });
  const channel = new MessageChannel();
  serve(service, channel.port1 as unknown as RpcPort, ENGINE_METHODS);
  const engine = connect<AsyncEngine>(channel.port2 as unknown as RpcPort, ENGINE_METHODS);
  return {
    engine,
    service,
    db,
    close() {
      channel.port1.close();
      channel.port2.close();
      db.close();
    },
  };
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
