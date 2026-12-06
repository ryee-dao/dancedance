import { describe, expect, it } from 'vitest';
import { matchesTerms, searchIndex, searchTerms, songMatches } from './homeSearch';

const blinding = ['Blinding Lights', 'The Weeknd'];

describe('searchTerms', () => {
  it('folds case and accents, drops punctuation inside words, ignores empty queries', () => {
    expect(searchTerms('  Beyoncé  HALO ')).toEqual(['beyonce', 'halo']);
    expect(searchTerms("don't AC/DC")).toEqual(['dont', 'acdc']);
    expect(searchTerms('')).toEqual([]);
    expect(searchTerms(' - ! ')).toEqual([]);
    expect(searchTerms('Earth & Fire')).toEqual(['earth', 'and', 'fire']);
  });
});

describe('songMatches', () => {
  it('matches title and artist words in any order', () => {
    expect(songMatches('weeknd blinding', blinding)).toBe(true);
    expect(songMatches('blinding weeknd', blinding)).toBe(true);
    expect(songMatches('lights the', blinding)).toBe(true);
    expect(songMatches('blinding coldplay', blinding)).toBe(false);
  });

  it('ignores case, accents and punctuation', () => {
    expect(songMatches('BEYONCE', ['Halo', 'Beyoncé'])).toBe(true);
    expect(songMatches('rosé', ['APT.', 'ROSE & Bruno Mars'])).toBe(true);
    expect(songMatches('apt', ['APT.', 'ROSÉ & Bruno Mars'])).toBe(true);
    expect(songMatches('dont stop', ["Don't Stop Me Now", 'Queen'])).toBe(true);
    expect(songMatches("don't", ['Dont Stop Me Now', 'Queen'])).toBe(true);
    expect(songMatches('acdc', ['Back in Black', 'AC/DC'])).toBe(true);
    expect(songMatches('ac dc', ['Back in Black', 'AC/DC'])).toBe(true);
    expect(songMatches('panic disco', ['High Hopes', 'Panic! At The Disco'])).toBe(true);
  });

  it('matches from the start of a word, also across words', () => {
    expect(songMatches('blin', blinding)).toBe(true);
    expect(songMatches('inding', blinding)).toBe(false);
    expect(songMatches('on', ['One More Time', 'Daft Punk'])).toBe(true);
    expect(songMatches('on', ['Viva la Vida', 'Coldplay'])).toBe(false);
    expect(songMatches('twentyone', ['Stressed Out', 'twenty one pilots'])).toBe(true);
    expect(songMatches('21', ['Rap Saved Me', '21 Savage, Offset & Metro Boomin'])).toBe(true);
  });

  it('reads stylised letters plainly, and "and" as "&"', () => {
    expect(songMatches('pink', ['So What', 'P!nk'])).toBe(true);
    expect(songMatches('p!nk', ['So What', 'P!nk'])).toBe(true);
    expect(songMatches('kesha', ['Timber', 'Pitbull ft. Ke$ha'])).toBe(true);
    expect(songMatches('earth wind and fire', ['September', 'Earth, Wind & Fire'])).toBe(true);
    expect(songMatches('earth wind & fire', ['September', 'Earth, Wind & Fire'])).toBe(true);
  });

  it('a word must match within one field (not run from the title into the artist)', () => {
    expect(songMatches('lightsthe', blinding)).toBe(false);
  });

  it('an empty query matches everything; missing fields are skipped', () => {
    expect(songMatches('', blinding)).toBe(true);
    expect(songMatches('loading', [null, undefined])).toBe(false);
    expect(songMatches('', [null])).toBe(true);
  });

  it('other names count too (a primary artist in its official spelling)', () => {
    expect(songMatches('outkast', ['Hey Ya!', 'Outkast', 'OutKast'])).toBe(true);
    expect(songMatches('cyrillic', ['Песня', 'Исполнитель'])).toBe(false);
    expect(songMatches('песня', ['Песня', 'Исполнитель'])).toBe(true);
    expect(songMatches('방탄', ['Dynamite', '방탄소년단'])).toBe(true);
  });

  it('an index built once serves every query', () => {
    const index = searchIndex(blinding);
    expect(matchesTerms(searchTerms('wee'), index)).toBe(true);
    expect(matchesTerms(searchTerms('weekend'), index)).toBe(false);
  });
});
