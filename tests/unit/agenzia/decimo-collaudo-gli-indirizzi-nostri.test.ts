import { describe, it, expect, vi } from 'vitest';
import type { DbFinto } from '@/tests/unit/agenzia/_supabase-finto';
import { dbDelNegozio, ID } from '@/tests/unit/agenzia/_banco-del-sito-del-pulsante';

/**
 * DECIMO COLLAUDO DEL PULSANTE «GENERA IL MIO SITO» — GLI INDIRIZZI NOSTRI, DETTI GIUSTI (11/12/2026).
 *
 * Le prove dei collaudatori 9-A (falso-positivo-vercel.mjs, riconoscitore.mjs, mutazioni #21 #22 #36) e 9-B
 * (difetti9.test.tsx: M-1) portate nel ramo. Ogni prova qui è rossa su ebc424e e verde dopo la cura.
 *  · D1 (A): `mycity.vercel.app` e ogni `mycity-….vercel.app` valevano come indirizzi nostri. I nomi su vercel.app sono
 *    di tutto il mondo: il sito di un altro, `mycity-pizzeria-piacenza.vercel.app`, passava per la vetrina di MyCity
 *    e non contava come sito suo. Adesso il riconoscitore guarda solo i nomi davvero del progetto. La regola larga resta
 *    dove serve, per non dare quei nomi a un cliente (lib/agenzia/sito-finito/dominio.ts).
 *  · M-1 (B): ogni pagina del marketplace fuori da `/sito` valeva «è la tua vetrina su MyCity»: la vetrina di un altro
 *    negozio, la pagina principale, il pannello. Adesso «la tua vetrina» solo per `/store/<il suo codice>`.
 *  · D4 (A): tre mutazioni sopravvivevano (la misura di Google della vetrina, la vetrina come sito ufficiale, la
 *    vetrina su un indirizzo di anteprima). Qui le prove che le uccidono.
 */
