/**
 * Pembeda pengirim (PRD § D).
 * Gateway hanya tahu tiga sumber (`GatewaySender`); `ai` vs `human_web`
 * dicatat oleh backend saat mengirim, karena baris pesan dibuat SEBELUM
 * `sendMessage` dipanggil.
 */
export type GatewaySender = 'contact' | 'backend' | 'human_phone';
export type SenderType = 'contact' | 'ai' | 'human_web' | 'human_phone';

export function classifySender(
  key: { id?: string | null; fromMe?: boolean | null },
  sentByBackend: (id: string) => boolean,
): GatewaySender {
  if (!key.fromMe) return 'contact';
  if (key.id && sentByBackend(key.id)) return 'backend';
  return 'human_phone';
}

/**
 * Jenis pengirim final untuk pesan dari event upsert.
 * `stored` = sender_type baris yang sudah dicatat backend untuk ID ini (bila ada).
 * Pesan fromMe yang tidak dikenal backend (juga setelah restart) = HP.
 */
export function resolveSenderType(gateway: GatewaySender, stored: SenderType | undefined): SenderType {
  if (stored) return stored;
  if (gateway === 'contact') return 'contact';
  return 'human_phone';
}
