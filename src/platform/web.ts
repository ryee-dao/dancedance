/** Web (browser / GitHub Pages) implementation of the platform seam. */

import {
  fetchSiteEnrichment,
  fetchVideoInfo,
  limitConcurrency,
  readPlaylistIds,
} from '../player/playlistReader';
import type { AddedSong } from '../beat/cloud';
import { store } from '../store';
import { webHelper } from './helper';
import type { Platform } from './platform';

const oembedSlot = limitConcurrency(4);

/**
 * Songs added "Only on this device" (never listed in songs.json), kept in this browser's store:
 * the web's counterpart of the TV's songs added from the phone (src/ui/addedSongs.ts merges them
 * into "My added songs"; removing one there removes it for real).
 */
export function webLocalSongs(): Pick<Platform, 'localAddedSongs' | 'onLocalAddedSongsChange' | 'removeLocalAddedSong' | 'addLocalAddedSongs'> {
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const fn of [...listeners]) fn();
  };
  return {
    localAddedSongs: () => store.addedHere(),
    onLocalAddedSongsChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    removeLocalAddedSong(videoId) {
      const list = store.addedHere();
      if (!list.some((s) => s.videoId === videoId)) return false;
      store.setAddedHere(list.filter((s) => s.videoId !== videoId));
      changed();
      return true;
    },
    addLocalAddedSongs(songs: AddedSong[]) {
      const ids = new Set(songs.map((s) => s.videoId));
      store.setAddedHere([...store.addedHere().filter((s) => !ids.has(s.videoId)), ...songs]);
      changed();
    },
  };
}

export function createWebPlatform(): Platform {
  return {
    id: 'web',
    isTV: false,
    canPlayFiles: true,
    beatmapBase: './',
    liveSync: true,
    localHelper: webHelper(),
    async getPlaylist(listId) {
      const ids = await readPlaylistIds(listId);
      return ids.map((videoId) => ({ videoId }));
    },
    lookupVideo(videoId) {
      return oembedSlot(() => fetchVideoInfo(videoId));
    },
    getEnrichment() {
      return fetchSiteEnrichment();
    },
    ...webLocalSongs(),
  };
}
