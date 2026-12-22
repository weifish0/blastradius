/** Small ADS-styled primitives (Button, Lozenge, SectionMessage, Tabs, Modal, Toggle, Spinner, CodeBlock). */
import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Copy, Check, Info, Sparkles, X, XCircle } from 'lucide-react';

type Appearance = 'default' | 'primary' | 'subtle' | 'danger' | 'discovery';

export function Button({ appearance = 'default', compact, iconOnly, loading, children, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { appearance?: Appearance; compact?: boolean; iconOnly?: boolean; loading?: boolean }) {
  const cls = ['btn', appearance !== 'default' && appearance, compact && 'compact', iconOnly && 'icon', className].filter(Boolean).join(' ');
  return (
    <button type="button" className={cls} disabled={rest.disabled || loading} aria-busy={loading || undefined} {...rest}>
      {loading ? <span className="spinner" aria-hidden /> : null}
      {children}
    </button>
  );
}

export function Lozenge({ tone = 'neutral', bold, children, title }: { tone?: 'neutral' | 'danger' | 'warning' | 'success' | 'info' | 'discovery'; bold?: boolean; children: ReactNode; title?: string }) {
  return (
    <span className={['lozenge', tone !== 'neutral' && tone, bold && 'bold'].filter(Boolean).join(' ')} title={title}>
      {children}
    </span>
  );
}

const MSG_ICON = { info: Info, warning: AlertTriangle, error: XCircle, success: CheckCircle2, discovery: Sparkles } as const;

export function SectionMessage({ appearance = 'info', title, children, actions }: { appearance?: keyof typeof MSG_ICON; title?: ReactNode; children?: ReactNode; actions?: ReactNode }) {
  const Icon = MSG_ICON[appearance];
  return (
    <div className={`msg ${appearance}`} role={appearance === 'error' ? 'alert' : 'status'}>
      <Icon className="msg-icon" size={20} aria-hidden />
      <div className="stack g4 grow">
        {title ? <h4>{title}</h4> : null}
        {children ? <div className="subtle">{children}</div> : null}
        {actions ? <div className="row wrap">{actions}</div> : null}
      </div>
    </div>
  );
}

export function Spinner({ large, label = 'Loading' }: { large?: boolean; label?: string }) {
  return <span className={`spinner${large ? ' lg' : ''}`} role="status" aria-label={label} />;
}

export function Tabs<T extends string>({ tabs, value, onChange, label }: { tabs: { id: T; label: ReactNode; icon?: ReactNode; badge?: ReactNode }[]; value: T; onChange: (id: T) => void; label: string }) {
  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          id={`tab-${t.id}`}
          aria-selected={t.id === value}
          aria-controls={`panel-${t.id}`}
          tabIndex={t.id === value ? 0 : -1}
          className="tab"
          onClick={() => onChange(t.id)}
          onKeyDown={(e) => {
            const i = tabs.findIndex((x) => x.id === value);
            if (e.key === 'ArrowRight') onChange(tabs[(i + 1) % tabs.length]!.id);
            if (e.key === 'ArrowLeft') onChange(tabs[(i - 1 + tabs.length) % tabs.length]!.id);
          }}
        >
          {t.icon}
          {t.label}
          {t.badge}
        </button>
      ))}
    </div>
  );
}

export function Modal({ title, icon, onClose, children, footer, width }: { title: ReactNode; icon?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; width?: number }) {
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('input, textarea, select, button')?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      prev?.focus?.();
    };
  }, [onClose]);
  return (
    <div className="blanket" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={ref} style={width ? { width: `min(${width}px, 100%)` } : undefined}>
        <header>
          {icon}
          <h3 id={titleId} className="grow">
            {title}
          </h3>
          <Button appearance="subtle" iconOnly aria-label="Close" onClick={onClose}>
            <X size={16} />
          </Button>
        </header>
        <div className="modal-body">{children}</div>
        {footer ? <footer>{footer}</footer> : null}
      </div>
    </div>
  );
}

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return <button type="button" role="switch" className="toggle" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)} />;
}

export function CodeBlock({ code, label }: { code: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <pre className="codeblock" aria-label={label}>
      {code}
      <Button
        appearance="subtle"
        compact
        iconOnly
        aria-label={`Copy ${label}`}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(code);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          } catch {
            /* clipboard blocked in some iframes — text stays selectable */
          }
        }}
      >
        {copied ? <Check size={14} /> : <Copy size={14} />}
      </Button>
    </pre>
  );
}

export function Empty({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      {icon}
      <h4>{title}</h4>
      {children ? <div className="subtle">{children}</div> : null}
    </div>
  );
}

export function Skeleton({ height = 16, width = '100%' }: { height?: number; width?: number | string }) {
  return <div className="skeleton" style={{ height, width }} aria-hidden />;
}
