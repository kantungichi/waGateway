/**
 * Pembeda pengirim (PRD § D). Fase 0 hanya membedakan tiga sumber;
 * `ai` vs `human_web` dibedakan di Fase 1 dari siapa yang memanggil kirim.
 */
export type SenderType = 'contact' | 'backend' | 'human_phone';

export function classifySender(
  key: { id?: string | null; fromMe?: boolean | null },
  sentByBackend: (id: string) => boolean,
): SenderType {
  if (!key.fromMe) return 'contact';
  if (key.id && sentByBackend(key.id)) return 'backend';
  return 'human_phone';
}
