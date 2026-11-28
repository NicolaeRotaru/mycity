/**
 * R08-001 (onda 3, collaudo) — IL FRENO PER EMAIL NON SI CONSUMA SENZA SUPERARE L'ANTI-ROBOT.
 *
 * Prova del collaudatore (scratchpad collaudo3/prova-r08-001-freno.test.ts), col freno VERO:
 * tre richieste con l'email della vittima e un gettone falso, da una rete sola, chiudevano fuori
 * la richiesta vera della vittima (429 per un quarto d'ora, ripetibile all'infinito), e la pagina
 * non ripiega su Supabase davanti a un RATE_LIMITED. Ora il freno per email conta solo dopo il
 * controllo anti-robot superato.
 */
import { describe, it, expect, vi } from 'vitest';

const stato = vi.hoisted(() => ({ ip: '198.51.100.1', email: [] as string[] }));

vi.mock('@/lib/env', async (originale) => {
  const vero = (await originale()) as { env: Record<string, unknown> };
  return { ...vero, env: { ...vero.env, resendKey: () => 'k', resendFrom: () => 'MyCity <a@b.it>', turnstileSecretKey: () => 's', appUrl: () => 'https://mycity.test' } };
});
// Il captcha: valido solo il gettone della vittima vera.
vi.mock('@/lib/captcha', () => ({
  verifyTurnstileToken: async (g: string) => (g === 'GETTONE-VERO' ? { ok: true } : { ok: false, reason: 'Controllo anti-robot non superato' }),
}));
vi.mock('@/lib/rate-limit', async (originale) => {
  const vero = (await originale()) as Record<string, unknown>;
  return { ...vero, getClientIp: () => stato.ip };
});
vi.mock('@/lib/supabase/server', () => ({
  getAdminSupabase: () => ({ auth: { admin: { generateLink: async () => ({ data: { properties: { hashed_token: 'abc123def456abc123def456' } }, error: null }) } } }),
}));
vi.mock('@/lib/email/client', () => ({ sendEmail: async (e: { to: string }) => { stato.email.push(e.to); return { ok: true, id: 'x' }; } }));

const { POST } = await import('@/app/api/auth/recupero-password/route');
const req = (corpo: unknown) => new Request('https://mycity.test/api/auth/recupero-password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });

describe('collaudo3 R08-001', () => {
  it('chi non passa il captcha non consuma il freno per email della vittima', async () => {
    stato.ip = '198.51.100.66'; // attaccante, un solo indirizzo
    for (let i = 0; i < 3; i++) {
      const r = await POST(req({ email: 'vittima@example.it', captchaToken: 'falso' }));
      expect(r.status, 'il gettone falso è rifiutato').toBe(400);
    }
    stato.ip = '203.0.113.9'; // la vittima, da casa sua, col captcha vero
    const r = await POST(req({ email: 'vittima@example.it', captchaToken: 'GETTONE-VERO' }));
    expect(r.status, 'la vittima non riceve il link per colpa di richieste senza captcha').toBe(200);
    for (let i = 0; i < 20 && stato.email.length === 0; i++) await new Promise((r2) => setTimeout(r2, 5));
    expect(stato.email, 'il link parte, dopo la risposta').toEqual(['vittima@example.it']);
  });
});
