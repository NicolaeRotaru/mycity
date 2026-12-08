import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * 25/11/2026 — IL MODULO CORTO DI /sell, VISTO DAL SERVER.
 *
 * Nicola: «questa pagina è troppo lunga, lascia il minimo indispensabile per identificare
 * quella attività facilmente». /sell adesso manda solo tipo, nome, indirizzo, partita IVA,
 * telefono e le spunte. Qui si prova che:
 *  · la richiesta corta entra (prima il server la respingeva: pretendeva titolare, ditta, sede);
 *  · senza partita IVA non entrava: dal 07/12/2026 entra (Nicola), e la pretende solo l'approvazione;
 *  · chi corregge la richiesta col modulo corto non perde logo, foto, IBAN, ditta e titolare
 *    già salvati: un campo che non arriva non si scrive;
 *  · un modulo vecchio con una data di nascita da minorenne è respinto come prima;
 *  · i dati del titolare si scrivono dopo, dal Profilo, con lo stesso freno dei 18 anni.
 */

const stato = vi.hoisted(() => ({
  profilo: null as Record<string, unknown> | null,
  scritture: [] as Record<string, unknown>[],
  avvisi: [] as string[][],
  filtriScrittura: [] as Array<[string, unknown[]]>,
  /**
   * Se c'è, la scrittura conta le righe come Postgres: applica i filtri dell'UPDATE a questa
   * riga (con l'id di chi chiama). Se manca, la scrittura trova sempre una riga, come prima.
   */
  rigaAllaScrittura: null as Record<string, unknown> | null,
}));

/** Come Postgres valuta i filtri di una scrittura su una riga: un confronto con NULL non è mai vero. */
function passaIFiltri(riga: Record<string, unknown>, filtri: Array<[string, unknown[]]>): boolean {
  const confronta = (colonna: string, op: string, valore: unknown): boolean => {
    const v = riga[colonna];
    if (op === 'is' && valore === 'null') return v === null || v === undefined;
    if (v === null || v === undefined) return false;
    if (op === 'eq') return String(v) === String(valore);
    if (op === 'neq') return String(v) !== String(valore);
    throw new Error(`filtro che la prova non sa valutare: ${colonna}.${op}.${String(valore)}`);
  };
  return filtri.every(([nome, a]) => {
    if (nome === 'eq' || nome === 'neq') return confronta(String(a[0]), nome, a[1]);
    if (nome === 'or') {
      return String(a[0]).split(',').some((pezzo) => {
        const [colonna, op, ...resto] = pezzo.split('.');
        return confronta(colonna, op, resto.join('.'));
      });
    }
    throw new Error(`filtro che la prova non sa valutare: ${nome}`);
  });
}

vi.mock('@/lib/api/middleware', () => ({
  withAuthRateLimit: (_o: unknown, gestore: (ctx: Record<string, unknown>) => unknown) =>
    (req: Request) => gestore({ user: { id: 'utente-1', email: 'forno@esempio.it' }, profile: {}, req, params: {} }),
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/stripe/webhook/comune', () => ({
  notifyAdmins: async (...a: string[]) => { stato.avvisi.push(a); return 'scritto'; },
}));
vi.mock('@/lib/agenzia/nuovo-cliente-n8n', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  inviaNuovaAttivitaAlFlusso: async () => undefined,
}));
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({
    from: () => {
      let valori: Record<string, unknown> | null = null;
      let chiedeRighe = false;
      const filtri: Array<[string, unknown[]]> = [];
      const c: Record<string, unknown> = {};
      // I filtri messi dopo .update() sono quelli della scrittura: si registrano.
      const filtro = (nome: string) => (...a: unknown[]) => {
        if (valori) { filtri.push([nome, a]); stato.filtriScrittura.push([nome, a]); }
        return c;
      };
      c.select = () => { if (valori) chiedeRighe = true; return c; };
      c.eq = filtro('eq');
      c.neq = filtro('neq');
      c.in = filtro('in');
      c.or = filtro('or');
      c.insert = async () => ({ error: null });
      c.maybeSingle = async () => ({ data: stato.profilo, error: null });
      c.update = (v: Record<string, unknown>) => { valori = v; stato.scritture.push(v); return c; };
      (c as { then: unknown }).then = (ok: (v: unknown) => void) => {
        if (!valori) return ok({ data: null, error: null });
        const riga = stato.rigaAllaScrittura;
        if (!riga) return ok({ data: [{ id: 'utente-1' }], error: null });
        // Come PostgREST: senza .select() dopo .update() non torna nessuna riga (data null).
        if (!chiedeRighe) return ok({ data: null, error: null });
        const trovata = passaIFiltri({ id: 'utente-1', ...riga }, filtri);
        return ok({ data: trovata ? [{ id: 'utente-1' }] : [], error: null });
      };
      return c;
    },
  }),
}));

