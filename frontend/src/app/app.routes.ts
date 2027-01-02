import type { Routes } from '@angular/router';
import { authGuard } from './core/auth';

export const routes: Routes = [
  { path: 'masuk', title: 'Masuk', loadComponent: () => import('./pages/login').then((m) => m.LoginPage) },
  {
    path: '',
    canActivate: [authGuard],
    loadComponent: () => import('./pages/shell').then((m) => m.Shell),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'inbox' },
      { path: 'beranda', title: 'Beranda', loadComponent: () => import('./pages/home').then((m) => m.HomePage) },
      { path: 'inbox', title: 'Inbox', loadComponent: () => import('./pages/inbox').then((m) => m.InboxPage) },
      { path: 'inbox/:chatId', title: 'Inbox', loadComponent: () => import('./pages/inbox').then((m) => m.InboxPage) },
      { path: 'sesi', title: 'Sesi WhatsApp', loadComponent: () => import('./pages/sessions').then((m) => m.SessionsPage) },
      { path: 'aturan', title: 'Aturan Balas', loadComponent: () => import('./pages/rules').then((m) => m.RulesPage) },
      { path: 'persetujuan', title: 'Persetujuan', loadComponent: () => import('./pages/actions').then((m) => m.ActionsPage) },
      { path: 'sekolah', title: 'Koneksi Sekolah', loadComponent: () => import('./pages/school').then((m) => m.SchoolPage) },
      { path: 'persona', title: 'Persona', loadComponent: () => import('./pages/persona').then((m) => m.PersonaPage) },
      { path: 'pengaturan', title: 'Pengaturan', loadComponent: () => import('./pages/settings').then((m) => m.SettingsPage) },
    ],
  },
  { path: '**', redirectTo: '' },
];
