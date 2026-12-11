// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { createElement, type ReactNode } from 'react';
import { fake, disegna, scrivi, type Domanda } from './aiuti/cabina-admin';

/**
 * Pagina Attività: la ricerca filtra solo le 300 righe già lette. L'avviso «ultimi 300 eventi» esce SE E SOLO SE la lettura ha toccato il tetto (300 righe), sia
 * quando la ricerca trova sia quando non trova. Con meno righe del tetto nessun avviso.
 */

vi.mock('@/lib/supabase/client', async () => ({ supabase: (await import('./aiuti/cabina-admin')).fake }));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => createElement('a', { href }, children),
}));

let chiudi: (() => void) | null = null;
afterEach(() => { chiudi?.(); chiudi = null; fake.azzera(); vi.unstubAllGlobals(); });

function riga(i: number, ip: string, path: string) {
  return { id: `e${i}`, created_at: '2026-12-11T10:00:00.000Z', category: 'page', event_type: 'page_view', is_bot: false, ip, path, anon_id: `a${i}`, summary: null, user: null };
}

async function apri(quante: number) {
  const righe = Array.from({ length: quante }, (_, i) => riga(i, i === 0 ? '10.0.0.1' : '10.9.9.9', i === 0 ? '/negozi' : '/altro'));
  fake.rispondi = (q: Domanda) =>
    q.tabella === 'activity_events' ? { data: righe, error: null } : { data: [], error: null };
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true, data: { acceso: true } }), { status: 200 })));
  const mod = (await import('@/app/admin/activity/page')) as { default: () => ReactNode };
  const r = await disegna(createElement(mod.default));
  chiudi = r.chiudi;
  return r.host;
}

const cerca = (host: HTMLElement, testo: string) =>
  scrivi(host.querySelector('input[placeholder^="Cerca IP"]') as HTMLInputElement, testo);

describe('R01 · Attività: l\'avviso dei 300 esce solo se la lettura ha toccato il tetto', () => {
  it('senza ricerca e con eventi non compare nessun messaggio', async () => {
    const host = await apri(300);
    expect(host.textContent).not.toContain('Nessun evento');
    expect(host.textContent).not.toContain('ultimi 300 eventi');
  });

  it('tetto toccato e ricerca che trova: avviso presente, riga presente', async () => {
    const host = await apri(300);
    await cerca(host, '10.0.0.1');
    expect(host.textContent).toContain('/negozi');
    expect(host.textContent).toContain('ultimi 300 eventi');
  });

  it('tetto toccato e ricerca che non trova: avviso presente', async () => {
    const host = await apri(300);
    await cerca(host, '192.168.99.99');
    expect(host.textContent).toContain('Nessun evento trovato');
    expect(host.textContent).toContain('ultimi 300 eventi');
  });

  it('meno righe del tetto e ricerca che trova: nessun avviso', async () => {
    const host = await apri(299);
    await cerca(host, '10.0.0.1');
    expect(host.textContent).toContain('/negozi');
    expect(host.textContent).not.toContain('ultimi 300 eventi');
  });

  it('meno righe del tetto e ricerca che non trova: nessun avviso', async () => {
    const host = await apri(299);
    await cerca(host, '192.168.99.99');
    expect(host.textContent).toContain('Nessun evento trovato');
    expect(host.textContent).not.toContain('ultimi 300 eventi');
  });
});
