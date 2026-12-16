import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { AgentMessage, AgentPending } from '../../core/models';
import { AuthService } from '../../core/services/auth';
import { IotStore } from '../../core/services/iot-store';
import { Icon } from '../../shared/icon';
import { UsageBar } from '../../shared/usage-bar';

/** One thing shown in the chat: a bubble, or a row of tool steps. */
type Item =
  | { kind: 'user'; text: string }
  | { kind: 'ai'; html: string; error: boolean; usage?: { tokens: number; cost: number } }
  | { kind: 'steps'; steps: Step[] };
interface Step { name: string; label: string; state: 'ok' | 'fail' | 'wait' | 'run'; n?: number }

const EXAMPLES = [
  'What projects and devices do I have?',
  'Make a new ESP32 project: DHT22 on GPIO 4 showing temperature and humidity on a 16x2 I2C LCD, with gauges on the dashboard.',
  'Add an automation: when the temperature goes above 35 °C, send me a warning.',
  'Explain how my Smart Greenhouse project is wired.',
];

/** Friendly names for tool steps ("create_project" → "Created the project"). */
const STEP: Record<string, string> = {
  get_overview: 'Looked at your account', get_reference: 'Read the reference', list_projects: 'Listed projects', get_project: 'Read the project',
  create_project: 'Created the project', update_project: 'Changed the project', delete_project: 'Deleted the project',
  set_datastream: 'Set a datastream', delete_datastream: 'Removed a datastream', set_widget: 'Set a dashboard widget', delete_widget: 'Removed a widget',
  update_hardware: 'Changed the hardware setup', set_board_rule: 'Set a Logic rule', delete_board_rule: 'Removed a Logic rule',
  list_devices: 'Listed devices', get_device: 'Read the device', write_value: 'Sent a value to the board', get_history: 'Read history',
  create_device: 'Added a device', update_device: 'Changed the device', delete_device: 'Deleted the device',
  list_events: 'Read events', acknowledge_events: 'Marked alerts as seen',
  list_automations: 'Listed automations', save_automation: 'Saved an automation', delete_automation: 'Deleted an automation',
};
const stepLabel = (name: string) => STEP[name] ?? name.replaceAll('_', ' ');
/** "Set a datastream" × 4 → "Set 4 datastreams". */
const MANY: Record<string, (n: number) => string> = {
  set_datastream: (n) => `Set ${n} datastreams`, delete_datastream: (n) => `Removed ${n} datastreams`,
  set_widget: (n) => `Set ${n} dashboard widgets`, delete_widget: (n) => `Removed ${n} widgets`,
  set_board_rule: (n) => `Set ${n} Logic rules`, delete_board_rule: (n) => `Removed ${n} Logic rules`,
  create_device: (n) => `Added ${n} devices`, update_device: (n) => `Changed ${n} devices`, delete_device: (n) => `Deleted ${n} devices`,
  create_project: (n) => `Created ${n} projects`, write_value: (n) => `Sent ${n} values to boards`,
  save_automation: (n) => `Saved ${n} automations`, delete_automation: (n) => `Deleted ${n} automations`,
};
/** One chip per kind of finished step; reading steps (look, list, read) show once. */
function groupSteps(steps: Step[]): Step[] {
  const out: Step[] = [];
  for (const st of steps) {
    const same = st.state === 'ok' ? out.find((o) => o.state === 'ok' && o.name === st.name) : undefined;
    if (!same) { out.push({ ...st, n: 1 }); continue; }
    same.n = (same.n ?? 1) + 1;
    if (MANY[st.name]) same.label = MANY[st.name](same.n);
  }
  return out;
}
const PRESENT: Record<string, string> = {
  Looked: 'look', Read: 'read', Listed: 'list', Created: 'create', Changed: 'change', Deleted: 'delete', Set: 'set', Removed: 'remove',
  Sent: 'send', Added: 'add', Marked: 'mark', Saved: 'save',
};
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
/** "Deleted the device" → "delete the device" */
const presentLabel = (name: string) => { const [w, ...rest] = stepLabel(name).split(' '); return [PRESENT[w] ?? w.toLowerCase(), ...rest].join(' '); };

