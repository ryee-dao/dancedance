/**
 * Home: header actions, "My playlist" (if linked), "My added songs" (songs
 * added by search, plus ones still being added), and the starter pack in
 * rows (eras, plus one row per artist with 5+ songs).
 *
 * Rendering: a full render on library 'change' (skipped when the shelves and
 * their songs are unchanged; tiles are reused, not rebuilt); on 'song' only
 * that tile is patched so focus and scroll stay put while titles stream in.
 * Patching a tile with what it already shows touches nothing.
 *
 * "Sort by" (a row of four buttons under the header, remembered in
 * settings.homeSort): Default is the shelves above; Artist, Genre and BPM show
 * every song in one list under headings (homeSort.ts), with the playlist's
 * status, the songs being added and "Show N removed" in a small area above.
 * Tempos and genres arrive while the screen is open (the cloud index): the
 * list is re-sorted once they stop arriving and the user isn't moving around,
 * so tiles don't jump away from under the remote.
 *
 * Song search (the box at the end of the "Sort by" line; homeSearch.ts):
 * filters the songs shown as you type, by title and artist, in every order:
 * the same shelves / headings with only the matching songs (empty ones left
 * out), so the sort the user picked still reads, plus "N songs match" or a
 * "No songs match" state (Clear search; on the web, add the song by the same
 * words). Not kept across visits. Escape / Back clears it, then leaves it;
 * Enter goes to the first match. On the TV it is read-only until OK, so
 * passing through it with the remote never brings up the keyboard.
 *
 * Song previews (songPreview.ts): the tile under the pointer, or the one the
 * user moved focus to with the keys / remote, plays a short clip of its song.
 * Focus the screen sets by itself (on opening, after a re-render) plays nothing.
 */

import { bpmEvents, knownBpm } from '../beat/bpmIndex';
import { getPlatform } from '../platform/platform';
import { updateHint } from '../platform/appUpdate';
import type { PlayItem } from '../player/types';
import { store, type HomeSort, type Intensity } from '../store';
import { addedSongs, type PendingView } from './addedSongs';
import { h, type HomeOptions, type Nav, type Screen } from './dom';
import { githubConnection, isConnected, OLD_RELAY_MESSAGE, openConnectDialog, relayVersion, resendRequest, sendSong, videoLinkSupport } from './githubConnect';
import { parseVideoLink } from '../player/playlistReader';
import { ensureFocus, focusEl, isBackKey, isOkKey, type Scope } from './focusNav';
import { openLevelPicker, type PickerExtra } from './levelPicker';
import { openDeleteDialog } from './deleteSong';
import { library, type PlaylistStatus, songArtistGenres, songGenre, songGenreLevels, songGenres, songPreviewUrl, songPrimaryArtist, thumbnailUrl, type Song, type ThumbSize } from './library';
import { matchesTerms, searchIndex, searchTerms } from './homeSearch';
import { GENRES_SAVED_EVENT } from './genreLookups';
import { groupByArtist, groupByBpm, groupByGenre, groupBySong, SORT_CHOICES, type SortGroup } from './homeSort';
import { songPreview } from './songPreview';
import { toast } from './toast';
import { fullscreenButton } from './fullscreen';

