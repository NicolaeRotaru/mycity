/**
 * R04-005 — «Analizza» non va in errore se il sito incollato è un linktr.ee o un Google Sites con una lettera
 * codificata male: `nomeDalDominio` (usata dalla rotta quando c'è solo il sito) torna un nome o `null`, mai un'eccezione.
 */
import { describe, it, expect } from 'vitest';
import { nomeDalDominio } from '@/lib/agenti/caselle';

describe('R04-005 il nome dal link con una lettera codificata male', () => {
  it('linktr.ee con una sequenza rotta non lancia e tiene il resto del nome', () => {
    expect(() => nomeDalDominio('https://linktr.ee/barroma%E0%A4%A')).not.toThrow();
    expect(nomeDalDominio('https://linktr.ee/barroma%E0%A4%A')).toBe('Barroma');
  });

  it('Google Sites con una sequenza rotta in mezzo non lancia', () => {
    expect(() => nomeDalDominio('https://sites.google.com/view/caff%C3%A8-%E0%A4-centrale')).not.toThrow();
    expect(nomeDalDominio('https://sites.google.com/view/caff%C3%A8-%E0%A4-centrale')).toMatch(/^Caff/);
  });

  it('controprova: una lettera codificata bene si legge ancora', () => {
    expect(nomeDalDominio('https://linktr.ee/caff%C3%A8roma')).toBe('Caffèroma');
  });
});
