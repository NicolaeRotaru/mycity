import type { LetturaFondamenta } from '@/lib/digitalizzazione/leggi-fondamenta';
import type { NumeriDichiarati } from '@/lib/digitalizzazione/fondamenta';

/**
 * Le due chiamate del riquadro «La tua attività su 12 voci» a /api/seller/dodici-voci (4/12/2026).
 * Come leggiLavoroConsegnato: un tempo massimo, perché una rotta lenta non tenga fermo il pannello.
 */

export const CHIAVE_DODICI_VOCI = ['seller', 'dodici-voci'] as const;

export async function leggiFondamentaDelNegozio(): Promise<LetturaFondamenta> {
  const r = await fetch('/api/seller/dodici-voci', { cache: 'no-store', signal: AbortSignal.timeout(5_000) });
  const corpo = (await r.json().catch(() => null)) as { ok?: boolean; data?: LetturaFondamenta } | null;
  if (!r.ok || !corpo?.ok || !corpo.data) throw new Error('Non sono riuscito a leggere i tuoi numeri.');
  return corpo.data;
}

export class ErroreNumeri extends Error {
  constructor(messaggio: string, public errori: Partial<Record<keyof NumeriDichiarati, string>> = {}) {
    super(messaggio);
  }
}

export async function salvaNumeriDichiarati(numeri: NumeriDichiarati): Promise<void> {
  const r = await fetch('/api/seller/dodici-voci', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(numeri),
    signal: AbortSignal.timeout(10_000),
  });
  const corpo = (await r.json().catch(() => null)) as
    | { ok?: boolean; error?: { message?: string; details?: { errori?: Partial<Record<keyof NumeriDichiarati, string>> } } }
    | null;
  if (!r.ok || !corpo?.ok) throw new ErroreNumeri(corpo?.error?.message ?? 'Non sono riuscito a salvare.', corpo?.error?.details?.errori ?? {});
}
