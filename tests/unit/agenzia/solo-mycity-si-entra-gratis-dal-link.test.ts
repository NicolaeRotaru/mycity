import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * SOLO MYCITY: IL TITOLARE ENTRA GRATIS, SENZA ABBONAMENTO E SENZA SERVIZI — 1/12/2026.
 *
 * Nicola, 1/12: «My City è gratuita, sono i servizi che offriamo a avere dei costi» e «si può inserire solamente il
 * negozio dentro My City senza dover offrire i servizi»; il titolare «entra e vende». Accettare dal link con
 * «Solo MyCity» prende il preventivo e mette il negozio in revisione come sempre, ma NON sblocca un abbonamento,
 * NON manda l'ordine di servizio a SDG, NON scrive una fascia (la colonna accetta solo le tre), e l'avviso a Nicola
 * dice che è gratis. Con un abbonamento tutto resta com'era.
 */

const stato = vi.hoisted(() => ({
  online: false,
  sblocchi: [] as { id: string; fascia: string }[],
  esitoSblocco: { esito: 'sbloccata', fascia: 'premium' } as Record<string, unknown>,
  avvisi: [] as string[],
  scritture: [] as Record<string, unknown>[],
  ordini: [] as Record<string, unknown>[],
  utenteRotto: false,
}));

vi.mock('@/lib/agenzia/ordine-sdg', () => ({ creaOrdineSdg: async (o: Record<string, unknown>) => { stato.ordini.push(o); } }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/env', () => ({ env: { appUrl: () => 'https://www.mycity-marketplace.com' } }));
vi.mock('@/lib/email/client', () => ({ sendEmail: async () => ({ ok: true }) }));
vi.mock('@/lib/email/templates', () => ({ accessoDopoIlPreventivoTemplate: () => ({ subject: 'Entra', html: '<p>Entra</p>' }) }));
vi.mock('@/lib/stripe/webhook/comune', () => ({ notifyAdmins: async (_t: string, testo: string) => { stato.avvisi.push(testo); } }));
// Il resto del modulo resta vero: le schede dei prodotti SDG leggono le sue costanti (PAGAMENTO_ONLINE_SERVIZI).
vi.mock('@/lib/agenzia/pagamento-servizi', async (originale) => ({
  ...(await originale<typeof import('@/lib/agenzia/pagamento-servizi')>()),
  pagamentoOnlineAttivo: () => stato.online,
}));
vi.mock('@/lib/agenzia/scheda-dopo-abbonamento', () => ({ leggiSchedaEPagellaAperte: async () => null, schedaPerIlSito: () => null }));
vi.mock('@/lib/agenzia/scheda-cliente', () => ({ campiPerIlProfilo: () => ({}), leggiSchedaSalvata: () => null }));
vi.mock('@/lib/agenzia/abbonamento-contanti', () => ({
  sbloccaInContanti: async (_a: unknown, id: string, fascia: string) => { stato.sblocchi.push({ id, fascia }); return stato.esitoSblocco; },
  sbloccoRiuscito: (e: { esito: string }) => e.esito !== 'guasto',
}));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => {
    const catena = (risultato: unknown, quandoAggiorna?: (v: Record<string, unknown>) => void) => {
      const q: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'in', 'limit']) q[m] = () => q;
      q.update = (v: Record<string, unknown>) => { quandoAggiorna?.(v); return q; };
      q.maybeSingle = async () => ({ data: null, error: null });
      q.then = (ok: (v: unknown) => unknown) => Promise.resolve(risultato).then(ok);
      return q;
    };
    return {
      from: (tabella: string) =>
        tabella === 'preventivi_con_codice'
          ? catena({ data: [{ seller_id: 'negozio-1' }], error: null }, (v) => { stato.scritture.push(v); })
          : catena({ data: null, error: null }),
      auth: {
        admin: {
          updateUserById: async () => ({ error: stato.utenteRotto ? { message: 'email già usata', code: 'email_exists' } : null }),
          generateLink: async () => ({ data: { properties: { action_link: 'https://accesso' } }, error: null }),
        },
      },
    };
  },
}));

const { accettaPreventivoColCodice } = await import('@/lib/agenzia/preventivo-col-codice');

const accetta = (fascia: 'gratis' | 'base', visita?: string) =>
  accettaPreventivoColCodice({
    // 3/12/2026 — Un abbonamento su un «Solo MyCity» del venditore lo fermano le rotte (scelte-del-venditore.ts): qui
    // l'abbonamento arriva da un preventivo dove il venditore l'ha segnato, l'unico caso che passa.
    preventivo: { sellerId: 'negozio-1', stato: 'aperto', fasciaScelta: fascia === 'gratis' ? null : fascia, nomeAttivita: 'Fiori di Ada', soloMyCity: true },
    codice: 'c'.repeat(64),
    email: 'titolare@esempio.it',
    fascia,
    servizi: ['sito_web'],
    ...(visita ? { visita } : {}),
  });

describe('Solo MyCity dal link', () => {
  beforeEach(() => { stato.sblocchi = []; stato.avvisi = []; stato.scritture = []; stato.ordini = []; stato.online = false; });

  it('si accetta senza fascia, senza sblocco e senza ordine a SDG; l avviso dice gratis e porta l appuntamento', async () => {
    const esito = await accetta('gratis', '2026-12-03T09:00:00.000Z');
    expect(esito.ok).toBe(true);
    const presa = stato.scritture.find((v) => v.stato === 'accettato');
    expect(presa).toBeTruthy();
    expect(presa!.fascia_scelta).toBeNull();
    // 2/12/2026 — Nicola: l'appuntamento vale anche per chi entra gratis: si salva col preventivo.
    expect(presa!.visita_il).toBe('2026-12-03T09:00:00.000Z');
    expect(stato.scritture.some((v) => 'servizi_scelti' in v)).toBe(false);
    expect(stato.sblocchi).toEqual([]);
    expect(stato.ordini).toEqual([]);
    expect(stato.avvisi.join(' ')).toContain('Solo MyCity, gratis');
    expect(stato.avvisi.join(' ')).not.toContain('SDG passa');
    expect(stato.avvisi.join(' ')).toContain('mettere online il negozio');
  });

  it('con un abbonamento resta tutto com era: fascia, sblocco e ordine a SDG', async () => {
    const esito = await accetta('base');
    expect(esito.ok).toBe(true);
    expect(stato.scritture.find((v) => v.stato === 'accettato')!.fascia_scelta).toBe('base');
    expect(stato.sblocchi).toEqual([{ id: 'negozio-1', fascia: 'base' }]);
    expect(stato.ordini).toHaveLength(1);
  });
});
