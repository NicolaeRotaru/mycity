import { describe, it, expect, vi, afterEach } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  eseguiPotature,
  MESI_DEL_REGISTRO_DELLE_AZIONI,
  MESI_DEL_RIASSUNTO_DI_SORVEGLIANZA,
  type ClientePotature,
} from '@/lib/privacy/potature-ritenzione';

/**
 * 28/11/2026 (onda 3, R02-006) — I NOMI DI SEDICI ACCOUNT CANCELLATI RESTAVANO NEL REGISTRO.
 *
 * La rotta di moderazione non scrive più il nome nel registro delle azioni (`audit_logs`), ma
 * l'informativa non diceva quanto si tiene quel registro (art. 13.2.a GDPR): nessuna riga nella
 * tabella «Finalità e conservazione». La prova disegna la pagina vera, legge la riga del registro,
 * poi fa girare le potature della notte a un'ora finta e guarda che azzerino davvero, dopo gli
 * stessi mesi, indirizzo IP e dettagli del registro e i dettagli della sua copia di sorveglianza.
 */

vi.mock('next-intl', () => ({ useTranslations: () => (k: string) => k }));

type Scrittura = { tabella: string; valori: Record<string, unknown>; filtri: unknown[][] };

function fintoDatabase() {
  const scritture: Scrittura[] = [];
  const catena = (s: Scrittura) => {
    const q: Record<string, unknown> = {
      then: (ok: (v: { error: null }) => unknown) => Promise.resolve(ok({ error: null })),
    };
    for (const f of ['eq', 'lt', 'is', 'not', 'or', 'in']) {
      q[f] = (...argomenti: unknown[]) => {
        s.filtri.push([f, ...argomenti]);
        return q;
      };
    }
    return q;
  };
  const admin = {
    from: (tabella: string) => ({
      update: (valori: Record<string, unknown>) => {
        const s = { tabella, valori, filtri: [] };
        scritture.push(s);
        return catena(s);
      },
      delete: () => {
        const s = { tabella, valori: { cancella: true }, filtri: [] };
        scritture.push(s);
        return catena(s);
      },
    }),
    rpc: async () => ({ data: [], error: null }),
    storage: { from: () => ({ remove: async () => ({ error: null }), list: async () => ({ data: [], error: null }) }) },
  } as unknown as ClientePotature;
  return { admin, scritture };
}

const muto = { info: () => {}, warn: () => {}, error: () => {} };

async function rigaDelRegistro(): Promise<string | null> {
  const { default: PrivacyPage } = await import('@/app/privacy/page');
  const html = renderToStaticMarkup(createElement(PrivacyPage));
  const righe = html.match(/<tr>[\s\S]*?<\/tr>/g) ?? [];
  expect(righe.length, 'la tabella non è comparsa: la prova non sta guardando niente').toBeGreaterThan(5);
  const riga = righe.find((r) => /Registro delle azioni/i.test(r));
  return riga ? riga.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ') : null;
}

/** La data «prima di» che la potatura scrive sulla tabella per i campi dati, all'ora `adesso`. */
function sogliaPer(scritture: Scrittura[], tabella: string, campo: string): string | undefined {
  const s = scritture.find((x) => x.tabella === tabella && campo in x.valori);
  const lt = s?.filtri.find((f) => f[0] === 'lt' && f[1] === 'created_at');
  return lt?.[2] as string | undefined;
}

afterEach(() => {
  vi.useRealTimers();
  vi.resetModules();
});

describe('R02-006 · l’informativa dice quanto resta il registro delle azioni, e la notte lo fa', () => {
  it('IL CASO CHE ROMPEVA — la tabella della conservazione ha la riga del registro delle azioni', async () => {
    const riga = await rigaDelRegistro();
    expect(riga, 'nessuna riga per il registro delle azioni: quanto restano IP e dettagli non lo dice nessuno').not.toBeNull();
    expect(riga).toContain(`${MESI_DEL_REGISTRO_DELLE_AZIONI} mesi`);
    expect(riga).toContain(`${MESI_DEL_RIASSUNTO_DI_SORVEGLIANZA} mesi`);
    expect(riga).toMatch(/indirizzo IP/);
  });

  it('la potatura azzera IP e dettagli del registro dopo gli stessi mesi che la pagina scrive', async () => {
    const adesso = Date.UTC(2027, 6, 1, 2, 0, 0);
    const { admin, scritture } = fintoDatabase();
    await eseguiPotature(admin, muto, adesso);
    const mesiFa = (m: number) => new Date(adesso - m * 30 * 86_400_000).toISOString();
    expect(sogliaPer(scritture, 'audit_logs', 'ip')).toBe(mesiFa(MESI_DEL_REGISTRO_DELLE_AZIONI));
    expect(sogliaPer(scritture, 'audit_logs', 'metadata')).toBe(mesiFa(MESI_DEL_REGISTRO_DELLE_AZIONI));
    expect(sogliaPer(scritture, 'activity_events', 'summary')).toBe(mesiFa(MESI_DEL_RIASSUNTO_DI_SORVEGLIANZA));
  });
});
