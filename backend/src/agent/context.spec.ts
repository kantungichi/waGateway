import { toAnthropicMessages } from './anthropic.provider';
import { buildTurns, type ContentBlock, prependSummary, type PromptLabels, trimHistory } from './prompt-builder';

const labels = { staff_prefix: '[Dibalas admin]', group_sender: '[{sender}] {text}', media: { image: '[gambar]', document: '[dokumen]', other: '[media]' } } as unknown as PromptLabels;
const opts = { labels, signature: '-Akira', isGroup: false };
const img: ContentBlock = { type: 'image', mime: 'image/jpeg', data: 'QUJD' };

describe('konteks Fase 2', () => {
  it('gambar ditaruh sebelum teksnya dan digabung dengan pesan beruntun', () => {
    const turns = buildTurns(
      [
        { senderType: 'contact', text: 'halo' },
        { senderType: 'contact', text: 'ini apa?', mediaKind: 'image', attachment: img },
      ],
      opts,
    );
    expect(turns).toEqual([{ role: 'user', content: [{ type: 'text', text: 'halo' }, img, { type: 'text', text: '[gambar] ini apa?' }] }]);
  });

  it('lampiran yang tidak terbaca memakai nama file dan keterangan', () => {
    const turns = buildTurns([{ senderType: 'contact', text: null, mediaKind: 'document', fileName: 'surat\n izin.pdf', mediaNote: '(terlalu besar)' }], opts);
    expect(turns).toEqual([{ role: 'user', content: '[dokumen] surat izin.pdf (terlalu besar)' }]);
  });

  it('lampiran dari pihak sekolah tidak pernah jadi blok di giliran assistant', () => {
    const turns = buildTurns(
      [
        { senderType: 'contact', text: 'a' },
        { senderType: 'human_web', text: null, mediaKind: 'image', attachment: img },
        { senderType: 'contact', text: 'b' },
      ],
      opts,
    );
    expect(turns[1]).toEqual({ role: 'assistant', content: '[Dibalas admin] [gambar]' });
  });

  it('ringkasan masuk ke giliran user pertama; kosong = tidak berubah', () => {
    const turns = buildTurns([{ senderType: 'contact', text: 'lanjut' }], opts);
    expect(prependSummary(turns, 'RINGKASAN', 'Budi minta jadwal')).toEqual([{ role: 'user', content: 'RINGKASAN\nBudi minta jadwal\n\nlanjut' }]);
    expect(prependSummary(turns, 'RINGKASAN', null)).toBe(turns);
  });

  it('pesan terlama dibuang bila lewat batas token, pesan yang dijawab selalu ikut', () => {
    const items = ['a', 'b', 'c', 'd'].map((c) => ({ text: c.repeat(300) })); // ±100 token per pesan
    expect(trimHistory(items, 250, 1)).toEqual(items.slice(2));
    expect(trimHistory(items, 0, 3)).toEqual(items.slice(1));
    expect(trimHistory(items, 1000, 1)).toEqual(items);
  });

  it('format Claude API: image dan document base64', () => {
    expect(toAnthropicMessages([{ role: 'user', content: [img, { type: 'pdf', data: 'UERG' }, { type: 'text', text: 'x' }] }, { role: 'assistant', content: 'y' }])).toEqual([
      {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'QUJD' } },
          { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'UERG' } },
          { type: 'text', text: 'x' },
        ],
      },
      { role: 'assistant', content: 'y' },
    ]);
  });
});
