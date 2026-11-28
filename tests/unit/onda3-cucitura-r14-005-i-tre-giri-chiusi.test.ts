import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * CUC-R14-005 — i tre giri di import rimasti dopo R14 (fuori dai suoi file) sono chiusi:
 *  · lib/analytics/events.ts ↔ lib/analytics/posthog.tsx: `ga` sta in lib/analytics/ga.ts;
 *  · lib/agenzia/rapporto.ts ↔ lib/agenzia/scheda-cliente.ts: `senzaPrezzo`/`senzaValuta` in senza-prezzo.ts;
 *  · lib/stripe/webhook/comune.ts ↔ posta-non-partita.ts: `notifyAdmins` si prende quando serve.
 * E chi importava i nomi dai file di prima li trova ancora lì, uguali.
 */

/** Gli import statici che girano al caricamento (non `import type`, non `import()`). */
function importStatici(file: string): string[] {
  const testo = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const fuori: string[] = [];
  const re = /(?:^|\n)\s*(?:import|export)\s+(type\s+)?([^'";]*?)\s*from\s*['"]([^'"]+)['"]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(testo))) {
    if (m[1]) continue;
    fuori.push(m[3]);
  }
  return fuori;
}

const importa = (file: string, verso: RegExp) => importStatici(file).some((s) => verso.test(s));

describe('CUC-R14-005 — i tre giri di import fuori dai file di R14 sono chiusi', () => {
  it('posthog.tsx non importa più events.ts', () => {
    expect(importa('lib/analytics/events.ts', /(^|\/)posthog$/)).toBe(true);
    expect(importa('lib/analytics/posthog.tsx', /analytics\/events$|^\.\/events$/)).toBe(false);
  });

  it('rapporto.ts non importa più scheda-cliente.ts (se non per i tipi)', () => {
    expect(importa('lib/agenzia/scheda-cliente.ts', /^\.\/rapporto$/)).toBe(true);
    expect(importa('lib/agenzia/rapporto.ts', /scheda-cliente$/)).toBe(false);
  });

  it('posta-non-partita.ts non importa più comune.ts al caricamento', () => {
    expect(importa('lib/stripe/webhook/comune.ts', /^\.\/posta-non-partita$/)).toBe(true);
    expect(importa('lib/stripe/webhook/posta-non-partita.ts', /^\.\/comune$/)).toBe(false);
  });

  it('i nomi spostati si trovano ancora dove stavano, e sono gli stessi', async () => {
    const events = await import('@/lib/analytics/events');
    const gaFile = await import('@/lib/analytics/ga');
    expect(events.ga).toBe(gaFile.ga);
    const scheda = await import('@/lib/agenzia/scheda-cliente');
    const regola = await import('@/lib/agenzia/senza-prezzo');
    expect(scheda.senzaPrezzo).toBe(regola.senzaPrezzo);
    expect(scheda.senzaValuta).toBe(regola.senzaValuta);
    expect(regola.senzaPrezzo('Brioche 1,50')).toBe(false);
    expect(regola.senzaPrezzo('Brioche alla crema')).toBe(true);
    expect(regola.senzaValuta('Via Roma 12')).toBe(true);
    expect(regola.senzaValuta('coperto 2 euro')).toBe(false);
  });
});

describe('CUC-R14-005 — la posta non partita avvisa ancora gli amministratori con notifyAdmins di comune.ts', () => {
  const notifyAdmins = vi.fn(async () => 'scritto' as const);
  beforeEach(() => {
    notifyAdmins.mockClear();
    vi.doMock('@/lib/stripe/webhook/comune', () => ({ notifyAdmins }));
    vi.doMock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
  });

  it('un invio rifiutato fa partire «Email non partita», una volta per invio', async () => {
    const { avvisaSeLaPostaNonParte } = await import('@/lib/stripe/webhook/posta-non-partita');
    await avvisaSeLaPostaNonParte('conferma al cliente', { orderId: 'ord-12345678' }, { ok: false, error: 'quota superata' });
    expect(notifyAdmins).toHaveBeenCalledTimes(1);
    expect(notifyAdmins.mock.calls[0]).toEqual([
      'Email non partita',
      expect.stringContaining('quota superata'),
      '/admin/orders',
      { unaVoltaPer: 'posta-non-partita:conferma al cliente:ord-12345678' },
    ]);
  });

  it('un invio riuscito non avvisa nessuno', async () => {
    const { avvisaSeLaPostaNonParte } = await import('@/lib/stripe/webhook/posta-non-partita');
    await avvisaSeLaPostaNonParte('conferma al cliente', { orderId: 'o1' }, { ok: true });
    expect(notifyAdmins).not.toHaveBeenCalled();
  });
});
