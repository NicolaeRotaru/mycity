import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * I PRODOTTI DA INSERIRE ARRIVANO A NICOLA — 3/12/2026 (lib/agenzia/prodotti-da-inserire.ts).
 *
 * Nicola, 3/12: prima di inserire i prodotti di un cliente «Solo MyCity» vuole sapere quanti prodotti sono e in che
 * giorni e fascia oraria può passare. Casi (dato → atteso):
 *  · risposte giuste, con doppioni e in disordine → tenute, senza doppioni, nell'ordine della settimana;
 *  · domenica, nessun giorno, nessun momento, quantità inventata → rifiutate;
 *  · una riga del database con valori fuori elenco → «non risposto», non una risposta finta;
 *  · il titolare accetta «Solo MyCity» con le risposte → finiscono sul preventivo e nell'avviso a Nicola;
 *  · con un abbonamento le risposte non si scrivono e l'avviso non ne parla;
 *  · senza la colonna (999zn non applicata) si accetta lo stesso e l'avviso lo dice.
 */

const stato = vi.hoisted(() => ({
  avvisi: [] as { testo: string; link: string }[],
  scritture: [] as Record<string, unknown>[],
  colonnaMancante: false,
}));

vi.mock('@/lib/agenzia/ordine-sdg', () => ({ creaOrdineSdg: async () => undefined }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/env', () => ({ env: { appUrl: () => 'https://www.mycity-marketplace.com' } }));
vi.mock('@/lib/email/client', () => ({ sendEmail: async () => ({ ok: true }) }));
vi.mock('@/lib/email/templates', () => ({ accessoDopoIlPreventivoTemplate: () => ({ subject: 'Entra', html: '<p>Entra</p>' }) }));
vi.mock('@/lib/stripe/webhook/comune', () => ({ notifyAdmins: async (_t: string, testo: string, link: string) => { stato.avvisi.push({ testo, link }); } }));
vi.mock('@/lib/agenzia/pagamento-servizi', async (originale) => ({
  ...(await originale<typeof import('@/lib/agenzia/pagamento-servizi')>()),
  pagamentoOnlineAttivo: () => false,
}));
vi.mock('@/lib/agenzia/scheda-dopo-abbonamento', () => ({ leggiSchedaEPagellaAperte: async () => null, schedaPerIlSito: () => null }));
vi.mock('@/lib/agenzia/scheda-cliente', () => ({ campiPerIlProfilo: () => ({}), leggiSchedaSalvata: () => null }));
vi.mock('@/lib/agenzia/abbonamento-contanti', () => ({
  sbloccaInContanti: async (_a: unknown, _id: string, fascia: string) => ({ esito: 'sbloccata', fascia }),
  sbloccoRiuscito: (e: { esito: string }) => e.esito !== 'guasto',
}));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => {
    const catena = (tabella: string) => {
      let ultima: Record<string, unknown> | null = null;
      const q: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'in', 'limit']) q[m] = () => q;
      q.update = (v: Record<string, unknown>) => { ultima = v; if (tabella === 'preventivi_con_codice') stato.scritture.push(v); return q; };
      q.maybeSingle = async () => ({ data: null, error: null });
      q.then = (ok: (v: unknown) => unknown) => {
        const risposte = ultima && 'prodotti_stimati' in ultima;
        const esito = tabella !== 'preventivi_con_codice'
          ? { data: null, error: null }
          : risposte && stato.colonnaMancante
            ? { data: null, error: { code: 'PGRST204', message: "Could not find the 'prodotti_stimati' column" } }
            : { data: [{ seller_id: 'negozio-1' }], error: null };
        return Promise.resolve(esito).then(ok);
      };
      return q;
    };
    return {
      from: (tabella: string) => catena(tabella),
      auth: {
        admin: {
          updateUserById: async () => ({ error: null }),
          generateLink: async () => ({ data: { properties: { action_link: 'https://accesso' } }, error: null }),
        },
      },
    };
  },
}));

const { Disponibilita, leggiDisponibilita, scriviDisponibilita } = await import('@/lib/agenzia/prodotti-da-inserire');
const { accettaPreventivoColCodice } = await import('@/lib/agenzia/preventivo-col-codice');

