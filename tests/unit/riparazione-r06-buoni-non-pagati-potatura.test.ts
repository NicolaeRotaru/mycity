import { describe, it, expect, vi } from 'vitest';
import { potatureDiRitenzione, eseguiPotature } from '@/lib/privacy/potature-ritenzione';

/**
 * R06 — La pulizia dei buoni regalo mai pagati (`gift_card_in_attesa`) si spegneva in silenzio
 * con QUALUNQUE «tabella che non esiste» (42P01 / PGRST205), anche se a mancare era un'altra
 * relazione (per esempio una tabella letta da un trigger). Adesso si salta in silenzio solo se
 * manca proprio la sua tabella; ogni altro errore resta nell'esito della notte e nel log.
 */

const ADESSO = Date.parse('2026-12-11T03:00:00Z');

function adminCheRisponde(errore: { code?: string; message: string } | null) {
  const tabelle: string[] = [];
  const client = {
    from: (tabella: string) => {
      tabelle.push(tabella);
      return { delete: () => ({ lt: () => Promise.resolve({ error: errore }) }) };
    },
  };
  return { client, tabelle };
}

function passo() {
  const p = potatureDiRitenzione(ADESSO).find((x) => x.cosa === 'gift_card_in_attesa');
  if (!p) throw new Error('manca la potatura dei buoni non pagati');
  return p;
}

async function notte(errore: { code?: string; message: string } | null) {
  const registro = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const { client, tabelle } = adminCheRisponde(errore);
  const rapporto = await eseguiPotature(client as never, registro, ADESSO, [passo()]);
  return { rapporto, registro, tabelle };
}

describe('R06 — buoni regalo mai pagati: il salto silenzioso vale solo per la sua tabella', () => {
  it('manca un\'altra tabella (42P01): la pulizia risulta fallita e finisce nel log', async () => {
    const { rapporto, registro, tabelle } = await notte({ code: '42P01', message: 'relation "public.gift_cards_storico" does not exist' });
    expect(tabelle).toEqual(['gift_card_in_attesa']);
    expect(rapporto.fallite).toBe(1);
    expect(rapporto.esiti[0]).toMatchObject({ cosa: 'gift_card_in_attesa', ok: false });
    expect(rapporto.esiti[0].errore).toMatch(/gift_cards_storico/);
    expect(registro.error).toHaveBeenCalled();
  });

  it('manca un\'altra tabella (PGRST205): idem, niente notte verde', async () => {
    const { rapporto, registro } = await notte({ code: 'PGRST205', message: "Could not find the table 'public.altra_tabella' in the schema cache" });
    expect(rapporto.fallite).toBe(1);
    expect(registro.error).toHaveBeenCalled();
  });

  it('un nome solo simile non conta come la sua tabella', async () => {
    const { rapporto } = await notte({ code: '42P01', message: 'relation "public.gift_card_in_attesa_vecchia" does not exist' });
    expect(rapporto.fallite).toBe(1);
  });

  it('manca proprio gift_card_in_attesa (migrazione non applicata): si salta senza far rossa la notte', async () => {
    for (const errore of [
      { code: '42P01', message: 'relation "public.gift_card_in_attesa" does not exist' },
      { code: 'PGRST205', message: "Could not find the table 'public.gift_card_in_attesa' in the schema cache" },
    ]) {
      const { rapporto, registro } = await notte(errore);
      expect(rapporto.fallite).toBe(0);
      expect(registro.error).not.toHaveBeenCalled();
      expect(registro.info).toHaveBeenCalled();
    }
  });

  it('il nome della sua tabella non basta: un permesso negato (42501) è un guasto vero, non un salto', async () => {
    const { rapporto, registro } = await notte({ code: '42501', message: 'permission denied for table gift_card_in_attesa' });
    expect(rapporto.fallite).toBe(1);
    expect(rapporto.esiti[0]).toMatchObject({ cosa: 'gift_card_in_attesa', ok: false });
    expect(registro.error).toHaveBeenCalled();
  });

  it('manca proprio gift_card_in_attesa, nominata senza lo schema: si salta lo stesso in silenzio', async () => {
    const { rapporto, registro } = await notte({ code: '42P01', message: 'relation "gift_card_in_attesa" does not exist' });
    expect(rapporto.fallite).toBe(0);
    expect(registro.error).not.toHaveBeenCalled();
    expect(registro.info).toHaveBeenCalled();
  });

  it('nessun errore: la pulizia riesce', async () => {
    const { rapporto } = await notte(null);
    expect(rapporto).toMatchObject({ fatte: 1, fallite: 0 });
  });
});
