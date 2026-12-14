/**
 * Free / Pro plans. The database enforces these (supabase/migrations/0009_plans.sql);
 * the app checks them first so people get a clear message before saving.
 */
import { Template } from './models';

export type PlanName = 'free' | 'pro';

export interface PlanLimits {
  /** Datastreams per project; null = no limit. */
  datastreams: number | null;
  /** Messages a month (values that change, in or out). */
  messages: number;
  /** AI chat tokens a day; 0 = no AI chat. */
  aiTokens: number;
}

export const PLAN_LIMITS: Record<PlanName, PlanLimits> = {
  free: { datastreams: 10, messages: 30_000, aiTokens: 0 },
  pro: { datastreams: null, messages: 1_000_000, aiTokens: 10_000_000 },
};

/** Modules only Pro accounts can add. Keep in step with jb_pro_module_count() in 0009_plans.sql. */
export const PRO_MODULES = new Set(['drive', 'stepper', 'gsm', 'espnow', 'lora', 'nrf24', 'custom_uart', 'custom_i2c', 'custom_spi', 'webhook']);

export interface PlanInfo {
  plan: PlanName;
  limits: PlanLimits;
  /** Messages used this month. */
  messages: number;
  /** AI tokens used today (UTC day). */
  aiTokens: number;
  /** What the AI chat cost today, in US dollars. */
  aiCost: number;
  /** When the AI limit resets (next UTC midnight), ms. */
  aiResetsAt: number;
  /** When the message limit resets (start of next month), ms. */
  messagesResetAt: number;
  /** False when the server doesn't have the plans update yet (migration 0009): nothing is limited then. */
  ready: boolean;
  /** Pro ends at this time (ms); null = no end date, or Free. */
  proUntil: number | null;
  /** Can open the Admin page. */
  isAdmin: boolean;
  /** An admin suspended this account. */
  suspended: boolean;
}

export function planInfo(plan: PlanName, messages = 0, aiTokens = 0, aiCost = 0, ready = true): PlanInfo {
  return { plan, limits: PLAN_LIMITS[plan], messages, aiTokens, aiCost, aiResetsAt: nextUtcMidnight(), messagesResetAt: nextMonthStart(), ready,
    proUntil: null, isAdmin: false, suspended: false };
}

/** "₱1,990" */
export function money(amount: number, currency = 'PHP'): string {
  const sym = currency === 'PHP' ? '₱' : currency === 'USD' ? '$' : currency + ' ';
  return sym + amount.toLocaleString('en-PH', { minimumFractionDigits: amount % 1 ? 2 : 0, maximumFractionDigits: 2 });
}
/** "1 month", "12 months" */
export const monthsLabel = (m: number) => m === 12 ? '1 year' : m + (m === 1 ? ' month' : ' months');

export function nextUtcMidnight(now = Date.now()): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
}
export function nextMonthStart(now = Date.now()): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
}

/** Free: Web API presets only (Custom URL is Pro), 2 per project; Pro: 20. Same rules as the database. */
export const WEBAPI_LIMIT = { free: 2, pro: 20 };
const isProModule = (m: { type: string; opt?: Record<string, unknown> }) => PRO_MODULES.has(m.type) || (m.type === 'webapi' && m.opt?.['preset'] === 'custom');
const proModuleCount = (t: Template | undefined) => (t?.io?.modules ?? []).filter(isProModule).length;
const webapiCount = (t: Template | undefined) => (t?.io?.modules ?? []).filter((m) => m.type === 'webapi').length;

/**
 * Why this project can't be saved on this plan, or null when it can.
 * Like the database, it only refuses going further over a limit than the saved version.
 */
export function planProblem(plan: PlanName, next: Template, saved: Template | undefined): string | null {
  const web = webapiCount(next), webMax = WEBAPI_LIMIT[plan];
  if (web > webMax && web > webapiCount(saved)) return `Up to ${webMax} Web API modules per project on your plan.`;
  if (plan === 'pro') return null;
  const lim = PLAN_LIMITS.free.datastreams!;
  const n = next.datastreams.length, before = saved?.datastreams.length ?? 0;
  if (n > lim && n > before) return `Free plan: up to ${lim} datastreams per project (this one would have ${n}). Remove some, or upgrade to Pro.`;
  if (proModuleCount(next) > proModuleCount(saved)) return 'Free plan: motors & robots, GSM / SMS, radio, custom modules, webhooks and Custom URLs need Pro. Remove the module, or upgrade to Pro.';
  return null;
}

/** "1.2M", "30k", "950". */
export function shortNumber(n: number): string {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(n % 1_000_000 ? 1 : 0).replace(/\.0$/, '') + 'M';
  if (n >= 1_000) return (n / 1_000).toFixed(n % 1_000 && n < 10_000 ? 1 : 0).replace(/\.0$/, '') + 'k';
  return String(n);
}
