import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { OrderSummary } from '@/components/checkout/OrderSummary';
import { VOCE_CONSEGNA } from '@/lib/promesse-pubbliche';

const testoDi = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const riepilogo = (pickupInStore: boolean) => testoDi(renderToStaticMarkup(
  <OrderSummary subtotal={20} shipping={0} platformDeliveryFee={0} pickupDiscount={0} couponDiscount={0} total={20}
    isCheckingOut={false} paymentMethod="cod" pickupInStore={pickupInStore} />,
));

describe('R10 — il riepilogo della cassa dice il ritiro quando c\'è il ritiro', () => {
  it('col ritiro in negozio la riga è «Ritiro in negozio · Gratis», senza consegna', () => {
    const t = riepilogo(true);
    expect(t).toContain('Ritiro in negozio Gratis');
    expect(t).not.toContain(VOCE_CONSEGNA);
  });
  it('con la consegna resta «Consegna MyCity · Gratis»', () => {
    const t = riepilogo(false);
    expect(t).toContain(`${VOCE_CONSEGNA} Gratis`);
    expect(t).not.toContain('Ritiro in negozio Gratis');
  });
});
