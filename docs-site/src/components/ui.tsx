import { useEffect, useState, type ReactNode } from 'react';

type Tone = 'tip' | 'info' | 'warn' | 'pro';
const TONE: Record<Tone, { icon: string; label: string }> = {
  tip: { icon: '💡', label: 'Tip' },
  info: { icon: 'ℹ️', label: 'Good to know' },
  warn: { icon: '⚠️', label: 'Careful' },
  pro: { icon: '👑', label: 'Pro' },
};

export function Callout({ tone = 'tip', title, children }: { tone?: Tone; title?: string; children: ReactNode }) {
  return (
    <aside className={`callout ${tone}`}>
      <span className="callout-icon" aria-hidden>{TONE[tone].icon}</span>
      <div>
        <b>{title ?? TONE[tone].label}</b>
        <div>{children}</div>
      </div>
    </aside>
  );
}

export function Steps({ children }: { children: ReactNode }) {
  return <ol className="steps">{children}</ol>;
}

export function Code({ children, lang = 'text' }: { children: string; lang?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="code">
      <div className="code-bar">
        <span>{lang}</span>
        <button onClick={() => navigator.clipboard.writeText(children.trim()).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}>
          {copied ? '✓ Copied' : 'Copy'}
        </button>
      </div>
      <pre><code>{children.trim()}</code></pre>
    </div>
  );
}

export function Tabs({ tabs }: { tabs: { label: string; body: ReactNode }[] }) {
  const [i, setI] = useState(0);
  return (
    <div className="tabs">
      <div className="tab-row" role="tablist">
        {tabs.map((t, k) => (
          <button key={t.label} role="tab" aria-selected={i === k} className={i === k ? 'on' : ''} onClick={() => setI(k)}>{t.label}</button>
        ))}
      </div>
      <div className="tab-body">{tabs[i].body}</div>
    </div>
  );
}

export function Faq({ items }: { items: { q: string; a: ReactNode }[] }) {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <div className="faq">
      {items.map((it, k) => (
        <div key={it.q} className={`faq-item ${open === k ? 'open' : ''}`}>
          <button onClick={() => setOpen(open === k ? null : k)} aria-expanded={open === k}>
            <span>{it.q}</span><span className="chev">＋</span>
          </button>
          {open === k && <div className="faq-a">{it.a}</div>}
        </div>
      ))}
    </div>
  );
}

/** A checklist that remembers what you ticked (in this browser). */
export function Checklist({ id, items }: { id: string; items: ReactNode[] }) {
  const key = 'jbdocs.check.' + id;
  const [done, setDone] = useState<boolean[]>(() => {
    try { return JSON.parse(localStorage.getItem(key) ?? '[]'); } catch { return []; }
  });
  useEffect(() => localStorage.setItem(key, JSON.stringify(done)), [key, done]);
  const count = items.filter((_, k) => done[k]).length;
  return (
    <div className="checklist">
      <div className="check-head">
        <span>{count === items.length ? '🎉 All done! Your board is live.' : `${count} of ${items.length} done`}</span>
        <div className="meter"><i style={{ width: `${(count / items.length) * 100}%` }} /></div>
      </div>
      {items.map((it, k) => (
        <label key={k} className={done[k] ? 'done' : ''}>
          <input type="checkbox" checked={!!done[k]} onChange={() => setDone((d) => { const n = [...d]; n[k] = !n[k]; return n; })} />
          <span className="box">{done[k] ? '✓' : k + 1}</span>
          <span>{it}</span>
        </label>
      ))}
    </div>
  );
}

export function Cards({ children }: { children: ReactNode }) {
  return <div className="cards">{children}</div>;
}
export function Card({ icon, title, children, href }: { icon: string; title: string; children: ReactNode; href?: string }) {
  const body = (
    <>
      <div className="card-icon">{icon}</div>
      <b>{title}</b>
      <p>{children}</p>
    </>
  );
  return href ? <a className="card" href={href}>{body}</a> : <div className="card">{body}</div>;
}

export const Kbd = ({ children }: { children: ReactNode }) => <kbd>{children}</kbd>;
export const Tag = ({ children, tone }: { children: ReactNode; tone?: 'pro' | 'free' | 'new' }) => <span className={`tag ${tone ?? ''}`}>{children}</span>;
