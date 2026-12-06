import { describe, expect, it } from 'vitest';
import { cleanArtistName, creditLead, namesCredit, officialPrimary } from './primaryArtist';

/** A stored lookup's artist answers, as the MusicBrainz and iTunes artist sources write them. */
const mb = (name: string, how = 'credited on the song', status = 'found') => ({
  'musicbrainz-artist': { status, ref: `artist/0ab49580-c84f-44d4-875f-d83760ea2cfe (${name}; ${how})` },
});
const itunes = (name: string) => ({ 'itunes-artist': { status: 'found', ref: `artist/1798556 (${name})` } });

describe('creditLead (the text rule, nothing looked up yet)', () => {
  it('cuts only a featuring part', () => {
    expect(creditLead('Mark Ronson ft. Bruno Mars')).toBe('Mark Ronson');
    expect(creditLead('Beyoncé ft. JAY-Z')).toBe('Beyoncé');
    expect(creditLead('Pitbull Ft Ke$ha')).toBe('Pitbull');
    expect(creditLead('Daft Punk feat. Pharrell Williams')).toBe('Daft Punk');
    expect(creditLead('Daft Punk featuring Pharrell Williams')).toBe('Daft Punk');
    expect(creditLead('Calvin Harris (feat. Rihanna)')).toBe('Calvin Harris');
    expect(creditLead('Lil Nas X [ft. Billy Ray Cyrus]')).toBe('Lil Nas X');
    expect(creditLead('Drake (with Rihanna)')).toBe('Drake');
  });

  it('never splits "&", ",", "x", "+", "/" or "and" by text alone (one act or two can look the same)', () => {
    for (const a of [
      'Earth, Wind & Fire',
      'Simon & Garfunkel',
      'Tyler, The Creator',
      'AC/DC',
      'Florence + the Machine',
      'Hall and Oates',
      'Lil Nas X',
      'Crosby, Stills, Nash & Young',
      'ROSÉ & Bruno Mars',
      'NAV & Gunna',
      '21 Savage, Offset & Metro Boomin',
      'Silk Sonic x Bruno Mars',
      'Me with You', // "with" outside brackets is part of a name
      'Featurette', // "feat" inside a word
      'Kraftwerk',
    ]) {
      expect(creditLead(a)).toBe(a);
    }
  });

  it('keeps a credit that is only a featuring marker, and tidies spaces and hyphen look-alikes', () => {
    expect(creditLead('feat. Someone')).toBe('feat. Someone');
    expect(creditLead('  a‐ha  ')).toBe('a-ha');
    expect(cleanArtistName('Mike WiLL Made‐It')).toBe('Mike WiLL Made-It');
  });
});

describe('namesCredit', () => {
  it('accepts the whole credit or its first billed part, ending at a joiner', () => {
    expect(namesCredit('Earth, Wind & Fire', 'Earth, Wind & Fire')).toBe(true);
    expect(namesCredit('Edward Maya & Vika Jigulina', 'Edward Maya')).toBe(true);
    expect(namesCredit('21 Savage, Offset & Metro Boomin', '21 Savage')).toBe(true);
    expect(namesCredit('Tyler, The Creator & Kali Uchis', 'Tyler, The Creator')).toBe(true);
    expect(namesCredit('Lil Nas X & Billy Ray Cyrus', 'Lil Nas X')).toBe(true);
    expect(namesCredit('Simon and Garfunkel', 'Simon & Garfunkel')).toBe(true);
    expect(namesCredit('Beyonce', 'Beyoncé')).toBe(true);
  });

  it('refuses a name that is not where the credit starts, or stops inside a word', () => {
    expect(namesCredit('ROSÉ & Bruno Mars', 'Bruno Mars')).toBe(false);
    expect(namesCredit('Edward Maya & Vika Jigulina', 'Edward')).toBe(false);
    expect(namesCredit('Earth, Wind & Fire', 'Fire')).toBe(false);
    expect(namesCredit('Maroon 5 ft. Christina Aguilera', 'Christina Aguilera')).toBe(false);
    expect(namesCredit('Queen', '')).toBe(false);
  });
});

describe('officialPrimary', () => {
  it('the separately credited first artist, in the database spelling', () => {
    expect(officialPrimary('ROSÉ & Bruno Mars', mb('ROSÉ'))).toBe('ROSÉ');
    expect(officialPrimary('NAV & Gunna', mb('NAV'))).toBe('NAV');
    expect(officialPrimary('The Kid LAROI & Justin Bieber', mb('The Kid LAROI'))).toBe('The Kid LAROI');
    expect(officialPrimary('Mark Ronson ft. Bruno Mars', mb('Mark Ronson'))).toBe('Mark Ronson');
    expect(officialPrimary('Outkast', mb('OutKast'))).toBe('OutKast');
    expect(officialPrimary('a-ha', mb('a‐ha'))).toBe('a-ha');
  });

  it('one act whose name has a joiner stays whole: the database credits it as one artist', () => {
    expect(officialPrimary('Earth, Wind & Fire', mb('Earth, Wind & Fire'))).toBe('Earth, Wind & Fire');
    expect(officialPrimary('Macklemore & Ryan Lewis', mb('Macklemore & Ryan Lewis'))).toBe('Macklemore & Ryan Lewis');
    expect(officialPrimary('AC/DC', mb('AC/DC'))).toBe('AC/DC');
    expect(officialPrimary('Florence + the Machine', mb('Florence + the Machine'))).toBe('Florence + the Machine');
  });

  it('a name search (the song did not confirm the artist) counts only when it is the whole credit', () => {
    expect(officialPrimary('Miley Cyrus', mb('Miley Cyrus', 'the only artist of this name'))).toBe('Miley Cyrus');
    // The search asked the text's first part ("Earth"): never taken as the primary artist.
    expect(officialPrimary('Earth, Wind & Fire', mb('Earth', 'the only artist of this name'))).toBeUndefined();
  });

  it('ignores an answer about an artist that is not this credit, and falls back to iTunes', () => {
    expect(officialPrimary('Maroon 5 ft. Christina Aguilera', mb('Christina Aguilera'))).toBeUndefined();
    expect(officialPrimary('Maroon 5 ft. Christina Aguilera', { ...mb('Christina Aguilera'), ...itunes('Maroon 5') })).toBe('Maroon 5');
    expect(officialPrimary('Edward Maya & Vika Jigulina', itunes('Edward Maya'))).toBe('Edward Maya');
  });

  it('nothing known: undefined (the caller uses creditLead)', () => {
    expect(officialPrimary('NAV & Gunna', undefined)).toBeUndefined();
    expect(officialPrimary('NAV & Gunna', {})).toBeUndefined();
    expect(officialPrimary('NAV & Gunna', { 'musicbrainz-artist': { status: 'failed' } })).toBeUndefined();
    expect(officialPrimary('NAV & Gunna', { 'musicbrainz-artist': { status: 'none', reason: 'no artist of this name' } as never })).toBeUndefined();
    // A 'none' answer (the artist has no tags) still names the credited artist.
    expect(officialPrimary('DNCE', mb('DNCE', 'credited on the song', 'none'))).toBe('DNCE');
  });
});