const { POST } = await import('@/app/api/seller/apply/route');
const { PATCH: salvaTitolare } = await import('@/app/api/seller/titolare/route');

/** Esattamente quello che manda il modulo corto (components/SellerApplicationForm). */
const corto = {
  businessType: 'bar',
  businessTypeDetail: '',
  storeName: 'Bar Roma',
  businessVatNumber: '01234567897',
  contactPhone: '3331234567',
  acceptTos: true,
  acceptPrivacy: true,
  acceptAccuracy: true,
  acceptBilling: false,
  storeAddress: 'Via Roma 1, 29121 Piacenza',
  storeLat: 45.05,
  storeLng: 9.69,
};

const chiama = (gestore: unknown, corpo: unknown, metodo = 'POST') =>
  (gestore as (r: Request) => Promise<Response>)(
    new Request('http://localhost/api/seller/x', { method: metodo, body: JSON.stringify(corpo) }),
  );

/** Un anno di nascita che oggi dà 15 anni, così la prova non scade col calendario. */
const nascitaDaMinorenne = () => `${new Date().getFullYear() - 15}-01-01`;

/**
 * 4/12/2026 — Dopo la richiesta si scrivono a parte, e solo così, il «sì su MyCity» e il portatore: ognuno è
 * esattamente `{ su_mycity }` o `{ portatore }` (tests/unit/chi-si-iscrive-da-sell-si-vede-in-vetrina.test.ts).
 * Ogni altra scrittura sul profilo conta: un'auto-approvazione aggiunta dopo la richiesta deve far diventare rossa la prova.
 */
const aParte = (s: Record<string, unknown>) => {
  const chiavi = Object.keys(s);
  return chiavi.length === 1 && (chiavi[0] === 'su_mycity' || chiavi[0] === 'portatore');
};
const scrittureDelProfilo = () => stato.scritture.filter((s) => !aParte(s));

beforeEach(() => {
  stato.profilo = { role: 'buyer', approval_status: 'pending', approval_requested_at: null };
  stato.scritture = [];
  stato.avvisi = [];
  stato.filtriScrittura = [];
  stato.rigaAllaScrittura = null;
});

