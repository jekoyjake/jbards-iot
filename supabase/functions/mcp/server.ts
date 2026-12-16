// JBards IoT — MCP protocol (JSON-RPC 2.0 over Streamable HTTP, stateless).
// No sessions and no server-sent events: every POST gets one JSON answer.
import { type Ctx, TOOL_MAP, ToolError, toolList } from './tools.ts';

// deno-lint-ignore no-explicit-any
type Obj = Record<string, any>;

export const SERVER_VERSION = '1.0.0';
const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

export const INSTRUCTIONS = `JBards IoT: the user's IoT projects, devices, dashboards, board logic and automations.
Start with get_overview. Read get_project before changing a project, and get_reference for field shapes.
Project changes reach every device of that project; boards pick up hardware and logic changes within seconds.
Ask the user before deleting anything, and before switching outputs that move real things (pumps, locks, heaters).
A module's GPIOs go only in that module's "pins" (never also in the hardware "pins" list); pins you leave out are picked for you.
Work in few steps: build a new project in ONE create_project call (with datastreams, widgets and hardware_setup), and add several datastreams or widgets with one set_datastream / set_widget call (a list), never one call per item.`;

const ok = (id: unknown, result: unknown) => ({ jsonrpc: '2.0', id, result });
const err = (id: unknown, code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

/** One JSON-RPC message → its answer, or null for notifications. */
export async function handleMessage(ctx: Ctx, m: Obj): Promise<Obj | null> {
  if (!m || m.jsonrpc !== '2.0' || typeof m.method !== 'string') {
    return m && 'id' in m && !('method' in m) ? null : err(m?.id, -32600, 'Invalid request');   // client replies: ignore
  }
  const notify = !('id' in m);
  if (notify) return null;
  const p: Obj = m.params ?? {};
  switch (m.method) {
    case 'initialize': {
      const want = String(p.protocolVersion ?? '');
      return ok(m.id, {
        protocolVersion: VERSIONS.includes(want) ? want : VERSIONS[1],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'jbards-iot', title: 'JBards IoT', version: SERVER_VERSION },
        instructions: INSTRUCTIONS + (ctx.readOnly ? '\nThis token is read-only: tools that change things are not offered.' : ''),
      });
    }
    case 'ping':
      return ok(m.id, {});
    case 'tools/list':
      return ok(m.id, { tools: toolList(ctx.readOnly) });
    case 'tools/call': {
      if (!TOOL_MAP.get(p.name)) return err(m.id, -32602, `Unknown tool: ${p.name}`);
      const args = p.arguments ?? {};
      if (typeof args !== 'object' || Array.isArray(args)) return err(m.id, -32602, 'arguments must be an object');
      const r = await callTool(ctx, p.name, args);
      return ok(m.id, text(r.text, r.isError));
    }
    case 'resources/list': return ok(m.id, { resources: [] });
    case 'prompts/list': return ok(m.id, { prompts: [] });
    default:
      return err(m.id, -32601, `Method not found: ${m.method}`);
  }
}

/** Runs one tool with the same checks for every caller (MCP clients, the in-app AI chat). */
export async function callTool(ctx: Ctx, name: string, args: Obj): Promise<{ text: string; isError: boolean }> {
  const tool = TOOL_MAP.get(name);
  if (!tool) return { text: `Unknown tool: ${name}`, isError: true };
  if (tool.write && ctx.readOnly) return { text: `${tool.name} changes things, and this session is read-only.`, isError: true };
  if (!args || typeof args !== 'object' || Array.isArray(args)) return { text: 'arguments must be an object', isError: true };
  const known = Object.keys(tool.inputSchema.properties ?? {});
  const extra = Object.keys(args).filter((k) => !known.includes(k));
  if (extra.length) return { text: `Unknown argument(s) for ${tool.name}: ${extra.join(', ')}. It takes: ${known.join(', ') || 'nothing'}.`, isError: true };
  const missing = (tool.inputSchema.required ?? []).filter((k: string) => args[k] === undefined || args[k] === null);
  if (missing.length) return { text: `${tool.name} needs: ${missing.join(', ')}.`, isError: true };
  try {
    const out = await tool.run(ctx, args);
    return { text: JSON.stringify(out, null, 1), isError: false };
  } catch (e) {
    if (e instanceof ToolError) return { text: e.message, isError: true };
    console.error('tool failed', tool.name, e);
    return { text: `${tool.name} failed on the server. Try again; if it keeps failing, tell the user.`, isError: true };
  }
}

const text = (t: string, isError = false) => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) });

/** A POST body (one message or a batch) → the body to send back, or null for "202 Accepted". */
export async function handleBody(ctx: Ctx, body: unknown): Promise<unknown | null> {
  if (Array.isArray(body)) {
    if (!body.length) return err(null, -32600, 'Empty batch');
    const out = (await Promise.all(body.map((m) => handleMessage(ctx, m)))).filter((x) => x !== null);
    return out.length ? out : null;
  }
  return await handleMessage(ctx, body as Obj);
}
