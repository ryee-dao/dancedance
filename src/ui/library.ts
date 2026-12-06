/**
 * The song library: starter pack + linked playlist, merged with cached
 * titles, block flags and played state. Emits:
 *   'change' - the set of songs or the playlist status changed (re-render)
 *   'song'   - one song's title/flags changed (CustomEvent<string> videoId)
 */

import starterData from '../data/starter.json';
import { cloudArtistGenres, cloudGenre, cloudGenreLevels, cloudGenres, cloudPreviewUrl, cloudPrimaryArtist, reloadCloudIndex } from '../beat/bpmIndex';
import { creditLead, officialPrimary } from '../genre/primaryArtist';
import { cleanGenreLevels, cleanGenreList, type AddedSong, type GenreLevelName } from '../beat/cloud';
import { getPlatform } from '../platform/platform';
import { cleanTitle } from '../player/playlistReader';
import { store, type BlockReason, type PlaylistLink } from '../store';
import { addedSongs } from './addedSongs';
import { toast } from './toast';

export type Era = 'current' | 'throwback';

export interface Song {
  videoId: string;
  /** null until known (playlist songs fill in from oEmbed). */
  title: string | null;
  artist: string | null;
  source: 'playlist' | 'starter' | 'added';
  era?: Era;
  /** iTunes primary genre, when known (songs added by search). */
  genre?: string;
}

export type PlaylistStatus =
  | { kind: 'none' }
  | { kind: 'loading' }
  | { kind: 'ready'; refreshing: boolean }
  | { kind: 'error'; message: string; showingCache: boolean };

export interface SongGroup {
  id: string;
  title: string;
  songs: Song[];
}

interface StarterSong {
  videoId: string;
  title: string;
  artist: string;
  era: Era;
}

const STARTER: StarterSong[] = (starterData as StarterSong[]).filter(
  (s) => s && typeof s.videoId === 'string',
);

/** Artists with at least this many starter songs get their own row. */
const ARTIST_ROW_MIN = 5;

const DAY = 24 * 3600 * 1000;

class Library extends EventTarget {
  private playlistIds: string[] = [];
  private status: PlaylistStatus = { kind: 'none' };
  private enrichment = new Map<string, { title: string; artist?: string }>();
  private refreshToken = 0;
  private lookupsQueued = new Set<string>();
  private addedWired = false;

  /** Songs added by search (songs.json) come and go on their own; follow them. */
  private wireAdded(): void {
    if (this.addedWired) return;
    this.addedWired = true;
    addedSongs.addEventListener('change', () => {
      this.emit('change');
      this.queueLookups(); // embeddability of newly published songs
    });
    addedSongs.addEventListener('appeared', (e) => {
      const song = (e as CustomEvent<AddedSong>).detail;
      const dup = this.playlistIds.includes(song.videoId) || STARTER.some((s) => s.videoId === song.videoId);
      toast(
        dup
          ? `“${song.title}” is already in your songs.`
          : song.hasMap === false
            ? `“${song.title}” is added: you can dance to it now. A better beat map is being prepared and will arrive on its own.`
            : `“${song.title}” is ready to dance. It’s in My added songs.`,
        6000,
      );
      void reloadCloudIndex(getPlatform().beatmapBase);
    });
    addedSongs.start(getPlatform().beatmapBase);
  }

  playlistStatus(): PlaylistStatus {
    return this.status;
  }

  link(): PlaylistLink | null {
    return store.playlistLink();
  }

  /** Called once on app open: render from cache, then re-read everything. */
  async refresh(): Promise<void> {
    const token = ++this.refreshToken;
    const platform = getPlatform();
    if (this.addedWired) void addedSongs.refresh();
    this.wireAdded();
    void platform.getEnrichment().then((videos) => {
      for (const v of videos) {
        if (v.title) this.enrichment.set(v.videoId, { title: v.title, artist: v.artist });
      }
      if (videos.length) this.emit('change');
    });

    const link = store.playlistLink();
    if (!link) {
      this.playlistIds = [];
      this.status = { kind: 'none' };
      this.emit('change');
      this.queueLookups();
      return;
    }

    const cache = store.playlistCache();
    const hasCache = !!cache && cache.listId === link.listId;
    this.playlistIds = hasCache ? cache.videoIds : [];
    this.status = hasCache ? { kind: 'ready', refreshing: true } : { kind: 'loading' };
    this.emit('change');
    if (hasCache) this.queueLookups();

    try {
      const entries = await platform.getPlaylist(link.listId);
      if (token !== this.refreshToken) return;
      this.applyEntries(link.listId, entries);
    } catch (err) {
      if (token !== this.refreshToken) return;
      const message = err instanceof Error && err.message ? err.message : 'Couldn\'t read the playlist.';
      this.status = { kind: 'error', message, showingCache: hasCache };
      this.emit('change');
    }
    this.queueLookups();
  }

