import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Onda 3 (R19-005) — LA ROTTA DEI CONTANTI DICHIARA QUANTO PUÒ DURARE.
 *
 * Le email del nuovo ordine partono dopo la risposta ma dentro la stessa funzione, una alla volta
 * (per ogni negozio una al negozio e una al cliente), e ognuna può aspettare il servizio di posta
 * fino al suo tempo massimo. Senza `maxDuration` valeva la durata del piano: con un carrello da più
 * negozi la funzione poteva essere spenta a metà fila, e un negozio restava senza «Nuovo ordine».
 *
 * Next legge `maxDuration` dal sorgente (deve essere un numero scritto, non un calcolo), quindi la
 * prova lo legge da lì, come lui. Le cifre del conto vengono dai file veri: il tetto dei negozi per
 * carrello (la rotta) e il tempo massimo di un invio (il client della posta).
 */
const radice = process.cwd();
const rotta = readFileSync(join(radice, 'app/api/orders/cod/route.ts'), 'utf8');
const posta = readFileSync(join(radice, 'lib/email/client.ts'), 'utf8');
const vercel = JSON.parse(readFileSync(join(radice, 'vercel.json'), 'utf8')) as {
  functions?: Record<string, { maxDuration?: number }>;
};

const numero = (testo: string) => Number(testo.replace(/_/g, ''));

function durataDichiarata(): number | null {
  const m = /^export const maxDuration = ([\d_]+);$/m.exec(rotta);
  return m ? numero(m[1]) : null;
}

describe('R19-005 · la rotta dei contanti ha un tempo che basta per la fila delle email', () => {
  it('IL CASO DELLA VOCE — `maxDuration` è dichiarato, come numero scritto', () => {
    expect(durataDichiarata(), 'la rotta dei contanti non dichiara maxDuration').not.toBeNull();
  });

  it('basta per il carrello più grande con la posta lenta: due email per negozio, una dopo l’altra', () => {
    const negozi = numero(/const NEGOZI_PER_CARRELLO = ([\d_]+);/.exec(rotta)?.[1] ?? 'NaN');
    // Il tempo massimo di un invio al servizio di posta (dopo un timeout non si ritenta).
    const invioMs = numero(/setTimeout\(\(\) => rifiuta\(new Error\(TIMEOUT_INVIO\)\), ([\d_]+)\)/.exec(posta)?.[1] ?? 'NaN');
    expect(Number.isFinite(negozi) && negozi > 0, 'tetto dei negozi per carrello non trovato nella rotta').toBe(true);
    expect(Number.isFinite(invioMs) && invioMs > 0, 'tempo massimo di un invio non trovato nel client della posta').toBe(true);
    // Le email sono davvero in fila, dentro la funzione (se un giorno partissero insieme, il conto cambia).
    expect(rotta).toMatch(/await alVenditore\(\);\s*await alCliente\(\);/);

    const filaMs = negozi * 2 * invioMs;
    expect((durataDichiarata() ?? 0) * 1000).toBeGreaterThanOrEqual(filaMs);
  });

  it('non chiede più di quanto il progetto già usa (i lavori periodici in vercel.json)', () => {
    const tetti = Object.values(vercel.functions ?? {}).map((f) => f.maxDuration ?? 0);
    expect(durataDichiarata() ?? Infinity).toBeLessThanOrEqual(Math.max(...tetti));
  });

  it('vercel.json non le dà un altro tempo che coprirebbe quello scritto nella rotta', () => {
    const voci = Object.keys(vercel.functions ?? {}).filter((k) => /orders\/(cod|\*)/.test(k) || k === 'app/api/**/route.ts');
    expect(voci).toEqual([]);
  });
});
