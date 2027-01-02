import { Injectable, Logger } from '@nestjs/common';
import type { SchoolConnection } from '@prisma/client';
import type { ToolCall, ToolDef } from '../agent/llm-provider';
import { AuditService } from '../common/audit.service';
import { SettingsService } from '../settings/settings.service';
import { ActionsService } from './actions.service';
import { fill, READ_TOOLS, today, toolDefs, ToolError, type ToolName, trimBills, trimReport, trimStudents, WRITE_TOOLS } from './school-tools';
import { SchoolError, SchoolService } from './school.service';

export interface ToolContact { accessLevel: string; trusted: boolean; blocked: boolean }
export interface Toolset {
  connection: SchoolConnection;
  sessionId: string;
  chatId: number;
  names: readonly ToolName[];
  defs: ToolDef[];
  canWrite: boolean;
  /** Bagian system prompt tentang tool, termasuk panduan koneksi (FR-K11). */
  prompt: string;
}
export interface ToolOutcome { content: string; isError: boolean; proposal?: string }

/** Tool yang boleh dipakai; fungsi murni supaya aturannya mudah diuji (PRD § Aturan akses tool). */
export function allowedTools(chatType: string, c: ToolContact | null): readonly ToolName[] {
  if (chatType !== 'private' || !c || c.blocked) return []; // FR-K12
  if (c.accessLevel === 'read_write' && c.trusted) return [...READ_TOOLS, ...WRITE_TOOLS];
  return c.accessLevel === 'read' || c.accessLevel === 'read_write' ? READ_TOOLS : [];
}

@Injectable()
export class ToolsService {
  private readonly log = new Logger(ToolsService.name);

  constructor(
    private readonly settings: SettingsService,
    private readonly school: SchoolService,
    private readonly actions: ActionsService,
    private readonly audit: AuditService,
  ) {}

  private build(connection: SchoolConnection, sessionId: string, chatId: number, names: readonly ToolName[]): Toolset {
    const canWrite = names.includes('catat_pembayaran');
    const prompt = [
      fill(this.settings.str('prompt.tools'), { hari_ini: today(this.settings.str('hours.timezone')), sekolah: connection.name }),
      canWrite ? this.settings.str('prompt.tools_write') : '',
      connection.guide.trim() ? `${this.settings.str('prompt.tools_guide_header')}\n${connection.guide.trim()}` : '',
    ].filter(Boolean).join('\n');
    return { connection, sessionId, chatId, names, canWrite, prompt, defs: toolDefs(names, this.settings.get('tools.descriptions')) };
  }

  async forChat(chat: { id: number; type: string; sessionId: string; contact: ToolContact | null }): Promise<Toolset | null> {
    const names = allowedTools(chat.type, chat.contact);
    if (!names.length) return null;
    const connection = await this.school.forSession(chat.sessionId);
    return connection ? this.build(connection, chat.sessionId, chat.id, names) : null;
  }

  /** Ruang uji (FR-F4): tool ditawarkan ke model tetapi tidak pernah dijalankan. */
  async forTest(sessionId: string): Promise<Toolset | null> {
    const connection = await this.school.forSession(sessionId);
    return connection ? this.build(connection, sessionId, 0, [...READ_TOOLS, ...WRITE_TOOLS]) : null;
  }

  /** Jalankan satu panggilan. `attachments` = lampiran yang benar-benar dilihat model pada panggilan ini. */
  async run(t: Toolset, call: ToolCall, attachments: ReadonlyMap<string, bigint>): Promise<ToolOutcome> {
    const started = Date.now();
    let out: ToolOutcome;
    let error: string | undefined;
    try {
      out = await this.dispatch(t, call, attachments);
    } catch (e) {
      const known = e instanceof ToolError || e instanceof SchoolError;
      error = (e as Error).message;
      if (!known) this.log.error(`tool ${call.name}: ${error}`, (e as Error).stack);
      out = { content: known ? error : 'Tool gagal karena kesalahan sistem', isError: true };
    }
    // FR-K8
    await this.audit.record('ai', 'tool.called', { chatId: t.chatId, sessionId: t.sessionId, tool: call.name, params: call.input, status: out.isError ? 'error' : 'ok', error, ms: Date.now() - started });
    return out;
  }

  private async dispatch(t: Toolset, call: ToolCall, attachments: ReadonlyMap<string, bigint>): Promise<ToolOutcome> {
    // Model bisa menyebut tool yang tidak ditawarkan; izin dicek lagi di sini.
    if (!(t.names as readonly string[]).includes(call.name)) throw new ToolError('Tool ini tidak diizinkan untuk kontak ini');
    const input = (call.input && typeof call.input === 'object' ? call.input : {}) as Record<string, unknown>;
    const text = (k: string) => (typeof input[k] === 'string' ? (input[k] as string).trim().slice(0, 100) : '');
    const json = (v: unknown): ToolOutcome => ({ content: JSON.stringify(v), isError: false });
    switch (call.name as ToolName) {
      case 'cari_siswa': {
        const q = text('kata_kunci');
        if (q.length < 3) throw new ToolError('kata_kunci minimal 3 huruf');
        return json(trimStudents(await this.school.searchStudents(t.connection, q)));
      }
      case 'cek_tagihan_siswa': {
        if (!text('siswa_id')) throw new ToolError('siswa_id wajib diisi');
        return json(trimBills(await this.school.bills(t.connection, text('siswa_id'), text('tahun_ajaran') || undefined)));
      }
      case 'rekap_keuangan': {
        const tahun = text('tahun_ajaran') || undefined;
        const bulan = typeof input.bulan === 'number' && Number.isInteger(input.bulan) && input.bulan >= 1 && input.bulan <= 12 ? input.bulan : undefined;
        const [kpi, classes] = await Promise.all([this.school.kpi(t.connection, { tahun_ajaran: tahun, bulan }), this.school.classReport(t.connection, tahun)]);
        return json(trimReport(kpi, classes));
      }
      case 'catat_pembayaran': {
        const mediaId = attachments.get(String(input.lampiran_id ?? '').replace(/\D/g, ''));
        if (!mediaId) throw new ToolError('lampiran_id tidak ditemukan di chat ini; minta kontak mengirim ulang buktinya');
        const { text: proposal } = await this.actions.proposePayment({ sessionId: t.sessionId, chatId: t.chatId, connection: t.connection }, input, mediaId);
        return { content: 'Usulan dibuat; sistem mengirim ringkasan dan kode persetujuan ke kontak. Pembayaran BELUM dicatat.', isError: false, proposal };
      }
    }
  }
}
