/**
 * R09-011 — La pagina aiuto del fattorino prometteva il WhatsApp rider «Lun-Dom 7-23», un presidio che
 * nessuna fonte registra. L'orario è tolto: la riga dice solo cosa fa il collegamento.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const pagina = readFileSync('app/rider/help/page.tsx', 'utf8');

describe('R09-011 · aiuto del fattorino: niente orari di presidio inventati', () => {
  it('la voce «WhatsApp rider» non promette un orario', () => {
    const i = pagina.indexOf('WhatsApp rider</p>');
    expect(i, 'controprova: la voce c\'è').toBeGreaterThan(0);
    const riga = pagina.slice(i, i + 200);
    expect(riga).not.toMatch(/\b\d{1,2}\s*[-–]\s*\d{1,2}\b|Lun|tutti i giorni|24\/7/i);
  });
});
