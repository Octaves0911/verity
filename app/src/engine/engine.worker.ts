/// <reference lib="webworker" />
/**
 * The engine's Web Worker. Recalculation, diff, merge and storage all run here, so the page never
 * blocks while they work.
 */
import { ENGINE_METHODS } from './api';
import { VerityDatabase } from './persist';
import { serve, type RpcPort } from './rpc';
import { EngineService } from './service';

const service = new EngineService(new VerityDatabase());
serve(service, self as unknown as RpcPort, ENGINE_METHODS);
