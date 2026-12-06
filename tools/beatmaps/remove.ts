/**
 * "Delete for everyone" (the relay's POST /remove, the workflow input remove_video): what
 * taking one added song off the published lists changes. Pure: the caller reads and writes
 * the files (pipeline.ts runRemoval).
 *
 * Given the video of a songs.json entry:
 * - songs.json: every entry with that video goes.
 * - songs-status.json: the song's own entry (a map-pending note, a failed request) is replaced
 *   by a tombstone, { state: 'removed', artist, title, videoId }, so later runs drop the song
 *   again if a run that started before the delete lists it, and don't add it back by
 *   themselves (a queue re-send, an automatic retry). An explicit new add lifts it.
 * - The beat map file and its beatmaps/status.json entry go, unless something else still uses
 *   the video: the starter pack, the owner's playlist (playlist.json), another songs.json entry,
 *   or an unlisted request's 'added' answer. index.json is rebuilt from the map files.
 * - genres.json: the video leaves its record; a record left with no video goes, unless it is a
 *   starter-pack or playlist song's.
 *
 * Starter-pack and playlist songs are not in songs.json, so they can't be deleted; a songs.json
 * entry that shares their video goes, but the map stays. A video that is not in songs.json and
 * has no tombstone changes nothing (bad input is harmless). Running it twice changes nothing
 * the second time, apart from removing a map file a race brought back.
 */
import { songKey, type AddedSong } from '../../src/beat/cloud';
import type { GenreRecord } from './genres';
import type { VideoStatus } from './select';
import type { RequestStatus } from './songs';

export interface RemovalInput {
  videoId: string;
  songs: readonly AddedSong[];
  songsStatus: Readonly<Record<string, RequestStatus>>;
  videoStatus: Readonly<Record<string, VideoStatus>>;
  genres: Readonly<Record<string, GenreRecord>>;
  /** Starter-pack and playlist songs: their videos and song keys. */
  fixed: { ids: ReadonlySet<string>; keys: ReadonlySet<string> };
  /** Whether the map file exists now. */
  hasMapFile: boolean;
  now: string;
}

export type RemovalOutcome =
  /** Taken off songs.json. */
  | 'removed'
  /** Not in songs.json, but deleted before (a repeat). */
  | 'already-removed'
  /** Not an added song at all: nothing changed. */
  | 'not-listed';

export interface RemovalPlan {
  outcome: RemovalOutcome;
  /** The songs.json entries that went. */
  removed: AddedSong[];
  /** Delete the map file (and its status.json entry). */
  deleteMap: boolean;
  /** Why the map stays, when the song went but its map didn't. */
  keptMap?: 'starter-or-playlist' | 'still-used';
  songs: AddedSong[];
  songsStatus: Record<string, RequestStatus>;
  videoStatus: Record<string, VideoStatus>;
  genres: Record<string, GenreRecord>;
}

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

export function planRemoval(i: RemovalInput): RemovalPlan {
  const id = i.videoId;
  const songs = [...i.songs];
  const songsStatus: Record<string, RequestStatus> = { ...i.songsStatus };
  const videoStatus: Record<string, VideoStatus> = { ...i.videoStatus };
  const genres: Record<string, GenreRecord> = { ...i.genres };
  const same = { songs, songsStatus, videoStatus, genres };
  if (!VIDEO_ID_RE.test(id)) return { outcome: 'not-listed', removed: [], deleteMap: false, ...same };

  const removed = songs.filter((s) => s.videoId === id);
  const tombstoned = Object.values(songsStatus).some((r) => r.state === 'removed' && r.videoId === id);
  if (!removed.length && !tombstoned) return { outcome: 'not-listed', removed: [], deleteMap: false, ...same };

  const kept = songs.filter((s) => s.videoId !== id);
  for (const s of removed) {
    const key = songKey(s.artist, s.title);
    songsStatus[key] = { state: 'removed', artist: s.artist, title: s.title, videoId: id, attempts: 1, lastTried: i.now };
  }
  // A map-pending note under other names for this video goes with the song.
  for (const [key, r] of Object.entries(songsStatus)) {
    if (r.state === 'map-pending' && r.videoId === id) delete songsStatus[key];
  }

  const fixed = i.fixed.ids.has(id);
  const usedByUnlisted = Object.values(songsStatus).some((r) => r.state === 'added' && r.videoId === id);
  const stillUsed = kept.some((s) => s.videoId === id) || usedByUnlisted;
  const deleteMap = !fixed && !stillUsed;
  if (deleteMap) delete videoStatus[id];

  if (!fixed) {
    for (const [key, r] of Object.entries(genres)) {
      if (!r.videoIds.includes(id)) continue;
      const videoIds = r.videoIds.filter((v) => v !== id);
      if (!videoIds.length && !i.fixed.keys.has(key) && !kept.some((s) => songKey(s.artist, s.title) === key)) delete genres[key];
      else genres[key] = { ...r, videoIds };
    }
  }

  return {
    outcome: removed.length ? 'removed' : 'already-removed',
    removed,
    deleteMap: deleteMap && i.hasMapFile,
    ...(removed.length && !deleteMap ? { keptMap: fixed ? ('starter-or-playlist' as const) : ('still-used' as const) } : {}),
    songs: kept,
    songsStatus,
    videoStatus,
    genres,
  };
}

/**
 * Every run: songs.json entries a tombstone covers go again (a run that started before the
 * delete and landed after it, or a merge that kept an entry one side had changed). An entry
 * added after the tombstone (an explicit new add, which also lifts it) stays.
 */
export function dropTombstoned(songs: AddedSong[], status: Readonly<Record<string, RequestStatus>>): AddedSong[] {
  const tombs = Object.entries(status).filter(([, r]) => r.state === 'removed');
  if (!tombs.length) return songs;
  return songs.filter((s) => {
    const key = songKey(s.artist, s.title);
    return !tombs.some(([k, r]) => (k === key || (!!r.videoId && r.videoId === s.videoId)) && !(s.addedAt > r.lastTried));
  });
}
