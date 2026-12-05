import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { isValidElement, type ReactNode } from 'react';
import { nuovoDb, supabaseFinto, type DbFinto } from './agenzia/_supabase-finto';

/**
 * R03-002 — IL PREZZO CHE IL TITOLARE CONFERMA DAL LINK È QUELLO CHE SDG RITIRA.
 *
 * La storia della voce: il 1/12 l'agente preme «Sì» col Business per un bar e la riga in contanti nasce a 600 €
 * al mese (il listino del 27/11). Il 2/12 Nicola porta i prezzi a 100/200/300. Il 3/12 il titolare apre il link,
 * legge «Business · 200 € al mese, il primo mese 100 €» e conferma. Prima l'ordine a SDG diceva 600 € e primo mese
 * 300 €, e la pagina dell'agente «ritira 300 €». Queste prove passano per i pezzi veri: la pagina del link
 * (app/preventivo/[codice]/page.tsx), la conferma (lib/agenzia/preventivo-col-codice.ts), lo sblocco in contanti
 * (lib/agenzia/abbonamento-contanti.ts), l'ordine (lib/agenzia/ordine-sdg.ts) e i passi dell'agente
 * (lib/agenti/attivita.ts → lib/agenti/passi-di-sdg.ts). Solo il database è finto, in memoria.
 * La regola: a fascia uguale la riga passa al listino del link finché per il negozio non c'è l'ordine di SDG (prima
 * dell'ordine nessun primo servizio, quindi nessun contante ritirato). Con l'ordine già nato tiene il suo canone.
 */

const SELLER = '0de1905e-7000-4000-8000-0000000000c2';
const CODICE = 'd'.repeat(64);
const LAVORO = '22222222-3333-4444-8555-666666666666';
const AGENTE = 'agente@esempio.it';

const stato = vi.hoisted(() => ({
  db: null as unknown as DbFinto,
  avvisi: [] as { titolo: string; testo: string }[],
}));

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/env', () => ({ env: { appUrl: () => 'https://www.mycity-marketplace.com' } }));
vi.mock('@/lib/email/client', () => ({ sendEmail: vi.fn(async () => ({ ok: true, id: 'e1' })) }));
vi.mock('@/lib/stripe/webhook/comune', () => ({
  notifyAdmins: vi.fn(async (titolo: string, testo: string) => { stato.avvisi.push({ titolo, testo }); }),
}));
vi.mock('@/lib/agenzia/pagamento-servizi', async (originale) => ({
  ...(await originale<typeof import('@/lib/agenzia/pagamento-servizi')>()),
  pagamentoOnlineAttivo: () => false,
}));
// I lavori dell'AD dopo la risposta (piano, sito, analisi) non c'entrano col canone: qui non partono.
vi.mock('next/server', async (originale) => ({
  ...(await originale<typeof import('next/server')>()),
  after: () => undefined,
}));
vi.mock('@/lib/agenti/n8n', () => ({
  adCollegato: () => false,
  avviaLavoro: vi.fn(async () => ({ ok: false, errore: 'spento nelle prove' })),
  leggiLavoro: vi.fn(async () => ({ stato: 'sconosciuto' })),
}));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    ...supabaseFinto(stato.db),
    auth: {
      admin: {
        updateUserById: async (id: string) => ({ data: { user: { id } }, error: null }),
        generateLink: async () => ({ data: { properties: { action_link: 'https://supabase.test/verify?token=t', hashed_token: 'h' } }, error: null }),
      },
    },
  }),
}));

const { default: PaginaDelLink } = await import('@/app/preventivo/[codice]/page');
const { accettaPreventivoColCodice, leggiPreventivoColCodice } = await import('@/lib/agenzia/preventivo-col-codice');
const { sbloccaInContanti } = await import('@/lib/agenzia/abbonamento-contanti');
const { attivitaDelLavoro } = await import('@/lib/agenti/attivita');
const { getAdminSupabase } = await import('@/lib/supabase/server');
const { scriviCanone } = await import('@/lib/agenzia/preventivo');
const { formatPriceFromCents } = await import('@/lib/format');
const { euro } = await import('@/lib/agenti/fasce');

