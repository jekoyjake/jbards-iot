import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter, withComponentInputBinding, withInMemoryScrolling, withViewTransitions } from '@angular/router';
import { routes } from './app.routes';
import { IOT_BACKEND, IotBackend, forceDemo, readSupabaseSettings } from './core/backend/backend';
import { DemoBackend } from './core/backend/demo-backend';
import { SupabaseBackend } from './core/backend/supabase-backend';
import { SUPABASE_DEFAULTS } from './core/config';

/** Supabase when configured (Settings page or config.ts), otherwise the in-browser demo. */
function backendFactory(): IotBackend {
  if (forceDemo.get()) return new DemoBackend();
  const s = readSupabaseSettings() ?? (SUPABASE_DEFAULTS.url && SUPABASE_DEFAULTS.anonKey ? SUPABASE_DEFAULTS : null);
  return s ? new SupabaseBackend(s) : new DemoBackend();
}

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes, withComponentInputBinding(), withViewTransitions({ skipInitialTransition: true }), withInMemoryScrolling({ scrollPositionRestoration: 'top' })),
    { provide: IOT_BACKEND, useFactory: backendFactory },
  ],
};
