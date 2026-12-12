import { describe, it, expect } from 'vitest';
import { filtroRicercaProfili, testoPerIlike } from '@/lib/admin/elenco-utenti';

/**
 * PostgREST legge `*` come `%`: nella ricerca utenti dell'amministratore «**» diventava «%%%»
 * e mostrava i primi utenti come risultati. L'asterisco si cerca come carattere.
 */
describe("l'asterisco nella ricerca utenti", () => {
  it('non arriva mai al database come asterisco', () => {
    for (const t of ['a*b', 'ros*', '*rossi*', 'mario*rossi@x.it']) {
      const f = filtroRicercaProfili(t) ?? '';
      expect(f, `«${t}»: PostgREST lo leggerebbe come %`).not.toContain('*');
      expect(f).not.toBe('');
    }
    expect(filtroRicercaProfili('a*b')).toContain('full_name.ilike.%a_b%');
  });

  it('solo asterischi: niente da cercare, il database non parte', () => {
    expect(filtroRicercaProfili('**')).toBeNull();
    expect(filtroRicercaProfili('*')).toBeNull();
    expect(filtroRicercaProfili(' * * ')).toBeNull();
  });

  it('testoPerIlike toglie il valore di jolly anche all’asterisco', () => {
    expect(testoPerIlike('a*b')).not.toContain('*');
  });

  it('il resto non cambia', () => {
    expect(filtroRicercaProfili('rossi')).toContain('full_name.ilike.%rossi%');
    expect(filtroRicercaProfili('mario_rossi@x.it')).toContain('full_name.ilike.%mario_rossi@x.it%');
    expect(filtroRicercaProfili('sconto%')).toContain('full_name.ilike.%sconto_%');
  });
});
