import { InjectionToken } from '@angular/core';
import { SUPABASE_DEFAULTS } from '../config';
import { PlanInfo, PlanName } from '../plans';
import {
  AgentMessage, AgentReply, AgentRequest, ApiToken, Automation, Device, DeviceEvent, Template, TelemetryPoint, UserProfile,
} from '../models';

/** Realtime change pushed from the backend to the store. */
export type LiveChange =
  | { kind: 'state'; deviceId: string; pin: number; value: string; at: number }
  | { kind: 'device'; device: Device }
  | { kind: 'event'; event: DeviceEvent };

/**
 * Port (hexagonal architecture) that every data source implements.
 * `SupabaseBackend` talks to Postgres + Realtime; `DemoBackend` runs fully
 * in the browser with a hardware simulator so the UI works with zero setup.
 */
export interface IotBackend {
  readonly mode: 'supabase' | 'demo';

  // auth
  currentUser(): Promise<UserProfile | null>;
  signIn(email: string, password: string): Promise<UserProfile>;
  /** Resolves null when the account needs email confirmation before first sign-in. */
  signUp(email: string, password: string, displayName: string): Promise<UserProfile | null>;
  sendPasswordReset(email: string): Promise<void>;
  updatePassword(password: string): Promise<void>;
  signOut(): Promise<void>;
  onAuthChange(cb: (u: UserProfile | null) => void): void;

  // templates
  listTemplates(): Promise<Template[]>;
  saveTemplate(t: Template): Promise<Template>;
  deleteTemplate(id: string): Promise<void>;
  rotateAppKey(id: string): Promise<Template>;

  // devices
  listDevices(): Promise<Device[]>;
  createDevice(templateId: string, name: string, tags: string[]): Promise<Device>;
  updateDevice(d: Device): Promise<Device>;
  deleteDevice(id: string): Promise<void>;
  rotateToken(id: string): Promise<Device>;

  // live state
  loadState(): Promise<Record<string, Record<number, string>>>;
  writePin(deviceId: string, pin: number, value: string): Promise<void>;
  history(deviceId: string, pin: number, fromMs: number): Promise<TelemetryPoint[]>;
  subscribe(cb: (c: LiveChange) => void): () => void;

  // events
  listEvents(limit?: number): Promise<DeviceEvent[]>;
  acknowledge(ids: string[]): Promise<void>;

  // automations
  listAutomations(): Promise<Automation[]>;
  saveAutomation(a: Automation): Promise<Automation>;
  deleteAutomation(id: string): Promise<void>;

  // API tokens for AI agents (MCP). create returns the token once; it is never stored.
  listApiTokens(): Promise<ApiToken[]>;
  createApiToken(name: string, readOnly: boolean): Promise<{ token: string; info: ApiToken }>;
  deleteApiToken(id: string): Promise<void>;

  // plans & AI agent
  getPlan(): Promise<PlanInfo>;
  /** Demo mode only: try the app as Free or Pro. */
  setDemoPlan?(plan: PlanName): Promise<void>;
  /** One AI chat turn. `onMessage` gets each new message as soon as the server has it (live steps). */
  agentChat(req: AgentRequest, onMessage?: (m: AgentMessage) => void): Promise<AgentReply>;
}

export const IOT_BACKEND = new InjectionToken<IotBackend>('IOT_BACKEND');

/** Connection settings are stored locally so a deployed build can be pointed at any project. */
export interface SupabaseSettings { url: string; anonKey: string; }
const KEY = 'jb.supabase';

export function readSupabaseSettings(): SupabaseSettings | null {
  try {
    const raw = localStorage.getItem(KEY);
    const s = raw ? (JSON.parse(raw) as SupabaseSettings) : null;
    return s?.url && s?.anonKey ? s : null;
  } catch {
    return null;
  }
}
export function writeSupabaseSettings(s: SupabaseSettings | null): void {
  if (s) localStorage.setItem(KEY, JSON.stringify(s));
  else localStorage.removeItem(KEY);
}

/** "Switch to demo" must win over build-time defaults in config.ts. */
const DEMO_KEY = 'jb.forceDemo';
export const forceDemo = {
  get: () => localStorage.getItem(DEMO_KEY) === '1',
  set: (on: boolean) => (on ? localStorage.setItem(DEMO_KEY, '1') : localStorage.removeItem(DEMO_KEY)),
};

/** True when the platform owner baked a Supabase project into the build (config.ts). End users never see backend settings then. */
export const platformConfigured = !!(SUPABASE_DEFAULTS.url && SUPABASE_DEFAULTS.anonKey);

/** The server boards talk to (used by the MicroPython / HTTP examples). */
export function activeServer(): SupabaseSettings {
  return readSupabaseSettings() ?? (platformConfigured ? SUPABASE_DEFAULTS : { url: 'https://YOUR-PROJECT.supabase.co', anonKey: '' });
}
