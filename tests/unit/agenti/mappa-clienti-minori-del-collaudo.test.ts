import { describe, it, expect, vi, beforeEach } from 'vitest';
import { nuovoDb, supabaseFinto } from '../agenzia/_supabase-finto';
import { fintoAdmin, nuovoDatabase } from '../aiuti/onda3-r11-finta-iscrizione';

const log = vi.hoisted(() => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logger: log }));
beforeEach(() => { log.error.mockClear(); });

const { posizioneDallaMappa, leggiClienti } = await import('@/lib/agenti/clienti');
const { iscriviAttivita } = await import('@/lib/agenzia/nuova-attivita');
const { forseGiaSuMyCity } = await import('@/lib/agenti/clienti-vista');
const { stessoIndirizzo } = await import('@/lib/agenzia/indirizzo-certo');
const { leggiIndirizzoGoogle } = await import('@/lib/agenti/link');

/**
 * I SEI MINORI DEL COLLAUDO INDIPENDENTE DEL TERZO GIRO (mycity#399), 3/12/2026. Ogni blocco è rosso sul commit 595e27b2
 * e verde dopo la riparazione.
 */
const flusso = { osm: 'node/1', nome: 'Forno Uno', tipo: 'panetteria', segmento: null, indirizzo: null, telefono: null, sito: null, lat: 45.05, lon: 9.69, distanza_m: 300, punteggio: 80, perche: null, offerta: null, mappa: null, dossier: null, settimana: null, in_fila: true, prenotata_da: null, stato: 'da_visitare' };
const linkDelFlusso = (q: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;

describe('1. la riga della mappa si trova anche fra più di 500 righe con le stesse parole', () => {
  // Le 600 righe davanti hanno le stesse parole lunghe di «Da Mo»: «Italia» nel primo caso, «Via» nel secondo.
  const conIndirizzoPieno = (i: number) => linkDelFlusso(`Negozio ${i}, Via Po ${i + 2}, 29121 Piacenza PC, Italia`);
  const conLaSolaVia = (i: number) => linkDelFlusso(`Negozio ${i}, Via Po ${i + 2}, Piacenza`);
  for (const [nome, q, riga] of [['col CAP e «Italia»', 'Da Mo, Via Po 1, 29121 Piacenza PC, Italia', conIndirizzoPieno], ['con la sola via', 'Da Mo, Via Po 1, Piacenza', conLaSolaVia]] as const) {
    it(`«Da Mo», ${nome}, ultima di 601 righe`, async () => {
      const d = nuovoDb();
      const mappa = linkDelFlusso(q);
      d.tabelle.clienti_da_visitare = [
        ...Array.from({ length: 600 }, (_, i) => ({ ...flusso, osm: `node/${i + 100}`, mappa: riga(i), lat: 45.05, lon: 9.69 })),
        { ...flusso, osm: 'node/99', nome: 'Da Mo', mappa, lat: 45.0533, lon: 9.6925 },
      ];
      const finto = supabaseFinto(d) as never;
      expect(await posizioneDallaMappa(finto, leggiIndirizzoGoogle(mappa).link)).toEqual({ lat: 45.0533, lon: 9.6925 });
      expect(await posizioneDallaMappa(finto, mappa.replace(/%20/g, '+'))).toEqual({ lat: 45.0533, lon: 9.6925 });
    });
  }
});

const dentro = (osm: string, nome: string, lat: number | null, lon: number | null) => ({ ...flusso, osm, nome, lat, lon, distanzaM: null, inFila: true, presa: 'libera', stato: 'iscritta', suMyCity: true }) as never;
const fila = (osm: string, nome: string, lat: number | null = 45.05, lon: number | null = 9.69) => ({ ...flusso, osm, nome, lat, lon, distanzaM: 300, inFila: true, presa: 'libera', stato: 'da_visitare' }) as never;

describe('2. due nomi uguali danno l’avviso anche se sono fatti di parole corte o comuni', () => {
  it('«Bar Roma», «Da Gino», «Caffè Duomo», «L’Angolo del Pane» a 2 m: avvisati', () => {
    for (const [mio, suo] of [['Bar Roma', 'BAR ROMA'], ['Da Gino', 'Da Gino'], ['Caffè Duomo', 'Caffe Duomo'], ["L'Angolo del Pane", 'L’Angolo del Pane']]) {
      const l = [dentro('mycity/x', suo, 45.05301, 9.69171), fila('node/x', mio, 45.05300, 9.69170)];
      expect(forseGiaSuMyCity(l).get('node/x'), mio).toBe(suo);
    }
  });
  it('lo stesso nome a più di 1,5 km non si avvisa', () => {
    const l = [dentro('mycity/x', 'Bar Roma', 45.0700, 9.7300), fila('node/x', 'Bar Roma', 45.0530, 9.6917)];
    expect(forseGiaSuMyCity(l).size).toBe(0);
  });
});

describe('3. le parole comuni non fanno più avvisi falsi', () => {
  const COPPIE: [string, string][] = [
    ['Tabacchi Rossi', 'Bar Tabacchi Verdi'],
    ['Sartoria Bianca', 'Sartoria Elena'],
    ['Pizzeria Napoletana', 'Friggitoria Napoletana'],
    ['Centro Estetico Luna', 'Estetico Sole'],
    ["Bar Sant'Antonino", "Farmacia Sant'Antonino"],
    ['Bar Cavalli', 'Ferramenta Cavalli'],
    ['Ristorante Cinese Hong', 'Market Cinese'],
    ['Barber Toni', 'Mario Barber'],
    ['Locanda del Sole', 'Locanda Mazzini'],
    ['Il Fornaio di Piero', 'Fornaio Bianco'],
    ['Ferrari Ferramenta', 'Pasticceria Ferrari'],
  ];
  it('nessuna di queste coppie è avvisata', () => {
    const falsi = COPPIE.filter(([a, b], i) => forseGiaSuMyCity([dentro(`mycity/${i}`, b, null, null), fila(`node/${i}`, a, null, null)]).has(`node/${i}`));
    expect(falsi).toEqual([]);
  });
});

describe('4. lo stesso indirizzo vuol dire la stessa via e lo stesso civico', () => {
  it('«Via Roma 1» non è «Via Roma 12», e «Via Roma» senza civico non è «Via Roma 45»', () => {
    expect(stessoIndirizzo('Via Roma 1', 'Via Roma 12, Piacenza')).toBe(false);
    expect(stessoIndirizzo('Via Roma', 'Via Roma 45')).toBe(false);
    expect(stessoIndirizzo('Via Roma 1', 'Via Romagnosi 1')).toBe(false);
  });
  it('scritti diversi ma uguali restano uguali', () => {
    expect(stessoIndirizzo('Via Roma 1', 'via roma, 1 - 29121 Piacenza PC, Italia')).toBe(true);
    expect(stessoIndirizzo("Viale Sant'Ambrogio 6/B", 'viale sant ambrogio 6b, 29121 Piacenza')).toBe(true);
    expect(stessoIndirizzo('V.le Risorgimento 3', 'Viale Risorgimento 3')).toBe(true);
  });
  it('la posizione non passa da «Via Roma 1» a «Via Roma 12»', async () => {
    const d = nuovoDatabase();
    const a = { tipo: 'nuova-attivita' as const, nome: 'Bar Sport', citta: 'Piacenza', indirizzo: 'Via Roma 12' };
    await iscriviAttivita(fintoAdmin(d), a);
    await iscriviAttivita(fintoAdmin(d), { ...a, indirizzo: 'Via Roma 1' }, { lat: 45.0529, lon: 9.6917 });
    expect([...d.profili.values()][0].store_lat ?? null).toBeNull();
  });
});

describe('5. dal modulo 12 un omonimo con un’altra via certa non riscrive il negozio', () => {
  it('«Bar Sport, Via Verdi 30» dopo «Bar Sport, Via Roma 1» con la posizione: rifiutato, niente cambia', async () => {
    const d = nuovoDatabase();
    const a = { tipo: 'nuova-attivita' as const, nome: 'Bar Sport', citta: 'Piacenza', indirizzo: 'Via Roma 1' };
    expect((await iscriviAttivita(fintoAdmin(d), a, { lat: 45.0529, lon: 9.6917 })).ok).toBe(true);
    const e = await iscriviAttivita(fintoAdmin(d), { ...a, indirizzo: 'Via Verdi 30' });
    expect(e.ok).toBe(false);
    expect(e).toMatchObject({ ok: false, motivo: 'omonimo' });
    const p = [...d.profili.values()][0];
    expect(String(p.store_address)).toContain('Via Roma 1');
    expect(p).toMatchObject({ store_lat: 45.0529, store_lng: 9.6917 });
  });
});

describe('latente: archivio e abbonamenti si leggono a pagine', () => {
  /** Un finto Supabase che, come PostgREST, dà al massimo 1000 righe a chi non chiede le pagine. */
  function conTetto(db: ReturnType<typeof nuovoDb>) {
    const base = supabaseFinto(db) as unknown as { from: (t: string) => Record<string, (...a: unknown[]) => unknown> };
    return {
      ...base,
      from(tabella: string) {
        const q = base.from(tabella);
        let pagine = false;
        const avvolto: Record<string, unknown> = {};
        for (const k of Object.keys(q)) {
          if (k === 'then') continue;
          avvolto[k] = (...a: unknown[]) => { if (k === 'range') pagine = true; const r = (q[k] as (...x: unknown[]) => unknown)(...a); return r === q ? avvolto : r; };
        }
        avvolto.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) =>
          (q.then as (o: (v: { data: unknown; error: unknown }) => unknown, k?: (e: unknown) => unknown) => Promise<unknown>)((v) => ok(!pagine && Array.isArray(v.data) ? { ...v, data: v.data.slice(0, 1000) } : v), ko);
        return avvolto;
      },
    } as never;
  }
  it('un negozio archivio numero 1001 non torna verde', async () => {
    const d = nuovoDb();
    d.tabelle.clienti_da_visitare = [flusso];
    d.tabelle.profiles = [{ id: 'p-vero', role: 'seller', store_name: 'Archiviato Tardi', store_lat: 45.05, store_lng: 9.69, is_approved: true, approval_status: 'approved', visibile_senza_abbonamento: true }];
    d.tabelle.attivita_archiviate = [...Array.from({ length: 1000 }, (_, i) => ({ id: `a-${i}`, id_attivita: `x-${i}`, riaperta_il: null })), { id: 'a-ultimo', id_attivita: 'p-vero', riaperta_il: null }];
    d.tabelle.abbonamenti_servizi = [];
    const l = await leggiClienti(conTetto(d), { id: 'a', admin: false });
    expect(l.some((c) => c.suMyCity)).toBe(false);
  });
  it('un abbonamento numero 1001 dà ancora il link alla vetrina', async () => {
    const d = nuovoDb();
    d.tabelle.clienti_da_visitare = [flusso];
    d.tabelle.profiles = [{ id: 'p-abb', role: 'seller', store_name: 'Abbonato Tardi', store_lat: 45.05, store_lng: 9.69, is_approved: true, approval_status: 'approved', visibile_senza_abbonamento: false }];
    d.tabelle.attivita_archiviate = [];
    d.tabelle.abbonamenti_servizi = [...Array.from({ length: 1000 }, (_, i) => ({ id: `s-${i}`, seller_id: `x-${i}`, stato: 'active' })), { id: 's-ultimo', seller_id: 'p-abb', stato: 'active' }];
    const l = await leggiClienti(conTetto(d), { id: 'a', admin: false });
    expect(l.find((c) => c.nome === 'Abbonato Tardi')?.vetrina).toBe('/store/p-abb');
  });
});
