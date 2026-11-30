/**
 * Full screen for the whole app (the document element), so going from the
 * song menu to the dance screen and back stays full screen.
 *
 * Standard Fullscreen API with the webkit-prefixed fallback (older Safari).
 * Where neither exists (iPhone Safari) the buttons are not shown; the Android
 * TV app already fills the screen, so it gets none either. Browsers only allow
 * entering from a user gesture, so nothing here enters on its own.
 *
 * Buttons never assume the state: Esc (handled by the browser), F and the
 * buttons all end in a `fullscreenchange`, and every button on the page is
 * re-labelled from the document's real state then.
 */

import { h } from './dom';

/** The parts of `document` this module uses (a plain object in tests). */
export interface FullscreenDoc {
  fullscreenEnabled?: boolean;
  webkitFullscreenEnabled?: boolean;
  fullscreenElement?: Element | null;
  webkitFullscreenElement?: Element | null;
  documentElement: {
    requestFullscreen?: (opts?: FullscreenOptions) => Promise<void>;
    webkitRequestFullscreen?: () => void;
  };
  exitFullscreen?: () => Promise<void>;
  webkitExitFullscreen?: () => void;
  addEventListener(type: string, fn: () => void): void;
  querySelectorAll?(sel: string): Iterable<Element>;
}

const doc0 = (): FullscreenDoc => document as unknown as FullscreenDoc;

/** Whether this browser can put the page full screen at all. */
export function fullscreenSupported(doc: FullscreenDoc = doc0()): boolean {
  const el = doc.documentElement;
  if (typeof el.requestFullscreen === 'function' && doc.fullscreenEnabled !== false) return true;
  return typeof el.webkitRequestFullscreen === 'function' && doc.webkitFullscreenEnabled === true;
}

export function isFullscreen(doc: FullscreenDoc = doc0()): boolean {
  return !!(doc.fullscreenElement ?? doc.webkitFullscreenElement);
}

/**
 * Enter full screen, or leave it when already in. Never throws or rejects: a
 * refused request (no user gesture, blocked by the browser) is just ignored,
 * and the buttons keep showing the real state.
 */
export async function toggleFullscreen(doc: FullscreenDoc = doc0()): Promise<void> {
  try {
    if (isFullscreen(doc)) {
      if (doc.exitFullscreen) await doc.exitFullscreen();
      else doc.webkitExitFullscreen?.();
    } else {
      const el = doc.documentElement;
      if (el.requestFullscreen) await el.requestFullscreen({ navigationUI: 'hide' });
      else el.webkitRequestFullscreen?.();
    }
  } catch {
    // Refused or unsupported: stay as we are.
  }
}

/** The full-screen shortcut: F, without modifiers, not while typing. */
export function isFullscreenKey(e: KeyboardEvent, active: Element | null): boolean {
  if (e.key !== 'f' && e.key !== 'F') return false;
  if (e.defaultPrevented || e.repeat || e.altKey || e.ctrlKey || e.metaKey) return false;
  return !isTyping(active);
}

function isTyping(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
    return !['button', 'submit', 'checkbox', 'radio', 'file', 'range', 'reset', 'color'].includes(type);
  }
  return (el as HTMLElement).isContentEditable === true;
}

// ---------------------------------------------------------------------------
// Buttons

let enabled = false;

/**
 * Turn full screen on for this page (once, at start-up): the F key and the
 * state sync for every button. `allowed` false (Android TV) or an unsupported
 * browser: no shortcut, and fullscreenButton() returns null.
 */
export function initFullscreen(allowed: boolean, doc: FullscreenDoc = doc0()): void {
  enabled = allowed && fullscreenSupported(doc);
  if (!enabled) return;
  const sync = () => syncFullscreenButtons(doc);
  doc.addEventListener('fullscreenchange', sync);
  doc.addEventListener('webkitfullscreenchange', sync);
  window.addEventListener('keydown', (e) => {
    if (!isFullscreenKey(e, document.activeElement)) return;
    e.preventDefault();
    void toggleFullscreen(doc);
  });
}

/** Whether full screen buttons are shown on this page. */
export function fullscreenEnabled(): boolean {
  return enabled;
}

export type FullscreenButtonKind = 'icon' | 'labelled' | 'corner';

/**
 * A full-screen toggle. 'icon': a round icon-only .btn for a header row (its
 * name is in aria-label and the tooltip; a text label would change width with
 * the state and re-wrap the header). 'labelled': a normal .btn with text (the
 * pause menu). 'corner': the round icon-only one on the dance screen, kept out
 * of the arrow-key navigation there, where OK and the arrows drive the song.
 * Null when full screen isn't offered on this page.
 */
export function fullscreenButton(kind: FullscreenButtonKind, extraClass = ''): HTMLButtonElement | null {
  if (!enabled) return null;
  const b = h('button', {
    type: 'button',
    class: { corner: 'fs-corner', icon: 'btn btn-icon', labelled: 'btn' }[kind] + (extraClass ? ' ' + extraClass : ''),
    'data-fullscreen-toggle': kind,
    'data-action': 'fullscreen',
    'data-nav-skip': kind === 'corner',
  });
  b.addEventListener('click', (e) => {
    // Handled here: on the dance screen a click elsewhere pauses the song.
    e.stopPropagation();
    void toggleFullscreen();
  });
  renderButton(b, isFullscreen());
  return b;
}

export function syncFullscreenButtons(doc: FullscreenDoc = doc0()): void {
  const on = isFullscreen(doc);
  const all = doc.querySelectorAll?.('[data-fullscreen-toggle]') ?? [];
  for (const b of all) renderButton(b as HTMLElement, on);
}

/** Button text and icon for the current state (enter vs exit). */
export function fullscreenLabel(on: boolean): string {
  return on ? 'Exit full screen' : 'Full screen';
}

function renderButton(b: HTMLElement, on: boolean): void {
  if (b.dataset.fsState === String(on)) return;
  b.dataset.fsState = String(on);
  const label = fullscreenLabel(on);
  const iconOnly = b.dataset.fullscreenToggle !== 'labelled';
  b.title = `${label} (F)`;
  if (iconOnly) b.setAttribute('aria-label', label);
  b.setAttribute('aria-keyshortcuts', 'F');
  const icon = h('span', { class: 'icon', 'aria-hidden': 'true' });
  icon.innerHTML = `<svg viewBox="0 0 24 24" width="24" height="24"><path d="${on ? EXIT : ENTER}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  b.replaceChildren(icon, ...(iconOnly ? [] : [label]));
}

/** Corners pointing out (enter) and in (exit). */
const ENTER = 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5';
const EXIT = 'M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5';