  /** Save a newly linked playlist (already read successfully by the caller). */
  setLink(link: PlaylistLink, entries: { videoId: string; title?: string; artist?: string }[]): void {
    this.refreshToken++;
    store.setPlaylistLink(link);
    this.applyEntries(link.listId, entries);
    this.queueLookups();
  }

  unlink(): void {
    this.refreshToken++;
    store.setPlaylistLink(null);
    store.setPlaylistCache(null);
    this.playlistIds = [];
    this.status = { kind: 'none' };
    this.emit('change');
  }

  private applyEntries(listId: string, entries: { videoId: string; title?: string; artist?: string }[]) {
    const ids = [...new Set(entries.map((e) => e.videoId))];
    for (const e of entries) {
      if (e.title) this.enrichment.set(e.videoId, { title: e.title, artist: e.artist });
    }
    this.playlistIds = ids;
    store.setPlaylistCache({ listId, videoIds: ids, readAt: Date.now() });
    this.status = { kind: 'ready', refreshing: false };
    this.emit('change');
  }

  // --- songs ---------------------------------------------------------------

  playlistSongs(): Song[] {
    return this.playlistIds.map((id) => this.song(id, 'playlist'));
  }

  /** Songs added by search, newest first, minus any already in the playlist or starter pack. */
  addedSongs(): Song[] {
    const taken = new Set([...this.playlistIds, ...STARTER.map((s) => s.videoId)]);
    return addedSongs
      .songs()
      .filter((s) => !taken.has(s.videoId))
      .map((s) => this.song(s.videoId, 'added'));
  }

  /** Starter songs not already in the playlist (playlist wins). */
  starterSongs(): Song[] {
    const inPlaylist = new Set(this.playlistIds);
    return STARTER.filter((s) => !inPlaylist.has(s.videoId)).map((s) => this.song(s.videoId, 'starter'));
  }

