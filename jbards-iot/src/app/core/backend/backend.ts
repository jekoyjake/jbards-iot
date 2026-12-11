import { InjectionToken } from '@angular/core';
import { SUPABASE_DEFAULTS } from '../config';
import { PlanInfo, PlanName } from '../plans';
import {
  AdminLogEntry, AdminStats, AdminUser, AgentMessage, AgentReply, AgentRequest, ApiToken, BillingSettings, Payment, Photo, PaymentRequest, PaymentStatus, Automation, Device, DeviceEvent, Template, TelemetryPoint, UserProfile,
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

  // paying for Pro
  getBilling(): Promise<BillingSettings>;
  myPayments(): Promise<Payment[]>;
  /** Uploads the payment screenshot; returns its storage path. */
  uploadProof(file: File): Promise<string>;
  submitPayment(req: PaymentRequest): Promise<Payment>;
  cancelPayment(id: string): Promise<void>;
  /** A short-lived link to see a proof picture (own, or any for admins). */
  proofUrl(path: string): Promise<string>;
  /** Payment changes (own payments; every payment for admins). */
  watchPayments(cb: (p: Payment) => void): () => void;

  // admins
  adminStats(): Promise<AdminStats>;
  adminPayments(status?: PaymentStatus): Promise<Payment[]>;
  reviewPayment(id: string, approve: boolean, note?: string): Promise<void>;
  adminUsers(search?: string): Promise<AdminUser[]>;
  /** Pro for `months` (added to time left), Pro with no end date (months null), or Free. */
  adminSetPlan(userId: string, plan: PlanName, months: number | null): Promise<void>;
  adminSuspend(userId: string, on: boolean): Promise<void>;
  saveBilling(b: BillingSettings): Promise<void>;
  /** Uploads a QR code picture; returns its public link. */
  uploadQr(file: File): Promise<string>;
  adminLog(): Promise<AdminLogEntry[]>;

  /* ---------- camera ---------- */
  /** Newest photos of a device (newest first). */
  listPhotos(deviceId: string, limit?: number): Promise<Photo[]>;
  /** A link to show a photo (valid for an hour). */
  photoUrl(path: string): Promise<string>;
  deletePhoto(id: string): Promise<void>;
  /** The newest live-view picture as an object URL (the caller revokes it). */
  liveFrame(deviceId: string): Promise<string | null>;
  /** New photos and live pictures of a device. Returns a function that stops listening. */
  watchCamera(deviceId: string, onPhoto: (p: Photo) => void, onLive: (seq: number) => void): () => void;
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