/** Il database del 3/12: la riga in contanti scritta il 1/12 al «Sì» dell'agente, col listino del 27/11. */
function preparaDb(listino: { base: number; business: number; premium: number }) {
  const db = nuovoDb();
  db.tabelle.profiles = [{ id: SELLER, role: 'seller', store_name: 'Bar del Corso', store_address: 'Corso Vittorio Emanuele 10, Piacenza', city: 'Piacenza', business_type: 'bar', business_type_detail: 'Bar', visibile_senza_abbonamento: false }];
  db.tabelle.preventivi_con_codice = [{
    seller_id: SELLER, codice: CODICE, stato: 'aperto', fascia_scelta: 'business', creato_il: '2026-12-01T09:00:00Z',
    accettato_il: null, condizioni_accettate_il: null, lavoro: LAVORO, agente_email: AGENTE, visita_il: null,
  }];
  db.tabelle.abbonamenti_servizi = [{
    id: 'abb-contanti', seller_id: SELLER, fascia: 'business', canone_centesimi: 60_000, origine: 'contanti', stato: 'active',
    rinnovo_il: null, creato_il: '2026-12-01T09:05:00Z', aggiornato_il: '2026-12-01T09:05:00Z',
  }];
  db.tabelle.site_settings = [{ id: 1, agenzia: { abbonamenti: listino } }];
  db.tabelle.schede_clienti = [];
  return db;
}

/** Cerca nell'albero della pagina l'elemento che riceve le fasce da confermare (ConfermaAbbonamento). */
function fasceDellaPagina(nodo: ReactNode): { id: string; canone: string; primoMese: string | null }[] | null {
  if (Array.isArray(nodo)) {
    for (const n of nodo) {
      const trovate = fasceDellaPagina(n);
      if (trovate) return trovate;
    }
    return null;
  }
  if (!isValidElement(nodo)) return null;
  const props = nodo.props as { fasce?: { id: string; canone: string; primoMese: string | null }[]; children?: ReactNode };
  if (Array.isArray(props.fasce)) return props.fasce;
  return fasceDellaPagina(props.children);
}

async function quelloCheMostraIlLink(fascia: 'base' | 'business' | 'premium') {
  const pagina = await PaginaDelLink({ params: Promise.resolve({ codice: CODICE }), searchParams: Promise.resolve({}) });
  const fasce = fasceDellaPagina(pagina);
  expect(fasce, 'la pagina del link deve mostrare le fasce da confermare').not.toBeNull();
  const f = fasce!.find((x) => x.id === fascia)!;
  return { canone: f.canone, primoMese: f.primoMese };
}

async function ilTitolareConferma(fascia: 'base' | 'business' | 'premium') {
  const preventivo = await leggiPreventivoColCodice(CODICE);
  return accettaPreventivoColCodice({ preventivo: preventivo!, codice: CODICE, email: 'titolare@esempio.it', fascia });
}

const ordine = () => (stato.db.tabelle.ordini_sdg ?? [])[0] as { canone_centesimi: number; primo_mese_centesimi: number | null; fascia: string } | undefined;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-03T10:00:00.000Z'));
  stato.avvisi = [];
});

afterEach(() => {
  vi.useRealTimers();
});