export function createHome(nav: Nav, opts: HomeOptions = {}): Screen {
  const platform = getPlatform();
  /** Tiles by video ID. Kept across renders: a re-render moves them, it doesn't rebuild them (or reload their thumbnails). */
  let tiles = new Map<string, HTMLButtonElement>();
  /** Tiles placed by the render in progress. */
  let placed = new Map<string, HTMLButtonElement>();
  /** What the last render laid out; a 'change' that leaves it the same only refreshes the tiles. */
  let lastLayout = '';
  let closePicker: (() => void) | null = null;
  /** What was typed into each pending card's link field (by song key), so a re-render keeps it. */
  const linkDrafts = new Map<string, string>();
  /** The screen was closed (late async work must not render). */
  let destroyed = false;
  /** Relays whose version is being asked (to know whether a pasted link can be sent). */
  const askingRelay = new Set<string>();

  const linkBtn = h('button', { class: 'btn', 'data-action': 'link', type: 'button' });
  const actions = h(
    'div',
    { class: 'home-actions' },
    h(
      'button',
      { class: 'btn btn-primary', 'data-action': 'shuffle', type: 'button' },
      icon('shuffle'),
      'Shuffle',
    ),
    !platform.isTV && h('button', { class: 'btn', 'data-action': 'add', type: 'button' }, icon('add'), 'Add a song'),
    linkBtn,
    platform.canPlayFiles &&
      h('button', { class: 'btn', 'data-action': 'file', type: 'button' }, icon('file'), 'Play a file'),
    h('button', { class: 'btn', 'data-action': 'options', type: 'button' }, icon('options'), 'Options'),
    fullscreenButton('icon'),
  );
  // TV: a small "Update available" pill after Options once the shell's check finds one. It only
  // appears; it never takes focus (Right from Options reaches it) and opens Options -> App update.
  const updates = platform.isTV ? platform.appUpdates : undefined;
  const updateBtn = h('button', { class: 'btn btn-small update-hint', 'data-action': 'update', type: 'button', hidden: true });
  const renderUpdateHint = () => {
    const text = updateHint(updates?.state() ?? null);
    if (!text) {
      // Gone while focused (e.g. it's being installed): hand focus to Options next to it.
      if (document.activeElement === updateBtn) actions.querySelector<HTMLElement>('[data-action="options"]')?.focus({ preventScroll: true });
      updateBtn.hidden = true;
      return;
    }
    if (updateBtn.textContent !== text) updateBtn.textContent = text;
    updateBtn.hidden = false;
  };
  const offUpdate = updates?.onChange(renderUpdateHint);
  if (updates) {
    actions.append(updateBtn);
    renderUpdateHint();
  }
  const header = h(
    'header',
    { class: 'home-header' },
    h('div', { class: 'brand' }, brandMark(), h('h1', { class: 'brand-name' }, 'DanceDance')),
    actions,
  );
  const sortButtons = SORT_CHOICES.map((c) =>
    h('button', { class: 'btn btn-small sort-btn', type: 'button', 'data-action': `sort-${c.value}`, 'data-sort': c.value, 'aria-pressed': 'false' }, c.label),
  );
  const sortRow = h('div', { class: 'home-sort', role: 'group', 'aria-label': 'Sort songs by' }, h('span', { class: 'home-sort-label' }, 'Sort by'), h('div', { class: 'sort-tabs' }, ...sortButtons));
  const showSort = (mode: HomeSort) => {
    for (const b of sortButtons) {
      const on = b.dataset.sort === mode;
      b.classList.toggle('sort-on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  };

  // Song search: filters the songs shown as you type (homeSearch.ts); not kept across visits. On the TV the box is
  // read-only until OK is pressed on it, so moving through it with the remote never opens the on-screen keyboard.
  const searchInput = h('input', {
    class: 'home-search-input',
    type: 'search',
    placeholder: 'Search songs',
    'aria-label': 'Search your songs by title or artist',
    autocomplete: 'off',
    autocapitalize: 'off',
    autocorrect: 'off',
    spellcheck: 'false',
    enterkeyhint: 'search',
    'data-action': 'search-input',
  });
  const searchClear = h('button', { class: 'home-search-clear', type: 'button', 'data-action': 'search-clear', 'aria-label': 'Clear search', title: 'Clear search', hidden: true }, '×');
  const searchBox = h('div', { class: 'home-search', role: 'search' }, searchIcon(), searchInput, searchClear);
  const tvLocked = platform.isTV;
  if (tvLocked) searchInput.readOnly = true;
  /** What is typed in the search box. */
  let query = '';
  const tools = h('div', { class: 'home-tools' }, sortRow, searchBox);
  const body = h('div', { class: 'home-body' });
  const hint = h(
    'p',
    { class: 'home-hint' },
    platform.canPlayFiles
      ? 'Arrows to move · OK or Enter to play · drop an MP3 or M4A anywhere to dance to it'
      : 'Arrows to move · OK to play',
  );
  const el = h('main', { class: 'screen home' }, header, tools, body, hint);

  // --- rendering -------------------------------------------------------------

  function render(): void {
    // Remember what was focused so a re-render doesn't lose the user's place.
    const active = document.activeElement as HTMLElement | null;
    const keepId = el.contains(active) ? active?.dataset.id : undefined;
    const keepAction = el.contains(active) ? active?.dataset.action : undefined;

    const mode = store.settings().homeSort;
    showSort(mode);
    clearTimeout(resortTimer);
    const status = library.playlistStatus();
    const terms = searchTerms(query);
    const searching = terms.length > 0;
    // While searching: only the songs that match, under the same shelves / headings (empty ones left out), and none
    // of the notes (playlist status, songs being added, "Show N removed").
    const keep = (songs: Song[]) => (searching ? songs.filter((s) => matchesTerms(terms, indexOf(s))) : songs);
    const allPlaylist = status.kind !== 'none' ? library.playlistSongs() : [];
    const allAdded = library.addedSongs();
    const playlist = keep(allPlaylist);
    const added = keep(allAdded);
    const pending = platform.isTV || searching ? [] : addedSongs.pending();
    const hiddenCount = searching ? 0 : addedSongs.hiddenCount();
    const groups =
      mode === 'default'
        ? library.starterGroups().map((g) => ({ ...g, songs: keep(g.songs) })).filter((g) => g.songs.length > 0)
        : sortedGroups(mode, keep([...allPlaylist, ...allAdded, ...library.starterSongs()]));
    const linkLabel = platform.isTV ? 'Add songs from your phone' : library.link() ? 'Change playlist' : 'Link playlist';
    const ids = (songs: Song[]) => songs.map((s) => s.videoId);
    const sorting = mode === 'genre' && !genreRule;
    const matched = searching ? new Set([...ids(playlist), ...ids(added), ...groups.flatMap((g) => ids(g.songs))]).size : 0;
    const layout = JSON.stringify([
      mode,
      sorting ? 'loading' : '',
      terms,
      linkLabel,
      searching ? '' : status,
      ids(playlist),
      ids(added),
      // Progress ticks don't relayout the shelves: patchPending updates those cards in place.
      pending.map((p) => [p.key, p.state, p.state === 'waiting' && p.progress ? '' : p.message, p.canPaste ? videoLinkSupport() : '']),
      hiddenCount,
      groups.map((g) => [g.id, g.title, ids(g.songs)]),
    ]);
    if (layout === lastLayout) {
      // Same shelves and songs (e.g. the added-songs list arrived unchanged): just refresh the tiles.
      refreshTiles();
      patchPending(pending);
      return;
    }
    lastLayout = layout;

    // TV: one entry for everything done from the phone (link a playlist, add songs).
    linkBtn.replaceChildren(icon(platform.isTV ? 'add' : 'link'), linkLabel);
    placed = new Map();
    const sections: HTMLElement[] = [];
    if (searching && matched) {
      sections.push(h('p', { class: 'search-summary', role: 'status' }, `${matched} song${matched === 1 ? ' matches' : 's match'} “${query.trim()}”`));
    }
    if (searching && !matched && !sorting) sections.push(noMatch(query.trim()));
    else if (mode !== 'default') sections.push(...sortedSections(mode, status, added.length, pending, hiddenCount, groups, searching));

    if (mode === 'default' && status.kind !== 'none' && (!searching || playlist.length)) {
      const songs = playlist;
      const heading = h(
        'h2',
        { class: 'shelf-title' },
        'My playlist',
        !searching && status.kind === 'ready' && status.refreshing && h('span', { class: 'shelf-note' }, 'Updating…'),
      );
      const parts: (HTMLElement | false)[] = [heading];
      if (searching) {
        // just the matching songs
      } else if (status.kind === 'loading') {
        parts.push(h('p', { class: 'shelf-status' }, 'Reading your playlist…'));
      } else if (status.kind === 'error') {
        parts.push(playlistError(status));
      }
      if (songs.length) parts.push(grid(songs));
      sections.push(h('section', { class: 'shelf', 'aria-label': 'My playlist' }, ...parts));
    }

    if (mode === 'default' && (added.length || pending.length || hiddenCount)) {
      sections.push(
        h(
          'section',
          { class: 'shelf', 'aria-label': 'My added songs' },
          h(
            'h2',
            { class: 'shelf-title' },
            'My added songs',
            hiddenCount > 0 &&
              h('button', { class: 'btn btn-small btn-quiet', 'data-action': 'unhide', type: 'button' }, `Show ${hiddenCount} removed`),
          ),
          pending.length > 0 && h('div', { class: 'pending-list' }, ...pending.map(pendingCard)),
          added.length > 0 && grid(added),
          added.length > 0 && !searching && removeNote(),
        ),
      );
    }

    if (mode === 'default' && groups.length) sections.push(
      h(
        'section',
        { class: 'shelf', 'aria-label': 'Starter pack' },
        h('h2', { class: 'shelf-title' }, 'Starter pack'),
        ...groups.map((g) =>
          h(
            'div',
            { class: 'group', 'data-group': g.id },
            h('h3', { class: 'group-title' }, g.title),
            grid(g.songs),
          ),
        ),
      ),
    );
    body.replaceChildren(...sections);
    // While the genre rule loads no tile is placed, and while searching only the matches are: keep the other tiles
    // for when they're shown again (moved, not rebuilt: no reloaded thumbnails).
    if (searching || sorting) for (const [id, b] of placed) tiles.set(id, b);
    else tiles = placed;
    useThumbs();

    const restore =
      (keepId && placed.get(keepId)) ||
      (keepAction && el.querySelector<HTMLElement>(`[data-action="${keepAction}"]`));
    if (!el.isConnected) return; // first render: the app focuses after mounting
    if (restore) focusEl(restore, { instant: true });
    else ensureFocus();
  }

  /** The playlist couldn't be read: what went wrong, "Try again" and (with nothing cached) "Change playlist". */
  function playlistError(status: Extract<PlaylistStatus, { kind: 'error' }>): HTMLElement {
    return h(
      'div',
      { class: 'shelf-status shelf-error' },
      h(
        'p',
        {},
        status.showingCache
          ? `${status.message} Showing the songs from last time.`
          : status.message,
      ),
      h('button', { class: 'btn btn-small', 'data-action': 'retry', type: 'button' }, 'Try again'),
      !status.showingCache &&
        h('button', { class: 'btn btn-small', 'data-action': 'link', type: 'button' }, 'Change playlist'),
    );
  }

  /** What removing an added song does (under the added songs). */
  function removeNote(): HTMLElement {
    return h(
      'p',
      { class: 'shelf-foot' },
      platform.removeLocalAddedSong
        ? 'Removing a song added from your phone deletes it from this projector. Songs in your cloud song list are only hidden here.'
        : 'Removing a song hides it on this device only. It stays in your song list in the cloud.',
    );
  }

  // --- sorted orders (Artist, Genre, BPM) ----------------------------------------

  /** This screen is waiting for the genre rule (loadGenreRule). */
  let genreRuleWaiting = false;
  /** Pending re-sort after tempos / genres arrived (scheduleResort). */
  let resortTimer: ReturnType<typeof setTimeout> | undefined;

  /** Every song in one list, grouped for the chosen order (homeSort.ts). */
  function sortedGroups(mode: Exclude<HomeSort, 'default'>, songs: Song[]): SortGroup[] {
    if (mode === 'song') return groupBySong(songs);
    if (mode === 'artist') return groupByArtist(songs, songPrimaryArtist);
    if (mode === 'bpm') return groupByBpm(songs, (s) => knownBpm(s.videoId));
    if (!genreRule) {
      loadGenreRule();
      return [];
    }
    const rule = genreRule;
    return groupByGenre(songs, (s) =>
      rule.genreHeading({
        genres: songGenres(s.videoId),
        levels: songGenreLevels(s.videoId),
        tag: songGenre(s.videoId) ?? s.genre,
        artistGenres: songArtistGenres(s.videoId),
      }),
    );
  }

  /** The genre rule is loaded on demand (its genre vocabulary is large); the screen re-renders once it is here. */
  function loadGenreRule(): void {
    if (genreRuleWaiting) return;
    genreRuleWaiting = true;
    genreRuleP ??= import('./homeGenre').then(
      (m) => {
        genreRule = m;
      },
      () => {
        // Couldn't load (offline, an old cached page): every song shows under "Genre not known yet".
        genreRule = { genreHeading: () => null };
      },
    );
    void genreRuleP.then(() => {
      genreRuleWaiting = false;
      if (!destroyed) render();
    });
  }

  /**
   * The sorted list: a small status area (the playlist being read or failing,
   * songs being added, "Show N removed"), then every song under the order's headings.
   */
  function sortedSections(
    mode: Exclude<HomeSort, 'default'>,
    status: PlaylistStatus,
    addedCount: number,
    pending: PendingView[],
    hiddenCount: number,
    groups: SortGroup[],
    searching = false,
  ): HTMLElement[] {
    const notes: (HTMLElement | false)[] = [];
    if (searching) {
      // only the matching songs (the notes come back with the search cleared)
    } else if (status.kind === 'loading') notes.push(h('p', { class: 'shelf-status' }, 'Reading your playlist…'));
    else if (status.kind === 'error') notes.push(playlistError(status));
    else if (status.kind === 'ready' && status.refreshing) notes.push(h('p', { class: 'shelf-status' }, 'Updating your playlist…'));
    if (hiddenCount > 0) {
      notes.push(
        h(
          'p',
          { class: 'shelf-status' },
          h('button', { class: 'btn btn-small btn-quiet', 'data-action': 'unhide', type: 'button' }, `Show ${hiddenCount} removed song${hiddenCount === 1 ? '' : 's'}`),
        ),
      );
    }
    if (pending.length) notes.push(h('div', { class: 'pending-list' }, ...pending.map(pendingCard)));
    const out: HTMLElement[] = [];
    if (notes.some(Boolean)) out.push(h('section', { class: 'shelf sort-status', 'aria-label': 'Your songs' }, ...notes));
    const label = SORT_CHOICES.find((c) => c.value === mode)?.label ?? '';
    out.push(
      h(
        'section',
        { class: 'shelf', 'aria-label': `All songs by ${label}` },
        h('h2', { class: 'shelf-title' }, searching ? 'Matching songs' : 'All songs'),
        !groups.length && h('p', { class: 'shelf-status' }, mode === 'genre' ? 'Sorting by genre…' : 'No songs yet.'),
        ...groups.map((g) =>
          h(
            'div',
            { class: 'group', 'data-group': g.id },
            h('h3', { class: 'group-title' }, g.title),
            grid(g.songs),
          ),
        ),
        addedCount > 0 && !searching && removeNote(),
      ),
    );
    return out;
  }

  // --- song search ---------------------------------------------------------------

  /** Each song's searchable form (title, credit, primary artist), rebuilt when one of them changes. */
  const searchIndexes = new Map<string, { key: string; index: string[] }>();
  function indexOf(song: Song): string[] {
    const primary = song.artist ? songPrimaryArtist(song) : null;
    const key = `${song.title}\u0000${song.artist}\u0000${primary}`;
    let e = searchIndexes.get(song.videoId);
    if (!e || e.key !== key) searchIndexes.set(song.videoId, (e = { key, index: searchIndex([song.title, song.artist, primary]) }));
    return e.index;
  }

  /** Nothing in the library matches: say so, a way to clear, and (web) adding the song by the same words. */
  function noMatch(text: string): HTMLElement {
    const short = text.length > 40 ? `${text.slice(0, 40)}…` : text;
    return h(
      'section',
      { class: 'shelf search-empty', 'aria-label': 'Search results' },
      h('h2', { class: 'shelf-title' }, 'No songs match'),
      h('p', { class: 'shelf-status', role: 'status' }, `Nothing in your songs matches “${short}”. Check the spelling, or try fewer words.`),
      h(
        'p',
        { class: 'search-empty-actions' },
        h('button', { class: 'btn btn-small', type: 'button', 'data-action': 'search-reset' }, 'Clear search'),
        !platform.isTV && h('button', { class: 'btn btn-small btn-primary', type: 'button', 'data-action': 'search-add' }, icon('add'), `Add “${short}” as a new song`),
      ),
    );
  }

  /** Set the search text (from typing or clearing) and show what matches. */
  function setQuery(text: string): void {
    if (searchInput.value !== text) searchInput.value = text;
    searchClear.hidden = !text;
    if (text === query) return;
    query = text;
    preview.hover(null);
    render();
    // The results start at the top of the list.
    window.scrollTo({ top: 0 });
  }

  /** Leave the box for the first song shown (Enter, or Back / Escape on an empty box). */
  function toFirstSong(): boolean {
    const first = body.querySelector<HTMLElement>('.tile');
    if (!first) return false;
    focusEl(first, { block: 'center', instant: true });
    return true;
  }

  /** TV: make the box editable (OK on it), which brings up the on-screen keyboard. */
  let unlocking = false;
  function unlockSearch(): void {
    if (!searchInput.readOnly) return;
    searchInput.readOnly = false;
    unlocking = true;
    searchInput.blur();
    searchInput.focus({ preventScroll: true });
    unlocking = false;
  }

  searchInput.addEventListener('input', () => setQuery(searchInput.value));
  searchInput.addEventListener('click', () => {
    if (tvLocked) unlockSearch();
  });
  searchInput.addEventListener('blur', () => {
    if (tvLocked && !unlocking) searchInput.readOnly = true;
  });
  // Keys in the box are the box's: Escape / Back clear it (then leave it), Enter goes to the first match, and nothing
  // reaches the screen's own keys (focusNav's Back would leave the app on the TV).
  searchInput.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (searchInput.readOnly && isOkKey(e) && e.key !== ' ') {
      e.preventDefault();
      if (!e.repeat) unlockSearch();
      return;
    }
    // TV, not editing: Right reaches the clear button (the arrows move the caret inside the box otherwise).
    if (searchInput.readOnly && e.key === 'ArrowRight' && !searchClear.hidden) {
      e.preventDefault();
      focusEl(searchClear, { instant: true });
      return;
    }
    // A keyboard on the TV: typing a character starts editing at once.
    if (searchInput.readOnly && e.key.length === 1) searchInput.readOnly = false;
    if (e.key === 'Escape' || (isBackKey(e) && e.key !== 'Backspace')) {
      e.preventDefault();
      if (searchInput.value) setQuery('');
      else toFirstSong();
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!e.repeat) toFirstSong();
    }
  });

  /**
   * Tempos or genres arrived (the cloud index, a beat map cached): in a sorted
   * order, sort again once they have stopped arriving (RESORT_SETTLE_MS) and
   * the user hasn't pressed a key or moved the pointer for RESORT_IDLE_MS, so
   * tiles don't move while someone is choosing. Focus stays on the same tile.
   */
  function scheduleResort(): void {
    if (store.settings().homeSort === 'default') return;
    clearTimeout(resortTimer);
    const tryNow = () => {
      const idle = performance.now() - lastInput;
      if (idle < RESORT_IDLE_MS) resortTimer = setTimeout(tryNow, RESORT_IDLE_MS - idle);
      else render();
    };
    resortTimer = setTimeout(tryNow, RESORT_SETTLE_MS);
  }

  function pendingCard(p: PendingView): HTMLElement {
    const btn = (action: string, label: string, primary = false) =>
      h('button', { class: `btn btn-small${primary ? ' btn-primary' : ''}`, type: 'button', 'data-action': action, 'data-key': p.key }, label);
    const buttons =
      p.state === 'check'
        ? [btn('add-force', 'Use it anyway', true), btn('add-dismiss', 'Dismiss')]
        : p.state === 'failed'
        ? [btn('add-retry', 'Try again', true), btn('add-dismiss', 'Dismiss')]
        : p.state === 'slow'
          ? [btn('add-retry', 'Send again', true), btn('add-dismiss', 'Stop waiting')]
          : p.state === 'retrying' || p.state === 'site-failed'
            ? [btn('add-dismiss', 'Stop waiting')]
            : [];
    // While it's on its way and the job's progress is known: a bar, what is happening, and a cautious time left.
    const prog = p.state === 'waiting' ? p.progress : undefined;
    return h(
      'div',
      { class: 'pending-card', 'data-state': p.state, 'data-key': p.key, role: 'group', 'aria-label': `${p.title} by ${p.artist}: ${p.message}` },
      p.artworkUrl ? h('img', { class: 'pending-art', src: p.artworkUrl, alt: '', loading: 'lazy' }) : h('span', { class: 'pending-art' }),
      h(
        'div',
        { class: 'pending-text' },
        h('span', { class: 'pending-title' }, p.title),
        h('span', { class: 'artist' }, p.artist),
        prog
          ? [
              h(
                'span',
                { class: 'pending-progress', 'aria-hidden': 'true' },
                h('span', { class: 'pending-bar' }, h('span', { class: 'pending-bar-fill', style: `width:${prog.percent}%` })),
                h('span', { class: 'pending-pct' }, `${prog.percent}%`),
              ),
              h(
                'span',
                { class: 'pending-msg', 'data-overrun': prog.overrun ? 'true' : null },
                prog.stage !== 'queued' && h('span', { class: 'spinner', 'aria-hidden': 'true' }),
                prog.label,
                prog.eta && h('span', { class: 'pending-eta' }, ` · ${prog.eta}`),
              ),
            ]
          : h('span', { class: 'pending-msg' }, p.state === 'waiting' && h('span', { class: 'spinner', 'aria-hidden': 'true' }), p.message),
        p.state === 'check' &&
          p.checkedVideo &&
          h('a', { class: 'inline-link pending-watch', href: `https://www.youtube.com/watch?v=${p.checkedVideo}`, target: '_blank', rel: 'noopener noreferrer' }, 'Watch the video on YouTube'),
        buttons.length > 0 && h('span', { class: 'pending-buttons' }, ...buttons),
        p.canPaste && videoLinkRow(p),
      ),
    );
  }

  /** "Paste a YouTube link" on a song the cloud couldn't find (or whose pasted video didn't match). */
  function videoLinkRow(p: PendingView): HTMLElement {
    const support = videoLinkSupport();
    const relay = githubConnection().relay;
    if (support === 'unknown' && relay && !askingRelay.has(relay)) {
      askingRelay.add(relay);
      void relayVersion(relay).then(() => {
        askingRelay.delete(relay);
        if (el.isConnected) render();
      });
    }
    const label = p.state === 'check' ? 'Or paste a different YouTube link' : 'Know the right video? Paste its YouTube link';
    if (support === 'old-relay') return h('p', { class: 'pending-video-note' }, `To use a YouTube link instead: ${OLD_RELAY_MESSAGE.replace(/^Your relay is/, 'your relay is')}`);
    const id = `video-link-${Math.abs(hash(p.key))}`;
    const input = h('input', {
      id,
      class: 'text-input pending-video-input',
      type: 'url',
      inputmode: 'url',
      autocomplete: 'off',
      autocapitalize: 'off',
      spellcheck: 'false',
      enterkeyhint: 'send',
      placeholder: 'https://www.youtube.com/watch?v=…',
      'data-action': 'add-video-input',
      'data-key': p.key,
      'aria-describedby': `${id}-msg`,
    });
    input.value = linkDrafts.get(p.key) ?? '';
    return h(
      'span',
      { class: 'pending-video' },
      h('label', { class: 'pending-video-label', for: id }, label),
      h(
        'span',
        { class: 'pending-video-row' },
        input,
        h('button', { class: 'btn btn-small', type: 'button', 'data-action': 'add-video', 'data-key': p.key }, 'Use this video'),
      ),
      h('span', { id: `${id}-msg`, class: 'pending-video-msg', role: 'alert' }),
    );
  }

  /** The pasted link of a card: checked here, then sent as the song's video. */
  function sendVideoLink(key: string, from: HTMLElement): void {
    const card = from.closest<HTMLElement>('.pending-card');
    const input = card?.querySelector<HTMLInputElement>('.pending-video-input');
    const msg = card?.querySelector<HTMLElement>('.pending-video-msg');
    if (!input || !msg) return;
    const parsed = parseVideoLink(input.value);
    if (!parsed.ok) {
      msg.textContent = parsed.error;
      input.focus();
      return;
    }
    msg.textContent = '';
    void resend(key, from, { videoId: parsed.videoId }, msg);
  }

  /** Swap in fresh pending cards (new percentage and time left); a focused card only gets its progress lines replaced. */
  function patchPending(pending: PendingView[]): void {
    for (const card of body.querySelectorAll<HTMLElement>('.pending-card')) {
      const p = pending.find((x) => x.key === card.dataset.key);
      if (!p) continue;
      const fresh = pendingCard(p);
      if (!card.contains(document.activeElement)) {
        card.replaceWith(fresh);
        continue;
      }
      card.setAttribute('aria-label', fresh.getAttribute('aria-label') ?? '');
      for (const sel of ['.pending-progress', '.pending-msg']) {
        const old = card.querySelector(sel);
        const now = fresh.querySelector(sel);
        if (old && now) old.replaceWith(now);
      }
    }
  }

  /**
   * "Try again" (a new search: 'search'), "Send again" (the same request: 'same'), or a chosen
   * video (a pasted link, or "Use it anyway" with force) on a pending card. `msgEl`: where to
   * say what went wrong (else a toast).
   */
  async function resend(key: string, from: HTMLElement, choice: 'search' | 'same' | { videoId: string; force?: boolean }, msgEl?: HTMLElement): Promise<void> {
    const p = addedSongs.pending().find((x) => x.key === key);
    if (!p) return;
    const go = async (): Promise<void> => {
      from.setAttribute('disabled', '');
      const res = await sendSong(resendRequest(p, choice));
      from.removeAttribute('disabled');
      if (res.ok) {
        if (typeof choice === 'object') linkDrafts.delete(key);
        toast(
          typeof choice !== 'object'
            ? `Sent again. “${p.title}” usually takes 3–5 minutes.`
            : choice.force
              ? `Sent. “${p.title}” is added with this video. It usually takes 3–5 minutes.`
              : `Sent. The cloud checks that the video is “${p.title}”, then adds it. It usually takes 3–5 minutes.`,
          6000,
        );
      } else if (res.needs) {
        openConnectDialog({ parent: el, returnFocus: from, message: res.message, mode: res.needs, submitLabel: 'Save and send', onConnected: () => void go() });
      } else if (msgEl?.isConnected) msgEl.textContent = res.message;
      else toast(res.message, 6000);
      if (!res.ok && res.error === 'old-relay') render();
    };
    if (!isConnected()) openConnectDialog({ parent: el, returnFocus: from, submitLabel: 'Connect and send', onConnected: () => void go() });
    else await go();
  }

  function grid(songs: Song[]): HTMLElement {
    return h('div', { class: 'grid', role: 'list' }, ...songs.map(tile));
  }

  function tile(song: Song): HTMLButtonElement {
    let btn = tiles.get(song.videoId);
    if (!btn) {
      // The thumbnail's src is set once its size is known (useThumbs).
      const img = h('img', { alt: '', loading: 'lazy', decoding: 'async' });
      unsized.push([img, song.videoId]);
      btn = h(
        'button',
        { class: 'tile', type: 'button', 'data-id': song.videoId, role: 'listitem' },
        h('span', { class: 'thumb' }, img, h('span', { class: 'badges' }), h('span', { class: 'bpm-badge', hidden: true })),
        h('span', { class: 'meta' }, h('span', { class: 'title' }), h('span', { class: 'artist' })),
      );
    }
    placed.set(song.videoId, btn);
    patchTile(btn, song);
    return btn;
  }

  /** Thumbnails waiting for their src. */
  const unsized: [HTMLImageElement, string][] = [];

  /** Lazy thumbnails not loaded yet, in page order (prefetchThumbs). */
  const notLoaded: HTMLImageElement[] = [];
  let prefetching = false;

  /**
   * Give new thumbnails their src. On TV the size is picked from the laid-out
   * tile: YouTube's 320 px thumbnail when it is about as wide as the tile in
   * device pixels (a third of the pixels to fetch and decode), else the 480 px one.
   * They load lazily (the first screen first), then prefetchThumbs fetches the rest.
   */
  function useThumbs(): void {
    if (!unsized.length || !el.isConnected) return;
    if (!thumbSize) {
      const thumb = el.querySelector<HTMLElement>('.thumb');
      const w = (thumb?.offsetWidth ?? 0) * (window.devicePixelRatio || 1);
      if (!(w > 0)) return;
      thumbSize = platform.isTV && w <= 352 ? 'mq' : 'hq';
    }
    for (const [img, id] of unsized.splice(0)) {
      img.src = thumbnailUrl(id, thumbSize);
      notLoaded.push(img);
    }
    if (!prefetching) {
      prefetching = true;
      const step = () => {
        if (!prefetchThumbs()) setTimeout(step, 120);
      };
      setTimeout(step, 120);
    }
  }

  /**
   * Start a few more of the thumbnails further down (every 120 ms after the
   * first screen is up), so scrolling later doesn't wait for, or stutter on,
   * them arriving. True when there's nothing left (or the screen is gone).
   */
  function prefetchThumbs(): boolean {
    if (!el.isConnected) return true;
    let started = 0;
    while (notLoaded.length && started < 6) {
      const img = notLoaded.shift()!;
      if (!img.isConnected || img.complete) continue;
      img.loading = 'eager';
      started++;
    }
    if (notLoaded.length) return false;
    prefetching = false;
    return true;
  }

  function refreshTiles(): void {
    for (const [id, btn] of tiles) {
      const song = library.find(id);
      if (song) patchTile(btn, song);
    }
  }

  function patchTile(btn: HTMLButtonElement, song: Song): void {
    const bpm = knownBpm(song.videoId);
    // Listed before the cloud could make its map: the coach learns the beat by listening the first time.
    const learning = bpm === null && addedSongs.find(song.videoId)?.hasMap === false;
    const blocked = library.blockReason(song.videoId);
    const isNew = library.isNew(song.videoId);
    // Unchanged since the last patch (most 'song' and tempo events): leave the DOM alone.
    const state = `${bpm}|${learning}|${blocked}|${isNew}|${song.title}|${song.artist}`;
    if (tileState.get(btn) === state) return;
    tileState.set(btn, state);
    const title = btn.querySelector('.title')!;
    const artist = btn.querySelector('.artist')!;
    const badges = btn.querySelector('.badges')!;
    const bpmBadge = btn.querySelector<HTMLElement>('.bpm-badge')!;
    bpmBadge.hidden = bpm === null && !learning;
    bpmBadge.textContent = bpm !== null ? `${bpm} BPM` : learning ? 'Learning the beat' : '';
    bpmBadge.classList.toggle('bpm-learning', learning);
    title.textContent = song.title ?? 'Loading title…';
    title.classList.toggle('pending', song.title === null);
    artist.textContent = song.artist ?? '';
    btn.classList.toggle('blocked', !!blocked);
    badges.replaceChildren(
      ...(blocked
        ? [h('span', { class: 'badge badge-blocked' }, blocked === 'embed' ? "Can't play here" : 'Unavailable')]
        : []),
      ...(isNew && !blocked ? [h('span', { class: 'badge badge-new' }, 'New')] : []),
    );
    const label = [
      song.title ?? 'Untitled video',
      song.artist,
      blocked ? "can't play here" : isNew ? 'new' : null,
      bpm !== null && !blocked ? `${bpm} BPM` : learning && !blocked ? 'learning the beat' : null,
    ]
      .filter(Boolean)
      .join(', ');
    btn.setAttribute('aria-label', label);
  }

  // --- song previews -----------------------------------------------------------

  const preview = songPreview({ urlFor: songPreviewUrl });
  /** When the user last pressed a key or moved the pointer (only input after this screen opened counts). */
  let lastInput = -Infinity;
  let lastInputKind: 'key' | 'pointer' = 'key';
  /** Whether the tile being previewed was reached with the pointer (leaving it with the pointer stops it). */
  let byPointer = false;
  /** A song is starting (its screen is loading): no more previews from this screen. */
  let leaving = false;
  const tileOf = (t: EventTarget | null): HTMLElement | null => {
    const tile = t instanceof Element ? t.closest<HTMLElement>('.tile') : null;
    return tile && el.contains(tile) && tile.dataset.id ? tile : null;
  };
  const onInputKey = () => {
    lastInput = performance.now();
    lastInputKind = 'key';
  };
  const onPointerMove = (e: MouseEvent) => {
    lastInput = performance.now();
    lastInputKind = 'pointer';
    if (leaving) return;
    // Over the level picker's backdrop (or anything else that isn't a tile): no tile.
    const tile = tileOf(e.target);
    if (tile) {
      byPointer = true;
      preview.hover(tile.dataset.id!);
    } else if (byPointer) preview.hover(null);
  };
  window.addEventListener('keydown', onInputKey, { capture: true, passive: true });
  window.addEventListener('mousemove', onPointerMove, { capture: true, passive: true });
  el.addEventListener('focusin', (e) => {
    const tile = tileOf(e.target);
    // Only focus the user moved (a key press, or the pointer focusing what it is over).
    if (!tile || leaving || performance.now() - lastInput > 600) return;
    byPointer = lastInputKind === 'pointer';
    preview.hover(tile.dataset.id!);
  });
  el.addEventListener('focusout', (e) => {
    if (tileOf(e.target) && !tileOf(e.relatedTarget)) preview.hover(null);
  });

  // --- events ----------------------------------------------------------------

  const onChange = () => render();
  const onSong = (e: Event) => {
    const id = (e as CustomEvent<string>).detail;
    const btn = tiles.get(id);
    const song = library.find(id);
    if (btn && song) patchTile(btn, song);
  };
  const onBpm = () => {
    refreshTiles();
    scheduleResort();
  };
  library.addEventListener('change', onChange);
  library.addEventListener('song', onSong);
  // This device's own genre lookup stored a result (a playlist song's genres and primary artist): sort again.
  const onGenresSaved = () => scheduleResort();
  window.addEventListener(GENRES_SAVED_EVENT, onGenresSaved);
  // Polling finds new songs while the app sits on the home screen.
  void addedSongs.refresh();
  bpmEvents.addEventListener('change', onBpm);

  /** Ask for the level, then play. */
  function pickLevel(
    title: string,
    initial: Intensity,
    from: HTMLElement,
    play: (level: Intensity) => void,
    extra?: PickerExtra | PickerExtra[],
    scoreSong?: string,
  ): void {
    closePicker?.();
    // Load the play screen's code while the level is being chosen.
    nav.prepare?.();
    closePicker = openLevelPicker({
      parent: el,
      title,
      initial,
      scoreSong,
      returnFocus: from,
      extra: extra && (Array.isArray(extra) ? extra : [extra]).map((x) => ({
        label: x.label,
        onSelect: () => {
          closePicker = null;
          x.onSelect();
        },
      })),
      onPick: (level) => {
        closePicker = null;
        leaving = true;
        preview.stop();
        store.updateSettings({ intensity: level });
        play(level);
      },
    });
  }

  /**
   * "Remove from My added songs": a device song (TV) is removed for real, a
   * cloud song is hidden here. Focus moves to a neighbouring tile first, so
   * the re-render keeps it there instead of jumping to the top.
   */
  async function removeAdded(id: string, title: string): Promise<void> {
    const from = tiles.get(id);
    const next = from?.isConnected ? neighbourOf(from) : null;
    if (next) focusEl(next, { instant: true });
    const r = await addedSongs.remove(id);
    const here = platform.isTV ? 'this projector' : 'this browser';
    toast(
      r.removedLocal && r.hidden
        ? `Removed “${title}” from ${here} and hid it here. It stays in your song list in the cloud.`
        : r.removedLocal
          ? `Removed “${title}” from ${here}.`
          : `Hidden “${title}” on this device. It stays in your song list in the cloud.`,
      6000,
    );
    ensureFocus();
  }

  /** Next tile in the same row, else the previous one, else the nearest tile anywhere, else Shuffle. */
  function neighbourOf(btn: HTMLElement): HTMLElement | null {
    const sib = btn.nextElementSibling ?? btn.previousElementSibling;
    if (sib instanceof HTMLElement && sib.classList.contains('tile')) return sib;
    const all = [...el.querySelectorAll<HTMLElement>('.tile')];
    const i = all.indexOf(btn);
    return (i >= 0 && (all[i + 1] ?? all[i - 1])) || el.querySelector<HTMLElement>('[data-action="shuffle"]');
  }

  // A pending card's link field: keep what is typed across re-renders; Enter sends it.
  el.addEventListener('input', (e) => {
    const t = e.target as HTMLInputElement;
    if (t.dataset.action === 'add-video-input' && t.dataset.key) linkDrafts.set(t.dataset.key, t.value);
  });
  el.addEventListener('keydown', (e) => {
    const t = e.target as HTMLInputElement;
    if (e.key !== 'Enter' || t.dataset.action !== 'add-video-input' || !t.dataset.key) return;
    e.preventDefault();
    const send = t.closest('.pending-card')?.querySelector<HTMLElement>('[data-action="add-video"]');
    if (send) sendVideoLink(t.dataset.key, send);
  });

  el.addEventListener('click', (e) => {
    const target = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!target || !el.contains(target)) return;
    const id = target.dataset.id;
    if (id) {
      // A song was chosen: its preview stops at once (the level picker opens over the menu).
      preview.stop();
      const song = library.find(id);
      if (!song) return;
      const initial = store.songLevel(id) ?? store.settings().intensity;
      pickLevel(
        song.title ?? 'This song',
        initial,
        target,
        (level) => {
          store.setSongLevel(id, level);
          nav.play([toItem(song)], { intensity: level });
        },
        song.source === 'added'
          ? [
              { label: 'Remove from My added songs', onSelect: () => void removeAdded(id, song.title ?? 'This song') },
              // A song on the shared list (web): delete it for everyone, behind the relay's delete passphrase.
              ...(!platform.isTV && addedSongs.isShared(id) && isConnected()
                ? [{ label: 'Delete for everyone…', onSelect: () => void openDeleteDialog({ parent: el, returnFocus: target, videoId: id, title: song.title ?? 'This song' }) }]
                : []),
            ]
          : undefined,
        song.videoId,
      );
      return;
    }
    switch (target.dataset.action) {
      case 'shuffle': {
        const songs = shuffle(library.playable());
        if (!songs.length) toast('No playable songs yet.');
        else
          pickLevel('Shuffle', store.settings().intensity, target, (level) =>
            nav.play(songs.map(toItem), { shuffle: true, intensity: level }),
          );
        break;
      }
      case 'link':
        nav.link();
        break;
      case 'add':
        nav.addSong();
        break;
      case 'options':
        nav.options();
        break;
      case 'update':
        nav.options({ focusAction: 'update' });
        break;
      case 'unhide':
        addedSongs.unhideAll();
        break;
      case 'sort-default':
      case 'sort-song':
      case 'sort-artist':
      case 'sort-genre':
      case 'sort-bpm': {
        const mode = target.dataset.sort as HomeSort;
        if (mode === store.settings().homeSort) break;
        preview.stop();
        store.updateSettings({ homeSort: mode });
        render();
        break;
      }
      case 'add-retry':
        if (target.dataset.key) {
          const p = addedSongs.pending().find((x) => x.key === target.dataset.key);
          // "Try again" after not-found searches again; "Send again" (slow) re-sends the same request.
          void resend(target.dataset.key, target, p?.state === 'failed' ? 'search' : 'same');
        }
        break;
      case 'add-video':
        if (target.dataset.key) sendVideoLink(target.dataset.key, target);
        break;
      case 'add-force':
        if (target.dataset.key) {
          const p = addedSongs.pending().find((x) => x.key === target.dataset.key);
          const card = target.closest<HTMLElement>('.pending-card');
          if (p?.checkedVideo) void resend(p.key, target, { videoId: p.checkedVideo, force: true }, card?.querySelector<HTMLElement>('.pending-video-msg') ?? undefined);
        }
        break;
      case 'add-dismiss':
        if (target.dataset.key) {
          addedSongs.removePending(target.dataset.key);
          ensureFocus();
        }
        break;
      case 'file':
        nav.pickFile();
        break;
      case 'retry':
        void library.refresh();
        break;
      case 'search-clear':
        setQuery('');
        searchInput.focus({ preventScroll: true });
        break;
      case 'search-reset':
        setQuery('');
        ensureFocus();
        break;
      case 'search-add':
        nav.addSong(query.trim());
        break;
    }
  });

  render();

  const scope: Scope = {
    root: el,
    // Android TV: BACK on the home screen leaves the app (web: no-op).
    onBack: platform.exitApp ? () => platform.exitApp?.() : undefined,
    defaultFocus: () => {
      if (opts.focusId) {
        const t = tiles.get(opts.focusId);
        if (t?.isConnected) return t;
      }
      if (opts.focusAction) {
        const b = el.querySelector<HTMLElement>(`[data-action="${opts.focusAction}"]`);
        if (b) return b;
      }
      return el.querySelector<HTMLElement>('.tile') ?? el.querySelector<HTMLElement>('[data-action="shuffle"]');
    },
  };

  return {
    el,
    scope,
    mounted: useThumbs,
    destroy() {
      destroyed = true;
      clearTimeout(resortTimer);
      preview.stop();
      window.removeEventListener('keydown', onInputKey, { capture: true });
      window.removeEventListener('mousemove', onPointerMove, { capture: true });
      offUpdate?.();
      closePicker?.();
      bpmEvents.removeEventListener('change', onBpm);
      library.removeEventListener('change', onChange);
      library.removeEventListener('song', onSong);
      window.removeEventListener(GENRES_SAVED_EVENT, onGenresSaved);
    },
  };
}

