/**
 * Living ADR registry: indexes Confluence ADRs/postmortems into Forge SQL (kept fresh by
 * avi:confluence:* triggers) and answers "which architectural constraints apply to this scope?".
 */
import { cqlString, getPage, searchPages } from '../adapters/confluence';
import { analyzeAdrs, parseAdr, scopeAdrs, RELEVANCE_THRESHOLD } from '../domain/adr';
import { conceptLabel } from '../domain/lexicon';
import { serviceTags } from '../domain/text';
import type { AdrRule, ConfluencePageRef } from '../domain/types';
import type { RegistryEntry } from '../persistence/store';
import { DEMO_LABEL } from './assessmentService';
import { resolveSiteUrl, SETTINGS, type Deps } from './deps';

export const BUILTIN_RULES: Omit<AdrRule, 'createdAt' | 'isDemo'>[] = [
  { id: 'builtin-no-plaintext-pii', name: 'No plaintext sensitive data', description: 'Card data and PII must stay encrypted or tokenized end-to-end.', protects: ['encryption-at-rest'], conflictsWith: ['plaintext-sensitive-data'], severity: 'critical', enabled: true, source: 'builtin' },
  { id: 'builtin-expand-contract', name: 'Expand/contract migrations only', description: 'Destructive schema changes need an expand/contract plan so old and new code can run side by side.', protects: ['expand-contract'], conflictsWith: ['destructive-migration'], severity: 'high', enabled: true, source: 'builtin' },
  { id: 'builtin-progressive-delivery', name: 'Progressive delivery', description: 'Risky changes should roll out behind a flag or canary, never as a big-bang cutover.', protects: ['progressive-delivery'], conflictsWith: ['big-bang-release'], severity: 'medium', enabled: true, source: 'builtin' },
  { id: 'builtin-vendor-review', name: 'Third-party vendor review', description: 'New external dependencies need a security and vendor review before production use.', protects: ['approved-vendors'], conflictsWith: ['new-third-party'], severity: 'low', enabled: true, source: 'builtin' },
];

export async function ensureBuiltinRules(deps: Deps): Promise<void> {
  if (await deps.store.getSetting<boolean>(SETTINGS.builtinRules)) return;
  const existing = new Set((await deps.store.listAdrRules()).map((r) => r.id));
  for (const r of BUILTIN_RULES) if (!existing.has(r.id)) await deps.store.saveAdrRule({ ...r, createdAt: deps.now(), isDemo: false });
  await deps.store.setSetting(SETTINGS.builtinRules, true);
}

export function registryEntryFor(page: ConfluencePageRef, now: number): RegistryEntry | undefined {
  if (page.kind !== 'adr' && page.kind !== 'postmortem') return undefined;
  const parsed = parseAdr(page);
  return {
    pageId: page.id,
    title: page.title,
    url: page.url,
    spaceKey: page.spaceKey,
    status: page.kind === 'adr' ? parsed.status : 'postmortem',
    kind: page.kind,
    constraintCount: page.kind === 'adr' ? parsed.constraints.length : 0,
    constraints: page.kind === 'adr' ? parsed.constraints.slice(0, 25).map((c) => ({ section: c.section, sentence: c.sentence, force: c.force, concepts: c.concepts })) : [],
    indexedAt: now,
    isDemo: page.labels.includes(DEMO_LABEL),
  };
}

export async function indexPage(deps: Deps, pageId: string): Promise<RegistryEntry | undefined> {
  const siteUrl = await resolveSiteUrl(deps);
  const page = await getPage(deps.confluence, pageId, siteUrl, 'registry');
  const entry = registryEntryFor(page, deps.now());
  if (entry) await deps.store.upsertRegistry(entry);
  else await deps.store.deleteRegistry(pageId); // page was re-labelled away from ADR/postmortem
  return entry;
}

export async function reindexAll(deps: Deps): Promise<{ indexed: number; adrs: number; postmortems: number }> {
  const siteUrl = await resolveSiteUrl(deps);
  const hits = await searchPages(
    deps.confluence,
    'type = page AND (label = "adr" OR label = "architecture-decision" OR title ~ "ADR" OR label = "postmortem" OR label = "post-mortem" OR title ~ "postmortem") ORDER BY lastmodified DESC',
    siteUrl,
    40,
  );
  let adrs = 0;
  let postmortems = 0;
  for (const chunk of chunks(hits, 6)) {
    const settled = await Promise.allSettled(chunk.map((h) => indexPage(deps, h.id)));
    for (const s of settled) {
      if (s.status !== 'fulfilled' || !s.value) continue;
      if (s.value.kind === 'adr') adrs++;
      else postmortems++;
    }
  }
  return { indexed: adrs + postmortems, adrs, postmortems };
}

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export interface ScopedAdr {
  pageId: string;
  title: string;
  url: string;
  status: string;
  relevance: number;
  reasons: string[];
  constraints: { section: string; sentence: string; force: string; concepts: string[] }[];
}

/** Answer get_active_adrs_for_scope: rank ADRs for a free-text scope (service/component/keywords). */
export async function activeAdrsForScope(deps: Deps, scope: string, extraServices: string[] = []): Promise<{ adrs: ScopedAdr[]; policyRules: AdrRule[]; conflicts: ReturnType<typeof analyzeAdrs>['evidence'] }> {
  const siteUrl = await resolveSiteUrl(deps);
  const terms = scope.split(/[,\s]+/).filter((t) => t.length > 2).slice(0, 5);
  const textClause = terms.length ? ` AND (${terms.map((t) => `text ~ ${cqlString(t)}`).join(' OR ')})` : '';
  const hits = await searchPages(deps.confluence, `type = page AND (label = "adr" OR label = "architecture-decision" OR title ~ "ADR")${textClause} ORDER BY lastmodified DESC`, siteUrl, 10);
  const registry = (await deps.store.listRegistry()).filter((r) => r.kind === 'adr').map((r) => r.pageId);
  const ids = [...new Set([...hits.map((h) => h.id), ...registry])].slice(0, 10);
  const pages = (await Promise.allSettled(ids.map((id) => getPage(deps.confluence, id, siteUrl, 'cql-search'))))
    .filter((s): s is PromiseFulfilledResult<ConfluencePageRef> => s.status === 'fulfilled')
    .map((s) => s.value)
    .filter((p) => p.kind === 'adr');
  const services = [...new Set([...serviceTags(terms, []), ...extraServices])];
  const parsed = pages.map(parseAdr).filter((p) => !['superseded', 'deprecated', 'rejected'].includes(p.status));
  const ranked = scopeAdrs({ text: scope, services, linkedPageIds: [] }, parsed).filter((m) => m.relevance >= RELEVANCE_THRESHOLD);
  const rules = (await deps.store.listAdrRules()).filter((r) => r.enabled);
  const conflicts = analyzeAdrs({ text: scope, services, linkedPageIds: [] }, pages, rules).evidence;
  return {
    adrs: ranked.slice(0, 6).map((m) => ({
      pageId: m.adr.page.id,
      title: m.adr.page.title,
      url: m.adr.page.url,
      status: m.adr.status,
      relevance: m.relevance,
      reasons: m.reasons,
      constraints: m.adr.constraints.slice(0, 8).map((c) => ({ section: c.section, sentence: c.sentence, force: c.force, concepts: c.concepts.map(conceptLabel) })),
    })),
    policyRules: rules,
    conflicts,
  };
}