describe('il modulo corto arriva al server', () => {
  it('la richiesta con i soli dati per riconoscere l attività entra', async () => {
    const r = await chiama(POST, corto);
    expect(r.status).toBe(200);
    expect(scrittureDelProfilo()).toHaveLength(1);
    expect(stato.scritture[0]).toMatchObject({
      store_name: 'Bar Roma',
      business_vat_number: '01234567897',
      phone: '3331234567',
      store_address: 'Via Roma 1, 29121 Piacenza',
      role: 'seller',
      approval_status: 'pending',
    });
  });

  // 07/12/2026 — Nicola: «Togli anche l'obbligo di inserire la partita IVA». Senza entra, e non si scrive; resta
  // l'approvazione a pretenderla (lib/admin/regole-approvazione.ts). Una partita IVA scritta male resta fuori.
  it('senza partita IVA entra, senza scriverla; scritta male resta fuori', async () => {
    const senza: Record<string, unknown> = { ...corto };
    delete senza.businessVatNumber;
    expect((await chiama(POST, senza)).status).toBe(200);
    expect('business_vat_number' in scrittureDelProfilo()[0]).toBe(false);
    stato.scritture = [];
    expect((await chiama(POST, { ...corto, businessVatNumber: '01234567890' })).status).toBe(400);
    expect(stato.scritture).toHaveLength(0);
  });

  it('chi corregge la richiesta col modulo corto non perde quello che aveva già salvato', async () => {
    stato.profilo = { role: 'seller', approval_status: 'pending', approval_requested_at: '2026-11-20T10:00:00Z' };
    expect((await chiama(POST, corto)).status).toBe(200);
    const scritto = stato.scritture[0];
    for (const colonna of [
      'store_logo', 'store_media', 'store_description', 'billing_iban',
      'business_legal_name', 'business_address', 'business_city', 'business_zip', 'business_pec', 'business_sdi',
      'legal_first_name', 'legal_last_name', 'legal_fiscal_code', 'legal_birth_date',
      'legal_residence_addr', 'legal_residence_city', 'legal_residence_zip',
    ]) {
      expect(colonna in scritto, `il modulo corto cancellerebbe ${colonna}`).toBe(false);
    }
  });

  it('un modulo vecchio, ancora aperto in un browser, si salva come prima', async () => {
    const vecchio = {
      ...corto,
      legalFirstName: 'Mario', legalLastName: 'Rossi', legalFiscalCode: 'rssmra80e05g535x', legalBirthDate: '1980-05-05',
      legalResidenceAddr: 'Via Roma 1', legalResidenceCity: 'Piacenza', legalResidenceZip: '29121',
      businessLegalName: 'Bar Roma di Mario Rossi', businessAddress: 'Via Roma 1', businessCity: 'Piacenza', businessZip: '29121',
      businessPec: '', businessSdi: 'abc1234', billingIban: '', storeDescription: '', storeLogo: null, storeMedia: [],
    };
    expect((await chiama(POST, vecchio)).status).toBe(200);
    expect(stato.scritture[0]).toMatchObject({
      legal_fiscal_code: 'RSSMRA80E05G535X', business_legal_name: 'Bar Roma di Mario Rossi', business_sdi: 'ABC1234',
      business_pec: null, billing_iban: null, store_logo: null, store_media: [],
    });
  });

  it('un modulo vecchio con la data di nascita di un quindicenne resta fuori', async () => {
    expect((await chiama(POST, { ...corto, legalBirthDate: nascitaDaMinorenne() })).status).toBe(400);
    expect(stato.scritture).toHaveLength(0);
  });
});

describe('i dati del titolare si scrivono dal Profilo', () => {
  const titolare = {
    legalFirstName: 'Mario', legalLastName: 'Rossi', legalFiscalCode: 'rssmra80e05g535x', legalBirthDate: '1980-05-05',
    legalResidenceAddr: 'Via Roma 1', legalResidenceCity: 'Piacenza', legalResidenceZip: '29121',
  };

  it('un negozio li salva, col codice fiscale in maiuscolo', async () => {
    stato.profilo = { role: 'seller', approval_status: 'approved', store_name: 'Bar Roma' };
    expect((await chiama(salvaTitolare, titolare, 'PATCH')).status).toBe(200);
    expect(stato.scritture[0]).toEqual({
      legal_first_name: 'Mario', legal_last_name: 'Rossi', legal_fiscal_code: 'RSSMRA80E05G535X', legal_birth_date: '1980-05-05',
      legal_residence_addr: 'Via Roma 1', legal_residence_city: 'Piacenza', legal_residence_zip: '29121',
    });
    expect(stato.avvisi, 'la prima volta è il negozio che completa il profilo: niente avviso').toHaveLength(0);
  });

  it('un quindicenne non passa: le condizioni d uso dicono diciotto anni', async () => {
    stato.profilo = { role: 'seller', approval_status: 'approved' };
    expect((await chiama(salvaTitolare, { ...titolare, legalBirthDate: nascitaDaMinorenne() }, 'PATCH')).status).toBe(400);
    expect(stato.scritture).toHaveLength(0);
  });

  it('chi non è un negozio non li scrive', async () => {
    stato.profilo = { role: 'buyer', approval_status: 'pending' };
    expect((await chiama(salvaTitolare, titolare, 'PATCH')).status).toBe(403);
    expect(stato.scritture).toHaveLength(0);
  });

  it('un cambio di chi firma lo sa subito lo staff', async () => {
    stato.profilo = {
      role: 'seller', approval_status: 'approved', store_name: 'Bar Roma',
      legal_first_name: 'Mario', legal_last_name: 'Rossi', legal_fiscal_code: 'RSSMRA80E05G535X', legal_birth_date: '1980-05-05',
      legal_residence_addr: 'Via Roma 1', legal_residence_city: 'Piacenza', legal_residence_zip: '29121',
    };
    expect((await chiama(salvaTitolare, { ...titolare, legalFiscalCode: 'BNCLRA85M41G535Y' }, 'PATCH')).status).toBe(200);
    expect(stato.avvisi).toHaveLength(1);
    expect(stato.avvisi[0][1]).toContain('legal_fiscal_code');
    expect(stato.avvisi[0][1]).not.toContain('legal_first_name');
  });
});

