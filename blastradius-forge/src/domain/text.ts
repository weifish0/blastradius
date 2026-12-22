/**
 * Small, dependency-free text toolkit used by the ADR conflict detector and the
 * postmortem matcher. Deterministic by construction (no randomness, stable ordering).
 */

const STOPWORDS = new Set(
  (
    'a an and are as at be been being but by can could did do does doing for from had has have having he her ' +
    'here hers him his how i if in into is it its itself just me more most my no nor not of off on once only or ' +
    'other our ours out over own same she should so some such than that the their theirs them then there these ' +
    'they this those through to too under until up very was we were what when where which while who whom why ' +
    'will with you your yours also via per across within without we\'ll it\'s let lets use using used make made ' +
    'new need needs want wants get got able etc e.g i.e please team teams'
  ).split(/\s+/),
);

/** Light-weight suffix stemmer (Porter-inspired, intentionally conservative). */
export function stem(word: string): string {
  let w = word;
  if (w.length <= 3) return w;
  const rules: [RegExp, string][] = [
    [/ies$/, 'y'],
    [/sses$/, 'ss'],
    [/([^s])s$/, '$1'],
    [/eed$/, 'ee'],
    [/(ing|ed)$/, ''],
    [/ational$/, 'ate'],
    [/tional$/, 'tion'],
    [/ization$/, 'ize'],
    [/(iveness|fulness|ousness)$/, ''],
    [/ments?$/, ''],
    [/ly$/, ''],
  ];
  for (const [re, rep] of rules) {
    if (re.test(w)) {
      const next = w.replace(re, rep);
      if (next.length >= 3) {
        w = next;
        break;
      }
    }
  }
  return w;
}

