/**
 * Regenerates the `action:` block of manifest.yml from TOOL_SPECS (src/services/mcpTools.ts), so the
 * Rovo / MCP tool contract has exactly one source of truth. Run: npm run sync:actions
 * The rest of manifest.yml (comments, ordering) is left untouched.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TOOL_SPECS } from '../src/services/mcpTools';

const FUNCTION_KEYS: Record<string, string> = {
  check_ship_confidence: 'act-check-confidence',
  get_active_adrs_for_scope: 'act-active-adrs',
  get_blast_radius_graph: 'act-blast-graph',
  request_risk_waiver: 'act-request-waiver',
  generate_release_brief: 'act-release-brief',
  get_release_readiness: 'act-release-readiness',
};

const q = (s: string) => (/^[\w .,()/'-]+$/.test(s) && !/^(true|false|yes|no|null)$/i.test(s) && !s.includes(': ') ? s : JSON.stringify(s));

const lines = ['  action:'];
for (const t of TOOL_SPECS) {
  lines.push(`    - key: ${t.name}`, `      name: ${q(t.title)}`, `      function: ${FUNCTION_KEYS[t.name]}`, `      actionVerb: ${t.actionVerb}`, `      description: ${q(t.description)}`, '      inputs:');
  for (const [k, v] of Object.entries(t.inputs)) {
    lines.push(`        ${k}:`, `          title: ${q(v.title)}`, `          type: ${v.type}`, `          required: ${v.required}`, `          description: ${q(v.description)}`);
  }
}

const path = resolve(__dirname, '../manifest.yml');
const src = readFileSync(path, 'utf8');
const start = src.indexOf('\n  action:\n');
const end = src.indexOf('\n  rovo:mcp:', start);
if (start < 0 || end < 0) throw new Error('Could not locate the action block in manifest.yml');
const next = `${src.slice(0, start + 1)}${lines.join('\n')}\n\n${src.slice(end + 1)}`;
if (process.argv.includes('--check')) {
  if (next !== src) {
    console.error('manifest.yml action block is out of sync with TOOL_SPECS. Run: npm run sync:actions');
    process.exit(1);
  }
  console.log('manifest.yml actions are in sync with TOOL_SPECS.');
} else {
  writeFileSync(path, next);
  console.log(`Synced ${TOOL_SPECS.length} actions into manifest.yml`);
}
