/**
 * R04-004 — Agente, fascia e servizi sul preventivo, e il completamento del negozio, risultano «scritti»
 * solo se la scrittura ha toccato una riga. Prima, con il preventivo non più aperto (0 righe), rispondevano
 * «scritto» lo stesso. Il finto supabase si comporta come quello vero: restituisce `count` solo se richiesto.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

import { segnaChiHaPortatoIlCliente, segnaIServiziScelti } from '@/lib/agenti/aggiungi';
import { segnaLaSceltaSulPreventivo } from '@/lib/agenzia/abbonamento-contanti';
import { completaIlNegozio } from '@/lib/agenti/completa-dopo';

/** Un finto supabase: ogni update tocca `righe` righe; `count` esce solo se l'update lo chiede. */
function finto(righe: number, extra: Record<string, unknown> = {}) {
  const scritture: { tabella: string; valori: unknown }[] = [];
  const admin = {
    from(tabella: string) {
      let chiedeCount = false;
      const lettura: Record<string, unknown> = {
        select: () => lettura,
        eq: () => lettura,
        maybeSingle: async () => ({ data: extra[tabella] ?? null, error: null }),
      };
      const scrittura: Record<string, unknown> = {
        eq: () => scrittura,
        then: (ok: (v: unknown) => unknown) => ok({ error: null, ...(chiedeCount ? { count: righe } : {}) }),
      };
      return {
        ...lettura,
        update: (valori: unknown, opzioni?: { count?: string }) => {
          chiedeCount = opzioni?.count === 'exact';
          scritture.push({ tabella, valori });
          return scrittura;
        },
      };
    },
  };
  return { admin: admin as never, scritture };
}

const LAVORO = '123e4567-e89b-12d3-a456-426614174000';

describe('R04-004 «scritto» vuol dire che una riga è stata toccata', () => {
  it('l\'agente sul preventivo: nessuna riga toccata = non scritto, una riga = scritto', async () => {
    expect(await segnaChiHaPortatoIlCliente(finto(0).admin, 'a1', { lavoro: LAVORO, agenteEmail: 'a@b.it' })).toBe(false);
    expect(await segnaChiHaPortatoIlCliente(finto(1).admin, 'a1', { lavoro: LAVORO, agenteEmail: 'a@b.it' })).toBe(true);
  });

  it('i servizi scelti: nessuna riga toccata = non scritto, una riga = scritto', async () => {
    expect(await segnaIServiziScelti(finto(0).admin, 'a1', { servizi: [], nota: null })).toBe(false);
    expect(await segnaIServiziScelti(finto(1).admin, 'a1', { servizi: [], nota: null })).toBe(true);
  });

  it('la fascia sul preventivo: nessuna riga toccata = non scritta, una riga = scritta', async () => {
    expect(await segnaLaSceltaSulPreventivo(finto(0).admin, 'a1', 'base' as never)).toBe(false);
    expect(await segnaLaSceltaSulPreventivo(finto(1).admin, 'a1', 'base' as never)).toBe(true);
  });

  it('il negozio completato: nessuna riga toccata = non completato; niente da scrivere = a posto', async () => {
    const dati = {
      preventivi_con_codice: { stato: 'aperto' },
      profiles: { business_type: null, business_type_detail: null, store_address: null, store_customization: null },
    };
    const a = { tipo_attivita: 'bar', dettaglio: undefined, indirizzo: undefined, citta: undefined } as never;
    expect(await completaIlNegozio(finto(0, dati).admin, 'a1', a, null)).toBe(false);
    const f1 = finto(1, dati);
    expect(await completaIlNegozio(f1.admin, 'a1', a, null)).toBe(true);
    expect(f1.scritture).toHaveLength(1);
    const pieno = { ...dati, profiles: { ...dati.profiles, business_type: 'bar' } };
    const f2 = finto(0, pieno);
    expect(await completaIlNegozio(f2.admin, 'a1', a, null)).toBe(true);
    expect(f2.scritture).toHaveLength(0);
  });
});
