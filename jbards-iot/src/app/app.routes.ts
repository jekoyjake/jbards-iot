import { Routes } from '@angular/router';
import { authGuard, guestGuard } from './core/services/auth';
import { adminGuard } from './core/services/admin-guard';

export const routes: Routes = [
  { path: 'login', canActivate: [guestGuard], loadComponent: () => import('./features/auth/login').then((m) => m.Login), title: 'Sign in · JBards IoT' },
  { path: 'reset-password', loadComponent: () => import('./features/auth/reset-password').then((m) => m.ResetPassword), title: 'Reset password · JBards IoT' },
  // A device's widgets only, without the app menu (wall tablet, phone home screen).
  { path: 'device/dashboard', canActivate: [authGuard], loadComponent: () => import('./features/devices/device-dashboard').then((m) => m.DeviceDashboard), title: 'Dashboard · JBards IoT' },
  {
    path: '',
    canActivate: [authGuard],
    loadComponent: () => import('./layout/shell').then((m) => m.Shell),
    children: [
      { path: '', pathMatch: 'full', loadComponent: () => import('./features/overview/overview').then((m) => m.Overview), title: 'Overview · JBards IoT' },
      { path: 'devices', loadComponent: () => import('./features/devices/device-list').then((m) => m.DeviceList), title: 'Devices · JBards IoT' },
      { path: 'devices/:id', loadComponent: () => import('./features/devices/device-detail').then((m) => m.DeviceDetail), title: 'Device · JBards IoT' },
      { path: 'templates', loadComponent: () => import('./features/templates/template-list').then((m) => m.TemplateList), title: 'Projects · JBards IoT' },
      { path: 'templates/:id', loadComponent: () => import('./features/templates/template-editor').then((m) => m.TemplateEditor), title: 'Project · JBards IoT' },
      { path: 'automations', loadComponent: () => import('./features/automations/automations').then((m) => m.Automations), title: 'Automations · JBards IoT' },
      { path: 'events', loadComponent: () => import('./features/events/events').then((m) => m.Events), title: 'Events · JBards IoT' },
      { path: 'developer', loadComponent: () => import('./features/developer/developer').then((m) => m.Developer), title: 'Developer · JBards IoT' },
      { path: 'agent', loadComponent: () => import('./features/agent/agent-chat').then((m) => m.AgentChat), title: 'AI agent · JBards IoT' },
      { path: 'upgrade', loadComponent: () => import('./features/billing/upgrade').then((m) => m.Upgrade), title: 'Upgrade to Pro · JBards IoT' },
      { path: 'admin', canActivate: [adminGuard], loadComponent: () => import('./features/admin/admin').then((m) => m.Admin), title: 'Admin · JBards IoT' },
      { path: 'settings', loadComponent: () => import('./features/settings/settings').then((m) => m.Settings), title: 'Settings · JBards IoT' },
    ],
  },
  { path: '**', redirectTo: '' },
];