const db = vi.hoisted(() => ({ attuale: null as unknown as DbFinto }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock('@/lib/supabase/server', async () => {
  const { supabaseFinto } = await import('@/tests/unit/agenzia/_supabase-finto');
  return { getAdminSupabase: () => supabaseFinto(db.attuale) };
});

const {
  cheIndirizzoNostro, cheIndirizzoNostroDelNegozio, indirizzoNostroDaMostrare, eUnHostNostro, eUnNomeDelNostroProgettoSuVercel,
  NOMI_DEL_PROGETTO_SU_VERCEL, sitoScrittoSuo,
} = await import('@/lib/agenzia/indirizzi-nostri');
const { eUnNomeDaNonDareAiClienti, eUnHostDiUnSitoCliente } = await import('@/lib/agenzia/sito-finito/dominio');
const { INDIRIZZI_VECCHI } = await import('@/lib/dominio-unico');
const { cosaManca, FRASE_INDIRIZZO_NOSTRO } = await import('@/lib/agenzia/preventivo');
const { dodiciVoci, eLaVetrinaSuMyCity, FRASE_PAGINA_NOSTRA_ABBONATO } = await import('@/lib/digitalizzazione/dodici-voci');
const { leggiPreventivo } = await import('@/lib/agenzia/leggi-preventivo');

const ALTRO_ID = 'ffb27af9-1111-4000-8000-000000000001';
const VETRINA_SUA = `https://www.mycity-marketplace.com/store/${ID}`;
const VETRINA_ALTRA = `https://www.mycity-marketplace.com/store/${ALTRO_ID}`;
const NON_HA_SITO = 'La tua attività non ha ancora un sito web suo.';

describe('D1 (9-A) — solo i nomi davvero del progetto su vercel.app sono nostri', () => {
  // La sonda riconoscitore.mjs del collaudatore 9-A, riga per riga. Una sola cambia, per la cura di M-1: la pagina
  // principale di un'anteprima non è una vetrina, è una pagina di MyCity.
  it.each([
    ['https://www.mycity-marketplace.com/store/abc', 'vetrina'],
    ['mycity-marketplace.com/sito/forno-12345678', 'sito'],
    ['HTTPS://WWW.MYCITY-MARKETPLACE.COM/SITO/FORNO-12345678', 'sito'],
    ['https://www.mycity-marketplace.com./sito/x-12345678', 'sito'],
    ['https://xn--mycity-marketplace-.com/sito/x', null],
    ['https://www.mycity-marketplacе.com/sito/x', null],
    ['https://mycity-marketplace.com.evil.it/sito/x', null],
    ['https://www.mycity-marketplace.com@evil.it/', null],
    ['https://evil.it/?u=https://www.mycity-marketplace.com/sito/x', null],
    ['https://mycity-phi.vercel.app/sito/x-12345678', 'sito'],
    ['https://mycity-git-main-nicolaerotarus-projects.vercel.app/', 'pagina'],
    ['https://mycity-a1b2c3d4e-nicolaerotarus-projects.vercel.app/sito/x', 'sito'],
    ['https://www.mycity-marketplace.com//sito/x-12345678', 'sito'],
    ['https://www.mycity-marketplace.com/%73ito/x-12345678', 'sito'],
    ['https://www.mycity-marketplace.com/sito', 'sito'],
    ['https://www.mycity-marketplace.com:443/sito/x', 'sito'],
    ['https://forno-rossi.vercel.app/', null],
    ['https://mycity.vercel.app/', null],
    ['https://mycity-pizzeria-piacenza.vercel.app/', null],
    ['https://mycity-bakery.vercel.app/sito/chi-siamo', null],
  ] as const)('%s → %s', (indirizzo, atteso) => {
    expect(cheIndirizzoNostro(indirizzo)).toBe(atteso);
  });

  // La sonda falso-positivo-vercel.mjs: il sito di un altro su vercel.app conta come sito suo, in ogni schermata.
  it.each(['https://mycity.vercel.app', 'https://mycity-pizzeria-piacenza.vercel.app', 'https://mycity-bakery.vercel.app'])(
    '%s scritto in «I tuoi canali» è il sito suo: niente «la tua vetrina», e le 12 voci lo contano',
    (website) => {
      expect(sitoScrittoSuo(website)).toBe(true);
      const riga = cosaManca({ storeLogo: null, storeMedia: [], prodotti: [], socials: { instagram: 'forno', website } } as never).find((r) => r.id === 'sito_web');
      expect(riga?.perche.join(' ') ?? '').not.toContain('vetrina');
      const v = dodiciVoci({ sitoWeb: website, social: [], abbonamento: 'pagato', haVenduto: false, schedaDallaFotoAccesa: false }).righe.find((x) => x.voce === 'sito');
      expect(v?.stato).toBe('si');
      expect(v?.spiegazione).toBe('Hai scritto l’indirizzo del tuo sito in «I tuoi canali».');
    },
  );

  it('i nomi del progetto sono quelli del rimando al dominio vero (lib/dominio-unico.ts): nessuno resta fuori', () => {
    for (const host of INDIRIZZI_VECCHI) expect(eUnHostNostro(host), host).toBe(true);
    expect(NOMI_DEL_PROGETTO_SU_VERCEL.map((n) => `${n}.vercel.app`)).toEqual([...INDIRIZZI_VECCHI]);
  });

  it('quello che riconosciamo come nostro non lo diamo mai a un cliente; la regola dei clienti resta larga', () => {
    const nomi = ['mycity', 'mycity-phi', 'mycity-palestra', 'mycity-git-main-nicolaerotarus-projects', 'pannello-git-main-nicolaerotarus-projects', 'forno-rossi', 'mycityx', 'forno-mycity'];
    for (const n of nomi) if (eUnNomeDelNostroProgettoSuVercel(n)) expect(eUnNomeDaNonDareAiClienti(n), n).toBe(true);
    // Larga: anche i nomi liberi che sembrano nostri non vanno a un cliente.
    for (const n of ['mycity', 'mycity-palestra', 'mycity-pizzeria-piacenza']) {
      expect(eUnNomeDaNonDareAiClienti(n), n).toBe(true);
      expect(eUnHostDiUnSitoCliente(`${n}.vercel.app`), n).toBe(false);
    }
    // Stretta: chi riconosce gli indirizzi scritti dal negozio non li prende per nostri.
    for (const n of ['mycity', 'mycity-palestra', 'mycity-pizzeria-piacenza']) expect(eUnNomeDelNostroProgettoSuVercel(n), n).toBe(false);
    expect(eUnHostDiUnSitoCliente('forno-rossi.vercel.app')).toBe(true);
  });
});

describe('M-1 (9-B) — «la tua vetrina» solo per /store/<il suo codice>', () => {
  it.each([
    [VETRINA_SUA, 'vetrina-sua'],
    [`${VETRINA_SUA}/chi-siamo`, 'vetrina-sua'],
    [VETRINA_SUA.toUpperCase(), 'vetrina-sua'],
    [VETRINA_ALTRA, 'vetrina-altrui'],
    ['https://www.mycity-marketplace.com/store/forno-di-prova', 'pagina'],
    ['https://www.mycity-marketplace.com/', 'pagina'],
    ['mycity-marketplace.com', 'pagina'],
    ['https://www.mycity-marketplace.com/seller/servizi/sito_web', 'pagina'],
    ['https://www.mycity-marketplace.com/sito/forno-di-prova-0de1905e', 'sito'],
    ['https://www.fornodiprova.it/store/x', null],
  ] as const)('%s, per il negozio di prova → %s', (indirizzo, atteso) => {
    expect(cheIndirizzoNostroDelNegozio(indirizzo, ID)).toBe(atteso);
  });
  it('senza l’id del negozio una vetrina vale «pagina»: «la tua vetrina» non si dice a caso', () => {
    expect(cheIndirizzoNostroDelNegozio(VETRINA_SUA, null)).toBe('pagina');
    expect(cheIndirizzoNostroDelNegozio(VETRINA_SUA, '  ')).toBe('pagina');
  });
  it('le schermate che leggono la casella da sé: «la tua vetrina» solo se anche il server la vede', () => {
    expect(indirizzoNostroDaMostrare(VETRINA_SUA, 'vetrina-sua')).toBe('vetrina-sua');
    expect(indirizzoNostroDaMostrare(VETRINA_ALTRA, 'vetrina-altrui')).toBe('vetrina-altrui');
    // La casella appena cambiata, il preventivo non ancora riletto: vale «una pagina di MyCity», vera per ogni vetrina.
    expect(indirizzoNostroDaMostrare(VETRINA_SUA, null)).toBe('pagina');
    expect(indirizzoNostroDaMostrare(VETRINA_SUA, 'sito')).toBe('pagina');
    expect(indirizzoNostroDaMostrare('https://www.mycity-marketplace.com/', 'vetrina-sua')).toBe('pagina');
    expect(indirizzoNostroDaMostrare('https://www.mycity-marketplace.com/sito/x-12345678', 'vetrina-sua')).toBe('sito');
    expect(indirizzoNostroDaMostrare('https://www.fornodiprova.it', 'vetrina-sua')).toBeNull();
  });

  it('le frasi, una per caso: solo quella della sua vetrina dice «la tua vetrina»', () => {
    expect(FRASE_INDIRIZZO_NOSTRO).toEqual({
      sito: 'L’indirizzo che hai scritto in «I tuoi canali» è un sito fatto da MyCity, ma non risulta generato da te.',
      'vetrina-sua': 'L’indirizzo che hai scritto in «I tuoi canali» è la tua vetrina su MyCity, che non conta come sito.',
      'vetrina-altrui': 'L’indirizzo che hai scritto in «I tuoi canali» è la vetrina di un altro negozio su MyCity, non la tua: non conta come sito.',
      pagina: 'L’indirizzo che hai scritto in «I tuoi canali» è una pagina di MyCity, non un sito tuo: non conta come sito.',
    });
    expect(FRASE_PAGINA_NOSTRA_ABBONATO).toEqual({
      'vetrina-sua': 'L’indirizzo che hai scritto è la tua vetrina su MyCity, che non conta come sito. Scrivi in «I tuoi canali» l’indirizzo del tuo sito.',
      'vetrina-altrui': 'L’indirizzo che hai scritto è la vetrina di un altro negozio su MyCity, non la tua: non conta come sito. Scrivi in «I tuoi canali» l’indirizzo del tuo sito.',
      pagina: 'L’indirizzo che hai scritto è una pagina di MyCity, non un sito tuo: non conta come sito. Scrivi in «I tuoi canali» l’indirizzo del tuo sito.',
    });
  });

  it.each([
    ['la sua vetrina', VETRINA_SUA, 'vetrina-sua'],
    ['la vetrina di un altro negozio', VETRINA_ALTRA, 'vetrina-altrui'],
    ['la pagina principale', 'https://www.mycity-marketplace.com/', 'pagina'],
    ['la pagina principale senza https', 'mycity-marketplace.com', 'pagina'],
    ['la pagina «Sito web» del pannello', 'https://www.mycity-marketplace.com/seller/servizi/sito_web', 'pagina'],
  ] as const)('il preventivo vero (database finto): %s → la sua frase, e lo dice anche alle altre schermate', async (_c, website, tipo) => {
    db.attuale = dbDelNegozio({ website });
    const { preventivo } = await leggiPreventivo(ID);
    expect(preventivo.indirizzoNostro).toBe(tipo);
    expect(preventivo.righe.find((r) => r.id === 'sito_web')?.perche).toEqual([NON_HA_SITO, FRASE_INDIRIZZO_NOSTRO[tipo]]);
  });

  it.each([
    ['la vetrina di un altro negozio', VETRINA_ALTRA, 'vetrina-altrui', 'vetrina-altrui'],
    ['la pagina principale', 'https://www.mycity-marketplace.com/', 'pagina', 'pagina'],
    ['la sua vetrina, col server che non l’ha ancora vista', VETRINA_SUA, null, 'pagina'],
    ['la sua vetrina', VETRINA_SUA, 'vetrina-sua', 'vetrina-sua'],
    // La casella appena cambiata e il preventivo non ancora riletto: vale quello che il negozio ha scritto adesso.
    ['la pagina principale, col server che ricorda la sua vetrina', 'https://www.mycity-marketplace.com/', 'vetrina-sua', 'pagina'],
  ] as const)('le 12 voci, abbonato: %s → la frase giusta', (_c, sitoWeb, dalServer, frase) => {
    const v = dodiciVoci({ sitoWeb, social: [], abbonamento: 'pagato', haVenduto: false, schedaDallaFotoAccesa: false, indirizzoNostro: dalServer }).righe.find((x) => x.voce === 'sito');
    expect(v?.stato).toBe('a_meta');
    expect(v?.spiegazione).toBe(FRASE_PAGINA_NOSTRA_ABBONATO[frase]);
  });
});

describe('D4 (9-A) — le tre mutazioni sopravvissute', () => {
  it('#21: la misura di Google della vetrina non è la misura del sito suo', async () => {
    for (const url of [VETRINA_SUA, 'https://www.mycity-marketplace.com/']) {
      db.attuale = dbDelNegozio({ misuratoUrl: url });
      const { preventivo } = await leggiPreventivo(ID);
      const riga = preventivo.righe.find((r) => r.id === 'sito_web');
      expect(riga?.perche[0], url).toBe(NON_HA_SITO);
      expect(JSON.stringify(preventivo), url).not.toContain('Google l’ha misurato');
      expect(preventivo.giaAPosto, url).not.toContain('sito_web');
    }
  });
  it('controprova #21: la misura di Google del sito suo vale', async () => {
    db.attuale = dbDelNegozio({ misuratoUrl: 'https://www.fornodiprova.it' });
    const { preventivo } = await leggiPreventivo(ID);
    expect(preventivo.righe.find((r) => r.id === 'sito_web')?.perche[0]).toBe('Il tuo sito c’è, e Google l’ha misurato:');
  });

  const conSitoUfficiale = (valore: string) => {
    const d = dbDelNegozio({});
    d.tabelle.schede_clienti = [{ id_attivita: ID, scheda: { tipo: 'scheda-cliente', id_attivita: ID, campi: { sito_ufficiale: { valore, stato: 'confermato', fonte: 'https://example.org' } } } }];
    return d;
  };
  it('#22: la vetrina trovata come sito ufficiale non è un sito trovato', async () => {
    for (const url of [VETRINA_SUA, VETRINA_ALTRA]) {
      db.attuale = conSitoUfficiale(url);
      const { preventivo } = await leggiPreventivo(ID);
      expect(preventivo.righe.find((r) => r.id === 'sito_web')?.perche[0], url).toBe(NON_HA_SITO);
      expect(preventivo.giaAPosto, url).not.toContain('sito_web');
    }
  });
  it('controprova #22: il sito suo trovato come sito ufficiale conta', async () => {
    db.attuale = conSitoUfficiale('https://www.fornodiprova.it');
    const { preventivo } = await leggiPreventivo(ID);
    // Il sito c'è: niente «non hai ancora un sito», e l'offerta propone di rifarlo (lib/agenzia/leggi-preventivo.ts).
    expect(preventivo.righe.find((r) => r.id === 'sito_web')).toBeUndefined();
  });

  it('#36: la vetrina su un indirizzo di anteprima del progetto è una pagina di MyCity, non il sito suo', () => {
    const anteprima = `https://mycity-abc123-nicolaerotarus-projects.vercel.app/store/${ID}`;
    expect(eLaVetrinaSuMyCity(anteprima)).toBe(true);
    const v = dodiciVoci({ sitoWeb: anteprima, social: [], abbonamento: 'pagato', haVenduto: false, schedaDallaFotoAccesa: false, indirizzoNostro: 'vetrina-sua' }).righe.find((x) => x.voce === 'sito');
    expect(v?.stato).toBe('a_meta');
    expect(v?.spiegazione).toBe(FRASE_PAGINA_NOSTRA_ABBONATO['vetrina-sua']);
  });
});