/** Markdown tables ("| a | b |" lines with a "|---|" line) → <table>. Input is already escaped. */
function tables(s: string): string {
  return s.replace(/(^\|.*\|[ \t]*\n\|[ :\-|]+\|[ \t]*\n(?:\|.*\|[ \t]*(?:\n|$))*)/gm, (block) => {
    const rows = block.trim().split('\n').map((r) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()));
    const [head, , ...body] = rows;
    return '<table><thead><tr>' + head.map((c) => `<th>${c}</th>`).join('') + '</tr></thead><tbody>'
      + body.map((r) => '<tr>' + r.map((c) => `<td>${c}</td>`).join('') + '</tr>').join('') + '</tbody></table>';
  });
}

/** Escapes, then tables, **bold**, `code` and line breaks. */
function format(text: string): string {
  const esc = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return tables(esc)
    .replace(/```[a-z]*\n?([\s\S]*?)```/g, (_m, c) => `<pre>${c}</pre>`)
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
    .replace(/^#{1,4} (.+)$/gm, '<b>$1</b>')
    .replace(/^[-*] /gm, '• ')
    .replace(/\n/g, '<br>')
    .replace(/(<\/?(?:table|thead|tbody|tr)>)<br>/g, '$1');
}

@Component({
  selector: 'jb-agent-chat',
  imports: [Icon, RouterLink, UsageBar, DatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page chat-page">
      <div class="page-header">
        <div><div class="eyebrow">Build</div><h1>AI agent</h1>
          <p>Say what you want to make or change. The agent builds projects, hardware setups, Logic rules, dashboards and automations for you.</p></div>
        @if (allowed()) {
          <div class="row">
            <label class="ro" title="The agent can look and explain, but not change anything"><input type="checkbox" [checked]="readOnly()" (change)="readOnly.set($any($event.target).checked)" /> Read only</label>
            <button class="btn sm" (click)="newChat()" [disabled]="busy() || !log().length"><jb-icon name="plus" [size]="14" /> New chat</button>
          </div>
        }
      </div>

      @let p = store.plan();
      @if (!p) {
        <div class="card hud"><p class="muted">Loading…</p></div>
      } @else if (!allowed()) {
        <div class="card hud locked stack">
          <h3><jb-icon name="sparkles" [size]="18" /> The AI agent is part of Pro</h3>
          <p class="muted">Tell it what you want, like <i>"make an ESP32 project with a DHT22 and an LCD"</i>, and it sets up the project, hardware, Logic and dashboard for you.
            Pro also gives unlimited datastreams, 1M messages a month and every module.</p>
          <p class="text-sm">{{ store.mode === 'demo' ? 'In demo mode you can switch to Pro in Settings → Plan & usage.' : 'To upgrade to Pro, contact the JBards IoT team.' }}</p>
          <a class="btn primary sm" routerLink="/settings" fragment="plan">See plans</a>
        </div>
      } @else {
        <div class="card hud usage">
          <jb-usage-bar label="AI today" [used]="p.aiTokens" [limit]="p.limits.aiTokens" unit="tokens" [note]="'resets ' + (p.aiResetsAt | date: 'shortTime') + (p.aiCost ? ' · ≈ $' + p.aiCost.toFixed(3) + ' today' : '')" />
        </div>

        <div class="card hud convo" #scroller>
          @for (it of items(); track $index) {
            @switch (it.kind) {
              @case ('user') { <div class="msg user">{{ it.text }}</div> }
              @case ('ai') {
                <div class="msg ai" [class.err]="it.error"><span class="who"><jb-icon [name]="it.error ? 'alert' : 'sparkles'" [size]="14" /></span><div [innerHTML]="it.html"></div></div>
                @if (it.usage) { <div class="cost mono">{{ (it.usage.tokens / 1000).toFixed(1) }}k tokens · ≈ \${{ it.usage.cost.toFixed(4) }}</div> }
              }
              @case ('steps') {
                <div class="steps">
                  @for (s of it.steps; track $index) {
                    <span class="step" [class]="s.state">@if (s.state === 'run') { <span class="spin"></span> } @else { <jb-icon [name]="s.state === 'ok' ? 'check' : s.state === 'fail' ? 'x' : 'clock'" [size]="12" /> } {{ s.label }}</span>
                  }
                </div>
              }
            }
          } @empty {
            <div class="empty">
              <jb-icon name="sparkles" [size]="28" />
              <p>What do you want to build?</p>
              <div class="examples">
                @for (e of examples; track e) { <button class="btn sm ghost ex" (click)="send(e)">{{ e }}</button> }
              </div>
            </div>
          }
          @if (pending(); as pd) {
            <div class="confirm">
              <div><b><jb-icon name="alert" [size]="15" /> The agent wants to: {{ pd.title }}</b>
                <pre class="mono">{{ args(pd) }}</pre>
                <span class="text-sm muted">This can't be undone.</span></div>
              <div class="row">
                <button class="btn danger sm" (click)="decide(true)" [disabled]="busy()">Yes, do it</button>
                <button class="btn sm" (click)="decide(false)" [disabled]="busy()">No</button>
              </div>
            </div>
          }
          @if (busy()) { <div class="msg ai thinking"><span class="who"><jb-icon name="sparkles" [size]="14" /></span><span class="dots"><i></i><i></i><i></i></span> {{ running() ? 'Working…' : 'Thinking…' }}</div> }
        </div>

        <form class="ask" (submit)="$event.preventDefault(); send(draft())">
          <textarea class="input" rows="2" [value]="draft()" (input)="draft.set($any($event.target).value)" (keydown)="onKey($event)"
            [placeholder]="pending() ? 'Answer the question above first' : readOnly() ? 'Ask about your projects and devices…' : 'Tell the agent what to build or change…'"
            [disabled]="busy() || !!pending()" aria-label="Message to the AI agent"></textarea>
          <button class="btn primary" [disabled]="busy() || !!pending() || !draft().trim()"><jb-icon name="play" [size]="14" /> Send</button>
        </form>
        <p class="hint text-sm muted">The agent can make mistakes: check what it changed. It asks before deleting anything.</p>
      }
    </div>`,
  styles: `
    .chat-page { max-width: 980px; display: flex; flex-direction: column; gap: var(--sp-3); }
    .page-header { margin-bottom: var(--sp-2); }
    .ro { display: flex; gap: 6px; align-items: center; font-size: 13px; color: var(--text-muted); cursor: pointer; }
    .locked h3 { display: flex; gap: 8px; align-items: center; margin: 0; }
    .locked p { margin: 0; }
    .locked .btn { align-self: flex-start; }
    .usage { padding: 12px 16px; }
    .convo { min-height: 320px; max-height: calc(100vh - 380px); overflow-y: auto; display: flex; flex-direction: column; gap: 10px; padding: 16px; }
    .msg { max-width: 85%; padding: 10px 14px; border-radius: var(--radius-lg); line-height: 1.5; font-size: 14px; overflow-wrap: anywhere; }
    .msg.user { align-self: flex-end; background: color-mix(in srgb, var(--c-primary) 18%, var(--surface)); border: 1px solid color-mix(in srgb, var(--c-primary) 35%, var(--border)); white-space: pre-wrap; }
    .msg.ai { align-self: flex-start; display: flex; gap: 10px; background: var(--surface); border: 1px solid var(--border); }
    .msg.ai.err { border-color: color-mix(in srgb, var(--c-danger) 50%, var(--border)); color: var(--c-danger); }
    .who { flex: none; color: var(--c-primary); margin-top: 2px; }
    .msg :is(pre) { background: var(--bg); border: 1px solid var(--border); border-radius: var(--radius-md); padding: 8px; overflow-x: auto; font-size: 12.5px; margin: 6px 0; }
    .msg :is(code) { font-family: var(--font-mono); font-size: 12.5px; background: var(--bg); padding: 1px 5px; border-radius: var(--radius-sm); }
    .cost { align-self: flex-start; font-size: 10.5px; color: var(--text-faint); margin: -6px 0 0 6px; }
    .steps { display: flex; flex-wrap: wrap; gap: 6px; align-self: flex-start; }
    .step { display: inline-flex; gap: 5px; align-items: center; font-size: 12px; padding: 3px 9px; border-radius: var(--radius-sm); border: 1px solid var(--border); color: var(--text-muted); }
    .step.ok { color: var(--c-success); border-color: color-mix(in srgb, var(--c-success) 40%, var(--border)); }
    .step.fail { color: var(--c-danger); border-color: color-mix(in srgb, var(--c-danger) 40%, var(--border)); }
    .step.run { color: var(--c-primary); border-color: color-mix(in srgb, var(--c-primary) 40%, var(--border)); }
    .spin { width: 10px; height: 10px; border-radius: 50%; border: 2px solid currentColor; border-right-color: transparent; animation: spin .8s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .step.wait { color: var(--c-warning); border-color: color-mix(in srgb, var(--c-warning) 40%, var(--border)); }
    .empty { margin: auto; text-align: center; color: var(--text-muted); display: flex; flex-direction: column; align-items: center; gap: 8px; }
    .empty p { margin: 0; font-size: 16px; color: var(--text); }
    .examples { display: flex; flex-direction: column; gap: 6px; max-width: 560px; }
    .ex { white-space: normal; text-align: left; height: auto; padding: 8px 12px; line-height: 1.4; }
    .confirm { display: flex; gap: 12px; justify-content: space-between; align-items: flex-end; flex-wrap: wrap; padding: 12px 14px; border-radius: var(--radius-lg);
      border: 1px solid color-mix(in srgb, var(--c-warning) 55%, var(--border)); background: color-mix(in srgb, var(--c-warning) 8%, var(--surface)); }
    .confirm b { display: flex; gap: 6px; align-items: center; }
    .msg.ai ::ng-deep table { border-collapse: collapse; margin: 6px 0; font-size: 13px; display: block; overflow-x: auto; max-width: 100%; }
    .msg.ai ::ng-deep :is(th, td) { border: 1px solid var(--border); padding: 4px 10px; text-align: left; white-space: nowrap; }
    .msg.ai ::ng-deep th { background: color-mix(in srgb, var(--text) 6%, transparent); font-weight: 700; }
    .confirm pre { margin: 6px 0; font-size: 12px; white-space: pre-wrap; color: var(--text-muted); }
    .thinking { color: var(--text-muted); align-items: center; }
    .dots { display: inline-flex; gap: 3px; margin-right: 4px; }
    .dots i { width: 5px; height: 5px; border-radius: 50%; background: var(--c-primary); animation: blink 1.2s infinite; }
    .dots i:nth-child(2) { animation-delay: .2s; } .dots i:nth-child(3) { animation-delay: .4s; }
    @keyframes blink { 0%, 80%, 100% { opacity: .2; } 40% { opacity: 1; } }
    .ask { display: flex; gap: 8px; align-items: stretch; }
    .ask textarea { flex: 1; resize: vertical; min-height: 48px; font: 14px var(--font-body); padding: 10px 12px; }
    .hint { margin: 0; text-align: center; }
  `,
})
export class AgentChat {
  protected readonly store = inject(IotStore);
  private readonly auth = inject(AuthService);
  private readonly scroller = viewChild<ElementRef<HTMLElement>>('scroller');

  protected readonly examples = EXAMPLES;
  protected readonly log = signal<AgentMessage[]>([]);
  protected readonly pending = signal<AgentPending | null>(null);
  protected readonly busy = signal(false);
  /** A tool is running right now (shown as a spinning step). */
  protected readonly running = computed(() => this.items().some((it) => it.kind === 'steps' && it.steps.some((s) => s.state === 'run')));
  protected readonly draft = signal('');
  protected readonly readOnly = signal(false);
  /** Pro, or a server without the plans update (then nothing is limited). */
  protected readonly allowed = computed(() => { const p = this.store.plan(); return !!p && (p.plan === 'pro' || !p.ready); });

  private readonly storeKey = computed(() => `jb.agent.${this.auth.user()?.id ?? 'anon'}`);

  protected readonly items = computed<Item[]>(() => {
    const out: Item[] = [];
    const results = new Map(this.log().filter((m) => m.role === 'tool').map((m) => [m.tool_call_id, m]));
    const waiting = this.pending()?.id;
    const busy = this.busy();
    const lastAsk = [...this.log()].reverse().find((m) => m.role === 'assistant' && m.tool_calls?.length);
    for (const m of this.log()) {
      if (m.role === 'user') out.push({ kind: 'user', text: m.content ?? '' });
      if (m.role !== 'assistant') continue;
      if (m.content?.trim()) out.push({ kind: 'ai', html: format(m.content), error: !!m.error, usage: m.tool_calls?.length ? undefined : m.usage });
      if (m.tool_calls?.length) {
        out.push({ kind: 'steps', steps: m.tool_calls.map((c) => {
          const r = results.get(c.id);
          const state = r ? (r.isError ? 'fail' : 'ok') : c.id === waiting ? 'wait' : busy && m === lastAsk ? 'run' : 'fail';
          const name = c.function.name;
          const label = state === 'run' ? cap(presentLabel(name)) + '…'
            : state === 'wait' ? 'Waiting for your OK: ' + presentLabel(name)
            : state === 'ok' ? stepLabel(name)
            : /said no|did not confirm|Not run/.test(r?.content ?? 'Not run') ? 'Not done: ' + presentLabel(name)
            : "Couldn't " + presentLabel(name);
          return { name, label, state: state as Step['state'] };
        }) });
      }
    }
    // Back-to-back step rows (one per tool round) become one row, with repeats grouped.
    const merged: Item[] = [];
    for (const it of out) {
      const prev = merged.at(-1);
      if (it.kind === 'steps' && prev?.kind === 'steps') prev.steps = [...prev.steps, ...it.steps];
      else merged.push(it.kind === 'steps' ? { kind: 'steps', steps: [...it.steps] } : it);
    }
    return merged.map((it) => (it.kind === 'steps' ? { kind: 'steps', steps: groupSteps(it.steps) } : it));
  });

  constructor() {
    this.store.refreshPlan();
    // The conversation is kept in this browser, per account.
    effect(() => {
      const key = this.storeKey();
      try {
        const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
        this.log.set(Array.isArray(saved?.log) ? saved.log : []);
        this.pending.set(saved?.pending ?? null);
      } catch { this.log.set([]); }
    });
    effect(() => {
      this.items(); this.busy();
      const el = this.scroller()?.nativeElement;
      if (el) queueMicrotask(() => el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }));
    });
  }

  private save() {
    const log = this.log().slice(-80);
    localStorage.setItem(this.storeKey(), JSON.stringify({ log, pending: this.pending() }));
  }

  protected args(p: AgentPending) { return JSON.stringify(p.arguments, null, 1).replace(/^\{\n?|\n?\}$/g, ''); }

  protected onKey(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); this.send(this.draft()); }
  }

  protected newChat() {
    this.log.set([]); this.pending.set(null); this.save();
  }

  protected async send(text: string) {
    text = text.trim();
    if (!text || this.busy() || this.pending()) return;
    this.draft.set('');
    this.log.update((l) => [...l, { role: 'user', content: text }]);
    await this.turn({});
  }

  protected async decide(yes: boolean) {
    const p = this.pending();
    if (!p || this.busy()) return;
    await this.turn(yes ? { approve: { id: p.id } } : { reject: { id: p.id } });
  }

  private async turn(extra: { approve?: { id: string }; reject?: { id: string } }) {
    this.busy.set(true);
    this.save();
    try {
      const before = this.log().length;
      let live = 0;   // messages already shown while the agent worked
      const reply = await this.store.agentChat({ messages: this.log(), readOnly: this.readOnly(), ...extra }, (m) => {
        live++;
        this.log.update((l) => [...l, m]);
      });
      // An older server sends everything at the end instead.
      if (!live) this.log.update((l) => [...l, ...reply.messages]);
      const log = [...this.log()];
      for (let i = log.length - 1; i >= before; i--) {
        if (log[i].role === 'assistant') { log[i] = { ...log[i], usage: { tokens: reply.usage.tokens, cost: reply.usage.cost } }; break; }
      }
      this.log.set(log);
      this.pending.set(reply.pending);
    } catch (e) {
      this.log.update((l) => [...l, { role: 'assistant', content: (e as Error).message, error: true }]);
      if (extra.approve || extra.reject) this.pending.set(null);
    } finally {
      this.busy.set(false);
      this.save();
    }
  }
}