describe('R03-002 · il canone confermato dal link arriva all ordine di SDG e alla pagina dell agente', () => {
  it('riga a 600 € del 27/11, listino a 200 € dal 2/12: il titolare legge 200 € e SDG ritira 200 € (primo mese 100 €)', async () => {
    stato.db = preparaDb({ base: 10_000, business: 20_000, premium: 30_000 });

    // 1) Quello che il titolare legge sul link, prima di confermare.
    const mostrato = await quelloCheMostraIlLink('business');
    expect(mostrato.canone).toBe(scriviCanone(20_000));
    expect(mostrato.primoMese).toBe(formatPriceFromCents(10_000));

    // 2) Conferma.
    expect((await ilTitolareConferma('business')).ok).toBe(true);

    // 3) L'ordine a SDG ha il canone confermato, non quello della riga del 1/12.
    const o = ordine();
    expect(o).toBeDefined();
    expect(o).toMatchObject({ fascia: 'business', canone_centesimi: 20_000, primo_mese_centesimi: 10_000 });
    expect(scriviCanone(o!.canone_centesimi)).toBe(mostrato.canone);
    expect(formatPriceFromCents(o!.primo_mese_centesimi!)).toBe(mostrato.primoMese);
    // La riga in contanti è la stessa (niente doppioni), ancora attiva, col canone confermato.
    expect(stato.db.tabelle.abbonamenti_servizi).toHaveLength(1);
    expect(stato.db.tabelle.abbonamenti_servizi[0]).toMatchObject({ id: 'abb-contanti', fascia: 'business', canone_centesimi: 20_000, origine: 'contanti', stato: 'active' });
    // L'avviso dell'ordine a Nicola dice lo stesso canone.
    const avvisoOrdine = stato.avvisi.find((a) => a.titolo.startsWith('Ordine di servizio per SDG'));
    expect(avvisoOrdine?.testo).toContain('200 € al mese');
    expect(avvisoOrdine?.testo).not.toContain('600');

    // 4) La pagina dell'agente: «ritira in contanti il primo mese: 100 €. Poi 200 € al mese».
    const attivita = await attivitaDelLavoro(getAdminSupabase(), LAVORO, { email: AGENTE, admin: false });
    const contanti = attivita?.passi.find((p) => p.titolo === 'I contanti, al primo servizio');
    expect(contanti?.testo).toContain(`ritira in contanti il primo mese: ${euro(10_000)}.`);
    expect(contanti?.testo).toContain(`Poi ${euro(20_000)} al mese`);
    expect(contanti?.testo).not.toContain(euro(30_000));
    expect(contanti?.testo).not.toContain(euro(60_000));
  });

  it('vale il listino delle impostazioni che il link ha mostrato, anche quando non è quello scritto nel codice', async () => {
    stato.db = preparaDb({ base: 12_000, business: 24_000, premium: 36_000 });
    const mostrato = await quelloCheMostraIlLink('business');
    expect(mostrato.canone).toBe(scriviCanone(24_000));

    expect((await ilTitolareConferma('business')).ok).toBe(true);
    expect(ordine()).toMatchObject({ canone_centesimi: 24_000, primo_mese_centesimi: 12_000 });
    expect(scriviCanone(ordine()!.canone_centesimi)).toBe(mostrato.canone);
    const attivita = await attivitaDelLavoro(getAdminSupabase(), LAVORO, { email: AGENTE, admin: false });
    expect(attivita?.passi.find((p) => p.titolo === 'I contanti, al primo servizio')?.testo).toContain(`ritira in contanti il primo mese: ${euro(12_000)}.`);
  });

  it('con l ordine di SDG già nato (abbonamento attivo) il canone resta quello della riga, anche alla conferma', async () => {
    stato.db = preparaDb({ base: 10_000, business: 20_000, premium: 30_000 });
    stato.db.tabelle.ordini_sdg = [{
      id: 'ordine-gia-nato', seller_id: SELLER, nome_attivita: 'Bar del Corso', dati_attivita: {}, fascia: 'business',
      canone_centesimi: 60_000, primo_mese_centesimi: 30_000, piano: {}, piano_origine: 'sito', piano_completo_stato: 'da_collegare',
    }];
    expect(await sbloccaInContanti(getAdminSupabase(), SELLER, 'business')).toEqual({ esito: 'gia-sbloccata', fascia: 'business' });
    expect(stato.db.tabelle.abbonamenti_servizi[0].canone_centesimi).toBe(60_000);

    expect((await ilTitolareConferma('business')).ok).toBe(true);
    expect(stato.db.tabelle.abbonamenti_servizi).toHaveLength(1);
    expect(stato.db.tabelle.abbonamenti_servizi[0]).toMatchObject({ id: 'abb-contanti', canone_centesimi: 60_000, stato: 'active' });
    expect(stato.db.tabelle.ordini_sdg).toHaveLength(1);
    expect(ordine()).toMatchObject({ canone_centesimi: 60_000, primo_mese_centesimi: 30_000 });
    expect(stato.db.scritture.filter((s) => s.tabella === 'abbonamenti_servizi')).toHaveLength(0);
  });

  it('se l ordine di SDG non si legge, o il link dice «su richiesta», il canone della riga non si tocca', async () => {
    stato.db = preparaDb({ base: 10_000, business: 20_000, premium: 30_000 });
    stato.db.tabelleMancanti = ['ordini_sdg'];
    expect(await sbloccaInContanti(getAdminSupabase(), SELLER, 'business')).toEqual({ esito: 'gia-sbloccata', fascia: 'business' });
    expect(stato.db.tabelle.abbonamenti_servizi[0].canone_centesimi).toBe(60_000);

    stato.db = preparaDb({ base: 10_000, business: null as unknown as number, premium: 30_000 });
    expect(await sbloccaInContanti(getAdminSupabase(), SELLER, 'business')).toEqual({ esito: 'gia-sbloccata', fascia: 'business' });
    expect(stato.db.tabelle.abbonamenti_servizi[0].canone_centesimi).toBe(60_000);
    expect(stato.db.scritture.filter((s) => s.tabella === 'abbonamenti_servizi')).toHaveLength(0);
  });

  it('senza ordine di SDG anche un secondo «Sì» dell agente sulla stessa fascia porta la riga al listino', async () => {
    stato.db = preparaDb({ base: 10_000, business: 20_000, premium: 30_000 });
    expect(await sbloccaInContanti(getAdminSupabase(), SELLER, 'business')).toEqual({ esito: 'gia-sbloccata', fascia: 'business' });
    expect(stato.db.tabelle.abbonamenti_servizi).toHaveLength(1);
    expect(stato.db.tabelle.abbonamenti_servizi[0]).toMatchObject({ id: 'abb-contanti', fascia: 'business', canone_centesimi: 20_000, stato: 'active' });
  });
});
