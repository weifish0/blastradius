/** Minimal Atlassian Document Format helpers (Jira descriptions/comments, Confluence pages). */

export interface AdfNode {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  content?: AdfNode[];
}

export interface AdfDoc {
  type: 'doc';
  version: 1;
  content: AdfNode[];
}

const BLOCKS = new Set(['paragraph', 'heading', 'listItem', 'blockquote', 'codeBlock', 'panel', 'tableRow', 'rule', 'mediaSingle', 'expand']);

/** Flatten ADF to plain text (block boundaries become newlines). Accepts strings for legacy descriptions. */
export function adfToText(node: unknown): string {
  if (node === null || node === undefined) return '';
  if (typeof node === 'string') return node;
  const n = node as AdfNode;
  if (n.type === 'text') return n.text ?? '';
  if (n.type === 'hardBreak') return '\n';
  if (n.type === 'mention') return String((n.attrs?.text as string | undefined) ?? '');
  if (n.type === 'inlineCard' || n.type === 'blockCard') return String(n.attrs?.url ?? '');
  if (n.type === 'status') return String(n.attrs?.text ?? '');
  const inner = (n.content ?? []).map(adfToText).join('');
  return BLOCKS.has(n.type) ? `${inner}\n` : inner;
}

export const text = (value: string, marks?: AdfNode['marks']): AdfNode => (marks ? { type: 'text', text: value, marks } : { type: 'text', text: value });
export const strong = (value: string): AdfNode => text(value, [{ type: 'strong' }]);
export const code = (value: string): AdfNode => text(value, [{ type: 'code' }]);
export const link = (value: string, href: string): AdfNode => text(value, [{ type: 'link', attrs: { href } }]);
export const paragraph = (...content: AdfNode[]): AdfNode => ({ type: 'paragraph', content });
export const heading = (level: 1 | 2 | 3 | 4, value: string): AdfNode => ({ type: 'heading', attrs: { level }, content: [text(value)] });
export const bulletList = (items: AdfNode[][]): AdfNode => ({ type: 'bulletList', content: items.map((c) => ({ type: 'listItem', content: [paragraph(...c)] })) });
export const panel = (panelType: 'info' | 'note' | 'success' | 'warning' | 'error', ...content: AdfNode[]): AdfNode => ({ type: 'panel', attrs: { panelType }, content });
export const status = (value: string, color: 'neutral' | 'purple' | 'blue' | 'red' | 'yellow' | 'green'): AdfNode => ({ type: 'status', attrs: { text: value, color, localId: `st-${value.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${color}` } });
export const rule = (): AdfNode => ({ type: 'rule' });
export const expand = (title: string, ...content: AdfNode[]): AdfNode => ({ type: 'expand', attrs: { title }, content });

export function table(header: string[], rows: AdfNode[][][]): AdfNode {
  const cell = (type: 'tableHeader' | 'tableCell', content: AdfNode[]): AdfNode => ({ type, attrs: {}, content: [paragraph(...(content.length ? content : [text(' ')]))] });
  return {
    type: 'table',
    attrs: { isNumberColumnEnabled: false, layout: 'default' },
    content: [
      { type: 'tableRow', content: header.map((h) => cell('tableHeader', [strong(h)])) },
      ...rows.map((r) => ({ type: 'tableRow', content: r.map((c) => cell('tableCell', c)) })),
    ],
  };
}

export function doc(...content: AdfNode[]): AdfDoc {
  return { type: 'doc', version: 1, content };
}

/** Plain multi-line text to ADF paragraphs (used for seeded Jira descriptions). */
export function textToAdf(value: string): AdfDoc {
  const blocks = value.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  return doc(
    ...blocks.map((b) => {
      if (b.split('\n').every((l) => /^[-*] /.test(l))) return bulletList(b.split('\n').map((l) => [text(l.replace(/^[-*] /, ''))]));
      const h = b.match(/^(#{1,3}) (.+)$/);
      if (h) return heading(h[1]!.length as 1 | 2 | 3, h[2]!);
      return paragraph(...b.split('\n').flatMap((l, i) => (i ? [{ type: 'hardBreak' } as AdfNode, text(l)] : [text(l)])));
    }),
  );
}
