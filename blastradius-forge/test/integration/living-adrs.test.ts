/** Living ADRs: editing a decision in Confluence changes the verdict of every issue that cites it. */
import { describe, expect, it } from 'vitest';
import { createHarness, seedDemo } from '../../dev/harness';
import { handleConfluencePageChange } from '../../src/services/livingAdrs';

async function setup() {
  const h = createHarness();
  const s = await seedDemo(h);
  return { h, target: s.issues.target!.key, adr014: s.pages.adr014!.id };
}

describe('Living ADRs (Confluence page events)', () => {
  it('superseding ADR-014 in Confluence removes its blocker from the citing issue automatically', async () => {
    const { h, target, adr014 } = await setup();
    const before = (await h.store.latestAssessment(target))!;
    expect(before.blockers.some((b) => b.id.startsWith('adr:') && b.id.includes('eventual-consistency'))).toBe(true);

    const page = h.site.pages.get(adr014)!;
    page.storage = page.storage.replace('<strong>Status:</strong> Accepted', '<strong>Status:</strong> Superseded by ADR-021');
    page.version += 1;

    const r = await handleConfluencePageChange(h.deps, { id: adr014, title: page.title });
    expect(r.kind).toBe('adr');
    expect(r.affected).toContain(target);
    expect(r.reassessed.map((x) => x.issueKey)).toContain(target);

    const after = (await h.store.latestAssessment(target))!;
    expect(after.trigger).toBe('confluence-event');
    expect(after.blockers.some((b) => b.id.startsWith('adr:'))).toBe(false);
    expect(after.score).toBeGreaterThan(before.score);
    expect((await h.store.listRegistry()).find((e) => e.pageId === adr014)?.status).toMatch(/superseded/i);
  });

  it('ignores the Go/No-Go briefs BlastRadius writes itself (no trigger loop)', async () => {
    const { h } = await setup();
    const r = await handleConfluencePageChange(h.deps, { id: '999999', title: 'Go/No-Go Brief · PAY-2' });
    expect(r.skipped).toBe('self-authored');
  });

  it('ignores ordinary pages nobody cites', async () => {
    const { h } = await setup();
    const p = h.site.addPage({ title: 'Team offsite notes', labels: [], storage: '<p>Lunch at noon.</p>' });
    const r = await handleConfluencePageChange(h.deps, { id: p.id, title: p.title });
    expect(r.skipped).toBe('not-relevant');
  });
});
