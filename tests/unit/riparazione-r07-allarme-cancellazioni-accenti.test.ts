import { describe, it, expect } from 'vitest';
import { sorvegliaCancellazioni } from '@/lib/privacy/cancellazioni-in-sospeso';

const ADESSO = Date.parse('2026-12-01T10:00:00Z');
const giorniFa = (n: number) => new Date(ADESSO - n * 86_400_000).toISOString();

describe("l'allarme sulle cancellazioni ferme ha accenti e apostrofi giusti", () => {
  it('una persona, cassa letta', () => {
    const riga = String(
      sorvegliaCancellazioni([{ userId: 'u1', chiestaIl: giorniFa(12) }], { letta: true, giornate: [] }, ADESSO).riga,
    );
    expect(riga).toContain('cancellare l’account ed è ancora qui');
    expect(riga).not.toMatch(/\bl account\b|\bed e ancora\b/);
  });

  it('due persone, cassa non leggibile', () => {
    const riga = String(
      sorvegliaCancellazioni(
        [
          { userId: 'u1', chiestaIl: giorniFa(12) },
          { userId: 'u2', chiestaIl: giorniFa(15) },
        ],
        { letta: false, perche: 'x' },
        ADESSO,
      ).riga,
    );
    expect(riga).toContain('cancellare l’account e sono ancora qui');
    expect(riga).toContain('non si è potuta leggere');
    expect(riga).toContain('Prima guarda perché la cassa');
    expect(riga).not.toMatch(/ e potuta | perche /);
  });
});
