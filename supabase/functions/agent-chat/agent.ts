// JBards IoT — the AI agent chat turn: plan checks, the DeepSeek tool loop, confirmations, usage.
// Kept apart from index.ts (HTTP + login) so it can be tested with a fake database and a fake AI.
import { callTool, INSTRUCTIONS } from '../mcp/server.ts';
import { type Ctx, TOOL_MAP, toolList } from '../mcp/tools.ts';

// deno-lint-ignore no-explicit-any
type Obj = Record<string, any>;


/** Settings from the function's secrets (see index.ts). */
export interface AiConfig {
  key: string;
  model: string;
  base: string;
  price: { in: number; cached: number; out: number };   // US$ per million tokens
  fetch: typeof fetch;
}
const MAX_STEPS = 10;           // AI calls per message the user sends
const MAX_HISTORY = 40;         // messages of the conversation sent to the AI
const MAX_TOOL_TEXT = 12_000;   // a tool result longer than this is cut

const SYSTEM = `You are the AI assistant inside the JBards IoT app. The user is signed in; the tools act on their own account.
${INSTRUCTIONS}
- Reply in the user's language. Keep answers short and simple; the user may be a beginner.
- Read before you change (get_overview, get_project, get_reference). Never guess ids: look them up.
- After changing things, say in a few lines what you did and what the user should do next (wiring, flashing, which page to open).
- Tools that delete things are confirmed by the user in the app: just call them when the user asks; the app shows a Confirm button.
- If a tool says the Free plan limits something, explain it plainly and suggest Pro; do not try to get around it.`;

/* ---------- conversation hygiene ---------- */

/** Keeps only well-formed messages, cut to the last MAX_HISTORY, starting at a user message. */
function cleanHistory(raw: unknown): Obj[] {
  const list = (Array.isArray(raw) ? raw : []).filter((m: Obj) =>
    m && ['user', 'assistant', 'tool'].includes(m.role) &&
    (typeof m.content === 'string' || m.content === null || Array.isArray(m.tool_calls)));
  const out: Obj[] = list.map((m: Obj) => {
    if (m.role === 'user') return { role: 'user', content: String(m.content ?? '').slice(0, 8000) };
    if (m.role === 'tool') return { role: 'tool', tool_call_id: String(m.tool_call_id ?? ''), content: String(m.content ?? '').slice(0, MAX_TOOL_TEXT) };
    const calls = Array.isArray(m.tool_calls) ? m.tool_calls.filter((c: Obj) => c?.id && c?.function?.name).map((c: Obj) => ({
      id: String(c.id), type: 'function', function: { name: String(c.function.name), arguments: String(c.function.arguments ?? '{}') },
    })) : [];
    return { role: 'assistant', content: m.content ?? null, ...(calls.length ? { tool_calls: calls } : {}) };
  });
  let start = Math.max(0, out.length - MAX_HISTORY);
  while (start < out.length && out[start].role !== 'user') start++;
  return closeOpenCalls(out.slice(start));
}

/** Every tool call needs an answer before the AI is asked again; a call the user never confirmed is "not run". */
function closeOpenCalls(msgs: Obj[]): Obj[] {
  const out: Obj[] = [];
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i];
    if (m.role === 'tool' && !out.some((x) => x.tool_calls?.some((c: Obj) => c.id === m.tool_call_id))) continue;   // orphan
    out.push(m);
    if (m.role !== 'assistant' || !m.tool_calls) continue;
    const answered = new Set<string>();
    for (let j = i + 1; j < msgs.length && msgs[j].role === 'tool'; j++) answered.add(msgs[j].tool_call_id);
    const isLast = !msgs.slice(i + 1).some((x) => x.role !== 'tool');
    for (const c of m.tool_calls) {
      if (answered.has(c.id) || isLast) continue;   // the last open call may be the one waiting for approval
      msgs.splice(i + 1, 0, { role: 'tool', tool_call_id: c.id, content: 'Not run: the user did not confirm it.' });
    }
  }
  return out;
}

const parseArgs = (s: string): Obj | null => {
  try { const v = JSON.parse(s || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch { return null; }
};
const needsApproval = (name: string) => !!TOOL_MAP.get(name)?.destructive;

/* ---------- the AI ---------- */

async function askAi(msgs: Obj[], readOnly: boolean, ai: AiConfig) {
  // Only the fields the API knows (the app's extras like isError stay out).
  const clean = msgs.map((m) => m.role === 'tool' ? { role: 'tool', tool_call_id: m.tool_call_id, content: m.content }
    : m.role === 'assistant' ? { role: 'assistant', content: m.content ?? null, ...(m.tool_calls ? { tool_calls: m.tool_calls } : {}) }
    : { role: m.role, content: m.content });
  const tools = toolList(readOnly).map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.inputSchema } }));
  const r = await ai.fetch(`${ai.base}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ai.key}` },
    body: JSON.stringify({ model: ai.model, messages: [{ role: 'system', content: SYSTEM + (readOnly ? '\nRead-only mode: you can look but not change anything.' : '') }, ...clean], tools, temperature: 0.2 }),
  });
  const body: Obj = await r.json().catch(() => ({}));
  if (!r.ok) {
    const why = body?.error?.message ?? `HTTP ${r.status}`;
    if (r.status === 401) throw new Error('The DeepSeek key on the server is wrong or missing. The owner must run: supabase secrets set DEEPSEEK_API_KEY=...');
    if (r.status === 402) throw new Error('The DeepSeek account is out of credit. The owner must top it up.');
    if (r.status === 429) throw new Error('DeepSeek is busy (too many requests). Try again in a minute.');
    throw new Error('DeepSeek error: ' + why);
  }
  const u: Obj = body.usage ?? {};
  const prompt = Number(u.prompt_tokens ?? 0), completion = Number(u.completion_tokens ?? 0);
  const hit = Number(u.prompt_cache_hit_tokens ?? 0);
  const cost = ((prompt - hit) * ai.price.in + hit * ai.price.cached + completion * ai.price.out) / 1e6;
  return { message: body.choices?.[0]?.message ?? { role: 'assistant', content: '' }, tokens: prompt + completion, cost };
}

