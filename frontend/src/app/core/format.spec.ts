import { actionStatus, fileSize, mediaUrl, reactionSummary, searchSnippet, ackMark, chatTitle, messagePreview, needsHumanText, pauseLabel, pauseState, phoneFromJid, senderBadge, timeLabel } from './format';

describe('senderBadge', () => {
  it('membedakan keempat jenis pengirim', () => {
    expect(senderBadge('contact').label).toBe('Kontak');
    expect(senderBadge('ai', 'Akira').label).toBe('AI Akira');
    expect(senderBadge('ai').label).toBe('AI');
    expect(senderBadge('human_web').label).toBe('Anda (web)');
    expect(senderBadge('human_phone').label).toBe('Anda (HP)');
  });
  it('kelas warna berbeda per jenis', () => {
    const cls = new Set((['contact', 'ai', 'human_web', 'human_phone'] as const).map((t) => senderBadge(t).cls));
    expect(cls.size).toBe(4);
  });
});

describe('pauseState', () => {
  const now = Date.parse('2026-12-13T10:00:00Z');
  it('tidak dijeda tanpa waktu jeda', () => {
    expect(pauseState({ aiPausedUntil: null, aiPausedIndefinitely: false }, now)).toEqual({ paused: false });
  });
  it('jeda tanpa batas', () => {
    expect(pauseState({ aiPausedUntil: null, aiPausedIndefinitely: true }, now)).toEqual({ paused: true, indefinite: true });
  });
  it('hitung mundur dibulatkan ke atas', () => {
    expect(pauseState({ aiPausedUntil: '2026-12-13T10:41:30Z', aiPausedIndefinitely: false }, now)).toEqual({ paused: true, indefinite: false, minutesLeft: 42 });
  });
  it('jeda yang sudah lewat dianggap aktif lagi', () => {
    expect(pauseState({ aiPausedUntil: '2026-12-13T09:59:00Z', aiPausedIndefinitely: false }, now)).toEqual({ paused: false });
  });
  it('label jam dan menit', () => {
    expect(pauseLabel({ paused: true, indefinite: false, minutesLeft: 42 })).toBe('AI dijeda 42 mnt');
    expect(pauseLabel({ paused: true, indefinite: false, minutesLeft: 90 })).toBe('AI dijeda 1 j 30 mnt');
    expect(pauseLabel({ paused: false })).toBe('');
  });
});

describe('ackMark', () => {
  it('memetakan nilai ack', () => {
    expect(ackMark(-1).title).toBe('Gagal terkirim');
    expect(ackMark(1).icon).toBe('✓');
    expect(ackMark(2)).toEqual({ icon: '✓✓', title: 'Diterima', read: false });
    expect(ackMark(4).read).toBe(true);
  });
});

describe('phoneFromJid dan chatTitle', () => {
  it('memformat nomor Indonesia', () => {
    expect(phoneFromJid('628123456789@s.whatsapp.net')).toBe('+62 812-3456-789');
    expect(phoneFromJid('6281234567890:2@s.whatsapp.net')).toBe('+62 812-3456-7890');
  });
  it('LID tanpa sufiks', () => {
    expect(phoneFromJid('100000000000001@lid')).toBe('100000000000001');
  });
  it('judul chat: nama kontak, lalu pushName, lalu nomor', () => {
    const base = { type: 'private' as const, title: null, remoteJid: '1@lid' };
    const contact = { name: null, pushName: 'Fikri', phoneJid: '628123456789@s.whatsapp.net' } as never;
    expect(chatTitle({ ...base, contact })).toBe('Fikri');
    expect(chatTitle({ ...base, contact: null })).toBe('1');
    expect(chatTitle({ type: 'group', title: 'Pembayaran', remoteJid: 'x@g.us', contact: null })).toBe('Pembayaran');
  });
});

describe('needsHumanText', () => {
  it('menerjemahkan kode alasan', () => {
    expect(needsHumanText('escalation:komplain')).toBe('kata kunci eskalasi "komplain"');
    expect(needsHumanText('budget_exceeded')).toBe('anggaran habis');
    expect(needsHumanText('payment_proof')).toBe('bukti pembayaran perlu diperiksa');
    expect(needsHumanText(null)).toBe('-');
    expect(needsHumanText('lain')).toBe('lain');
  });
});

describe('messagePreview dan timeLabel', () => {
  it('media tanpa teks diberi label', () => {
    expect(messagePreview({ text: null, messageType: 'imageMessage' })).toBe('📷 Foto');
    expect(messagePreview({ text: 'halo', messageType: 'conversation' })).toBe('halo');
  });
  it('jam WIB hari ini tanpa tanggal', () => {
    const now = new Date('2026-12-13T08:00:00Z');
    expect(timeLabel('2026-12-13T07:05:00Z', now)).toBe('14.05');
    expect(timeLabel('2026-12-12T07:05:00Z', now)).toContain('12');
  });
});

describe('media dan pencarian (Fase 2)', () => {
  it('mediaUrl', () => {
    expect(mediaUrl('7')).toBe('/api/media/7');
    expect(mediaUrl('7', { hd: true, download: true })).toBe('/api/media/7?variant=hd&download=1');
  });
  it('fileSize', () => {
    expect([fileSize(null), fileSize(100), fileSize(2048), fileSize(1.5 * 1024 * 1024)]).toEqual(['', '1 KB', '2 KB', '1.5 MB']);
  });
  it('reactionSummary menggabung emoji yang sama', () => {
    expect(reactionSummary({ a: '👍', b: '👍', me: '❤️' })).toBe('👍 2 ❤️');
    expect(reactionSummary(null)).toBe('');
  });
  it('searchSnippet menampilkan bagian yang cocok di pesan panjang', () => {
    const s = searchSnippet(`${'x'.repeat(200)} Jadwal Ujian ${'y'.repeat(200)}`, 'jadwal');
    expect(s.startsWith('…')).toBe(true);
    expect(s).toContain('Jadwal Ujian');
    expect(searchSnippet('pendek jadwal', 'jadwal')).toBe('pendek jadwal');
  });
});

describe('actionStatus', () => {
  it('hasil yang belum pasti tidak tampil sebagai tercatat', () => {
    expect(actionStatus('done')).toEqual({ label: 'Tercatat', cls: 'st-ok' });
    expect(actionStatus('unknown')).toEqual({ label: 'Belum pasti', cls: 'st-bad' });
    expect(actionStatus('baru').label).toBe('baru');
  });
});
