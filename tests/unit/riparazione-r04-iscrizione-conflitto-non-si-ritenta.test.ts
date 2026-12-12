import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fintoAdmin, nuovoDatabase, type DatabaseFinto } from './aiuti/onda3-r11-finta-iscrizione';

/**
 * Due rifiuti che non passano mai da soli rispondevano «Riprova fra poco» (503): lo stesso negozio
 * scritto con altre maiuscole mentre il link e ancora aperto, e un account con quell'email che il
 * sito non ha creato. L'agente (e il modulo 12 di n8n) ritentavano per sempre. Adesso: 409, si scrive a Nicola.
 */

const stato = vi.hoisted(() => ({ db: null as unknown as DatabaseFinto, lavoro: {} as Record<string, unknown> }));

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
vi.mock('@/lib/api/porta-col-segreto', () => ({ portaColSegreto: async () => null }));
vi.mock('@/lib/supabase/server', () => ({ getAdminSupabase: () => fintoAdmin(stato.db) }));

const { POST } = await import('@/app/api/agente/aggiungi/route');
const { POST: POST12 } = await import('@/app/api/agenzia/nuova-attivita/route');
const { emailDiSistema, iscriviAttivita } = await import('@/lib/agenzia/nuova-attivita');

const LAVORO = '11111111-2222-4333-8444-555555555555';
const premi = () =>
  (POST as unknown as (r: Request) => Promise<Response>)(
    new Request('http://localhost/api/agente/aggiungi', { method: 'POST', body: JSON.stringify({ lavoro: LAVORO, fascia: 'business', servizi: ['sito_web'] }) }),
  );

const modulo12 = (nome: string) =>
  POST12(new Request('http://localhost/api/agenzia/nuova-attivita', {
    method: 'POST',
    body: JSON.stringify({ tipo: 'nuova-attivita', nome, tipo_attivita: 'bar', citta: 'Piacenza', indirizzo: 'Via Roma 1' }),
  }));

const ATTIVITA = { tipo: 'nuova-attivita' as const, nome: 'Bar Sport', citta: 'Piacenza', indirizzo: 'Via Roma 1' };
const MAIUSCOLO = { ...ATTIVITA, nome: 'BAR SPORT' };
const ID = '00000000-0000-4000-8000-000000000042';

beforeEach(() => {
  stato.db = nuovoDatabase();
  stato.lavoro = { stato: 'pronta', venditore: 'agente@esempio.it', risultato: {}, prima: { nome: 'BAR SPORT', tipo: 'Bar', citta: 'Piacenza', indirizzo: 'Via Roma 1, Piacenza', campi: [] } };
});

function negozioIscrittoColLinkAperto() {
  const finta = emailDiSistema(ATTIVITA);
  stato.db.utenti.push({ id: ID, email: finta, app_metadata: { email_di_sistema: finta } });
  stato.db.profili.set(ID, { id: ID, role: 'seller', is_approved: false, approval_status: null, store_name: 'Bar Sport', city: 'Piacenza', store_address: 'Via Roma 1, Piacenza' });
  stato.db.link.push({ seller_id: ID, codice: 'a'.repeat(64), stato: 'aperto', creato_il: '2026-11-29T10:00:00.000Z' });
}

function accountNonDelSito() {
  // Registrato a mano con la stessa email: nessun segno, non bloccato, nessun link.
  stato.db.utenti.push({ id: ID, email: emailDiSistema(ATTIVITA) });
  stato.db.profili.set(ID, { id: ID, role: 'seller', is_approved: false, approval_status: 'pending' });
}

describe('un rifiuto che non cambia al secondo colpo non e un «riprova»', () => {
  it('stesso negozio con altre maiuscole e link aperto: conflitto, non guasto', async () => {
    negozioIscrittoColLinkAperto();
    const esito = await iscriviAttivita(fintoAdmin(stato.db), MAIUSCOLO);
    expect(esito).toMatchObject({ ok: false, motivo: 'conflitto' });
    expect(stato.db.creati).toHaveLength(0);
  });

  it('il pulsante dell agente risponde 409, non 503', async () => {
    negozioIscrittoColLinkAperto();
    const r = await premi();
    expect(r.status).toBe(409);
    const messaggio = ((await r.json()) as { error: { message: string } }).error.message;
    expect(messaggio).toMatch(/Nicola/);
    expect(messaggio).not.toMatch(/riprova/i);
  });

  it('un account con quell email che il sito non ha creato: conflitto, non guasto', async () => {
    accountNonDelSito();
    const esito = await iscriviAttivita(fintoAdmin(stato.db), ATTIVITA);
    expect(esito).toMatchObject({ ok: false, motivo: 'conflitto' });
    const r = await premi();
    expect(r.status).toBe(409);
  });

  it('il modulo 12 di n8n riceve 409 (che non ritenta), non 503, in tutti e due i casi', async () => {
    negozioIscrittoColLinkAperto();
    const a = await modulo12('BAR SPORT');
    expect(a.status).toBe(409);
    stato.db = nuovoDatabase();
    accountNonDelSito();
    const b = await modulo12('Bar Sport');
    expect(b.status).toBe(409);
  });
});