/** A small stable number for a string (element IDs from song keys). */
function hash(s: string): number {
  let x = 0;
  for (let i = 0; i < s.length; i++) x = (x * 31 + s.charCodeAt(i)) | 0;
  return x;
}

/** A sorted order re-sorts this long after the last tempo / genre arrived ... */
const RESORT_SETTLE_MS = 500;
/** ... and only once the user has left the keys and pointer alone this long. */
const RESORT_IDLE_MS = 2000;

/** The genre heading rule (homeGenre.ts), once loaded; kept for the app's lifetime. */
let genreRule: Pick<typeof import('./homeGenre'), 'genreHeading'> | null = null;
let genreRuleP: Promise<void> | null = null;

/** Thumbnail size, decided from the first laid-out tile (see useThumbs). */
let thumbSize: ThumbSize | null = null;
/** Last state each tile was patched with. */
const tileState = new WeakMap<HTMLButtonElement, string>();

function toItem(song: Song): PlayItem {
  return {
    kind: 'youtube',
    videoId: song.videoId,
    title: song.title ?? 'YouTube video',
    artist: song.artist ?? undefined,
  };
}

function shuffle<T>(arr: T[]): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// --- original artwork ----------------------------------------------------------

function svg(markup: string, cls: string): HTMLElement {
  const span = h('span', { class: cls, 'aria-hidden': 'true' });
  span.innerHTML = markup;
  return span;
}