describe('i buchi trovati dal collaudo del 25/11', () => {
  it('un negozio sospeso non riscrive i dati del titolare', async () => {
    stato.profilo = { role: 'seller', approval_status: 'suspended' };
    const r = await chiama(salvaTitolare, {
      legalFirstName: 'Mario', legalLastName: 'Rossi', legalFiscalCode: 'RSSMRA80E05G535X', legalBirthDate: '1980-05-05',
      legalResidenceAddr: 'Via Roma 1', legalResidenceCity: 'Piacenza', legalResidenceZip: '29121',
    }, 'PATCH');
    expect(r.status).toBe(403);
    expect(stato.scritture).toHaveLength(0);
  });
});

describe('il secondo collaudo del 25/11', () => {
  it('un negozio in attesa che scrive chi firma la prima volta: lo staff lo sa e può riprovare', async () => {
    // Il negozio del modulo /sell ha già la partita IVA (il modulo la chiede).
    // 07/12/2026 — E nome e posizione, che dal 7/12 l'approvazione pretende.
    stato.profilo = { role: 'seller', approval_status: 'pending', store_name: 'Bar Roma', business_vat_number: '01234567897', store_address: 'Via Roma 1, 29121 Piacenza', store_lat: 45.0526, store_lng: 9.693 };
    expect((await chiama(salvaTitolare, {
      legalFirstName: 'Mario', legalLastName: 'Rossi', legalFiscalCode: 'RSSMRA80E05G535X', legalBirthDate: '1980-05-05',
      legalResidenceAddr: 'Via Roma 1', legalResidenceCity: 'Piacenza', legalResidenceZip: '29121',
    }, 'PATCH')).status).toBe(200);
    expect(stato.avvisi).toHaveLength(1);
    expect(stato.avvisi[0][0]).toBe('Dati del titolare inseriti');
    expect(stato.avvisi[0][1]).toContain('ora si può approvare');
  });

  // 2/12/2026 — Il titolare entrato dal link del preventivo non ha la partita IVA: l'avviso non dice
  // «ora si può approvare», perché Nicola premendo «Approva» leggerebbe «manca la partita IVA».
  it('senza partita IVA, lo staff legge cosa manca ancora, non «ora si può approvare»', async () => {
    stato.profilo = { role: 'seller', approval_status: 'pending', store_name: 'Te La Do Io' };
    expect((await chiama(salvaTitolare, {
      legalFirstName: 'Mario', legalLastName: 'Rossi', legalFiscalCode: 'RSSMRA80E05G535X', legalBirthDate: '1980-05-05',
      legalResidenceAddr: 'Via Roma 1', legalResidenceCity: 'Piacenza', legalResidenceZip: '29121',
    }, 'PATCH')).status).toBe(200);
    expect(stato.avvisi).toHaveLength(1);
    expect(stato.avvisi[0][1]).toContain('manca ancora la partita IVA');
    expect(stato.avvisi[0][1]).not.toContain('ora si può approvare');
  });
});