/* ---------- the request ---------- */

/* ---------- one chat turn ---------- */

const reply = (body: unknown, status = 200) => ({ status, body });

/** One turn for the signed-in user `uid`: `body` is what the app sent ({ messages, readOnly, approve?, reject? }). */
// deno-lint-ignore no-explicit-any
export async function chatTurn(admin: any, uid: string, body: Obj, cfg: AiConfig): Promise<{ status: number; body: Obj }> {
  if (!cfg.key) return reply({ error: 'The AI agent is not set up on the server yet. The owner must run: supabase secrets set DEEPSEEK_API_KEY=...' }, 503);
  const { data: planRow, error: planErr } = await admin.rpc('jb_plan_of', { p_owner: uid });
  if (planErr) return reply({ error: 'The server is missing the plans update. The owner must run migration 0009 (supabase db push).' }, 500);
  const plan = planRow as string;
  const { data: lim } = await admin.rpc('jb_plan_limits', { p_plan: plan });
  const limit = Number((lim as Obj)?.ai_tokens ?? 0);
  if (plan !== 'pro' || limit <= 0) return reply({ error: 'The AI agent is part of the Pro plan.', code: 'pro_only' }, 403);

  const readOnly = !!body.readOnly;
  const ctx: Ctx = { db: admin, uid, readOnly };

  const day = new Date().toISOString().slice(0, 10);
  const { data: usage } = await admin.from('jb_ai_usage').select('tokens').eq('owner_id', uid).eq('day', day).maybeSingle();
  let used = Number(usage?.tokens ?? 0);

  const history = cleanHistory(body.messages);
  const added: Obj[] = [];
  const push = (m: Obj) => { history.push(m); added.push(m); };
  let spent = 0, cost = 0;
  let pending: Obj | null = null;

  // The answer to a "Confirm?" from last time.
  const decision: Obj | null = body.approve ?? body.reject ?? null;
  if (decision) {
    const lastAsk = [...history].reverse().find((m) => m.role === 'assistant' && m.tool_calls);
    const call = lastAsk?.tool_calls?.find((c: Obj) => c.id === decision.id);
    const done = history.some((m) => m.role === 'tool' && m.tool_call_id === decision.id);
    if (!call || done) return reply({ error: 'That request is no longer waiting for an answer.' }, 409);
    if (body.approve) {
      const args = parseArgs(call.function.arguments);
      const r = args ? await callTool(ctx, call.function.name, args) : { text: 'The arguments were not valid JSON.', isError: true };
      push({ role: 'tool', tool_call_id: call.id, content: r.text.slice(0, MAX_TOOL_TEXT), name: call.function.name, isError: r.isError });
    } else {
      push({ role: 'tool', tool_call_id: call.id, content: 'The user said no. Do not run it; ask what they want instead.', name: call.function.name, isError: true });
    }
  }

  try {
    for (let step = 0; step < MAX_STEPS; step++) {
      if (used >= limit) {
        push({ role: 'assistant', content: `You have used today's AI limit (${(limit / 1e6).toFixed(0)}M tokens). It resets at midnight UTC.` });
        break;
      }
      const ai = await askAi(history, readOnly, cfg);
      spent += ai.tokens; cost += ai.cost; used += ai.tokens;
      const calls: Obj[] = (ai.message.tool_calls ?? []).filter((c: Obj) => c?.id && c?.function?.name);
      push({ role: 'assistant', content: ai.message.content ?? null, ...(calls.length ? { tool_calls: calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.function.name, arguments: c.function.arguments ?? '{}' } })) } : {}) });
      if (!calls.length) break;

      for (const c of calls) {
        if (pending) {   // another call after one that waits for the user
          push({ role: 'tool', tool_call_id: c.id, content: `Not run yet: waiting for the user to confirm ${pending.name}. Call it again afterwards if still needed.`, name: c.function.name, isError: true });
          continue;
        }
        const args = parseArgs(c.function.arguments);
        if (!args) { push({ role: 'tool', tool_call_id: c.id, content: 'The arguments were not valid JSON. Try again.', name: c.function.name, isError: true }); continue; }
        if (needsApproval(c.function.name) && !readOnly) {
          pending = { id: c.id, name: c.function.name, arguments: args, title: TOOL_MAP.get(c.function.name)?.title ?? c.function.name };
          continue;
        }
        const r = await callTool(ctx, c.function.name, args);
        push({ role: 'tool', tool_call_id: c.id, content: r.text.slice(0, MAX_TOOL_TEXT), name: c.function.name, isError: r.isError });
      }
      if (pending) break;
      if (step === MAX_STEPS - 1) push({ role: 'assistant', content: 'I stopped here so this does not use too much of your AI limit. Say "continue" if you want me to go on.' });
    }
  } catch (e) {
    push({ role: 'assistant', content: (e as Error).message, error: true });
  } finally {
    if (spent > 0) await admin.rpc('jb_add_ai_usage', { p_owner: uid, p_tokens: spent, p_cost: Number(cost.toFixed(6)) });
  }

  return reply({ messages: added, pending, usage: { tokens: spent, cost, today: used, limit } });
}
