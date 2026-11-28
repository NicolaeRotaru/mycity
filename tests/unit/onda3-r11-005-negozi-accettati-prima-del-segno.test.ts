import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fintoAdmin, nuovoDatabase, type DatabaseFinto } from './aiuti/onda3-r11-finta-iscrizione';

/**
 * ONDA 3 · R11-005 — I NEGOZI CHE AVEVANO GIÀ ACCETTATO PRIMA DELLA CORREZIONE NON NASCONO PIÙ DOPPI.
 *
 * Il segno `app_metadata.email_di_sistema` ce l'hanno gli utenti creati dopo il 27/11 sera; la 999f lo dà solo a
 * chi ha ancora l'email finta. Un negozio che aveva già accettato prima ha la sua email vera e nessun segno: per
 * `iscriviAttivita` non esisteva, e un nuovo invio dal modulo 12 o dal pulsante creava un secondo negozio
 * nascosto. Ora lo si ritrova dal preventivo col link e dal profilo (nome e città con cui era stato iscritto),
 * senza scrivere niente su Supabase Auth. Casi (dato → atteso):
 *  · accettato prima del segno, stesso nome e città → `gia-con-accesso`, nessun utente nuovo;
 *  · lo stesso nome scritto in un altro modo («BAR SPORT») → riconosciuto lo stesso (stessa email finta);
 *  · il pulsante dell'agente lo vede come già iscritto (per il controllo degli omonimi);
 *  · stesso nome in un'altra città → è un'altra attività: nasce;
 *  · Ora del Gusto (migrazione 708, email finta di altra forma, senza città) ancora aperta → si riprende lei,
 *    non nasce un doppione;
 *  · la lettura dei preventivi non riesce → nessun negozio alla cieca.
 */

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

const { attivitaGiaIscritta, iscriviAttivita, ISCRITTI_PRIMA_DEL_SEGNO } = await import('@/lib/agenzia/nuova-attivita');

let db: DatabaseFinto;
const BAR = { tipo: 'nuova-attivita' as const, nome: 'Bar Sport', citta: 'Piacenza', indirizzo: 'Via Roma 1' };
const VECCHIO = '00000000-0000-4000-8000-000000000501';

/** Il negozio che aveva accettato il 26/11: email del titolare, nessun segno, preventivo accettato. */
function accettatoPrimaDelSegno() {
  db.utenti.push({ id: VECCHIO, email: 'titolare@barsport.it' });
  db.profili.set(VECCHIO, { id: VECCHIO, role: 'seller', is_approved: false, approval_status: 'pending', store_name: 'Bar Sport', city: 'Piacenza', store_address: 'Via Roma 1, Piacenza' });
  db.link.push({ seller_id: VECCHIO, codice: 'b'.repeat(64), stato: 'accettato', creato_il: '2026-11-26T09:30:00.000Z' });
}

beforeEach(() => {
  db = nuovoDatabase();
});

describe('R11-005 — negozi accettati prima del segno', () => {
  it('lo stesso nome e città non fanno nascere un secondo negozio', async () => {
    accettatoPrimaDelSegno();
    expect(await iscriviAttivita(fintoAdmin(db), BAR)).toMatchObject({ ok: false, motivo: 'gia-con-accesso' });
    expect(db.creati).toHaveLength(0);
    expect(db.link).toHaveLength(1);
  });

  it('anche col nome scritto in un altro modo', async () => {
    accettatoPrimaDelSegno();
    expect(await iscriviAttivita(fintoAdmin(db), { ...BAR, nome: 'BAR SPORT' })).toMatchObject({ ok: false, motivo: 'gia-con-accesso' });
    expect(db.creati).toHaveLength(0);
  });

  it('il pulsante dell agente lo vede già iscritto, col suo indirizzo', async () => {
    accettatoPrimaDelSegno();
    expect(await attivitaGiaIscritta(fintoAdmin(db), { nome: 'bar sport', citta: 'Piacenza' })).toEqual({ id: VECCHIO, indirizzo: 'Via Roma 1, Piacenza' });
  });

  it('lo stesso nome in un altra città è un altra attività', async () => {
    accettatoPrimaDelSegno();
    const esito = await iscriviAttivita(fintoAdmin(db), { ...BAR, citta: 'Milano' });
    expect(esito).toMatchObject({ ok: true, nuova: true });
    expect(db.creati).toHaveLength(1);
  });

  it('Ora del Gusto (708) ancora aperta si riprende lei, senza doppione', async () => {
    const ODG = '0de1905e-7000-4000-8000-000000000001';
    db.utenti.push({ id: ODG, email: 'ora-del-gusto.preventivo@mycity-system.local', banned_until: '2126-01-01T00:00:00.000Z' });
    db.profili.set(ODG, { id: ODG, role: 'seller', is_approved: false, approval_status: null, store_name: 'Ora del Gusto' });
    db.link.push({ seller_id: ODG, codice: 'c'.repeat(64), stato: 'aperto', creato_il: '2026-11-24T18:00:00.000Z' });
    const esito = await iscriviAttivita(fintoAdmin(db), { tipo: 'nuova-attivita', nome: 'Ora del Gusto', citta: 'Piacenza' });
    expect(esito).toMatchObject({ ok: true, id: ODG, nuova: false });
    expect(db.creati).toHaveLength(0);
    expect(db.link).toHaveLength(1);
  });

  it('i preventivi nati dopo il segno non si guardano qui (hanno il segno e si ritrovano dagli utenti)', async () => {
    accettatoPrimaDelSegno();
    db.link[0].creato_il = ISCRITTI_PRIMA_DEL_SEGNO;
    // Senza segno e nato dopo: è un caso che non esiste, e il nome da solo non basta a fondere.
    expect(await iscriviAttivita(fintoAdmin(db), BAR)).toMatchObject({ ok: true, nuova: true });
  });

  it('se i preventivi non si leggono, nessun negozio alla cieca', async () => {
    accettatoPrimaDelSegno();
    const admin = fintoAdmin(db);
    const vero = admin.from.bind(admin);
    (admin as unknown as { from: (t: string) => unknown }).from = (t: string) => {
      const q = vero(t) as unknown as Record<string, unknown>;
      if (t !== 'preventivi_con_codice') return q;
      return { ...q, select: () => ({ lt: () => ({ limit: async () => ({ data: null, error: { message: 'database giù' } }) }) }) };
    };
    expect(await iscriviAttivita(admin, BAR)).toMatchObject({ ok: false, motivo: 'guasto' });
    expect(db.creati).toHaveLength(0);
  });
});