// 25/11/2026 — Difetto minore trovato da un collaudo: la scrittura filtrava con
// `.neq('approval_status', 'suspended')`. In SQL `NULL <> 'suspended'` non è vero, quindi un
// negozio vecchio con lo stato vuoto trovava 0 righe e riceveva sempre «ricarica la pagina».
// Qui la scrittura conta le righe come Postgres (vedi passaIFiltri).
describe('un negozio con lo stato di approvazione vuoto salva i dati del titolare', () => {
  const titolare = {
    legalFirstName: 'Mario', legalLastName: 'Rossi', legalFiscalCode: 'RSSMRA80E05G535X', legalBirthDate: '1980-05-05',
    legalResidenceAddr: 'Via Roma 1', legalResidenceCity: 'Piacenza', legalResidenceZip: '29121',
  };

  // `rejected` c'è perché il rifiuto lascia il ruolo «seller» e la lettura lo fa passare: una
  // scrittura con l'elenco degli stati ammessi al posto di «non sospeso» gli darebbe sempre 409.
  it('stato vuoto, in attesa, approvato o rifiutato: la scrittura trova la riga e risponde 200', async () => {
    for (const approval_status of [null, 'pending', 'approved', 'rejected']) {
      stato.profilo = { role: 'seller', approval_status, store_name: 'Bar Roma' };
      stato.rigaAllaScrittura = { role: 'seller', approval_status };
      stato.scritture = [];
      const r = await chiama(salvaTitolare, titolare, 'PATCH');
      expect(r.status, `stato ${String(approval_status)}: «ricarica la pagina» invece di salvare`).toBe(200);
      expect(stato.scritture).toHaveLength(1);
    }
  });

  it('nella scrittura ricontrolla chi chiama e il ruolo, anche se il corpo porta un altro id', async () => {
    stato.profilo = { role: 'seller', approval_status: null, store_name: 'Bar Roma' };
    await chiama(salvaTitolare, { ...titolare, id: 'altro-utente', userId: 'altro-utente' }, 'PATCH');
    expect(stato.filtriScrittura).toContainEqual(['eq', ['id', 'utente-1']]);
    expect(stato.filtriScrittura).toContainEqual(['eq', ['role', 'seller']]);
    const gliId = stato.filtriScrittura.filter(([, a]) => a[0] === 'id');
    expect(gliId.every(([, a]) => a[1] === 'utente-1'), 'un id preso dal corpo arriva alla scrittura').toBe(true);
    expect(stato.scritture[0]).not.toHaveProperty('id');
  });

  it('se fra la lettura e la scrittura il negozio è sospeso o non è più un negozio, non scrive: 409', async () => {
    for (const riga of [{ role: 'seller', approval_status: 'suspended' }, { role: 'buyer', approval_status: null }]) {
      stato.profilo = { role: 'seller', approval_status: 'approved', store_name: 'Bar Roma' };
      stato.rigaAllaScrittura = riga;
      stato.avvisi = [];
      const r = await chiama(salvaTitolare, titolare, 'PATCH');
      expect(r.status, `riga alla scrittura ${JSON.stringify(riga)}`).toBe(409);
      expect(stato.avvisi).toEqual([]);
    }
  });
});

describe('lo staff non approva un negozio senza sapere chi firma', async () => {
  const { motivoPerNonApprovare } = await import('@/lib/admin/regole-approvazione');
  // 07/12/2026 — Con nome e posizione, che l'approvazione pretende da quando ci si iscrive con le sole spunte.
  const negozio = { role: 'seller', approval_status: 'pending', business_vat_number: '01234567897', store_name: 'Bar Roma', store_address: 'Via Roma 1, 29121 Piacenza', store_lat: 45.0526, store_lng: 9.693 };
  const titolare = { legal_first_name: 'Mario', legal_last_name: 'Rossi', legal_fiscal_code: 'RSSMRA80E05G535X', legal_birth_date: '1980-05-05' };

  it('con la sola partita IVA del modulo corto non si approva, e il motivo dice dove scriverli', () => {
    const motivo = motivoPerNonApprovare(negozio, 'approve', '2026-11-25');
    expect(motivo).toContain('mancano i dati del titolare');
    expect(motivo).toContain('data di nascita');
    expect(motivo).toContain('Richiesta in valutazione');
  });

  it('basta che manchi la data di nascita: è quella che ferma i minorenni', () => {
    const { legal_birth_date: _tolta, ...senzaData } = titolare;
    expect(motivoPerNonApprovare({ ...negozio, ...senzaData }, 'approve', '2026-11-25')).toMatch(/titolare \(data di nascita\)/);
  });

  it('alla riattivazione il motivo non manda il negozio sospeso su /sell, che per lui è chiuso', () => {
    const motivo = motivoPerNonApprovare({ ...negozio, approval_status: 'suspended', approved_by: null }, 'reactivate', '2026-11-25');
    expect(motivo).toContain('mancano i dati del titolare');
    expect(motivo).not.toContain('/sell');
  });

  it('coi dati del titolare si approva', () => {
    expect(motivoPerNonApprovare({ ...negozio, ...titolare }, 'approve', '2026-11-25')).toBeNull();
  });
});
