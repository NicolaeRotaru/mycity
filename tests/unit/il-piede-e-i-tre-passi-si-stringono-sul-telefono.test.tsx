/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';

/**
 * 29/11/2026 — LA HOME SI STRINGE SUL TELEFONO: IL PIEDE SI APRE E SI CHIUDE, I TRE PASSI SONO RIGHE.
 *
 * Nicola, dopo le schede di SDG e le vetrine: «falla per tutta la home». Misurato dal telefono (390 px) sulla
 * home vera: alta circa sei schermi, di cui quasi uno per i quattro gruppi di link del piede e due terzi per i
 * tre riquadri di «Come funziona».
 *  · il piede: sotto md ogni gruppo (Esplora, Categorie, Aiuto, Azienda) è il suo titolo con una freccia; un
 *    tocco apre le voci, un altro le richiude. Il titolo resta un h3 col suo testo, le voci restano nella
 *    pagina anche da chiuse (le trova Google), e dal computer in su il pulsante non c'è;
 *  · «Come funziona»: sotto md cerchio a sinistra, titolo e frase a destra, in un riquadro più stretto.
 */

vi.mock('@tanstack/react-query', () => ({ useQuery: () => ({ data: undefined, isLoading: false, isError: false }) }));
vi.mock('@/lib/supabase/client', () => ({ supabase: {} }));
vi.mock('next/navigation', () => ({ usePathname: () => '/' }));
vi.mock('@/components/hooks/useProfile', () => ({
  useProfile: () => ({ isSeller: false, isRider: false, isAuthenticated: false }),
}));
vi.mock('@/components/hooks/useBranding', async () => {
  const { defaultBranding } = await import('@/lib/site-branding');
  return { useBranding: () => defaultBranding() };
});
vi.mock('@/components/NewsletterForm', () => ({ default: () => null }));

const accesi: Root[] = [];
async function montaIlPiede() {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  const { default: Footer } = await import('@/components/Footer');
  const div = document.createElement('div');
  document.body.appendChild(div);
  const root = createRoot(div);
  accesi.push(root);
  await act(async () => { root.render(createElement(Footer)); });
  return div;
}
afterEach(() => {
  for (const r of accesi.splice(0)) act(() => r.unmount());
  document.body.innerHTML = '';
});
const classi = (el: Element | null) => (el?.getAttribute('class') ?? '').split(/\s+/);
const pulsanteDi = (div: Element, titolo: string) => {
  const h3 = [...div.querySelectorAll('h3')].find((h) => h.textContent === titolo)!;
  return div.querySelector(`button[aria-labelledby="${h3.id}"]`) as HTMLButtonElement;
};

describe('i gruppi del piede, sul telefono', () => {
  it('nascono chiusi: il titolo è un h3 col suo testo, il pulsante prende il suo nome, le voci restano nella pagina', async () => {
    const div = await montaIlPiede();
    for (const titolo of ['Esplora', 'Categorie', 'Aiuto', 'Azienda']) {
      const b = pulsanteDi(div, titolo);
      expect(b, `il gruppo «${titolo}» non ha il pulsante per aprirsi`).toBeTruthy();
      expect(b.getAttribute('aria-expanded')).toBe('false');
      expect(classi(b), 'dal computer in su il pulsante non deve esserci').toContain('md:hidden');
      const voci = document.getElementById(b.getAttribute('aria-controls')!)!;
      expect(voci.tagName).toBe('UL');
      expect(classi(voci)).toContain('max-md:hidden');
      expect(voci.querySelectorAll('a').length, `«${titolo}» senza voci: la prova sarebbe vuota`).toBeGreaterThan(0);
    }
    // Da chiuse le voci sono ancora link veri nella pagina.
    expect(div.querySelector('a[href="/faq"]')).not.toBeNull();
    expect(div.querySelector('a[href="/privacy"]')).not.toBeNull();
  });

  it('un tocco apre il gruppo e solo quello, un altro lo richiude', async () => {
    const div = await montaIlPiede();
    const aiuto = pulsanteDi(div, 'Aiuto');
    const voci = document.getElementById(aiuto.getAttribute('aria-controls')!)!;
    await act(async () => { aiuto.click(); });
    expect(aiuto.getAttribute('aria-expanded')).toBe('true');
    expect(classi(voci)).not.toContain('max-md:hidden');
    expect(pulsanteDi(div, 'Azienda').getAttribute('aria-expanded')).toBe('false');
    await act(async () => { aiuto.click(); });
    expect(aiuto.getAttribute('aria-expanded')).toBe('false');
    expect(classi(voci)).toContain('max-md:hidden');
  });
});

describe('«Come funziona», sul telefono', () => {
  const src = readFileSync('components/home/HowItWorks.tsx', 'utf8');
  // La riga vale solo se il riquadro è largo almeno 16rem: col testo al 200% su un telefono stretto torna il
  // disegno di R12-007, che va a capo. Misurato dal collaudo: senza questa condizione 351 punti su 280.
  const SE_C_E_POSTO = 'max-md:[@container(min-width:16rem)]:';
  it('ogni passo è una riga: cerchio a sinistra, titolo e frase a destra, in un riquadro più stretto', () => {
    const scheda = src.match(/<Card [^>]*as="article"[^>]*className="([^"]*)"/)?.[1].split(/\s+/) ?? [];
    expect(scheda).toEqual(expect.arrayContaining([`${SE_C_E_POSTO}grid`, `${SE_C_E_POSTO}grid-cols-[auto_minmax(0,1fr)]`, `${SE_C_E_POSTO}!p-f3`]));
    const riga = src.match(/<div className="([^"]*)">\s*<span className=\{`relative shrink-0/)?.[1].split(/\s+/) ?? [];
    expect(riga, 'sotto md la riga cerchio + titolo si scioglie nella griglia del riquadro').toContain(`${SE_C_E_POSTO}contents`);
    expect(src).toContain(`<p className="text-sm text-ink-600 leading-relaxed ${SE_C_E_POSTO}col-start-2">{s.desc}</p>`);
  });

  it('la riga vale solo dove c\'è posto: ogni passo misura la sua larghezza, e senza posto niente riga', () => {
    expect(src).toContain('<li key={s.n} className="[container-type:inline-size]">');
    const scheda = src.match(/<Card [^>]*as="article"[^>]*className="([^"]*)"/)?.[1].split(/\s+/) ?? [];
    // Nessuna classe della riga senza la condizione: sarebbe la riga a ogni larghezza, cioè il difetto del 29/11.
    expect(scheda.filter((c) => c.startsWith('max-md:') && !c.startsWith(SE_C_E_POSTO))).toEqual([]);
  });
});
