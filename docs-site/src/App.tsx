import { useEffect, useMemo, useState } from 'react';
import { guide } from './sections/guide';
import { dev } from './sections/dev';
import type { Section } from './sections/types';

const SECTIONS: Section[] = [...guide, ...dev];
const APP = 'https://jbards-iot.web.app';

export default function App() {
  const [q, setQ] = useState('');
  const [active, setActive] = useState(SECTIONS[0].id);
  const [progress, setProgress] = useState(0);
  const [menu, setMenu] = useState(false);
  const [light, setLight] = useState(() => localStorage.getItem('jbdocs.theme') === 'light');

  useEffect(() => {
    document.documentElement.dataset.theme = light ? 'light' : 'dark';
    localStorage.setItem('jbdocs.theme', light ? 'light' : 'dark');
  }, [light]);

  // Which section is on screen, and how far down the page we are.
  useEffect(() => {
    const onScroll = () => {
      const h = document.documentElement;
      setProgress(h.scrollTop / Math.max(1, h.scrollHeight - h.clientHeight));
      let cur = SECTIONS[0].id;
      for (const s of SECTIONS) {
        const el = document.getElementById(s.id);
        if (el && el.getBoundingClientRect().top < 140) cur = s.id;
      }
      setActive(cur);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // "/" focuses the search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '/' && document.activeElement?.tagName !== 'INPUT') { e.preventDefault(); document.getElementById('doc-search')?.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const groups = useMemo(() => {
    const t = q.trim().toLowerCase();
    const hit = (s: Section) => !t || `${s.title} ${s.keywords ?? ''} ${s.group}`.toLowerCase().includes(t);
    const out: Record<string, Section[]> = {};
    for (const s of SECTIONS.filter(hit)) (out[s.group] ??= []).push(s);
    return out;
  }, [q]);
  const idx = SECTIONS.findIndex((s) => s.id === active);

  return (
    <>
      <div className="progress" style={{ transform: `scaleX(${progress})` }} />
      <header className="top">
        <button className="burger" aria-label="Menu" onClick={() => setMenu(!menu)}>☰</button>
        <a href="#welcome" className="brand"><img src="./logo.svg" alt="" width={30} height={30} /><span><b>JBards</b> IoT <em>docs</em></span></a>
        <span className="grow" />
        <button className="ghost" onClick={() => setLight(!light)} aria-label="Switch theme">{light ? '🌙' : '☀️'}</button>
        <a className="btn" href={APP} target="_blank" rel="noreferrer">Open the app →</a>
      </header>

      <div className="layout">
        <nav className={`side ${menu ? 'open' : ''}`} onClick={(e) => (e.target as HTMLElement).tagName === 'A' && setMenu(false)}>
          <div className="search-wrap">
            <input id="doc-search" className="search" placeholder="Search docs…" value={q} onChange={(e) => setQ(e.target.value)} />
            <kbd>/</kbd>
          </div>
          {Object.entries(groups).map(([g, list]) => (
            <div key={g} className="nav-group">
              <div className="eyebrow">{g}</div>
              {list.map((s) => (
                <a key={s.id} href={`#${s.id}`} className={active === s.id ? 'on' : ''}><span>{s.icon}</span>{s.title.split(':')[0]}</a>
              ))}
            </div>
          ))}
          {!Object.keys(groups).length && <p className="muted">No matches for "{q}".</p>}
        </nav>

        <main>
          <section className="hero">
            <div className="eyebrow">Documentation · v1.6</div>
            <h1>Make things that <span className="grad">talk to your phone.</span></h1>
            <p>Everything you need to wire, program and control your devices with JBards IoT. No code required, but plenty for the curious.</p>
            <div className="hero-cta">
              <a className="btn" href="#quick-start">⚡ Quick start</a>
              <a className="btn ghost" href="#hardware">🔌 Explore hardware</a>
              <a className="btn ghost" href="#architecture">🏗️ For developers</a>
            </div>
            <div className="stats">
              <div><b>40</b><span>modules</span></div>
              <div><b>14</b><span>widgets</span></div>
              <div><b>8</b><span>board types</span></div>
              <div><b>0</b><span>lines of code needed</span></div>
            </div>
          </section>

          {SECTIONS.map((s) => (
            <section key={s.id} id={s.id} className="doc">
              <div className="eyebrow">{s.icon} {s.group}</div>
              <h2>{s.title}</h2>
              {s.lead && <p className="lead">{s.lead}</p>}
              {s.body}
            </section>
          ))}

          <nav className="pager">
            {idx > 0 && <a href={`#${SECTIONS[idx - 1].id}`}>← {SECTIONS[idx - 1].title.split(':')[0]}</a>}
            <span className="grow" />
            {idx < SECTIONS.length - 1 && <a href={`#${SECTIONS[idx + 1].id}`}>{SECTIONS[idx + 1].title.split(':')[0]} →</a>}
          </nav>
          <footer>Built with ⚡ by JBards IoT · <a href={APP} target="_blank" rel="noreferrer">jbards-iot.web.app</a></footer>
        </main>
      </div>
    </>
  );
}
