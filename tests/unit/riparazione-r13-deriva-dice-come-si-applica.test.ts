// Il controllo della deriva e la sentinella notturna dicono come si applicano le migrazioni mancanti:
// col lavoro «Migrazioni a mano (produzione)» (scripts/applica-migrazioni-mancanti.sh), non dal SQL editor,
// dalla CLI o con apply_migration.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { esitoDelConfronto, USCITA } from '../../scripts/check-migration-drift.mjs';

const ROOT = join(__dirname, '..', '..');

describe('la deriva dice come si applicano le migrazioni mancanti', () => {
  it('lo script: con una migrazione mancante indica il lavoro controllato e non il SQL editor', () => {
    const repo = [{ file: '999_prova.sql', name: 'prova', prefix: '999' }];
    const esito = esitoDelConfronto(repo, []);
    expect(esito.codice).toBe(USCITA.DERIVA);
    const testo = esito.righe.join('\n');
    expect(testo).toContain('Migrazioni a mano (produzione)');
    expect(testo).toContain('scripts/applica-migrazioni-mancanti.sh');
    expect(testo).toMatch(/non dal SQL editor/i);
    expect(testo).not.toMatch(/Applicale \(Supabase SQL editor/);
    expect(testo).toMatch(/rilancia/);
  });

  it('lo script: da allineato non dice niente su come applicare', () => {
    const repo = [{ file: '999_prova.sql', name: 'prova', prefix: '999' }];
    const testo = esitoDelConfronto(repo, [{ version: '999', name: 'prova', statements: [] }]).righe.join('\n');
    expect(testo).not.toContain('Migrazioni a mano');
  });

  it('la sentinella notturna: l\'errore «Mancano migrazioni» indica lo stesso lavoro', () => {
    const yml = readFileSync(join(ROOT, '.github', 'workflows', 'deriva-migrazioni-produzione.yml'), 'utf8');
    const riga = yml.split('\n').find((r) => r.includes('::error::Mancano migrazioni'));
    expect(riga).toBeDefined();
    expect(riga).toContain('Migrazioni a mano (produzione)');
    expect(riga).toContain('scripts/applica-migrazioni-mancanti.sh');
    expect(riga).toMatch(/non dal SQL editor, dalla CLI o con apply_migration/);
  });
});
