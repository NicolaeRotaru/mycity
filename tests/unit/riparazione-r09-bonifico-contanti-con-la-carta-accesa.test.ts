import { describe, it, expect } from 'vitest';
import { spiegazioneCommissione, testoIntero } from '@/app/seller/earnings/commissione';

const bonifico = (cartaAccesa: boolean) =>
  testoIntero(spiegazioneCommissione(cartaAccesa).find((p) => p.tema === 'bonifico')!);

describe('calendario dei versamenti sulla pagina Guadagni', () => {
  it('con la carta accesa dice anche che i contanti si versano ancora il lunedì', () => {
    const t = bonifico(true);
    expect(t).toContain('calendario dei versamenti di Stripe');
    expect(t).toMatch(/contanti alla consegna.*ogni lunedì/);
  });

  it('con la carta spenta resta la frase del lunedì, senza Stripe', () => {
    const t = bonifico(false);
    expect(t).toContain('ogni lunedì');
    expect(t).not.toContain('Stripe');
  });
});
