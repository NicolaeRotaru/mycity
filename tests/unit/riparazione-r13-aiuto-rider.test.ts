import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

// R13-010 — La scheda «Diventa rider» della pagina di aiuto prometteva a tutti «Ti candidi dal sito»: per un cliente
// già registrato quella strada non c'è (/sign-up?role=rider non riconosce l'account). La scheda ora dice che la
// candidatura dal sito è per chi è nuovo e manda il cliente già registrato al paragrafo che gli spiega la sua strada.
const help = readFileSync('app/help/page.tsx', 'utf8');
const scheda = help.match(/title: 'Diventa rider',\s*desc: '([^']+)'/)?.[1] ?? '';

// 28/11/2026 (onda3 R07-008, cucitura) — Dalla decisione 1 del 26/10 la candidatura dal sito non c'è per nessuno:
// la scheda non la promette più né al nuovo né al cliente già registrato, e dice «di persona».
describe('R13-010 — la scheda «Diventa rider» non promette la candidatura dal sito a chi è già cliente', () => {
  it('la candidatura dal sito non è promessa a nessuno: i fattorini si cercano di persona', () => {
    expect(scheda).not.toMatch(/Ti candidi dal sito/);
    expect(scheda).toMatch(/Per ora i fattorini li cerchiamo di persona/);
  });
  it('il paragrafo per il cliente già registrato resta', () => {
    expect(help).toMatch(/id="gia-cliente-rider"/);
  });
});
