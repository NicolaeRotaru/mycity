import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fintoAdmin, nuovoDatabase, type DatabaseFinto } from './aiuti/onda3-r11-finta-iscrizione';

/**
 * ONDA 3 · R11-002 — SU UN PREVENTIVO CHIUSO DA NICOLA NON SI RISPONDE «HA GIÀ ACCETTATO».
 *
 * Il difetto: un link con stato diverso da «aperto» faceva rispondere `gia-con-accesso` a `iscriviAttivita`,
 * e il pulsante dell'agente lo traduceva sempre «ha già accettato il preventivo: è già su MyCity». Su un
 * preventivo CHIUSO da Nicola non è vero: il titolare non è dentro. Qui la strada vera (rotta del pulsante →
 * lib/agenzia/nuova-attivita.ts → finto database):
 *  · preventivo chiuso → `perche: 'preventivo-chiuso'` (il motivo resta `gia-con-accesso`, così il modulo 12 che
 *    legge solo quello resta a 409), e il pulsante risponde 409 «l'ha chiuso Nicola», mai «già accettato»;
 *  · preventivo accettato → resta `gia-con-accesso` e il suo messaggio;
 *  · in nessuno dei due casi nasce un secondo negozio.
 */

const stato = vi.hoisted(() => ({ db: null as unknown as DatabaseFinto, lavoro: null as null | Record<string, unknown> }));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/env', () => ({ env: { appUrl: () => 'https://www.mycity-marketplace.com' } }));
vi.mock('@/lib/agenti/rotta', () => ({
  conAgente: (_f: unknown, gestore: (c: Record<string, unknown>) => unknown) => (req: Request) =>
    gestore({ req, email: 'agente@esempio.it', profile: { role: 'seller' }, user: { id: 'u1' } }),
}));
vi.mock('@/lib/agenti/n8n', () => ({ leggiLavoro: async () => stato.lavoro }));
vi.mock('@/lib/agenzia/dopo-iscrizione', () => ({ avviaDopoLIscrizione: vi.fn() }));
vi.mock('@/lib/stripe/webhook/comune', () => ({ notifyAdmins: vi.fn(async () => undefined) }));
vi.mock('@/lib/agenzia/abbonamento-contanti', () => ({
  sbloccaInContanti: vi.fn(async () => ({ esito: 'sbloccata', fascia: 'business' })),
  sbloccoRiuscito: () => true,
  segnaLaSceltaSulPreventivo: vi.fn(async () => true),
}));
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => fintoAdmin(stato.db) }));

const { POST } = await import('@/app/api/agente/aggiungi/route');
const { emailDiSistema, iscriviAttivita } = await import('@/lib/agenzia/nuova-attivita');

const LAVORO = '11111111-2222-4333-8444-555555555555';
const premi = () =>
  (POST as unknown as (r: Request) => Promise<Response>)(
    new Request('http://localhost/api/agente/aggiungi', { method: 'POST', body: JSON.stringify({ lavoro: LAVORO, fascia: 'business', servizi: ['sito_web'] }) }),
  );

const ATTIVITA = { tipo: 'nuova-attivita' as const, nome: 'Bar Sport', citta: 'Piacenza', indirizzo: 'Via Roma 1' };
const ID = '00000000-0000-4000-8000-000000000042';

/** Un negozio iscritto dal sito (email finta, segno), col suo preventivo nello stato dato. */
function negozioCol(statoDelLink: 'chiuso' | 'accettato') {
  const finta = emailDiSistema(ATTIVITA);
  stato.db.utenti.push({ id: ID, email: statoDelLink === 'accettato' ? 'titolare@bar.it' : finta, app_metadata: { email_di_sistema: finta } });
  stato.db.profili.set(ID, { id: ID, role: 'seller', is_approved: false, approval_status: statoDelLink === 'accettato' ? 'pending' : null, store_name: 'Bar Sport', city: 'Piacenza', store_address: 'Via Roma 1, Piacenza' });
  stato.db.link.push({ seller_id: ID, codice: 'a'.repeat(64), stato: statoDelLink, creato_il: '2026-11-29T10:00:00.000Z' });
}

beforeEach(() => {
  stato.db = nuovoDatabase();
  stato.lavoro = { stato: 'pronta', venditore: 'agente@esempio.it', risultato: {}, prima: { nome: 'Bar Sport', tipo: 'Bar', citta: 'Piacenza', indirizzo: 'Via Roma 1, Piacenza', campi: [] } };
});

describe('R11-002 — preventivo chiuso da Nicola', () => {
  it('iscriviAttivita dice perché: «preventivo chiuso», e non crea un secondo negozio', async () => {
    negozioCol('chiuso');
    const esito = await iscriviAttivita(fintoAdmin(stato.db), ATTIVITA);
    expect(esito).toMatchObject({ ok: false, motivo: 'gia-con-accesso', perche: 'preventivo-chiuso' });
    expect(stato.db.creati).toHaveLength(0);
  });

  it('il pulsante risponde 409 dicendo che l ha chiuso Nicola, mai «ha già accettato»', async () => {
    negozioCol('chiuso');
    const r = await premi();
    expect(r.status).toBe(409);
    const messaggio = ((await r.json()) as { error: { message: string } }).error.message;
    expect(messaggio).toContain('chiuso Nicola');
    expect(messaggio).not.toMatch(/già accettato|è già su MyCity/);
    expect(stato.db.creati).toHaveLength(0);
  });

  it('un preventivo accettato resta «ha già accettato»', async () => {
    negozioCol('accettato');
    const esito = await iscriviAttivita(fintoAdmin(stato.db), ATTIVITA);
    expect(esito).toMatchObject({ ok: false, motivo: 'gia-con-accesso' });
    expect(esito).not.toHaveProperty('perche');
    const r = await premi();
    expect(r.status).toBe(409);
    expect(((await r.json()) as { error: { message: string } }).error.message).toContain('ha già accettato il preventivo');
    expect(stato.db.creati).toHaveLength(0);
  });
});
