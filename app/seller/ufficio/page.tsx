import UfficioDelNegozio from '@/components/seller/UfficioDelNegozio';

export const metadata = {
  title: 'Il tuo ufficio · MyCity',
};

/** 08/12/2026 — L'ufficio del negozio (lib/seller/ufficio.ts): chi lavora per il negozio, al lavoro e in arrivo. */
export default function PaginaUfficio() {
  return <UfficioDelNegozio numeroWhatsApp={process.env.NEXT_PUBLIC_WHATSAPP_NUMBER} />;
}
