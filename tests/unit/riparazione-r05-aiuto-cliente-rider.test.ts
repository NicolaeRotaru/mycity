import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';

const help = readFileSync('app/help/page.tsx', 'utf8');

describe('Centro assistenza: chi ha già un account cliente ha una strada verso la candidatura rider', () => {
  // 28/11/2026 (onda3 R07-008, cucitura) — Dalla decisione 1 del 26/10 la candidatura dal sito non c'è più:
  // la scheda porta alla pagina dei fattorini (di persona, col contatto), che esiste.
  it('la scheda «Diventa rider» porta alla pagina dei fattorini, che esiste', () => {
    expect(existsSync('app/fattorini/page.tsx')).toBe(true);
    const scheda = help.match(/title: 'Diventa rider'[\s\S]*?href: ([A-Z_]+|'[^']+'),/);
    expect(scheda?.[1]).toBe('PAGINA_FATTORINI');
  });

  it('una riga dice al cliente già registrato come fare, col modulo contatti', () => {
    expect(help).toMatch(/Hai già un account cliente/);
    expect(help).toMatch(/href="\/contact"[^>]*>Scrivici dal modulo contatti/);
  });
});
