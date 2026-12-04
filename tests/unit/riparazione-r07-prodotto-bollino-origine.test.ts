import { describe, it, expect } from 'vitest';
import { deriveQualityMarks } from '@/lib/products/qualityMarks';
import { leggiRigaDelProdotto } from '@/lib/queries/catalogo';

/**
 * Il bollino DOP/DOC/IGP della scheda prodotto nasce solo da una denominazione che il negozio
 * dichiara del prodotto, nel suo nome: non da una sigla scritta nella descrizione (un vino da
 * abbinare, un ingrediente) né da una sigla negata («non DOP») o legata a un'altra cosa.
 */
const origini = (input: Parameters<typeof deriveQualityMarks>[0]) =>
  deriveQualityMarks(input).filter((m) => m.tone === 'origin').map((m) => m.key);

describe('bollino di origine: solo se dichiarato per il prodotto', () => {
  it('il vino da abbinare nella descrizione non fa DOC il salame', () => {
    expect(origini({ name: 'Salame nostrano stagionato', description: 'Ottimo con un bicchiere di Gutturnio DOC' })).toEqual([]);
    expect(origini({ name: 'Formaggio di fossa', description: 'ottimo con un Gutturnio DOC' })).toEqual([]);
  });

  it('gli ingredienti DOP nella descrizione non fanno DOP la focaccia', () => {
    expect(origini({ name: 'Focaccia farcita', description: 'farcita con Coppa Piacentina DOP e Grana Padano DOP' })).toEqual([]);
    expect(origini({ name: 'Grattugiato', description: 'alternativa al Parmigiano Reggiano DOP' })).toEqual([]);
  });

  it('una sigla negata o legata a un ingrediente nel nome non accende il bollino', () => {
    expect(origini({ name: 'Coppa stagionata (non DOP)' })).toEqual([]);
    expect(origini({ name: 'Salame nostrano, non DOP' })).toEqual([]);
    expect(origini({ name: 'Focaccia farcita con Coppa Piacentina DOP' })).toEqual([]);
    expect(origini({ name: 'Grattugiato alternativa al Parmigiano Reggiano DOP' })).toEqual([]);
    expect(origini({ name: 'Grattugiato tipo Parmigiano Reggiano DOP' })).toEqual([]);
    expect(origini({ name: 'Coppa senza DOP' })).toEqual([]);
  });

  it('i tag non accendono il bollino (li scrive anche l\'assistente AI)', () => {
    expect(origini({ name: 'Salame', tags: ['DOP', 'IGP'] })).toEqual([]);
  });

  it('la denominazione nel nome del prodotto resta', () => {
    expect(origini({ name: 'Coppa Piacentina DOP 200g' })).toEqual(['DOP']);
    expect(origini({ name: 'Gutturnio DOC frizzante' })).toEqual(['DOC']);
    expect(origini({ name: 'Salamini italiani alla cacciatora DOP' })).toEqual(['DOP']);
    expect(origini({ name: 'Salame Piacentino DOP, non affumicato' })).toEqual(['DOP']);
    expect(origini({ name: 'Grana Padano DOP con tartufo e Gutturnio DOC' })).toEqual(['DOP']);
    expect(origini({ name: 'Salame Nostrano DOP' })).toEqual(['DOP']);
  });

  it('sulla scheda (riga letta come la legge la pagina) il vino da abbinare non dà il bollino', async () => {
    const q: Record<string, unknown> = {};
    q.select = () => q;
    q.eq = () => q;
    q.maybeSingle = async () => ({
      data: { id: 'p1', name: 'Salame nostrano stagionato', description: 'Ottimo con un bicchiere di Gutturnio DOC', attributes: {}, tags: ['km0', 'DOC'] },
      error: null,
    });
    const riga = await leggiRigaDelProdotto({ from: () => q } as never, 'p1');
    expect(deriveQualityMarks(riga as never).map((m) => m.key)).toEqual(['km0']);
  });
});
