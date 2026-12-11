import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Il commento del portale dell'abbonamento parla solo dell'abbonamento: il portale non apre altre casse, e
 * l'interruttore che legge (ABBONAMENTO_NEGOZI_ACCESO) qui vale per l'abbonamento. Prima diceva che sospendeva anche
 * le sponsorizzate: una frase che diventa falsa appena le sponsorizzate hanno un interruttore loro.
 * Casi: la frase sulle sponsorizzate non c'è più; c'è quella sull'abbonamento; il controllo che descrive c'è davvero.
 */

const FILE = readFileSync(join(process.cwd(), 'app', 'api', 'seller', 'subscription', 'portal', 'route.ts'), 'utf8');

describe('il commento del portale dell\'abbonamento dice com\'è oggi il codice', () => {
  it('non dice più che il suo interruttore sospende anche le sponsorizzate', () => {
    expect(FILE).not.toMatch(/sponsorizzat/i);
  });

  it('dice che qui l\'interruttore vale per l\'abbonamento, e il controllo c\'è', () => {
    expect(FILE).toContain("L'abbonamento dei negozi è sospeso al lancio");
    expect(FILE).toContain("Qui conta solo\n    // l'abbonamento: il portale non apre altre casse.");
    expect(FILE).toMatch(/if \(!ABBONAMENTO_NEGOZI_ACCESO && !abbonamentoInCorso\(profile\?\.subscription_status\)\)/);
  });
});
