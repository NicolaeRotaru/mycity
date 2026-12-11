import { describe, it, expect, vi } from 'vitest';

/**
 * 11/12/2026 — Il profilo pubblico si legge senza maiuscole: /u/MarioRossi e /u/mariorossi aprono la
 * stessa pagina. Due indirizzi per una pagina sola dividono il valore nei motori di ricerca. Il
 * profilo trovato dichiara il suo indirizzo ufficiale, con l'handle come è salvato, non come è scritto
 * nella richiesta. Dati inventati.
 */
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => {
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'ilike']) q[m] = () => q;
    q.maybeSingle = async () => ({
      data: {
        id: 'profilo-di-prova-1',
        public_handle: 'MarioRossi',
        public_bio: 'Bio di prova.',
        public_avatar_url: null,
        full_name: 'Mario Rossi',
      },
      error: null,
    });
    return { from: () => q };
  },
}));

describe('/u/<handle> trovato', () => {
  it('dichiara il canonical con l\'handle salvato, anche se la richiesta è scritta in minuscolo', async () => {
    const { generateMetadata } = await import('@/app/u/[handle]/page');
    const m = (await generateMetadata({ params: Promise.resolve({ handle: 'mariorossi' }) })) as {
      alternates?: { canonical?: unknown };
      openGraph?: { url?: unknown };
      robots?: unknown;
    };
    expect(m.alternates?.canonical).toBe('/u/MarioRossi');
    expect(m.openGraph?.url).toBe('/u/MarioRossi');
    // Il profilo trovato resta indicizzabile: nessun noindex.
    expect(m.robots).toBeUndefined();
  });
});
