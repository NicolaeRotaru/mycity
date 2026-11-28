import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { creaFintoDatabase } from './aiuti/finto-database-dei-rimborsi';
import {
  AZIONE_CONTO_STRIPE_DA_CHIUDERE,
  MESI_DEL_REGISTRO_DELLE_AZIONI,
  eseguiPotature,
  potatureDiRitenzione,
  type ClientePotature,
} from '@/lib/privacy/potature-ritenzione';

/**
 * CUC-R17-003 — Chi cancella l'account da negozio o da fattorino lascia aperto il suo conto Stripe
 * collegato: il codice per chiuderlo (acct_…) sta solo nei dettagli della riga del registro
 * «conto Stripe da chiudere» (lib/account/cancellazione.ts). La potatura notturna azzerava i
 * dettagli di ogni riga dopo 12 mesi, quella compresa: col conto magari ancora aperto, il codice
 * spariva. Adesso quella riga si lascia stare; le altre si azzerano come prima.
 */
const GIORNO = 86_400_000;

async function unaNotteDopo(mesi: number) {
  const adesso = Date.UTC(2026, 10, 28, 3, 0, 0);
  const scritta = new Date(adesso - mesi * 31 * GIORNO).toISOString();
  const finto = creaFintoDatabase({
    audit_logs: [
      { id: 'a1', action: AZIONE_CONTO_STRIPE_DA_CHIUDERE, created_at: scritta, metadata: { conto: 'acct_1Negozio' }, ip: null },
      { id: 'a2', action: 'user.approve', created_at: scritta, metadata: { nome: 'Maria Rossi' }, ip: null },
    ],
  });
  const client = {
    from: finto.client.from,
    rpc: finto.client.rpc,
    storage: { from: () => ({ remove: async () => ({ error: null }) }) },
  } as unknown as ClientePotature;
  const passi = potatureDiRitenzione(adesso).filter((p) => p.cosa === 'audit_logs.metadata');
  expect(passi, 'la potatura dei dettagli del registro non c è più: la prova non misura').toHaveLength(1);
  const rapporto = await eseguiPotature(client, { info: vi.fn(), warn: vi.fn(), error: vi.fn() }, adesso, passi);
  expect(rapporto.esiti.every((e) => e.ok), JSON.stringify(rapporto.esiti)).toBe(true);
  const riga = (id: string) => finto.tabelle.audit_logs.find((r) => r.id === id)!;
  return { conto: riga('a1'), altra: riga('a2') };
}

describe('CUC-R17-003 — il codice del conto Stripe da chiudere non sparisce con la potatura dei 12 mesi', () => {
  it('dopo 13 mesi il codice del conto resta; i dettagli delle altre righe si azzerano', async () => {
    const { conto, altra } = await unaNotteDopo(MESI_DEL_REGISTRO_DELLE_AZIONI + 1);
    expect(conto.metadata, 'il codice del conto collegato da chiudere è stato azzerato').toEqual({ conto: 'acct_1Negozio' });
    expect(altra.metadata, 'controprova: le altre righe del registro si azzerano ancora').toBeNull();
  });

  it('prima dei 12 mesi non si tocca niente', async () => {
    const { conto, altra } = await unaNotteDopo(MESI_DEL_REGISTRO_DELLE_AZIONI - 1);
    expect(conto.metadata).toEqual({ conto: 'acct_1Negozio' });
    expect(altra.metadata).toEqual({ nome: 'Maria Rossi' });
  });

  it('la cancellazione scrive la riga con lo stesso nome che la potatura lascia stare, e l informativa lo dice', () => {
    expect(AZIONE_CONTO_STRIPE_DA_CHIUDERE).toBe('account.cancellazione.conto_stripe_da_chiudere');
    expect(readFileSync('lib/account/cancellazione.ts', 'utf8')).toMatch(/action: AZIONE_CONTO_STRIPE_DA_CHIUDERE,/);
    expect(readFileSync('app/privacy/page.tsx', 'utf8')).toMatch(/codice del conto Stripe collegato[^<]*resta finché il conto non viene chiuso/);
  });
});
