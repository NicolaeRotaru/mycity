import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fintoGiroNotturno, type Voce } from './aiuti/finto-giro-notturno';
import {
  eseguiPotature,
  potatureDiRitenzione,
  potaturaDegliOrfaniDelleProve,
  type ClientePotature,
} from '@/lib/privacy/potature-ritenzione';

/**
 * 4/12/2026 — LE FOTO DELLA CONSEGNA NON SPARISCONO CON UNA CONTESTAZIONE ANCORA APERTA.
 *
 * L'informativa promette per le prove di consegna e d'incasso «90 giorni dalla consegna, o fino
 * alla chiusura della contestazione». La notte toglieva dal secchio `cod-proof` le foto di ogni
 * ordine consegnato da più di 90 giorni, e il passo degli orfani quelle che nessun ordine indicava
 * più, anche con un reclamo aperto o una contestazione in banca aperta: le prove sparivano mentre
 * qualcuno doveva ancora decidere. Qui la notte gira davvero, su un finto database, con l'orologio
 * fermo.
 */

const ADESSO = new Date('2026-12-04T03:00:00Z');
const giorniFa = (g: number) => new Date(ADESSO.getTime() - g * 86_400_000).toISOString();

// Quattro ordini consegnati da più di 90 giorni.
const RECLAMO_APERTO = '11111111-1111-4111-8111-111111111111';
const RECLAMO_IN_ESAME = '22222222-2222-4222-8222-222222222222';
const BANCA_APERTA = '33333333-3333-4333-8333-333333333333';
const TUTTO_CHIUSO = '44444444-4444-4444-8444-444444444444';

const foto = (ordine: string) => `fattorino-1/${ordine}/contanti.jpg`;

const registro = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });

function rimossi(diario: Voce[]): string[] {
  return diario.flatMap((v) => (v.op === 'file-rimossi' && v.secchio === 'cod-proof' ? v.percorsi : []));
}

/** Gli ordini come li lascia la funzione dei 90 giorni: colonne delle prove già vuote. */
function ordini() {
  return [
    { id: RECLAMO_APERTO, dispute_status: null, cash_photo_url: null },
    { id: RECLAMO_IN_ESAME, dispute_status: null, cash_photo_url: null },
    { id: BANCA_APERTA, dispute_status: 'OPEN', cash_photo_url: null },
    { id: TUTTO_CHIUSO, dispute_status: 'WON', cash_photo_url: null },
  ];
}

function reclami() {
  return [
    { id: 'r1', order_id: RECLAMO_APERTO, status: 'open' },
    { id: 'r2', order_id: RECLAMO_IN_ESAME, status: 'under_review' },
    { id: 'r3', order_id: TUTTO_CHIUSO, status: 'resolved_seller' },
  ];
}

const TUTTI = [RECLAMO_APERTO, RECLAMO_IN_ESAME, BANCA_APERTA, TUTTO_CHIUSO];

function laScadenzaDei90Giorni(adessoMs: number) {
  return potatureDiRitenzione(adessoMs).filter((p) => p.cosa === 'foto-consegna');
}

describe('la scadenza dei 90 giorni delle foto della consegna', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(ADESSO); });
  afterEach(() => { vi.useRealTimers(); });

  it('IL CASO CHE ROMPEVA — con un reclamo o una contestazione in banca aperti le foto restano nel secchio', async () => {
    const finto = fintoGiroNotturno({
      tabelle: { orders: ordini(), disputes: reclami() },
      rpc: {
        foto_consegna_da_cancellare: {
          data: TUTTI.map((id) => ({ order_id: id, percorsi: [foto(id)] })),
          error: null,
        },
      },
    });

    const rapporto = await eseguiPotature(
      finto.admin as unknown as ClientePotature, registro(), Date.now(), laScadenzaDei90Giorni(Date.now()),
    );

    expect(rapporto.fallite, 'la potatura delle foto non è riuscita').toBe(0);
    expect(
      rimossi(finto.diario),
      'le foto di un ordine con la contestazione ancora aperta sono sparite: l’informativa promette di tenerle fino alla chiusura',
    ).toEqual([foto(TUTTO_CHIUSO)]);
  });

  it('se non riesce a leggere i reclami non toglie niente, e la notte lo dice', async () => {
    const finto = fintoGiroNotturno({
      tabelle: { orders: ordini(), disputes: reclami() },
      rpc: {
        foto_consegna_da_cancellare: {
          data: TUTTI.map((id) => ({ order_id: id, percorsi: [foto(id)] })),
          error: null,
        },
      },
      guasti: [{ tabella: 'disputes', azione: 'select', messaggio: 'permission denied for table disputes' }],
    });

    const rapporto = await eseguiPotature(
      finto.admin as unknown as ClientePotature, registro(), Date.now(), laScadenzaDei90Giorni(Date.now()),
    );

    expect(rimossi(finto.diario), 'senza sapere quali reclami sono aperti ha tolto le foto lo stesso').toEqual([]);
    expect(rapporto.fallite, 'la lettura dei reclami è caduta e la notte risulta riuscita').toBe(1);
  });
});

describe('il passo degli orfani del secchio cod-proof', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(ADESSO); });
  afterEach(() => { vi.useRealTimers(); });

  function secchio() {
    const cartelle: Record<string, Array<{ name: string; id: string | null; created_at?: string | null }>> = {
      '': [{ name: 'fattorino-1', id: null }],
      'fattorino-1': TUTTI.map((id) => ({ name: id, id: null })),
    };
    for (const id of TUTTI) {
      cartelle[`fattorino-1/${id}`] = [{ name: 'contanti.jpg', id: `file-${id}`, created_at: giorniFa(100) }];
    }
    return { 'cod-proof': cartelle };
  }

  it('non toglie le foto rimaste senza colonna finché la contestazione è aperta, e le toglie dopo la chiusura', async () => {
    const tabelle = { orders: ordini(), disputes: reclami() };
    const finto = fintoGiroNotturno({ tabelle, secchi: secchio() });

    const prima = await eseguiPotature(
      finto.admin as unknown as ClientePotature, registro(), Date.now(), [potaturaDegliOrfaniDelleProve(Date.now())],
    );
    expect(prima.fallite).toBe(0);
    expect(
      rimossi(finto.diario),
      'il passo degli orfani ha tolto le foto di un ordine con la contestazione ancora aperta',
    ).toEqual([foto(TUTTO_CHIUSO)]);

    // Il reclamo si chiude: la notte dopo le sue foto se ne vanno.
    tabelle.disputes.find((d) => d.order_id === RECLAMO_APERTO)!.status = 'resolved_buyer';
    vi.setSystemTime(new Date(ADESSO.getTime() + 86_400_000));
    finto.diario.length = 0;

    const dopo = await eseguiPotature(
      finto.admin as unknown as ClientePotature, registro(), Date.now(), [potaturaDegliOrfaniDelleProve(Date.now())],
    );
    expect(dopo.fallite).toBe(0);
    expect(rimossi(finto.diario).sort()).toEqual([foto(RECLAMO_APERTO), foto(TUTTO_CHIUSO)].sort());
  });
});
