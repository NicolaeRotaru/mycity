// Il filtro che toglie dalla scheda le promesse oltre l'abbonamento (lib/agenti/scheda.ts, promessaFuoriFascia).
// Sul codice di prima sono rosse: nel Premium il controllo usciva subito (nessuna fascia sopra) e lasciava passare
// qualunque numero di post e video; e il numero si confrontava sempre col listino mensile, anche quando la frase diceva
// «a settimana» o «al giorno» («2 video brevi a settimana» nel Business passava: 2 ≤ 2, ma sono 8 al mese).
// Il testo che passa il filtro entra nell'ordine di SDG (dallaScheda.servizi) e nei passi «perLui» dell'agente.
import { describe, expect, test } from 'vitest';
import { promessaFuoriFascia, pulisci } from '@/lib/agenti/scheda';
import { FASCE } from '@/lib/agenti/fasce';
import { FASCE as LISTINO } from '@/lib/agenzia/preventivo';

describe('il Premium: i numeri si confrontano col listino anche nella fascia più alta', () => {
  test('più post o più video del listino (20 e 4 al mese) sono fuori fascia', () => {
    expect(FASCE.premium.post).toBe(20);
    expect(FASCE.premium.video).toBe(4);
    for (const t of [
      '10 video al mese girati nel laboratorio.',
      'Ogni mese 30 post e 6 video brevi, senza pensieri.',
      'Ogni mese 30 post con le novità della vetrina.',
      'Dieci video brevi al mese dalla cucina.',
    ]) expect(promessaFuoriFascia('premium', t), t).toBe(true);
  });

  test('il Premium resta libero su quello che dà: storie, visite, incontri e i numeri giusti passano', () => {
    for (const t of [
      '20 post al mese e 4 video brevi, più le storie.',
      'Le storie ogni giorno, 4 video brevi e una visita nel locale ogni mese.',
      'Un video a settimana della prima infornata.',
      'Ogni mese 20 contenuti con 4 video, ogni settimana l’analisi dei concorrenti e un incontro al mese.',
      'Cinque post a settimana, uno per ogni giorno di apertura.',
      'Oggi pubblica 40 post al mese: con il Premium diventano 20, fatti meglio.',
    ]) expect(promessaFuoriFascia('premium', t), t).toBe(false);
  });
});

describe('«a settimana» e «al giorno»: il numero si riporta al mese prima del confronto', () => {
  test('Business (12 post, 2 video al mese): «2 video brevi a settimana» sono 8 al mese, fuori fascia', () => {
    for (const t of [
      '2 video brevi a settimana del bancone all’ora dell’aperitivo.',
      'Un video ogni settimana con il piatto del giorno.',
      'Due video alla settimana e la scheda Google sistemata.',
      '4 post a settimana con le colazioni.',
      'Un post al giorno con il pane appena sfornato.',
    ]) expect(promessaFuoriFascia('business', t), t).toBe(true);
    for (const t of [
      LISTINO.business.servizi.social,
      '3 post a settimana con le colazioni e 2 video brevi al mese.',
      '12 post al mese, 3 a settimana, con 2 video brevi.',
    ]) expect(promessaFuoriFascia('business', t), t).toBe(false);
  });

  test('Base (8 post al mese): «un post al giorno» o «ogni giorno» sono 30, fuori fascia; 2 a settimana no', () => {
    for (const t of [
      'Un post al giorno con il pane appena sfornato.',
      'Un post ogni giorno, senza che dobbiate pensarci.',
      'Ogni giorno un post con il pane del mattino.',
      '3 post alla settimana con i dolci della domenica.',
      'Due post quotidiani sul profilo.',
    ]) expect(promessaFuoriFascia('base', t), t).toBe(true);
    for (const t of [
      LISTINO.base.servizi.social,
      '2 post a settimana con le foto dei prodotti.',
      '8 post al mese, due a settimana.',
    ]) expect(promessaFuoriFascia('base', t), t).toBe(false);
  });

  test('Premium (4 video al mese): «un video al giorno» o «2 video a settimana» sono fuori fascia', () => {
    for (const t of ['Un video al giorno dal laboratorio.', '2 video a settimana con le torte.', '6 post a settimana sulle novità.'])
      expect(promessaFuoriFascia('premium', t), t).toBe(true);
  });
});

describe('dalla risposta dell’AD alla scheda: le frasi fuori listino non entrano nel su misura', () => {
  test('pulisci scarta la frase del Business «a settimana» e quella del Premium oltre il listino, tiene le giuste', () => {
    const r = pulisci({
      consigliato: 'business',
      su_misura: {
        business: { perche: 'Il bar si riempie all’aperitivo.', foto_video: '2 video brevi a settimana del bancone all’ora dell’aperitivo.', sito_web: '', social: '12 post al mese con le colazioni.', analisi: '' },
        premium: { perche: 'Più gente anche a pranzo.', foto_video: '10 video al mese girati in cucina.', sito_web: '', social: '20 post al mese e 4 video brevi, più le storie.', analisi: '' },
      },
    });
    expect(r.su_misura?.business?.servizi.foto_video, 'la promessa di 8 video al mese non arriva a SDG').toBeUndefined();
    expect(r.su_misura?.business?.servizi.social).toBe('12 post al mese con le colazioni.');
    expect(r.su_misura?.premium?.servizi.foto_video, 'nel Premium 10 video contro i 4 del listino non passano').toBeUndefined();
    expect(r.su_misura?.premium?.servizi.social).toBe('20 post al mese e 4 video brevi, più le storie.');
    expect(r.scartati.filter((x) => /prometteva/.test(x))).toHaveLength(2);
  });
});
