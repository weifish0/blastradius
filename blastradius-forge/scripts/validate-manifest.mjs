#!/usr/bin/env node
/**
 * Offline manifest validation using the exact validator bundled with @forge/cli (no Atlassian login needed).
 * `forge lint` requires authentication; this runs the same @forge/manifest full-validation pipeline locally
 * (JSON schema + module, scope, Rovo skill/MCP/action and resource validators).
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import fs from 'node:fs';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const cliManifest = path.join(root, 'node_modules/@forge/cli/node_modules/@forge/manifest');
const manifestPkg = fs.existsSync(cliManifest) ? cliManifest : '@forge/manifest';
const { validate } = require(manifestPkg);
const version = require(path.join(fs.existsSync(cliManifest) ? cliManifest : path.join(root, 'node_modules/@forge/manifest'), 'package.json')).version;

process.chdir(root);
const result = await validate(false, path.join(root, 'manifest.yml'));
const issues = result.errors ?? [];
const errors = issues.filter((e) => e.level !== 'warning');
const warnings = issues.filter((e) => e.level === 'warning');
for (const e of issues) console.log(`${e.level.toUpperCase().padEnd(7)} line ${e.line ?? '?'}: ${e.message}`);
const m = result.manifestObject?.yamlContent?.modules ?? {};
const counts = Object.entries(m).map(([k, v]) => `${k}×${Array.isArray(v) ? v.length : 1}`).join(', ');
console.log(`\n@forge/manifest ${version} — ${result.success && errors.length === 0 ? 'VALID' : 'INVALID'} (${errors.length} errors, ${warnings.length} warnings)`);
if (counts) console.log(`modules: ${counts}`);
process.exit(result.success && errors.length === 0 ? 0 : 1);
