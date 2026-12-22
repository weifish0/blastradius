import { BookOpen, ExternalLink, ShieldOff } from 'lucide-react';
import type { Evidence } from '../lib/types';
import { PRODUCT_META, SEVERITY_META } from '../lib/format';
import { openUrl } from '../lib/bridge';
import { Lozenge } from './ui';

export function EvidenceCard({ e, onFocusNode }: { e: Evidence; onFocusNode?: (nodeId: string) => void }) {
  const sev = SEVERITY_META[e.severity];
  return (
    <article className={`evidence sev-${e.severity}${e.waived ? ' waived' : ''}`} aria-label={`${sev.label}: ${e.title}`}>
      <div className="stack g4 grow">
        <div className="row wrap g4">
          <Lozenge tone={sev.tone === 'neutral' ? 'neutral' : sev.tone} bold={e.severity === 'critical'}>
            {sev.label}
          </Lozenge>
          {e.blocking ? <Lozenge tone="danger">Blocker</Lozenge> : null}
          {e.waived ? (
            <Lozenge tone="discovery" title={`Waiver ${e.waiverId ?? ''}`}>
              <ShieldOff size={10} aria-hidden /> Waived
            </Lozenge>
          ) : null}
          <span className="subtlest">{PRODUCT_META[e.source]?.label ?? e.source}</span>
          {e.deduction ? <span className="subtlest">· −{e.deduction}</span> : null}
        </div>
        <h4>{e.title}</h4>
        <p className="subtle">{e.detail}</p>
        {e.snippet ? <blockquote className="quote">“{e.snippet}”</blockquote> : null}
        <div className="row wrap between">
          {e.citation ? (
            <span className="citation">
              <BookOpen size={12} aria-hidden />
              {e.citation}
            </span>
          ) : (
            <span />
          )}
          <span className="row g4">
            {e.nodeId && onFocusNode ? (
              <button type="button" className="btn subtle compact" onClick={() => onFocusNode(e.nodeId!)}>
                Show in graph
              </button>
            ) : null}
            {e.url ? (
              <button type="button" className="btn subtle compact" onClick={() => void openUrl(e.url!)}>
                Open <ExternalLink size={12} aria-hidden />
              </button>
            ) : null}
          </span>
        </div>
        <span className="subtlest mono" title="Evidence id (referenced by waivers)">
          {e.id}
        </span>
      </div>
    </article>
  );
}
