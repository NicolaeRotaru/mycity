import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import path from 'node:path';
import {
  HOST_IMMAGINI_AMMESSI,
  controllaIndirizzoImmagine,
  dominiInParole,
  hostImmagineAmmesso,
} from '@/lib/indirizzo-immagine-ammesso';

/**
 * Il sito non chiede più immagini a placehold.co (foto di ripiego locale, seme senza placehold.co):
 * quel dominio non deve restare ammesso né dalla casa dei domini né dall'ottimizzatore di Next.
 */

const require = createRequire(import.meta.url);

type SchemaRemoto = { protocol?: string; hostname: string; pathname?: string };

function hostDelNextConfig(): string[] {
  const percorso = path.resolve(__dirname, '../../next.config.js');
  delete require.cache[percorso];
  const config = require(percorso) as { images?: { remotePatterns?: SchemaRemoto[] } };
  const schemi = config.images?.remotePatterns ?? [];
  expect(schemi.length, 'next.config.js non ha più remotePatterns: la prova girerebbe a vuoto').toBeGreaterThan(0);
  return schemi.map((s) => s.hostname);
}

describe('placehold.co non è più un dominio ammesso', () => {
  it('la casa dei domini non lo elenca e non lo accetta', () => {
    expect(HOST_IMMAGINI_AMMESSI as readonly string[]).not.toContain('placehold.co');
    expect(hostImmagineAmmesso('placehold.co')).toBe(false);
    expect(dominiInParole()).not.toContain('placehold.co');
  });

  it('il campo immagine dice di no a un indirizzo placehold.co', () => {
    const esito = controllaIndirizzoImmagine('https://placehold.co/600x400.png');
    expect(esito.stato).toBe('non_ammesso');
    expect(esito.host).toBe('placehold.co');
  });

  it('next.config.js non lo ammette nei remotePatterns', () => {
    expect(hostDelNextConfig()).not.toContain('placehold.co');
  });

  it('i domini che il sito usa davvero restano ammessi, da tutte e due le parti', () => {
    for (const indirizzo of [
      'https://abcdefgh.supabase.co/storage/v1/object/public/products/foto.jpg',
      'https://images.pexels.com/photos/1234/foto.jpeg',
      'https://api.iconify.design/mdi/store.svg',
    ]) {
      expect(controllaIndirizzoImmagine(indirizzo).stato, indirizzo).toBe('ammesso');
    }
    expect([...new Set(hostDelNextConfig())].sort()).toEqual(
      ['*.supabase.co', 'api.iconify.design', 'images.pexels.com'].sort(),
    );
  });
});