export function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[`"“”‘’]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/** Tokenize into stemmed, stopword-free terms. */
export function tokenize(text: string): string[] {
  const norm = normalize(text);
  const raw = norm.split(/[^a-z0-9-]+/).filter(Boolean);
  const out: string[] = [];
  for (const token of raw) {
    const t = token.replace(/^-+|-+$/g, '');
    if (t.length < 2 || STOPWORDS.has(t) || /^\d+$/.test(t)) continue;
    out.push(stem(t));
  }
  return out;
}

export function termSet(text: string): Set<string> {
  return new Set(tokenize(text));
}

export function termFrequencies(text: string): Map<string, number> {
  const tf = new Map<string, number>();
  for (const t of tokenize(text)) tf.set(t, (tf.get(t) ?? 0) + 1);
  return tf;
}

/**
 * TF-IDF cosine similarity between a query document and a set of candidate documents.
 * IDF is computed over the candidates plus the query so scores are comparable within a run.
 */
export function tfidfSimilarities(query: string, docs: string[]): number[] {
  const all = [query, ...docs].map(termFrequencies);
  const df = new Map<string, number>();
  for (const tf of all) for (const term of tf.keys()) df.set(term, (df.get(term) ?? 0) + 1);
  const n = all.length;
  const vec = (tf: Map<string, number>): Map<string, number> => {
    const v = new Map<string, number>();
    for (const [term, f] of tf) {
      const idf = Math.log((n + 1) / ((df.get(term) ?? 0) + 1)) + 1;
      v.set(term, (1 + Math.log(f)) * idf);
    }
    return v;
  };
  const vectors = all.map(vec);
  const q = vectors[0]!;
  const qNorm = Math.sqrt([...q.values()].reduce((s, x) => s + x * x, 0));
  return vectors.slice(1).map((d) => {
    const dNorm = Math.sqrt([...d.values()].reduce((s, x) => s + x * x, 0));
    if (qNorm === 0 || dNorm === 0) return 0;
    let dot = 0;
    for (const [term, w] of q) dot += w * (d.get(term) ?? 0);
    return round(dot / (qNorm * dNorm), 4);
  });
}

export function jaccard(a: Iterable<string>, b: Iterable<string>): number {
  const A = new Set(a);
  const B = new Set(b);
  if (A.size === 0 && B.size === 0) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return round(inter / (A.size + B.size - inter), 4);
}

/** Split text into sentences while keeping list items as separate sentences. */
export function sentences(text: string): string[] {
  return text
    .replace(/\r/g, '')
    .split(/\n+|(?<=[.!?])\s+(?=[A-Z0-9"'(])/)
    .map((s) => s.replace(/^[\s\-*•\d.)]+/, '').trim())
    .filter((s) => s.length > 3);
}

export type NormativeForce = 'MUST' | 'MUST_NOT' | 'SHOULD' | 'SHOULD_NOT';

const NORMATIVE_PATTERNS: [RegExp, NormativeForce][] = [
  // Negation must attach to the modal itself ("MUST NOT", "shall never", "is forbidden") or open the sentence
  // ("Never …", "Do not …"). A negative in a purpose clause ("… so a retried request can never post twice")
  // does not turn a mandate into a prohibition.
  [/\b(must not|mustn't|shall not|may not|must never|shall never|is forbidden|are forbidden|is prohibited|are prohibited|is not allowed|are not allowed|not permitted)\b/i, 'MUST_NOT'],
  [/^(never|do not|don't)\b/i, 'MUST_NOT'],
  [/\b(should not|shouldn't|should never|is discouraged|are discouraged)\b|^avoid\b/i, 'SHOULD_NOT'],
  [/\b(must|shall|is required|are required|required to|always|mandatory|only)\b/i, 'MUST'],
  [/\b(should|recommended|prefer)\b/i, 'SHOULD'],
];

/** Detect RFC-2119 style normative force in a sentence (negatives win over positives). */
export function normativeForce(sentence: string): NormativeForce | undefined {
  const s = sentence.trim();
  for (const [re, force] of NORMATIVE_PATTERNS) if (re.test(s)) return force;
  return undefined;
}

export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

export function round(n: number, digits = 2): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

export function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

/** Strip Confluence storage-format / HTML into plain text with headings preserved as lines. */
export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<ac:structured-macro[\s\S]*?<\/ac:structured-macro>/gi, (m) => m.replace(/<ac:parameter[\s\S]*?<\/ac:parameter>/gi, ' '))
      .replace(/<(br|\/p|\/h[1-6]|\/li|\/tr|\/div|\/blockquote)\s*\/?>/gi, '\n')
      .replace(/<h([1-6])[^>]*>/gi, '\n')
      .replace(/<li[^>]*>/gi, '\n- ')
      .replace(/<\/t[dh]>/gi, ' | ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Extract heading-delimited sections from Confluence storage format for precise citations. */
export function htmlSections(html: string): { heading: string; text: string }[] {
  const parts = html.split(/(<h[1-6][^>]*>[\s\S]*?<\/h[1-6]>)/i);
  const sections: { heading: string; text: string }[] = [];
  let current = { heading: 'Overview', text: '' };
  for (const part of parts) {
    const m = part.match(/^<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>$/i);
    if (m) {
      if (current.text.trim()) sections.push({ heading: current.heading, text: current.text.trim() });
      current = { heading: htmlToText(m[1] ?? '').trim() || 'Section', text: '' };
    } else {
      current.text += `\n${htmlToText(part)}`;
    }
  }
  if (current.text.trim()) sections.push({ heading: current.heading, text: current.text.trim() });
  return sections;
}

export function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&mdash;/g, '—')
    .replace(/&ndash;/g, '–')
    .replace(/&rarr;/g, '→')
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCharCode(Number(d)));
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Labels that describe process/state rather than a service or domain. */
const NON_SERVICE_LABELS = new Set([
  'blastradius-demo', 'blastradius-brief', 'incident', 'outage', 'sev1', 'sev2', 'sev3', 'sev4', 'p1', 'p2', 'p3', 'p1-incident', 'hotfix',
  'ai-assisted', 'ai-generated', 'ai-authored', 'agent', 'cursor', 'claude', 'copilot', 'adr', 'postmortem', 'post-mortem', 'runbook',
  'superseded', 'deprecated', 'architecture-decision', 'incident-review', 'tech-debt', 'bug', 'needs-review', 'go-no-go',
]);

/** Extract service tags from labels/components, e.g. "service:payments-ledger" or "payments-ledger". */
export function serviceTags(labels: string[], components: string[]): string[] {
  const tags = new Set<string>();
  for (const raw of [...labels, ...components]) {
    const v = normalize(raw)
      .replace(/^(service|svc|component|domain)[:_-]/, '')
      .replace(/\s+/g, '-');
    if (!v || NON_SERVICE_LABELS.has(v) || v.startsWith('br-')) continue;
    tags.add(v);
  }
  return [...tags].sort();
}
