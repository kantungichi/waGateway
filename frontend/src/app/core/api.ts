import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom, type Observable } from 'rxjs';
import type {
  ActionLog,
  ActiveHours,
  Chat,
  ChatFilter,
  ChatListItem,
  Contact,
  CostSummary,
  GroupInfo,
  HealthDetail,
  Message,
  PaymentEdit,
  PendingAction,
  Persona,
  PersonaContent,
  PersonaVersion,
  SchoolConnection,
  SchoolTest,
  SearchHit,
  Setting,
  TestResult,
  WaSession,
} from './types';

const BASE = '/api';

/** Pesan error dari backend (NestJS: `{ message }`), untuk ditampilkan apa adanya. */
export function errorText(e: unknown): string {
  if (e instanceof HttpErrorResponse) {
    const m = (e.error as { message?: unknown } | null)?.message;
    if (Array.isArray(m)) return m.join(', ');
    if (typeof m === 'string') return m;
    if (e.status === 0) return 'Server tidak terjangkau';
    return `${e.status} ${e.statusText}`;
  }
  return e instanceof Error ? e.message : String(e);
}

/** Klien REST tipis; semua panggilan mengembalikan Promise. */
@Injectable({ providedIn: 'root' })
export class Api {
  private readonly http = inject(HttpClient);

