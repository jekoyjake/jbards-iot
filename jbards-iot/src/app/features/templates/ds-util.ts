import { DataType, Datastream, Template } from '../../core/models';

const COLORS = ['#22d3ee', '#8b5cf6', '#f472b6', '#34d399', '#fbbf24', '#f87171', '#60a5fa', '#a3e635'];

/** "Temperature 1", "Temperature 2"…: the first number no other datastream uses. */
export function uniqueDsName(t: Template, base: string, self?: Datastream) {
  const taken = new Set(t.datastreams.filter((d) => d !== self).map((d) => d.name));
  let n = 1;
  while (taken.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

export interface DsSpec { dataType?: DataType; min?: number; max?: number; unit?: string; decimals?: number; writable?: boolean; }

/** Adds a datastream on the first free virtual pin; returns that pin. */
export function addDatastream(t: Template, base: string, spec: DsSpec): number {
  const used = new Set(t.datastreams.map((d) => d.pin));
  let pin = 0;
  while (used.has(pin)) pin++;
  const dataType = spec.dataType ?? 'double';
  const numeric = dataType === 'int' || dataType === 'double';
  t.datastreams.push({
    pin, name: uniqueDsName(t, base), dataType, writable: spec.writable ?? false, color: COLORS[pin % COLORS.length],
    ...(numeric ? { min: spec.min ?? 0, max: spec.max ?? 100, decimals: spec.decimals ?? (dataType === 'int' ? 0 : 1) } : {}),
    ...(spec.unit ? { unit: spec.unit } : {}),
  });
  return pin;
}

/** Is V`v` used anywhere: a pin, a module, a widget, a rule? */
export function dsInUse(t: Template, v: number): boolean {
  const io = t.io ?? {};
  return (io.pins ?? []).some((q) => q.v === v || q.v2 === v)
    || (io.modules ?? []).some((m) => Object.values(m.out ?? {}).includes(v) || Object.values(m.in ?? {}).includes(v) || m.con === v
      || (m.share ?? []).includes(v) || (m.recv ?? []).some((r) => r.to === v) || (m.polls ?? []).some((p) => p.v === v) || (m.listens ?? []).some((l) => l.v === v))
    || t.widgets.some((w) => w.pin === v || (w.pins ?? []).includes(v))
    || (io.rules ?? []).some((r) => r.when?.v === v || (r.if ?? []).some((c) => c.v === v) || r.do.some((a) => a.v === v || (a.text ?? '').includes(`{V${v}}`)));
}

/** Removes V`v` if nothing uses it any more and its name was made automatically from `bases` ("Temperature 2"). */
export function dropDsIfUnused(t: Template, v: number | undefined, bases: string[]) {
  if (v === undefined || dsInUse(t, v)) return;
  const i = t.datastreams.findIndex((d) => d.pin === v && bases.some((b) => new RegExp(`^${b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\d+$`).test(d.name)));
  if (i >= 0) t.datastreams.splice(i, 1);
}
