import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * 28/11/2026 (onda3, cucitura B) — R11-002: IL MODULO 12 NON DICE «HA GIÀ ACCETTATO» A UN PREVENTIVO CHIUSO.
 *
 * R11 ha fatto dire a iscriviAttivita PERCHÉ un'attività non si riscrive (`perche: 'preventivo-chiuso'`
 * quando il preventivo l'ha chiuso Nicola), e il pulsante dell'agente lo dice già. La rotta del modulo
 * 12 (POST /api/agenzia/nuova-attivita, chiamata da n8n) rispondeva ancora «Questa attività ha già
 * accettato il preventivo»: falso, il negozio non è su MyCity. Qui:
 *  · preventivo chiuso → 409, codice GIA_ATTIVA (n8n lo legge già e non ritenta), il messaggio dice
 *    che l'ha chiuso Nicola e il corpo porta `perche: 'preventivo-chiuso'`;
 *  · attività che ha davvero accettato → 409, «ha già accettato», `perche: 'accettato'`.
 */

const esito = vi.hoisted(() => ({ valore: null as unknown }));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/api/porta-col-segreto', () => ({ portaColSegreto: async () => null }));
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => ({}) }));
vi.mock('@/lib/agenzia/dopo-iscrizione', () => ({ avviaDopoLIscrizione: vi.fn() }));
vi.mock('@/lib/agenzia/nuova-attivita', async (originale) => {
  const vero = await originale<typeof import('@/lib/agenzia/nuova-attivita')>();
  return { ...vero, iscriviAttivita: async () => esito.valore };
});

const { POST } = await import('@/app/api/agenzia/nuova-attivita/route');

const BAR = { tipo: 'nuova-attivita', nome: 'Bar Prova', tipo_attivita: 'bar', citta: 'Piacenza', indirizzo: 'Via Roma 1' };
const chiama = async () => {
  const r = await POST(new Request('http://localhost/api/agenzia/nuova-attivita', { method: 'POST', body: JSON.stringify(BAR) }));
  return { status: r.status, corpo: (await r.json()) as { ok: boolean; error?: { code?: string; message?: string; perche?: string } } };
};

beforeEach(() => {
  esito.valore = null;
});

describe('onda3 cucitura R11-002 · il modulo 12 e il preventivo chiuso da Nicola', () => {
  it('preventivo chiuso: 409 GIA_ATTIVA, ma il messaggio dice che l’ha chiuso Nicola, non «ha già accettato»', async () => {
    esito.valore = { ok: false, motivo: 'gia-con-accesso', perche: 'preventivo-chiuso', dettaglio: 'preventivo chiuso da Nicola' };
    const r = await chiama();
    expect(r.status).toBe(409);
    expect(r.corpo.error?.code).toBe('GIA_ATTIVA');
    expect(r.corpo.error?.message).not.toMatch(/già accettato/);
    expect(r.corpo.error?.message).toMatch(/chiuso Nicola/);
    expect(r.corpo.error?.message).toMatch(/non è su MyCity/);
    expect(r.corpo.error?.perche).toBe('preventivo-chiuso');
  });

  it('chi ha davvero accettato: 409 GIA_ATTIVA con «ha già accettato», perche «accettato»', async () => {
    esito.valore = { ok: false, motivo: 'gia-con-accesso' };
    const r = await chiama();
    expect(r.status).toBe(409);
    expect(r.corpo.error?.code).toBe('GIA_ATTIVA');
    expect(r.corpo.error?.message).toMatch(/ha già accettato il preventivo/);
    expect(r.corpo.error?.perche).toBe('accettato');
  });
});
