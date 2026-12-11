// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { createElement, type ReactNode } from 'react';
import { fake, disegna, scrivi, type Domanda } from './aiuti/cabina-admin';

/**
 * Pagina Attività: la ricerca filtra solo le 300 righe già lette. Se non trova, non deve dire
 * «Nessun evento / compariranno in tempo reale» come se non fosse mai successo: dice dove ha guardato.
 */

vi.mock('@/lib/supabase/client', async () => ({ supabase: (await import('./aiuti/cabina-admin')).fake }));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => createElement('a', { href }, children),
}));

let chiudi: (() => void) | null = null;
afterEach(() => { chiudi?.(); chiudi = null; fake.azzera(); vi.unstubAllGlobals(); });

async function apri() {
  fake.rispondi = (q: Domanda) =>
    q.tabella === 'activity_events'
      ? { data: [{ id: 'e1', created_at: '2026-12-11T10:00:00.000Z', category: 'page', event_type: 'page_view', is_bot: false, ip: '10.0.0.1', path: '/negozi', anon_id: 'a1', summary: null, user: null }], error: null }
      : { data: [], error: null };
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true, data: { acceso: true } }), { status: 200 })));
  const mod = (await import('@/app/admin/activity/page')) as { default: () => ReactNode };
  const r = await disegna(createElement(mod.default));
  chiudi = r.chiudi;
  return r.host;
}

describe('R01 · Attività: la ricerca che non trova dice dove ha guardato', () => {
  it('senza ricerca e con eventi non compare nessun messaggio di vuoto', async () => {
    const host = await apri();
    expect(host.textContent).not.toContain('Nessun evento');
  });

  it('una ricerca senza risultati dice «ultimi 300 eventi», non «compariranno in tempo reale»', async () => {
    const host = await apri();
    await scrivi(host.querySelector('input[placeholder^="Cerca IP"]') as HTMLInputElement, '192.168.99.99');
    expect(host.textContent).toContain('ultimi 300 eventi');
    expect(host.textContent).not.toContain('compariranno qui in tempo reale');
  });

  it('una ricerca che trova mostra la riga e nessun messaggio di vuoto', async () => {
    const host = await apri();
    await scrivi(host.querySelector('input[placeholder^="Cerca IP"]') as HTMLInputElement, '10.0.0.1');
    expect(host.textContent).not.toContain('ultimi 300 eventi');
    expect(host.textContent).toContain('/negozi');
  });
});
