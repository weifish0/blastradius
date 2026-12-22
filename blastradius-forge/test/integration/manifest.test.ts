/** manifest.yml ↔ code consistency (the MCP tool contract has one source of truth: TOOL_SPECS). */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import * as index from '../../src/index';
import { TOOL_SPECS } from '../../src/services/mcpTools';
import { uiHandlers } from '../../src/services/uiApi';

const root = resolve(__dirname, '../..');
/* eslint-disable @typescript-eslint/no-explicit-any */
const manifest = parse(readFileSync(resolve(root, 'manifest.yml'), 'utf8')) as any;
const modules = manifest.modules;

describe('manifest.yml', () => {
  it('declares one action per MCP tool with identical inputs, verbs and descriptions', () => {
    const actions = new Map<string, any>(modules.action.map((a: any) => [a.key.replace(/-/g, '_'), a]));
    for (const spec of TOOL_SPECS) {
      const a = actions.get(spec.name);
      expect(a, spec.name).toBeDefined();
      expect(a.actionVerb).toBe(spec.actionVerb);
      expect(a.description.trim()).toBe(spec.description);
      expect(Object.keys(a.inputs ?? {}).sort()).toEqual(Object.keys(spec.inputs).sort());
      for (const [k, v] of Object.entries(spec.inputs)) expect({ ...a.inputs[k], description: a.inputs[k].description.trim() }).toEqual({ ...v });
    }
    expect(actions.size).toBe(TOOL_SPECS.length);
  });

  it('exposes every action through the single rovo:mcp module and the Rovo agent', () => {
    expect(modules['rovo:mcp']).toHaveLength(1);
    const mcp = modules['rovo:mcp'][0];
    expect(mcp.name.length).toBeLessThanOrEqual(30);
    expect([...mcp.tools].sort()).toEqual(modules.action.map((a: any) => a.key).sort());
    const agent = modules['rovo:agent'][0];
    expect([...agent.actions].sort()).toEqual(modules.action.map((a: any) => a.key).sort());
    expect(agent.name.length).toBeLessThanOrEqual(30);
    for (const s of agent.conversationStarters) expect(s.length).toBeLessThanOrEqual(85);
  });

  it('points every function at an exported handler', () => {
    for (const f of modules.function) {
      const [file, name] = String(f.handler).split('.');
      expect(file).toBe('index');
      expect(typeof (index as Record<string, unknown>)[name!], f.handler).toBe('function');
      expect(f.key.length).toBeLessThanOrEqual(23);
    }
  });

  it('ships a Rovo skill pack whose SKILL.md frontmatter matches the module', () => {
    for (const skill of modules['rovo:skill']) {
      const file = resolve(root, skill.source.dir, 'SKILL.md');
      expect(existsSync(file), file).toBe(true);
      const text = readFileSync(file, 'utf8');
      const fm = parse(text.split('---')[1]!) as any;
      expect(fm.name).toBe(skill.source.dir.split('/').pop());
      expect(fm.description.length).toBeGreaterThanOrEqual(50);
      const allowed = String(fm['allowed-tools']).split(/\s+/);
      for (const tool of skill.dependencies.tools) {
        expect(allowed).toContain(tool);
        expect(text).toContain(tool);
      }
    }
  });

  it('every resolver call made by the Custom UI has a backend handler', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const p = resolve(dir, entry.name);
        if (entry.isDirectory()) walk(p);
        else if (/\.(tsx?|jsx?)$/.test(entry.name)) files.push(p);
      }
    };
    walk(resolve(root, 'static/app/src'));
    const calls = new Set<string>();
    for (const f of files) for (const m of readFileSync(f, 'utf8').matchAll(/\bcall(?:<[^>]*>)?\(\s*'([a-z.]+)'/gi)) calls.add(m[1]!);
    expect(calls.size).toBeGreaterThan(10);
    for (const c of calls) expect(Object.keys(uiHandlers), c).toContain(c);
  });

  it('requests only scopes the code uses (spot checks) and keeps runtime current', () => {
    const scopes: string[] = manifest.permissions.scopes;
    for (const s of ['read:jira-work', 'write:jira-work', 'read:graph:issue:jira', 'write:object:jira']) expect(scopes).toContain(s);
    expect(new Set(scopes).size).toBe(scopes.length);
    expect(manifest.app.runtime.name).toMatch(/^nodejs(22|24)\.x$/);
  });
});