  private p<T>(o: Observable<T>): Promise<T> {
    return firstValueFrom(o);
  }
  get<T>(path: string, params?: Record<string, string | number | undefined>) {
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(params ?? {})) if (v !== undefined && v !== '') clean[k] = String(v);
    return this.p(this.http.get<T>(BASE + path, { params: clean }));
  }
  post<T>(path: string, body: unknown = {}) {
    return this.p(this.http.post<T>(BASE + path, body));
  }
  put<T>(path: string, body: unknown) {
    return this.p(this.http.put<T>(BASE + path, body));
  }
  patch<T>(path: string, body: unknown) {
    return this.p(this.http.patch<T>(BASE + path, body));
  }
  delete<T>(path: string) {
    return this.p(this.http.delete<T>(BASE + path));
  }

  // Auth
  setupStatus = () => this.get<{ needsSetup: boolean }>('/setup/status');
  setup = (email: string, password: string, apiKey: string) => this.post<{ id: number; email: string }>('/setup', { email, password, apiKey });
  login = (email: string, password: string) => this.post<{ ok: true }>('/auth/login', { email, password });
  logout = () => this.post<{ ok: true }>('/auth/logout');
  me = () => this.get<{ id: number; email: string }>('/auth/me');

  // Inbox
  chats = (q: { sessionId?: string; before?: string; limit?: number; filter?: ChatFilter; q?: string }) => this.get<ChatListItem[]>('/chats', q);
  chat = (id: number) => this.get<Chat>(`/chats/${id}`);
  messages = (id: number, q: { before?: string; after?: string; around?: string; ai?: 1 } = {}) => this.get<Message[]>(`/chats/${id}/messages`, q);
  searchMessages = (q: { q: string; sessionId?: string; before?: string; ai?: 1; limit?: number }) => this.get<SearchHit[]>('/chats/search', q);
  sendFile = (id: number, file: File, caption: string) => {
    const f = new FormData();
    f.append('file', file, file.name);
    if (caption) f.append('caption', caption);
    return this.post<Message>(`/chats/${id}/attachments`, f);
  };
  updateContact = (id: number, body: { name?: string; role?: string; notes?: string }) => this.patch<Chat>(`/chats/${id}/contact`, body);
  markRead = (id: number) => this.post<{ ok: true }>(`/chats/${id}/read`);
  send = (id: number, text: string) => this.post<Message>(`/chats/${id}/messages`, { text });
  pause = (id: number, body: { minutes?: number; indefinite?: boolean }) => this.post<Chat>(`/chats/${id}/pause`, body);
  resume = (id: number) => this.post<Chat>(`/chats/${id}/resume`);
  updateChat = (id: number, body: { allowlisted?: boolean; blocked?: boolean; pauseMinutes?: number; personaId?: number | null }) => this.patch<Chat>(`/chats/${id}`, body);

  // Sesi
  sessions = () => this.get<WaSession[]>('/sessions');
  createSession = (id: string, name: string) => this.post<WaSession>('/sessions', { id, name });
  deleteSession = (id: string, confirmName: string) =>
    firstValueFrom(this.http.delete<{ ok: true; chats: number; messages: number }>(`${BASE}/sessions/${id}`, { body: { confirmName } }));
  link = (id: string, pairingPhone?: string) => this.post<{ ok: true }>(`/sessions/${id}/link`, pairingPhone ? { pairingPhone } : {});
  restart = (id: string) => this.post<{ ok: true }>(`/sessions/${id}/restart`);
  logoutSession = (id: string) => this.post<{ ok: true }>(`/sessions/${id}/logout`);
  disable = (id: string) => this.post<{ ok: true }>(`/sessions/${id}/disable`);
  updateSession = (id: string, body: { name?: string; aiEnabled?: boolean; personaId?: number; activeHours?: ActiveHours | null }) =>
    this.patch<WaSession>(`/sessions/${id}`, body);
  groups = (id: string, refresh = false) => this.get<GroupInfo[]>(`/sessions/${id}/groups`, { refresh: refresh ? 1 : undefined });

  // Aturan balas
  ruleContacts = (sessionId?: string) => this.get<Contact[]>('/rules/contacts', { sessionId });
  addRuleContact = (body: { sessionId: string; phone: string; name?: string; allowlisted?: boolean; blocked?: boolean; trusted?: boolean }) =>
    this.post<Contact>('/rules/contacts', body);
  updateRuleContact = (id: number, body: Partial<Pick<Contact, 'allowlisted' | 'blocked' | 'trusted' | 'name' | 'accessLevel'>>) =>
    this.patch<Contact>(`/rules/contacts/${id}`, body);
  clearRuleContact = (id: number) => this.delete<Contact>(`/rules/contacts/${id}`);
  ruleGroups = (sessionId?: string) => this.get<Chat[]>('/rules/groups', { sessionId });
  setRuleGroup = (body: { sessionId: string; groupJid: string; title?: string; allowlisted?: boolean; blocked?: boolean }) =>
    this.post<Chat>('/rules/groups', body);

  // Persona
  personas = () => this.get<Persona[]>('/personas');
  updatePersona = (id: number, name: string, content: PersonaContent) => this.put<Persona>(`/personas/${id}`, { name, content });

  createPersona = (name: string, content: PersonaContent) => this.post<Persona>('/personas', { name, content });
  deletePersona = (id: number) => this.delete<{ ok: true }>(`/personas/${id}`);
  personaVersions = (id: number) => this.get<PersonaVersion[]>(`/personas/${id}/versions`);
  restorePersona = (id: number, version: number) => this.post<Persona>(`/personas/${id}/restore`, { version });
  testPersona = (payload: { name: string; content: PersonaContent; messages: { role: 'user' | 'assistant'; text: string }[]; toolSessionId?: string }, file?: File | null) => {
    const f = new FormData();
    f.append('payload', JSON.stringify(payload));
    if (file) f.append('file', file, file.name);
    return this.post<TestResult>('/personas/test', f);
  };

  // Aplikasi sekolah dan persetujuan
  schools = () => this.get<SchoolConnection[]>('/school-connections');
  createSchool = (body: { name: string; baseUrl: string; username: string; password: string; sessionId?: string; guide?: string }) => this.post<SchoolConnection>('/school-connections', body);
  updateSchool = (id: number, body: Partial<Pick<SchoolConnection, 'name' | 'baseUrl' | 'username' | 'guide' | 'enabled'>> & { password?: string; sessionId?: string | null }) =>
    this.patch<SchoolConnection>(`/school-connections/${id}`, body);
  deleteSchool = (id: number) => this.delete<{ ok: true }>(`/school-connections/${id}`);
  testSchool = (id: number) => this.post<SchoolTest>(`/school-connections/${id}/test`);
  actions = (openOnly = false) => this.get<PendingAction[]>('/actions', { open: openOnly ? 1 : undefined });
  actionLog = () => this.get<ActionLog[]>('/actions/log');
  editAction = (id: number, body: PaymentEdit) => this.patch<PendingAction>(`/actions/${id}`, body);
  approveAction = (id: number, code: string) => this.post<PendingAction>(`/actions/${id}/approve`, { code });
  rejectAction = (id: number) => this.post<PendingAction>(`/actions/${id}/reject`);
  recheckAction = (id: number) => this.post<PendingAction>(`/actions/${id}/recheck`);

  // Pengaturan, biaya, kesehatan
  settings = () => this.get<Setting[]>('/settings');
  setSetting = (key: string, value: unknown) => this.put<Setting>(`/settings/${encodeURIComponent(key)}`, { value });
  costs = () => this.get<CostSummary>('/costs/summary');
  health = () => this.get<HealthDetail>('/health/detail');
}
