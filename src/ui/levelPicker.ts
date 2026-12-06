/**
 * Compact "Chill / Cardio / Sweaty" level picker shown when a song (or
 * Shuffle) is chosen. The last-used level is pre-focused, so OK, OK starts
 * right away; Back / Escape cancels and returns focus to where it came from.
 * Values are the stored intensities ('chill' | 'cardio' | 'sweaty').
 */
import { bestScoreKey, store, type Intensity } from '../store';
import { h } from './dom';
import { focusEl, popScope, pushScope, type Scope } from './focusNav';

export const LEVELS: readonly { value: Intensity; label: string; hint: string }[] = [
  { value: 'chill', label: 'Chill', hint: 'Gentle steps' },
  { value: 'cardio', label: 'Cardio', hint: 'Keeps you moving' },
  { value: 'sweaty', label: 'Sweaty', hint: 'Big moves, full out' },
];

export interface LevelPickerOptions {
  /** Element the picker is appended to (the screen). */
  parent: HTMLElement;
  /** Heading, e.g. the song title or "Shuffle". */
  title: string;
  initial: Intensity;
  /** Focus goes back here on cancel. */
  returnFocus: HTMLElement | null;
  onPick(level: Intensity): void;
  /** The song's best-score key base (play.ts: the video ID, or `file:<title>`): each level then shows this device's high score. Leave out for Shuffle. */
  scoreSong?: string;
  /** Secondary actions under the levels (e.g. "Remove from My added songs", "Delete for everyone…"). */
  extra?: PickerExtra | readonly PickerExtra[];
}

export interface PickerExtra {
  label: string;
  onSelect(): void;
}

/** Opens the picker; returns a function that closes it without picking. */
export function openLevelPicker(o: LevelPickerOptions): () => void {
  const buttons = LEVELS.map((l) =>
    h(
      'button',
      {
        class: `btn level-btn${l.value === o.initial ? ' level-last' : ''}`,
        type: 'button',
        'data-level': l.value,
        'aria-label': `${l.label}: ${l.hint}`,
      },
      h('span', { class: 'level-name' }, l.label),
      h('span', { class: 'level-hint' }, l.hint),
      o.scoreSong != null && h('span', { class: 'level-best' }),
    ),
  );
  /** Each level's high score on this device for the chosen number of players (camera scoring; kept in the store). */
  const showBest = () => {
    if (o.scoreSong == null) return;
    const two = store.settings().players === 2;
    LEVELS.forEach((l, i) => {
      const best = store.bestScore(bestScoreKey(o.scoreSong!, two, l.value));
      const line = buttons[i].querySelector<HTMLElement>('.level-best')!;
      line.textContent = best > 0 ? `Best ${best.toLocaleString()}` : 'No score yet';
      line.classList.toggle('level-best-none', !(best > 0));
      buttons[i].setAttribute('aria-label', `${l.label}: ${l.hint}${best > 0 ? `. High score ${best.toLocaleString()}` : ''}`);
    });
  };
  // Two-player mode (ui/duoStage.ts): remembered in settings.players.
  const players = ([1, 2] as const).map((n) =>
    h('button', { class: 'btn btn-small players-btn', type: 'button', 'data-players': String(n), 'aria-pressed': 'false' }, n === 1 ? '1 Player' : '2 Players'),
  );
  const showPlayers = () => {
    const cur = store.settings().players;
    for (const b of players) {
      const on = Number(b.dataset.players) === cur;
      b.classList.toggle('players-on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  };
  showPlayers();
  showBest();
  const extras: readonly PickerExtra[] = !o.extra ? [] : Array.isArray(o.extra) ? (o.extra as readonly PickerExtra[]) : [o.extra as PickerExtra];
  const card = h(
    'div',
    { class: 'picker-card', role: 'dialog', 'aria-modal': 'true', 'aria-label': `Choose a level for ${o.title}` },
    h('p', { class: 'picker-kicker' }, 'Choose your level'),
    h('p', { class: 'picker-title' }, o.title),
    h('div', { class: 'picker-players', role: 'group', 'aria-label': 'Players' }, ...players),
    h('div', { class: 'picker-levels' }, ...buttons),
    extras.length > 0 && h('div', { class: 'picker-extra' }, ...extras.map((x, i) => h('button', { class: 'btn btn-quiet btn-small', type: 'button', 'data-extra': String(i) }, x.label))),
  );
  const root = h('div', { class: 'picker-backdrop' }, card);
  let open = true;

  const close = (refocus: boolean) => {
    if (!open) return;
    open = false;
    popScope(scope);
    root.remove();
    if (refocus && o.returnFocus?.isConnected) focusEl(o.returnFocus, { instant: true });
  };
  const scope: Scope = {
    root,
    onBack: () => close(true),
    defaultFocus: () => buttons.find((b) => b.dataset.level === o.initial) ?? buttons[1],
  };
  root.addEventListener('click', (e) => {
    e.stopPropagation();
    const pb = (e.target as HTMLElement).closest<HTMLElement>('[data-players]');
    if (pb) {
      store.updateSettings({ players: pb.dataset.players === '2' ? 2 : 1 });
      showPlayers();
      showBest();
      return;
    }
    const xb = (e.target as HTMLElement).closest<HTMLElement>('[data-extra]');
    if (xb) {
      close(false);
      extras[Number(xb.dataset.extra)]?.onSelect();
      return;
    }
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-level]');
    if (b) {
      const level = b.dataset.level as Intensity;
      close(false);
      o.onPick(level);
    } else if (!card.contains(e.target as Node)) {
      close(true); // click on the backdrop
    }
  });
  o.parent.appendChild(root);
  pushScope(scope);
  return () => close(true);
}
