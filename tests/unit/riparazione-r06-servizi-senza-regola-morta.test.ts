import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import * as serviziScelti from '@/lib/agenzia/servizi-scelti';

/**
 * Dal 2/12 i servizi nel modulo dell'agente sono facoltativi (Nicola: «se il venditore non ha selezionato i servizi
 * il cliente deve poterli selezionare»). La vecchia regola «almeno un servizio» era rimasta esportata, senza nessuno
 * che la usasse: chi la riprendeva per una rotta nuova rimetteva l'obbligo tolto.
 * Casi (dato → atteso):
 *  · ogni schema esportato per i servizi in arrivo, con la lista vuota → passa (nessuno pretende un servizio);
 *  · il file non ha più la regola né la sua frase.
 */

const FILE = readFileSync(join(process.cwd(), 'lib', 'agenzia', 'servizi-scelti.ts'), 'utf8');

describe('la regola «almeno un servizio» non c\'è più', () => {
  it('nessuno schema esportato dei servizi in arrivo rifiuta la lista vuota', () => {
    const schemi = Object.entries(serviziScelti).filter(
      ([, v]) => v instanceof z.ZodObject && 'servizi' in (v as z.ZodObject<z.ZodRawShape>).shape,
    ) as Array<[string, z.ZodTypeAny]>;
    expect(schemi.map(([nome]) => nome)).toContain('ServiziFacoltativi');
    for (const [nome, schema] of schemi) {
      expect(schema.safeParse({ servizi: [] }).success, nome).toBe(true);
      expect(schema.safeParse({}).success, nome).toBe(true);
    }
  });

  it('il file non ha più la regola né la sua frase', () => {
    expect(FILE).not.toMatch(/ServiziInArrivo/);
    expect(FILE).not.toContain('Scegli almeno un servizio');
  });
});
