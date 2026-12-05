import { describe, it, expect } from 'vitest';
import { bozzaSito, indirizzoSuggerito, pianoEditoriale, schedaGoogle } from '@/lib/agenzia/contenuti-servizi';
import { TIPI_ATTIVITA } from '@/lib/agenzia/tipi-attivita';

describe('i contenuti già pronti dei servizi (23/11/2026)', () => {
  it('l indirizzo suggerito toglie accenti, spazi e segni', () => {
    // R10-001: l'indirizzo che il sito pronto prova per primo (nome.vercel.app), mai un «.it» da comprare.
    expect(indirizzoSuggerito('Pane Quotidiano')).toBe('pane-quotidiano.vercel.app');
    expect(indirizzoSuggerito("Caffè dell'Università")).toBe('caffe-dell-universita.vercel.app');
    // Un nome vuoto parte dalle cifre del negozio: nessun indirizzo inventato col nome.
    expect(indirizzoSuggerito('   ')).toBeNull();
  });

  it('la bozza del sito porta il nome e quattro sezioni', () => {
    const b = bozzaSito('Pane Quotidiano', 'negozio');
    expect(b.nome).toBe('Pane Quotidiano');
    expect(b.sezioni.map((s) => s.titolo)).toEqual(['Chi siamo', 'Cosa offriamo', 'Dove siamo e orari', 'Contatti']);
  });

  it('il piano cade solo di martedì, giovedì e sabato, dentro il mese giusto', () => {
    const p = pianoEditoriale('Bar Roma', 'bar', '2026-12-05');
    expect(p.mese).toBe('dicembre 2026');
    expect(p.post.every((x) => x.data.startsWith('2026-12-'))).toBe(true);
    expect(p.post.every((x) => [2, 4, 6].includes(new Date(`${x.data}T12:00:00Z`).getUTCDay()))).toBe(true);
    expect(p.post.length).toBeGreaterThanOrEqual(12);
    expect(new Set(p.post.map((x) => x.formato))).toEqual(new Set(['Post foto', 'Reel', 'Carosello', 'Storia']));
  });

  it('per ogni tipo di attività gli esempi non promettono prezzi né sconti', () => {
    for (const tipo of TIPI_ATTIVITA) {
      const testi = pianoEditoriale('Prova', tipo, '2026-11-23').post.map((x) => x.esempio).join(' ');
      expect(testi, tipo).not.toMatch(/€|%|sconto|gratis/i);
    }
  });

  it('la scheda Google porta nome, categoria del tipo e Piacenza', () => {
    const sc = schedaGoogle('Pane Quotidiano', 'negozio');
    expect(sc.nome).toBe('Pane Quotidiano');
    expect(sc.categoria).toBe('Negozio · Piacenza');
    expect(sc.lavori.some((l) => l.includes('vetrina MyCity'))).toBe(true);
    expect(schedaGoogle('  ', 'bar').nome).toBe('La tua attività');
  });
});
