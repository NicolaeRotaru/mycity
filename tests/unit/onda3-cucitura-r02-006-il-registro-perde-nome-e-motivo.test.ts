import { describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), spesa: vi.fn() } }));

import { cancellaAccount, togliINomiDalRegistro } from '@/lib/account/cancellazione';
import { fintoMondo } from './aiuti/finta-cancellazione-account';

/**
 * Onda 3 · CUC-R02-006 — I nomi di sedici account cancellati restavano nel registro delle azioni.
 *
 * La moderazione scriveva nel registro il nome della persona (fino al giro 1) e scrive ancora il
 * motivo libero dell'amministratore, che può contenerlo. Le righe sopravvivono alla cancellazione
 * (`target_id` è testo): adesso la cancellazione toglie `name` e `reason` dalle righe di
 * `audit_logs` e `activity_events` che riguardano la persona, e lascia il resto della riga.
 */

type Riga = { id: string; target_table: string; target_id: string; metadata: unknown };

/** Un registro finto che applica i filtri come PostgREST (jsonb confrontato per valore). */
function registroFinto(tabelle: Record<string, Riga[]>, opzioni: { cambiaPrimaDiScrivere?: string } = {}) {
  const uguale = (a: unknown, b: unknown) => JSON.stringify(ordina(a)) === JSON.stringify(ordina(b));
  const ordina = (v: unknown): unknown =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, ordina(x)]))
      : v;
  const passa = (r: Riga, filtri: Array<[string, string]>) =>
    filtri.every(([c, v]) => (c === 'metadata' ? uguale(r.metadata, JSON.parse(v)) : String((r as Record<string, unknown>)[c]) === v));
  return {
    from(tabella: string) {
      const righe = tabelle[tabella] ?? [];
      return {
        select() {
          const filtri: Array<[string, string]> = [];
          const catena = {
            eq(c: string, v: string) {
              filtri.push([c, v]);
              return filtri.length === 2
                ? Promise.resolve({ data: righe.filter((r) => passa(r, filtri)).map((r) => ({ id: r.id, metadata: structuredClone(r.metadata) })), error: null })
                : catena;
            },
          };
          return catena;
        },
        update(valori: Record<string, unknown>) {
          const filtri: Array<[string, string]> = [];
          const catena = {
            eq(c: string, v: string) { filtri.push([c, v]); return catena; },
            select() {
              const bersaglio = righe.find((r) => r.id === filtri.find(([c]) => c === 'id')?.[1]);
              if (bersaglio && opzioni.cambiaPrimaDiScrivere === bersaglio.id) {
                (bersaglio.metadata as Record<string, unknown>).nota = 'scritta nel frattempo';
              }
              const prese = righe.filter((r) => passa(r, filtri));
              for (const r of prese) Object.assign(r, valori);
              return Promise.resolve({ data: prese.map((r) => ({ id: r.id })), error: null });
            },
          };
          return catena;
        },
      };
    },
  };
}

const MARIA = 'utente-maria';

describe('CUC-R02-006 · la cancellazione toglie nome e motivo dal registro delle azioni', () => {
  it('IL CASO DELLA VOCE — nome e motivo tolti dalle righe della persona, il resto resta; le righe degli altri non si toccano', async () => {
    const tabelle: Record<string, Riga[]> = {
      audit_logs: [
        { id: 'a1', target_table: 'profiles', target_id: MARIA, metadata: { name: 'Maria Rossi', role: 'rider' } },
        { id: 'a2', target_table: 'profiles', target_id: MARIA, metadata: { role: 'rider', reason: 'Maria Rossi non si presenta alle consegne' } },
        { id: 'a3', target_table: 'profiles', target_id: MARIA, metadata: { ruolo_prima: 'buyer', ruolo_dopo: 'rider' } },
        { id: 'a4', target_table: 'profiles', target_id: 'altro', metadata: { name: 'Gino Bianchi', role: 'seller' } },
        { id: 'a5', target_table: 'orders', target_id: MARIA, metadata: { reason: 'nota di un ordine' } },
      ],
      activity_events: [
        { id: 'e1', target_table: 'profiles', target_id: MARIA, metadata: { name: 'Maria Rossi', role: 'rider', reason: null } },
      ],
    };
    const esito = await togliINomiDalRegistro(registroFinto(tabelle) as never, MARIA);

    expect(esito).toEqual({ ripulite: 3, guasti: [] });
    expect(tabelle.audit_logs.map((r) => [r.id, r.metadata])).toEqual([
      ['a1', { role: 'rider' }],
      ['a2', { role: 'rider' }],
      ['a3', { ruolo_prima: 'buyer', ruolo_dopo: 'rider' }],
      ['a4', { name: 'Gino Bianchi', role: 'seller' }],
      ['a5', { reason: 'nota di un ordine' }],
    ]);
    expect(tabelle.activity_events[0].metadata).toEqual({ role: 'rider' });
  });

  it('una riga cambiata fra la lettura e la scrittura non si riscrive: si annota e basta', async () => {
    const tabelle: Record<string, Riga[]> = {
      audit_logs: [{ id: 'a1', target_table: 'profiles', target_id: MARIA, metadata: { name: 'Maria Rossi', role: 'rider' } }],
      activity_events: [],
    };
    const esito = await togliINomiDalRegistro(registroFinto(tabelle, { cambiaPrimaDiScrivere: 'a1' }) as never, MARIA);
    expect(esito.ripulite).toBe(0);
    expect(esito.guasti.join(' ')).toMatch(/cambiata nel frattempo/);
    expect(tabelle.audit_logs[0].metadata).toEqual({ name: 'Maria Rossi', role: 'rider', nota: 'scritta nel frattempo' });
  });

  it('la cancellazione dell’account passa dal registro prima di chiudere l’account, e un registro illeggibile non la ferma', async () => {
    const mondo = fintoMondo();
    const esito = await cancellaAccount(mondo.admin as never, MARIA);
    const letture = mondo.diario.filter((v) => v.op === 'select').map((v) => (v as { tabella: string }).tabella);
    expect(letture).toEqual(expect.arrayContaining(['audit_logs', 'activity_events']));
    const chiude = mondo.diario.findIndex((v) => v.op === 'cancella-account');
    const registro = mondo.diario.findIndex((v) => v.op === 'select' && (v as { tabella: string }).tabella === 'audit_logs');
    expect(registro).toBeGreaterThanOrEqual(0);
    expect(chiude === -1 || registro < chiude).toBe(true);
    expect(esito.ok).toBe(true);
  });
});
