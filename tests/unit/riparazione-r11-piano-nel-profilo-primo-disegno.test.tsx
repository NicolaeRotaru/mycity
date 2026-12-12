import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

/**
 * R11-008 — Un negozio approvato col pagamento fallito non vede mai, nemmeno nel primo disegno
 * (prima che il profilo arrivi), «Scrivici» verso il modulo contatti. A profilo letto: l'Aiuto.
 */
const stato = vi.hoisted(() => ({ profilo: undefined as undefined | Record<string, unknown>, errore: false }));

vi.mock('next/link', async () => {
  const { createElement: ce } = await import('react');
  return { default: ({ href, children, ...r }: Record<string, unknown>) => ce('a', { href: String(href), ...r }, children as never) };
});
vi.mock('next/navigation', () => ({
  usePathname: () => '/seller/profile',
  useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined }),
}));
vi.mock('@tanstack/react-query', () => ({
  useQuery: ({ queryKey }: { queryKey: readonly unknown[] }) =>
    queryKey.join('/') === 'seller/profile'
      ? { data: stato.profilo, isLoading: false, isError: stato.errore }
      : { data: { attivo: { fascia: 'base', stato: 'past_due', rinnovoIl: null } }, isLoading: false, isError: false },
}));
vi.mock('@/lib/supabase/client', () => ({ supabase: { auth: { signOut: async () => ({}) }, from: () => ({}) } }));

import PianoNelProfilo from '@/components/seller/PianoNelProfilo';

beforeEach(() => { stato.profilo = undefined; stato.errore = false; });

describe('R11-008 riquadro del piano, pagamento non riuscito', () => {
  it('primo disegno, profilo non ancora arrivato: nessun «Scrivici» verso /contact', () => {
    const html = renderToStaticMarkup(<PianoNelProfilo />);
    expect(html).not.toContain('href="/contact"');
    expect(html).not.toContain('Scrivici');
  });
  it('profilo arrivato, negozio approvato: «Scrivici dall\'Aiuto» verso /seller/help', () => {
    stato.profilo = { id: 's', role: 'seller', is_approved: true };
    const html = renderToStaticMarkup(<PianoNelProfilo />);
    expect(html).toContain('href="/seller/help"');
    expect(html).toContain('Scrivici dall’Aiuto');
  });
  it('profilo arrivato, negozio in verifica: «Scrivici» verso /contact', () => {
    stato.profilo = { id: 's', role: 'seller', is_approved: false };
    expect(renderToStaticMarkup(<PianoNelProfilo />)).toContain('href="/contact"');
  });
  it('lettura del profilo caduta: resta il canale aperto a tutti, «Scrivici» verso /contact', () => {
    stato.errore = true;
    const html = renderToStaticMarkup(<PianoNelProfilo />);
    expect(html).toContain('href="/contact"');
    expect(html).toContain('Scrivici');
    expect(html).not.toContain('href="/seller/help"');
  });
});
