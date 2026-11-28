import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fintoAdmin, nuovoDatabase, type DatabaseFinto } from './aiuti/onda3-r11-finta-iscrizione';

/**
 * ONDA 3 · R11-006 — OLTRE 10.000 UTENTI UN NEGOZIO NUOVO SI ISCRIVE LO STESSO.
 *
 * `iscriviAttivita` cercava l'utente dell'attività leggendo gli utenti di Supabase Auth a pagine da 1000, al
 * massimo 10: oltre i 10.000 la ricerca non arrivava in fondo e ogni iscrizione rispondeva «guasto» (503,
 * «Riprova fra poco»). Ora chiede alla funzione del database della migrazione onda3_R11_1, in una lettura.
 * Casi (dato → atteso):
 *  · 12.000 utenti, nessuno è quest'attività, la funzione c'è → il negozio nasce, nessuna pagina di utenti letta;
 *  · la funzione trova l'utente col segno (titolare che ha accettato) → «già con accesso», nessun doppione;
 *  · la funzione trova l'utente con l'email finta e bloccato (iscrizione a metà) → si finisce, senza crearne un altro;
 *  · il pulsante (`attivitaGiaIscritta`) usa la stessa lettura;
 *  · la funzione non c'è ancora (PGRST202) → si cerca a pagine come prima (e il tetto resta: 503);
 *  · la funzione risponde con un errore → nessun negozio alla cieca.
 */

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

const { attivitaGiaIscritta, emailDiSistema, iscriviAttivita } = await import('@/lib/agenzia/nuova-attivita');

const BAR = { tipo: 'nuova-attivita' as const, nome: 'Bar Sport', citta: 'Piacenza', indirizzo: 'Via Roma 1' };
const FORMA = /^[a-z0-9-]+-[0-9a-f]{10}\.preventivo@mycity-system\.local$/;
let db: DatabaseFinto;

/** La funzione del database, come la scrive la migrazione: solo email di sistema, prima chi ha il segno. */
function conLaFunzione() {
  db.rispostaRpc = (nome, argomenti) => {
    if (nome !== 'utente_dell_attivita_di_sistema') return { data: null, error: { code: 'PGRST202', message: 'non trovata' } };
    const email = String(argomenti.p_email ?? '').toLowerCase();
    if (!FORMA.test(email)) return { data: [], error: null };
    const righe = db.utenti
      .filter((u) => u.email.toLowerCase() === email || u.app_metadata?.email_di_sistema === email)
      .sort((a, b) => Number(b.app_metadata?.email_di_sistema === email) - Number(a.app_metadata?.email_di_sistema === email))
      .slice(0, 5)
      .map((u) => ({ id: u.id, email: u.email, banned_until: u.banned_until ?? null, segno: (u.app_metadata?.email_di_sistema as string | undefined) ?? null }));
    return { data: righe, error: null };
  };
}

/** Tanti clienti qualunque: più del tetto della ricerca a pagine. */
function moltiUtenti(n = 12_000) {
  for (let i = 0; i < n; i += 1) db.utenti.push({ id: `cliente-${i}`, email: `cliente${i}@esempio.it` });
}

beforeEach(() => {
  db = nuovoDatabase();
});

describe('R11-006 — con la funzione del database', () => {
  it('oltre 10.000 utenti il negozio nuovo nasce, senza leggere gli utenti a pagine', async () => {
    moltiUtenti();
    conLaFunzione();
    const esito = await iscriviAttivita(fintoAdmin(db), BAR);
    expect(esito).toMatchObject({ ok: true, nuova: true });
    expect(db.creati).toHaveLength(1);
    expect(db.pagineLette).toBe(0);
    expect(db.rpc[0]).toEqual({ nome: 'utente_dell_attivita_di_sistema', argomenti: { p_email: emailDiSistema(BAR) } });
  });

  it('il titolare che ha accettato si riconosce dal segno: niente doppione', async () => {
    moltiUtenti();
    conLaFunzione();
    const id = 'negozio-accettato';
    db.utenti.push({ id, email: 'titolare@barsport.it', app_metadata: { email_di_sistema: emailDiSistema(BAR) } });
    db.profili.set(id, { id, role: 'seller', approval_status: 'pending', store_name: 'Bar Sport', city: 'Piacenza' });
    db.link.push({ seller_id: id, codice: 'a'.repeat(64), stato: 'accettato', creato_il: '2026-11-30T10:00:00.000Z' });
    expect(await iscriviAttivita(fintoAdmin(db), BAR)).toMatchObject({ ok: false, motivo: 'gia-con-accesso' });
    expect(db.creati).toHaveLength(0);
    expect(db.pagineLette).toBe(0);
  });

  it('l iscrizione rimasta a metà (email finta, bloccato) si finisce, senza crearne un altro', async () => {
    moltiUtenti();
    conLaFunzione();
    const id = 'negozio-a-meta';
    db.utenti.push({ id, email: emailDiSistema(BAR), banned_until: new Date(Date.now() + 86_400_000).toISOString() });
    db.profili.set(id, { id, role: 'seller', is_approved: false, approval_status: 'pending' });
    expect(await iscriviAttivita(fintoAdmin(db), BAR)).toMatchObject({ ok: true, id, nuova: true });
    expect(db.creati).toHaveLength(0);
    expect(db.pagineLette).toBe(0);
  });

  it('il pulsante dell agente usa la stessa lettura', async () => {
    moltiUtenti();
    conLaFunzione();
    const id = 'negozio-accettato';
    db.utenti.push({ id, email: 'titolare@barsport.it', app_metadata: { email_di_sistema: emailDiSistema(BAR) } });
    db.profili.set(id, { id, store_name: 'BAR SPORT', store_address: 'Via Roma 1, Piacenza' });
    expect(await attivitaGiaIscritta(fintoAdmin(db), { nome: 'Bar Sport', citta: 'Piacenza' })).toEqual({ id, indirizzo: 'Via Roma 1, Piacenza' });
    expect(db.pagineLette).toBe(0);
  });
});

describe('R11-006 — senza la funzione, o con la funzione giù', () => {
  it('se la funzione non c è ancora si cerca a pagine come prima', async () => {
    db.utenti.push({ id: 'cliente', email: 'cliente@esempio.it' });
    const esito = await iscriviAttivita(fintoAdmin(db), BAR);
    expect(esito).toMatchObject({ ok: true, nuova: true });
    expect(db.pagineLette).toBeGreaterThan(0);
    // E il tetto di prima resta, solo per questo caso: oltre 10.000, nessun negozio alla cieca.
    db = nuovoDatabase();
    moltiUtenti(10_000);
    expect(await iscriviAttivita(fintoAdmin(db), BAR)).toMatchObject({ ok: false, motivo: 'guasto' });
    expect(db.creati).toHaveLength(0);
  });

  it('se la funzione risponde con un errore, nessun negozio alla cieca', async () => {
    db.rispostaRpc = () => ({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } });
    expect(await iscriviAttivita(fintoAdmin(db), BAR)).toMatchObject({ ok: false, motivo: 'guasto' });
    expect(db.creati).toHaveLength(0);
    expect(db.pagineLette).toBe(0);
  });
});