const risposte = { prodotti: '21-50' as const, giorni: ['mer' as const, 'lun' as const], momenti: ['mattina' as const] };
const accetta = (fascia: 'gratis' | 'base') =>
  accettaPreventivoColCodice({
    preventivo: { sellerId: 'negozio-1', stato: 'aperto', fasciaScelta: null, nomeAttivita: 'Fiori di Ada', soloMyCity: true },
    codice: 'c'.repeat(64),
    email: 'titolare@esempio.it',
    fascia,
    visita: '2026-12-07T09:00:00.000Z',
    disponibilita: risposte,
  });

describe('le tre risposte del titolare', () => {
  it('si tengono senza doppioni e nell ordine della settimana', () => {
    const esito = Disponibilita.parse({ prodotti: 'fino-20', giorni: ['ven', 'lun', 'ven'], momenti: ['sera', 'mattina'] });
    expect(esito).toEqual({ prodotti: 'fino-20', giorni: ['lun', 'ven'], momenti: ['mattina', 'sera'] });
    expect(scriviDisponibilita(esito)).toBe('Fino a 20 prodotti · lunedì, venerdì · mattina, 9–12 o sera, 17–20');
  });

  it('domenica, liste vuote e quantità inventate si rifiutano', () => {
    expect(Disponibilita.safeParse({ prodotti: 'fino-20', giorni: ['dom'], momenti: ['mattina'] }).success).toBe(false);
    expect(Disponibilita.safeParse({ prodotti: 'fino-20', giorni: [], momenti: ['mattina'] }).success).toBe(false);
    expect(Disponibilita.safeParse({ prodotti: 'fino-20', giorni: ['lun'], momenti: [] }).success).toBe(false);
    expect(Disponibilita.safeParse({ prodotti: '1000', giorni: ['lun'], momenti: ['mattina'] }).success).toBe(false);
  });

  it('una riga del database fuori elenco vale non risposto', () => {
    expect(leggiDisponibilita({ prodotti_stimati: null, giorni_disponibili: null, momenti_disponibili: null })).toBeNull();
    expect(leggiDisponibilita({ prodotti_stimati: 'tanti', giorni_disponibili: ['lun'], momenti_disponibili: ['sera'] })).toBeNull();
    expect(leggiDisponibilita({ prodotti_stimati: 'oltre-100', giorni_disponibili: ['sab'], momenti_disponibili: ['sera'] })).toEqual({ prodotti: 'oltre-100', giorni: ['sab'], momenti: ['sera'] });
  });
});

describe('Solo MyCity dal link, con le risposte', () => {
  beforeEach(() => { stato.avvisi = []; stato.scritture = []; stato.colonnaMancante = false; });

  it('le risposte vanno sul preventivo e nell avviso, che porta alla pagina dei prodotti da inserire', async () => {
    expect((await accetta('gratis')).ok).toBe(true);
    expect(stato.scritture).toContainEqual({ prodotti_stimati: '21-50', giorni_disponibili: ['mer', 'lun'], momenti_disponibili: ['mattina'] });
    const avviso = stato.avvisi.at(-1)!;
    expect(avviso.testo).toContain('Prodotti da inserire: Da 21 a 50 prodotti · mercoledì, lunedì · mattina, 9–12');
    expect(avviso.link).toBe('/admin/prodotti-da-inserire');
  });

  it('con un abbonamento le risposte non si scrivono e l avviso resta quello dei preventivi', async () => {
    expect((await accetta('base')).ok).toBe(true);
    expect(stato.scritture.some((v) => 'prodotti_stimati' in v)).toBe(false);
    expect(stato.avvisi.at(-1)!.testo).not.toContain('Prodotti da inserire');
    expect(stato.avvisi.at(-1)!.link).toBe('/admin/preventivi');
  });

  it('senza la colonna si entra lo stesso e l avviso dice di segnarlo a mano', async () => {
    stato.colonnaMancante = true;
    expect((await accetta('gratis')).ok).toBe(true);
    expect(stato.avvisi.at(-1)!.testo).toContain('NON salvato nel database (manca la migrazione 999zn)');
  });
});
