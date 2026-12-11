import { describe, it, expect } from 'vitest';
import { controllaCanali } from '@/lib/agenzia/canali';

/**
 * «I tuoi canali»: un canale scritto troppo lungo dà l'errore sotto QUEL canale, non sotto «Sito web».
 * Casi (dato → atteso):
 *  · Instagram di 450 caratteri e un sito giusto → errore sotto «instagram», in italiano; niente sotto «website»;
 *  · Facebook e TikTok troppo lunghi insieme → un errore per ciascuno, il sito senza errori;
 *  · un canale che non è testo → errore sotto quel canale;
 *  · una richiesta che non è un oggetto, o con un campo che non esiste → il messaggio generico («Richiesta non leggibile.»).
 */

describe('l\'errore di forma va sotto il canale sbagliato', () => {
  it('un link Instagram di 450 caratteri: l\'errore è sotto Instagram, il sito resta senza errori', () => {
    const esito = controllaCanali({ instagram: `https://www.instagram.com/${'a'.repeat(424)}`, website: 'www.iltuonegozio.it' });
    expect(esito.ok).toBe(false);
    if (esito.ok) return;
    expect(esito.errori.instagram).toBe('Massimo 400 caratteri.');
    expect(esito.errori.website).toBeUndefined();
  });

  it('due canali troppo lunghi: un errore per ciascuno', () => {
    const esito = controllaCanali({ facebook: 'f'.repeat(401), tiktok: 't'.repeat(500), website: 'www.iltuonegozio.it' });
    expect(esito).toEqual({ ok: false, errori: { facebook: 'Massimo 400 caratteri.', tiktok: 'Massimo 400 caratteri.' } });
  });

  it('un canale che non è testo: l\'errore è sotto quel canale', () => {
    const esito = controllaCanali({ google_maps: 42 });
    expect(esito).toEqual({ ok: false, errori: { google_maps: 'Scrivi il canale come testo.' } });
  });

  it('quello che non è di un campo: il messaggio generico', () => {
    expect(controllaCanali('instagram')).toEqual({ ok: false, errori: { website: 'Richiesta non leggibile.' } });
    expect(controllaCanali({ whatsapp: '3331234567' })).toEqual({ ok: false, errori: { website: 'Richiesta non leggibile.' } });
  });
});
