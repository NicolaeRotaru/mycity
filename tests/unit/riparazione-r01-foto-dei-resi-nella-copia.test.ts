/**
 * Le foto nuove dei resi stanno nel secchio chiuso `returns` (migrations/500): la copia notturna delle
 * foto lo scartava perche' non e' pubblico. Adesso `returns` e' fra i secchi di default e passa il filtro,
 * mentre gli altri secchi chiusi restano fuori.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { secchiDaCopiare, copiaFoto, SECCHI_PREDEFINITI } from '../../scripts/copia-foto.mjs';

const PUBBLICI = new Set(['products', 'stories', 'reviews']);

describe('la copia delle foto prende anche i resi', () => {
  it('il secchio dei resi esiste davvero con quel nome, chiuso', () => {
    const migrazione = readFileSync('migrations/500_le_foto_dei_resi_in_un_secchio_privato.sql', 'utf8');
    expect(migrazione).toMatch(/INSERT INTO storage\.buckets[\s\S]*'returns', 'returns', false/);
  });

  it('di default i secchi sono quattro, resi compresi, e nessuno viene scartato', () => {
    expect(SECCHI_PREDEFINITI).toContain('returns');
    const avvisi: string[] = [];
    const scelti = secchiDaCopiare(undefined, (r: string) => avvisi.push(r), PUBBLICI);
    expect(scelti).toContain('returns');
    expect(avvisi).toEqual([]);
  });

  it('gli altri secchi chiusi restano fuori', () => {
    const avvisi: string[] = [];
    const scelti = secchiDaCopiare('returns cod-proof invoices kyc-docs', (r: string) => avvisi.push(r), PUBBLICI);
    expect(scelti).toEqual(['returns']);
    expect(avvisi.length).toBe(3);
  });

  it('con la chiave di servizio una foto di reso arriva nella cartella della copia', async () => {
    const cartella = mkdtempSync(join(tmpdir(), 'resi-'));
    const file: Record<string, Buffer> = { 'cliente-1/ordine-1/pacco.jpg': Buffer.from('pacco rotto') };
    // elenco a cartelle: la prima chiamata restituisce la cartella, le altre il file
    const risposte: Record<string, unknown[]> = {
      '': [{ name: 'cliente-1', id: null }],
      'cliente-1': [{ name: 'ordine-1', id: null }],
      'cliente-1/ordine-1': [{ name: 'pacco.jpg', id: 'f1' }],
    };
    const fetchVero = (async (url: string, init?: { body?: string }) => {
      const u = String(url);
      if (u.includes('/object/list/returns')) {
        const { prefix } = JSON.parse(String(init?.body));
        return new Response(JSON.stringify(risposte[prefix] ?? []), { status: 200 });
      }
      const m = /\/object\/returns\/(.+)$/.exec(u);
      if (m && file[decodeURIComponent(m[1])]) return new Response(new Uint8Array(file[decodeURIComponent(m[1])]), { status: 200 });
      return new Response('no', { status: 404 });
    }) as unknown as typeof fetch;
    const esito = await copiaFoto({
      base: 'https://finto.supabase.co', chiave: 'chiave-finta', secchi: ['returns'], cartella,
      fetchFn: fetchVero, pubblici: PUBBLICI, scrivi: () => {},
    });
    expect(esito.file).toBe(1);
    expect(readFileSync(join(cartella, 'returns', 'cliente-1', 'ordine-1', 'pacco.jpg'), 'utf8')).toBe('pacco rotto');
  });
});
