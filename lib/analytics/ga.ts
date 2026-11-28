import { readConsent } from '@/lib/consent';

/**
 * Sink GA4: fan-out parallelo a PostHog per gli eventi e-commerce.
 * No-op se gtag non è caricato (= nessun consenso analytics).
 *
 * 28/11/2026 (onda 3, CUC-R14-005) — In un file a sé. Stava in events.ts, che importa `track` da
 * posthog.tsx, mentre posthog.tsx importava `ga` da events.ts: i due file si importavano a giro
 * (prova onda3-r14-005-nessun-giro-di-import). events.ts la riesporta con lo stesso nome.
 */
export function ga(name: string, params: Record<string, unknown> = {}) {
  if (typeof window === 'undefined' || !window.gtag) return;
  // #223 — Il cancello vero: lo stesso consenso che governa PostHog.
  if (!readConsent()?.analytics) return;
  try {
    window.gtag('event', name, params);
  } catch { /* noop */ }
}