  /**
   * Starter pack split into rows so ~100 tiles aren't one wall:
   * eras for most songs, plus a row per artist with 5+ songs.
   */
  starterGroups(): SongGroup[] {
    const songs = this.starterSongs();
    const byArtist = new Map<string, Song[]>();
    for (const s of songs) {
      const key = s.artist ?? '';
      if (!byArtist.has(key)) byArtist.set(key, []);
      byArtist.get(key)!.push(s);
    }
    const artistRows = [...byArtist.entries()]
      .filter(([artist, list]) => artist && list.length >= ARTIST_ROW_MIN)
      .sort((a, b) => b[1].length - a[1].length);
    const inArtistRow = new Set(artistRows.flatMap(([, list]) => list.map((s) => s.videoId)));
    const rest = songs.filter((s) => !inArtistRow.has(s.videoId));
    const groups: SongGroup[] = [
      { id: 'era-current', title: '2010s to now', songs: rest.filter((s) => s.era !== 'throwback') },
      { id: 'era-throwback', title: 'Throwbacks', songs: rest.filter((s) => s.era === 'throwback') },
      ...artistRows.map(([artist, list]) => ({
        id: `artist-${artist.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
        title: artist,
        songs: list,
      })),
    ];
    return groups.filter((g) => g.songs.length > 0);
  }

  /** Look up a song by ID (playlist first). */
  find(videoId: string): Song | null {
    if (this.playlistIds.includes(videoId)) return this.song(videoId, 'playlist');
    if (STARTER.some((s) => s.videoId === videoId)) return this.song(videoId, 'starter');
    if (addedSongs.find(videoId)) return this.song(videoId, 'added');
    return null;
  }

  /** Every song that isn't flagged as unplayable, de-duplicated. */
  playable(): Song[] {
    return [...this.playlistSongs(), ...this.addedSongs(), ...this.starterSongs()].filter((s) => !this.blockReason(s.videoId));
  }

  private song(videoId: string, source: Song['source']): Song {
    const starter = STARTER.find((s) => s.videoId === videoId);
    if (starter) {
      return { videoId, title: starter.title, artist: starter.artist, source, era: starter.era };
    }
    const added = addedSongs.find(videoId);
    if (added) return { videoId, title: added.title, artist: added.artist, source, ...(added.genre ? { genre: added.genre } : {}) };
    const enriched = this.enrichment.get(videoId);
    if (enriched) return { videoId, title: enriched.title, artist: enriched.artist ?? null, source };
    const cached = store.titles()[videoId];
    if (cached?.status === 'ok' && cached.title) {
      const c = cleanTitle(cached.title, cached.author);
      return { videoId, title: c.title, artist: c.artist ?? null, source };
    }
    return { videoId, title: null, artist: null, source };
  }

  // --- flags -----------------------------------------------------------------

  blockReason(videoId: string): BlockReason | null {
    const b = store.blocked()[videoId];
    if (b) return b.reason;
    // A song that has actually played here is proven embeddable, whatever
    // oEmbed said (player errors after that land in `blocked` above).
    if (store.isPlayed(videoId)) return null;
    const t = store.titles()[videoId];
    if (t && t.status !== 'ok') return t.status;
    return null;
  }

  isNew(videoId: string): boolean {
    return !store.isPlayed(videoId);
  }

  /** Fired once per play, once the song is really playing. */
  markPlayed(videoId: string): void {
    store.bumpPlayCount(videoId);
    store.markPlayed(videoId);
    // It played, so whatever flagged it before was wrong or is fixed.
    store.setBlocked(videoId, null);
    this.emit('song', videoId);
  }

  markBlocked(videoId: string, reason: BlockReason): void {
    store.setBlocked(videoId, reason);
    this.emit('song', videoId);
  }

  // --- metadata lookups ---------------------------------------------------------

  /**
   * oEmbed for songs without a fresh cached answer: titles for playlist
   * songs, embeddability for everything. The platform limits concurrency.
   */
  private queueLookups(): void {
    const platform = getPlatform();
    const now = Date.now();
    const titles = store.titles();
    const needs = (id: string, maxAge: number) => {
      const t = titles[id];
      return !t || now - t.t > maxAge;
    };
    const ids = [
      ...this.playlistIds.filter((id) => needs(id, 30 * DAY)),
      ...addedSongs.songs().map((s) => s.videoId).filter((id) => needs(id, 7 * DAY)),
      ...STARTER.map((s) => s.videoId).filter((id) => needs(id, 7 * DAY)),
    ];
    for (const id of ids) {
      if (this.lookupsQueued.has(id)) continue;
      this.lookupsQueued.add(id);
      void platform
        .lookupVideo(id)
        .then((info) => {
          if (!info) return; // unknown: try again next open
          store.setTitle(
            id,
            info.status === 'ok'
              ? { status: 'ok', title: info.title, author: info.author, t: Date.now() }
              : { status: info.status, t: Date.now() },
          );
          this.emit('song', id);
        })
        .finally(() => this.lookupsQueued.delete(id));
    }
  }

  private emit(type: 'change'): void;
  private emit(type: 'song', videoId: string): void;
  private emit(type: 'change' | 'song', videoId?: string): void {
    this.dispatchEvent(type === 'song' ? new CustomEvent('song', { detail: videoId }) : new Event('change'));
  }
}

export const library = new Library();

/**
 * A song's 30-second audio preview (home screen hover), when one was found: the added song's own
 * (songs.json, or for a song added on the TV the TV's lookup, platform/tvPreviews.ts), else the
 * cloud index. Each source is one fixed link per song, and the player reads it once per start.
 */
export function songPreviewUrl(videoId: string): string | undefined {
  return addedSongs.previewUrl(videoId) ?? cloudPreviewUrl(videoId);
}

/**
 * A song's iTunes genre, when known: from songs.json (added songs), else
 * from the cloud index. Starter songs have curated styles instead.
 */
export function songGenre(videoId: string): string | undefined {
  return addedSongs.find(videoId)?.genre || addedSongs.genreEntry(videoId)?.genre || cloudGenre(videoId) || localLookup(videoId)?.genre;
}

/**
 * What this device's own lookup found for a played song no published source has genres for (store.genreSongs,
 * filled by the background lookup: genreLookups.ts). The iTunes tag is its iTunes source's answer.
 */
function localLookup(videoId: string): { genre?: string; genres?: string[]; genreLevels?: GenreLevelName[]; artistGenres?: string[] } | undefined {
  const l = store.genreSongs()[videoId]?.lookup as { genres?: unknown; genreLevels?: unknown; artistGenres?: unknown; sources?: { itunes?: { status?: unknown; genres?: unknown } } } | undefined;
  if (!l || typeof l !== 'object') return undefined;
  const genres = cleanGenreList(l.genres);
  const genreLevels = cleanGenreLevels(l.genreLevels, genres);
  const artistGenres = cleanGenreList(l.artistGenres);
  const it = l.sources?.itunes;
  const genre = it?.status === 'found' ? cleanGenreList(it.genres)?.[0] : undefined;
  return { ...(genre ? { genre } : {}), ...(genres ? { genres } : {}), ...(genreLevels ? { genreLevels } : {}), ...(artistGenres ? { artistGenres } : {}) };
}

/** Whether a published source has genre names for the song (an added song's entry, the cloud index); this device's own lookup aside. */
export function hasPublishedGenres(videoId: string): boolean {
  return !!addedSongs.genreEntry(videoId)?.genres?.length || !!cloudGenres(videoId)?.length;
}

/**
 * A song's genres from several sources, best first, when known: from the
 * added song itself (songs.json, or the TV's own store for songs added on the
 * TV), else from the cloud index (catalog and starter songs).
 */
export function songGenres(videoId: string): string[] | undefined {
  const own = addedSongs.genreEntry(videoId)?.genres;
  if (own?.length) return own;
  const cloud = cloudGenres(videoId);
  return cloud?.length ? cloud : localLookup(videoId)?.genres;
}

/**
 * Which level each songGenres() entry came from ('song' = about the track,
 * 'album' = about its album), same order; undefined when not recorded.
 */
export function songGenreLevels(videoId: string): GenreLevelName[] | undefined {
  const own = addedSongs.genreEntry(videoId);
  if (own?.genres?.length) return own.genreLevels;
  if (cloudGenres(videoId)?.length) return cloudGenreLevels(videoId);
  return localLookup(videoId)?.genreLevels;
}

/**
 * The artist's usual genres, best first, when known (the artist-level
 * sources of src/genre). Weak evidence about the song: the choreographer
 * takes the list as `artistGenres` (a small capped share), never as the song's genre.
 */
export function songArtistGenres(videoId: string): string[] | undefined {
  const own = addedSongs.genreEntry(videoId)?.artistGenres ?? addedSongs.find(videoId)?.artistGenres;
  if (own?.length) return own;
  const cloud = cloudArtistGenres(videoId);
  return cloud?.length ? cloud : localLookup(videoId)?.artistGenres;
}

/**
 * A song's primary artist (one act) for the home screen's artist headings: what the genre lookup's music databases
 * credited (src/genre/primaryArtist.ts), from the added song's entry (songs.json, or the TV's own lookup of a song
 * added on it), else the cloud index (catalog and starter songs), else this device's own lookup (a playlist's
 * songs); else, nothing being known yet, the credit's text without its featuring part. Null with no artist.
 */
export function songPrimaryArtist(song: Pick<Song, 'videoId' | 'artist'>): string | null {
  if (!song.artist?.trim()) return null;
  return knownPrimaryArtist(song.videoId, song.artist) ?? creditLead(song.artist);
}

/** The databases' primary artist of a song, when a lookup confirmed one (this device's own lookup: only one of this credit). */
export function knownPrimaryArtist(videoId: string, artist?: string | null): string | undefined {
  for (const e of [addedSongs.genreEntry(videoId), addedSongs.find(videoId)]) {
    if (!e) continue;
    if (e.primaryArtist) return e.primaryArtist;
    const own = (e as { genreLookup?: { sources?: Parameters<typeof officialPrimary>[1] } }).genreLookup;
    const p = own?.sources ? officialPrimary(e.artist, own.sources) : undefined;
    if (p) return p;
  }
  const cloud = cloudPrimaryArtist(videoId);
  if (cloud) return cloud;
  const local = store.genreSongs()[videoId];
  const sources = (local?.lookup as { sources?: Parameters<typeof officialPrimary>[1] } | undefined)?.sources;
  return local && (!artist || local.artist === artist) && sources && typeof sources === 'object' ? officialPrimary(local.artist, sources) : undefined;
}

/** YouTube thumbnail sizes: 'hq' 480x360 (16:9 frame letterboxed in 4:3), 'mq' 320x180. */
export type ThumbSize = 'hq' | 'mq';

export function thumbnailUrl(videoId: string, size: ThumbSize = 'hq'): string {
  return `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/${size}default.jpg`;
}