function brandMark(): HTMLElement {
  // Two offset sound-wave arcs over a dot: "a beat with two dancers".
  return svg(
    `<svg viewBox="0 0 48 48" width="48" height="48"><circle cx="24" cy="30" r="6" fill="currentColor"/>` +
      `<path d="M10 26a14 14 0 0 1 28 0" fill="none" stroke="var(--accent)" stroke-width="4" stroke-linecap="round"/>` +
      `<path d="M4 22a20 20 0 0 1 40 0" fill="none" stroke="var(--accent-2)" stroke-width="4" stroke-linecap="round" opacity=".8"/></svg>`,
    'brand-mark',
  );
}

function searchIcon(): HTMLElement {
  return svg(
    '<svg viewBox="0 0 24 24" width="24" height="24"><circle cx="10.5" cy="10.5" r="6" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M15 15l5 5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
    'home-search-icon',
  );
}

function icon(name: 'shuffle' | 'link' | 'file' | 'add' | 'options'): HTMLElement {
  const paths: Record<typeof name, string> = {
    add: '<path d="M11 5a6 6 0 1 0 3.9 10.6L19 19.7M8 11h6M11 8v6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    options:
      '<path d="M4 7h10M18 7h2M4 17h4M12 17h8M16 5v4M10 15v4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    shuffle:
      '<path d="M3 7h4l10 10h4M3 17h4l3-3M14 10l3-3h4M18 4l3 3-3 3M18 14l3 3-3 3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    file: '<path d="M9 18V6l10-2v12M9 18a3 3 0 1 1-3-3 3 3 0 0 1 3 3zM19 16a3 3 0 1 1-3-3 3 3 0 0 1 3 3z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  };
  return svg(`<svg viewBox="0 0 24 24" width="24" height="24">${paths[name]}</svg>`, 'icon');
}
