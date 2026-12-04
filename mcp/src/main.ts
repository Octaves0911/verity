#!/usr/bin/env node
/**
 * Verity MCP server over stdio.
 *
 *   verity-mcp [--root <folder>] [--repo <folder>]
 *
 * --root  Files may only be imported from and exported to this folder (default: current folder).
 * --repo  Where the repository is kept (default: <root>/.verity).
 */
import { resolve } from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer } from './server';

function option(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const root = resolve(option('root') ?? process.cwd());
const repoDir = resolve(option('repo') ?? resolve(root, '.verity'));

const server = createServer({ root, repoDir });
await server.connect(new StdioServerTransport());
// stdout carries the protocol; say hello on stderr only.
console.error(`Verity MCP server ready. Files: ${root}. Repository: ${repoDir}`);
