/**
 * The simulated player demo: open the app with ?sim=1 and camera scoring
 * runs on every song with a stand-in player made from the coach's own moves
 * (simTracker.ts) instead of the camera, to watch and hear the scoring over
 * a real song without dancing. On for the rest of the tab's session (it
 * survives moving between screens and reloads); ?sim=0 turns it off.
 *
 * Kept apart from the simulation so the play screen can ask without loading it.
 */

const KEY = 'dd.sim';

export function simulatedPlayer(): boolean {
  if (typeof location === 'undefined') return false;
  try {
    const v = new URLSearchParams(location.search).get('sim');
    if (v !== null) {
      if (v === '0' || v === 'false') sessionStorage.removeItem(KEY);
      else sessionStorage.setItem(KEY, '1');
    }
    return sessionStorage.getItem(KEY) === '1';
  } catch {
    // (No session storage: the address alone.)
    const v = new URLSearchParams(location.search).get('sim');
    return v !== null && v !== '0' && v !== 'false';
  }
}
