#!/usr/bin/env node
/**
 * Offline reproduction of the Node bundling step of `forge deploy`: the Forge CLI's own webpack config,
 * ts-loader and this repo's tsconfig.json. Then loads the bundle and checks that every function handler
 * referenced in manifest.yml is exported. Catches deploy-time failures without an Atlassian login.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const app = path.resolve(import.meta.dirname, '..');
const require = createRequire(path.join(app, 'package.json'));
const cliDir = path.dirname(require.resolve('@forge/cli/package.json'));
const bundlerDir = path.dirname(require.resolve('@forge/bundler/package.json', { paths: [cliDir] }));
const bundlerRequire = createRequire(path.join(bundlerDir, 'package.json'));
const { getCommonWebpackConfig } = await import(pathToFileURL(path.join(bundlerDir, 'out/config/common.js')).href);
const webpack = (await import(pathToFileURL(bundlerRequire.resolve('webpack')).href)).default;
const { parse } = require('yaml');

const out = mkdtempSync(path.join(tmpdir(), 'blastradius-bundle-'));
process.chdir(app);
const manifest = parse(readFileSync(path.join(app, 'manifest.yml'), 'utf8'));
const modulesNeeded = [...new Set(manifest.modules.function.map((f) => f.handler.split('.')[0]))];

// Same settings as @forge/bundler's NodeBundler.getConfigs().
const cfg = getCommonWebpackConfig({ entryPoints: modulesNeeded.map((m) => ({ name: m, path: path.join('src', m) })), appDirectory: app });
cfg.target = 'node18';
cfg.output.filename = '[name].cjs';
cfg.output.path = out;
cfg.module.rules.push({ test: /\.m?js$/, resolve: { fullySpecified: false } });

const stats = await new Promise((resolve, reject) => webpack(cfg).run((err, s) => (err ? reject(err) : resolve(s))));
const info = stats.toJson({ all: false, errors: true, warnings: true, assets: true });
for (const w of info.warnings) console.warn('warning:', String(w.message ?? w).split('\n')[0]);
let failed = info.errors.length > 0;
for (const e of info.errors) console.error('error:', String(e.message ?? e).slice(0, 800));

if (!failed) {
  for (const a of info.assets.filter((x) => x.name.endsWith('.cjs'))) console.log(`bundle ${a.name} ${(a.size / 1024).toFixed(0)} kB`);
  for (const mod of modulesNeeded) {
    const exported = require(path.join(out, `${mod}.cjs`));
    const handlers = manifest.modules.function.filter((f) => f.handler.startsWith(`${mod}.`));
    const missing = handlers.filter((f) => typeof exported[f.handler.split('.')[1]] !== 'function');
    if (missing.length) {
      failed = true;
      console.error(`missing handler exports in ${mod}: ${missing.map((f) => f.handler).join(', ')}`);
    } else console.log(`${mod}: all ${handlers.length} manifest handlers exported`);
  }
}
rmSync(out, { recursive: true, force: true });
console.log(failed ? 'Forge bundle check FAILED' : 'Forge bundle check passed');
process.exit(failed ? 1 : 0);
