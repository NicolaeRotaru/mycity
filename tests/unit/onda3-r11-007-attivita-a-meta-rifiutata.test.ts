import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fintoAdmin, nuovoDatabase, type DatabaseFinto } from './aiuti/onda3-r11-finta-iscrizione';

/**
 * ONDA 3 · R11-007 — UN'ATTIVITÀ RIMASTA A METÀ E RIFIUTATA IN ADMIN NON «HA GIÀ ACCETTATO IL PREVENTIVO».
 *
 * Un'iscrizione fermata a metà lascia l'utente (email finta, bloccato) e il profilo «in attesa» che nasce con
 * lui, senza link: in Admin → Utenti compare fra i venditori da approvare. Se Nicola lo rifiuta, il nuovo invio
 * rispondeva «ha già accettato il preventivo», che non è vero. Qui la strada vera (rotta del pulsante →
 * lib/agenzia/nuova-attivita.ts → finto database):
 *  · rifiutata → `perche: 'rifiutata'`, il pulsante dice che l'ha rifiutata Nicola, mai «già accettato»;
 *    non si riscrive niente e non nasce un altro negozio (la scelta di Nicola resta);
 *  · ancora «in attesa» → si finisce come prima (nasce il link, `nuova`).
 */

const stato = vi.hoisted(() => ({ db: null as unknown as DatabaseFinto }));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/env', () => ({ env: { appUrl: () => 'https://www.mycity-marketplace.com' } }));
vi.mock('@/lib/agenti/rotta', () => ({
  conAgente: (_f: unknown, gestore: (c: Record<string, unknown>) => unknown) => (req: Request) =>
    gestore({ req, email: 'agente@esempio.it', profile: { role: 'seller' }, user: { id: 'u1' } }),
}));
vi.mock('@/lib/agenti/n8n', () => ({
  leggiLavoro: async () => ({ stato: 'pronta', venditore: 'agente@esempio.it', risultato: {}, prima: { nome: 'Bar Sport', tipo: 'Bar', citta: 'Piacenza', indirizzo: 'Via Roma 1', campi: [] } }),
}));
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

const premi = () =>
  (POST as unknown as (r: Request) => Promise<Response>)(
    new Request('http://localhost/api/agente/aggiungi', { method: 'POST', body: JSON.stringify({ lavoro: '11111111-2222-4333-8444-555555555555', fascia: 'business', servizi: ['sito_web'] }) }),
  );

const ATTIVITA = { tipo: 'nuova-attivita' as const, nome: 'Bar Sport', citta: 'Piacenza', indirizzo: 'Via Roma 1' };
const ID = '00000000-0000-4000-8000-000000000077';

/** L'iscrizione fermata a metà: utente bloccato con l'email finta, profilo del grilletto, nessun link. */
function rimastaAMeta(approval_status: 'pending' | 'rejected') {
  const finta = emailDiSistema(ATTIVITA);
  stato.db.utenti.push({ id: ID, email: finta, app_metadata: { email_di_sistema: finta }, banned_until: new Date(Date.now() + 86_400_000 * 365).toISOString() });
  stato.db.profili.set(ID, { id: ID, role: 'seller', is_approved: false, approval_status, ...(approval_status === 'rejected' ? { rejection_reason: 'profilo vuoto' } : {}) });
}

beforeEach(() => {
  stato.db = nuovoDatabase();
});

describe('R11-007 — attività rimasta a metà e rifiutata in Admin', () => {
  it('iscriviAttivita dice «rifiutata», non riscrive il profilo e non crea un altro negozio', async () => {
    rimastaAMeta('rejected');
    const esito = await iscriviAttivita(fintoAdmin(stato.db), ATTIVITA);
    expect(esito).toMatchObject({ ok: false, motivo: 'gia-con-accesso', perche: 'rifiutata' });
    expect(stato.db.profili.get(ID)).toMatchObject({ approval_status: 'rejected' });
    expect(stato.db.profili.get(ID)).not.toHaveProperty('store_name');
    expect(stato.db.link).toHaveLength(0);
    expect(stato.db.creati).toHaveLength(0);
  });

  it('il pulsante risponde 409 dicendo che l ha rifiutata Nicola, mai «ha già accettato»', async () => {
    rimastaAMeta('rejected');
    const r = await premi();
    expect(r.status).toBe(409);
    const messaggio = ((await r.json()) as { error: { message: string } }).error.message;
    expect(messaggio).toContain('Nicola ha rifiutato');
    expect(messaggio).not.toMatch(/già accettato|è già su MyCity/);
  });

  it('ancora «in attesa», l iscrizione rimasta a metà si finisce come prima', async () => {
    rimastaAMeta('pending');
    const esito = await iscriviAttivita(fintoAdmin(stato.db), ATTIVITA);
    expect(esito).toMatchObject({ ok: true, id: ID, nuova: true });
    expect(stato.db.link).toHaveLength(1);
    expect(stato.db.profili.get(ID)).toMatchObject({ store_name: 'Bar Sport', approval_status: null });
  });
});
