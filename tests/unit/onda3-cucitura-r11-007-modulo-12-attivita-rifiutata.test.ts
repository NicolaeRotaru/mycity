import { describe, it, expect, vi } from 'vitest';

/**
 * 28/11/2026 (onda3, cucitura B) — R11-007: IL MODULO 12 NON DICE «HA GIÀ ACCETTATO» A UN'ATTIVITÀ RIFIUTATA.
 *
 * Un'attività rimasta a metà (il profilo «in attesa» creato alla nascita dell'utente) e rifiutata da
 * Nicola in Admin → Utenti: R11 ha fatto dire a iscriviAttivita `perche: 'rifiutata'`, e il pulsante
 * dell'agente lo dice già. La rotta del modulo 12 rispondeva ancora «ha già accettato il preventivo».
 * Qui: 409 GIA_ATTIVA (non si riscrive, n8n non ritenta), il messaggio dice che Nicola l'ha rifiutata
 * e il corpo porta `perche: 'rifiutata'`.
 */

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/api/porta-col-segreto', () => ({ portaColSegreto: async () => null }));
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => ({}) }));
vi.mock('@/lib/agenzia/dopo-iscrizione', () => ({ avviaDopoLIscrizione: vi.fn() }));
vi.mock('@/lib/agenzia/nuova-attivita', async (originale) => {
  const vero = await originale<typeof import('@/lib/agenzia/nuova-attivita')>();
  return {
    ...vero,
    iscriviAttivita: async () => ({ ok: false, motivo: 'gia-con-accesso', perche: 'rifiutata', dettaglio: 'rifiutata da Nicola in Admin → Utenti' }),
  };
});

const { POST } = await import('@/app/api/agenzia/nuova-attivita/route');

describe('onda3 cucitura R11-007 · il modulo 12 e l’attività rifiutata da Nicola', () => {
  it('409 GIA_ATTIVA, ma il messaggio dice che Nicola l’ha rifiutata, non «ha già accettato»', async () => {
    const r = await POST(
      new Request('http://localhost/api/agenzia/nuova-attivita', {
        method: 'POST',
        body: JSON.stringify({ tipo: 'nuova-attivita', nome: 'Bar Prova', tipo_attivita: 'bar', citta: 'Piacenza', indirizzo: 'Via Roma 1' }),
      }),
    );
    const corpo = (await r.json()) as { error?: { code?: string; message?: string; perche?: string } };
    expect(r.status).toBe(409);
    expect(corpo.error?.code).toBe('GIA_ATTIVA');
    expect(corpo.error?.message).not.toMatch(/già accettato/);
    expect(corpo.error?.message).toMatch(/Nicola ha rifiutato questa attività/);
    expect(corpo.error?.message).toMatch(/non è su MyCity/);
    expect(corpo.error?.perche).toBe('rifiutata');
  });
});
