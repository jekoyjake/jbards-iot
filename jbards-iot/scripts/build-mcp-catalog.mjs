// Copies the app's module / widget / pin catalogs into the MCP server, so the
// AI agent sees the same choices as the app.
// Run from jbards-iot/:  node scripts/build-mcp-catalog.mjs
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const core = resolve('src/app/core');
const out = resolve('../supabase/functions/mcp/catalog.json');
const tmp = mkdtempSync(join(tmpdir(), 'jbcat-'));
try {
  // Node runs .ts by stripping types; type-only imports must say "import type".
  const fix = (s) => s.replace(/^import \{([^}]*)\} from '\.\/models';/m, "import type {$1} from './models.ts';");
  const models = readFileSync(join(core, 'models.ts'), 'utf8');
  writeFileSync(join(tmp, 'models.ts'), models);
  writeFileSync(join(tmp, 'modules-catalog.ts'), fix(readFileSync(join(core, 'modules-catalog.ts'), 'utf8')));
  writeFileSync(join(tmp, 'esp32-pins.ts'), fix(readFileSync(join(core, 'esp32-pins.ts'), 'utf8')));
  const m = await import(pathToFileURL(join(tmp, 'models.ts')).href);
  const c = await import(pathToFileURL(join(tmp, 'modules-catalog.ts')).href);
  const p = await import(pathToFileURL(join(tmp, 'esp32-pins.ts')).href);

  const strip = (o) => JSON.parse(JSON.stringify(o, (k, v) => (k === 'icon' || k === 'wiring' || k === 'power' ? undefined : v)));
  const chips = Object.fromEntries(Object.entries(p.CHIP_PINS).map(([k, v]) => [k, strip(v)]));
  // Modules whose pins / inputs change with their options (motor driver, wheel layout…):
  // one entry per combination of choices, so the agent and the server know the real pin names.
  const pinList = (spec) => (spec.pins ?? []).map((x) => ({ key: x.key, label: x.label, ...(x.drives ? { drives: true } : {}), ...(x.optional ? { optional: true } : {}) }));
  const inList = (spec) => (spec.inputs ?? []).map((x) => ({ key: x.key, label: x.label, ...(x.auto ? { auto: true } : {}) }));
  for (const d of c.MODULES) {
    if (!d.dyn) continue;
    const selects = (d.options ?? []).filter((o) => o.type === 'select');
    let combos = [{}];
    for (const o of selects) combos = combos.flatMap((cb) => o.choices.map((ch) => ({ ...cb, [o.key]: ch.value })));
    if (combos.length > 64) continue;
    const base = JSON.stringify([pinList(d), inList(d)]);
    const variants = combos.map((when) => {
      const spec = { ...d, ...d.dyn({ id: 'm1', type: d.type, opt: when }) };
      return { when, pins: pinList(spec), inputs: inList(spec) };
    });
    if (variants.some((v) => JSON.stringify([v.pins, v.inputs]) !== base)) d.variants = variants;
  }
  const catalog = {
    hardware: m.HARDWARE,
    widgets: m.WIDGET_CATALOG.map(({ icon, ...w }) => w),
    pinModes: p.IO_MODES.map(({ mode, label, hint, output }) => ({ mode, label, hint, output })),
    chips,
    moduleGroups: c.MODULE_GROUPS,
    modules: strip(c.MODULES),
  };
  writeFileSync(out, JSON.stringify(catalog));
  console.log(`catalog: ${catalog.modules.length} modules, ${catalog.widgets.length} widgets, ${Object.keys(chips).length} chips -> ${out}`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
