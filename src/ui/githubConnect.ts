/**
 * How the web app is allowed to add songs, and sending a song to the cloud
 * job. Two ways, the relay preferred when configured:
 *   relay - a Cloudflare Worker (cloudflare/add-song-worker) holds the GitHub
 *           token; the app sends only an iTunes track ID. Its address comes
 *           from VITE_ADD_SONG_URL at build time, or is typed once (dd.addRelay).
 *   token - a fine-grained GitHub token pasted into this browser
 *           (dd.githubToken), sent only to api.github.com.
 *
 * Also: "Only on this device" (PendingAdd.unlisted; never sent to a relay older than
 * RELAY_UNLISTED_VERSION, which would list the song), the relay's free adds (a few songs
 * without its passphrase; this browser keeps its own count to ask before sending, the relay's
 * answer is the truth), and deleting a song for everyone (deleteForEveryone).
 */

import { songKey } from '../beat/cloud';
import {
  checkTokenShape,
  dispatchAddSong,
  dispatchRemove,
  parseRepo,
  repoString,
  resolveRepo,
  type RepoRef,
  type RepoSource,
} from '../platform/github';
import {
  freeAddsUsedMessage,
  OLD_RELAY_DELETE_MESSAGE,
  parseRelayUrl,
  relayAdd,
  relayHealth,
  relayRemove,
  RELAY_UNLISTED_VERSION,
  RELAY_VIDEO_VERSION,
  type RelayHealth,
} from '../platform/relay';
import { store, type PendingAdd } from '../store';
import { addedSongs } from './addedSongs';
import { h } from './dom';
import { focusEl, popScope, pushScope, type Scope } from './focusNav';

export interface Connection {
  relay: string | null;
  relaySource: 'build' | 'saved' | null;
  repo: RepoRef | null;
  repoSource: RepoSource | null;
  token: string | null;
}

export function githubConnection(): Connection {
  const builtRelay = parseRelayUrl(import.meta.env.VITE_ADD_SONG_URL as string | undefined);
  const savedRelay = parseRelayUrl(store.addRelay());
  const r = resolveRepo({
    location: typeof location !== 'undefined' ? { hostname: location.hostname, pathname: location.pathname } : undefined,
    envRepo: import.meta.env.VITE_GITHUB_REPO as string | undefined,
    saved: store.githubRepo(),
  });
  return {
    relay: builtRelay ?? savedRelay,
    relaySource: builtRelay ? 'build' : savedRelay ? 'saved' : null,
    repo: r?.repo ?? null,
    repoSource: r?.source ?? null,
    token: store.githubToken(),
  };
}

export function isConnected(c: Connection = githubConnection()): boolean {
  return !!c.relay || (!!c.repo && !!c.token);
}

/** One line for Options / the search screen. */
export function connectionLabel(c: Connection = githubConnection()): string | null {
  if (c.relay) return `Songs are added through your relay (${new URL(c.relay).host}).`;
  if (c.repo && c.token) return `Connected to GitHub (${repoString(c.repo)}).`;
  return null;
}

/** Forget everything typed into this browser: token, repository, relay address, passphrase. */
export function disconnectGithub(): void {
  store.setGithubToken(null);
  store.setGithubRepo(null);
  store.setAddRelay(null);
  store.setAddPassphrase(null);
}

export type SendResult =
  | { ok: true; key: string }
  | {
      ok: false;
      error: string;
      message: string;
      /** What the UI should ask for before trying again. */
      needs?: 'connect' | 'passphrase';
    };

/** What a relay too old to keep a song off the shared list should be told. */
export const OLD_RELAY_UNLISTED_MESSAGE =
  'Your relay is an older version that would add this song for everyone. Untick “Only on this device”, or redeploy the relay: npx wrangler deploy in cloudflare/add-song-worker.';

/** What a relay too old to forward a pasted link should be told. */
export const OLD_RELAY_MESSAGE =
  'Your relay is an older version that can’t send a YouTube link. Redeploy it: npx wrangler deploy in cloudflare/add-song-worker.';

/** Relay versions seen this session (GET /health), by address. */
const relayVersions = new Map<string, number | 'unreachable'>();
/** What GET /health said this session, by address. */
const relayInfos = new Map<string, RelayHealth>();
const relayChecks = new Map<string, Promise<RelayHealth | null>>();

/**
 * What the relay's GET /health says (once per session per address); null when it couldn't be asked.
 * A failed look is asked again next time.
 */
export function relayInfo(relay: string): Promise<RelayHealth | null> {
  let p = relayChecks.get(relay);
  if (!p) {
    p = relayHealth(relay).then((hh) => {
      if (!hh) {
        relayChecks.delete(relay);
        relayVersions.set(relay, 'unreachable');
        return null;
      }
      relayVersions.set(relay, hh.version);
      relayInfos.set(relay, hh);
      return hh;
    });
    relayChecks.set(relay, p);
  }
  return p;
}

/** The relay's version (relayInfo); null when it couldn't be asked. */
export function relayVersion(relay: string): Promise<number | null> {
  return relayInfo(relay).then((hh) => (hh ? hh.version : null));
}

/** Tests: forget what the relays said. */
export function resetRelayInfo(): void {
  relayVersions.clear();
  relayInfos.clear();
  relayChecks.clear();
}

/**
 * Free adds (relay version 4+): how many songs this browser may still add without the passphrase,
 * as far as it knows. null: no limit, or not known (no relay, a passphrase is stored, /health not read).
 * The relay keeps the real count; this only lets the app ask before sending.
 */
export function freeAddsLeft(c: Connection = githubConnection()): { left: number; of: number } | null {
  if (!c.relay || store.addPassphrase()) return null;
  const hh = relayInfos.get(c.relay);
  if (!hh || !hh.passphrase || hh.freeAdds === null) return null;
  return { left: Math.max(0, hh.freeAdds - store.freeAdds().length), of: hh.freeAdds };
}

/**
 * Pure: whether a new song must wait for the passphrase before it is sent. 'free' (send it: the
 * relay has no passphrase, one is stored, or a free add is left / this song already counted),
 * 'used' (this browser's free adds are used up), 'always' (the relay needs it for every add).
 */
export function passphraseGate(o: { info: Pick<RelayHealth, 'passphrase' | 'freeAdds'> | null; stored: string | null; counted: readonly number[]; trackId: number | undefined }): 'free' | 'used' | 'always' {
  if (!o.info || !o.info.passphrase || o.stored) return 'free';
  const free = o.info.freeAdds ?? 0;
  if (free <= 0) return 'always';
  if (o.trackId !== undefined && o.counted.includes(o.trackId)) return 'free';
  return o.counted.length >= free ? 'used' : 'free';
}

/**
 * Whether a pasted YouTube link can be sent now: 'yes' (a GitHub token, or a relay of version 3+),
 * 'old-relay' (the relay would drop the link and search instead), or 'unknown' (not connected, or
 * the relay's version not known yet: relayVersion() finds out).
 */
export function videoLinkSupport(c: Connection = githubConnection()): 'yes' | 'old-relay' | 'unknown' {
  if (!c.relay) return c.repo && c.token ? 'yes' : 'unknown';
  const v = relayVersions.get(c.relay);
  if (typeof v !== 'number') return 'unknown';
  return v >= RELAY_VIDEO_VERSION ? 'yes' : 'old-relay';
}

/** Start the cloud job for this song; on success it shows as pending on the home screen. */
export async function sendSong(song: Omit<PendingAdd, 'sentAt'>): Promise<SendResult> {
  const c = githubConnection();
  const others = addedSongs.queueFor(song.key);
  if (c.relay) {
    if (!song.trackId) return { ok: false, error: 'no-track', message: 'Search for this song again to add it through the relay.' };
    const passphrase = store.addPassphrase();
    // A relay older than version 3 drops a chosen video and searches instead: never send one there.
    // One older than version 4 drops "only on this device" and lists the song: never send that there either.
    const needsVideo = !!song.videoId || others.some((p) => p.videoId);
    const needsUnlisted = !!song.unlisted || others.some((p) => p.unlisted);
    const info = needsVideo || needsUnlisted || !passphrase ? await relayInfo(c.relay) : null;
    const version = info ? info.version : null;
    const videoOk = version !== null && version >= RELAY_VIDEO_VERSION;
    const unlistedOk = version !== null && version >= RELAY_UNLISTED_VERSION;
    const unreachable = { ok: false as const, error: 'network', message: 'Couldn’t reach the relay. Check your connection and the relay address.' };
    if (song.videoId && !videoOk) return version === null ? unreachable : { ok: false, error: 'old-relay', message: OLD_RELAY_MESSAGE };
    if (song.unlisted && !unlistedOk) return version === null ? unreachable : { ok: false, error: 'old-relay', message: OLD_RELAY_UNLISTED_MESSAGE };
    // Free adds used up (as far as this browser knows): ask for the passphrase before sending.
    const gate = passphraseGate({ info, stored: passphrase, counted: store.freeAdds(), trackId: song.trackId });
    if (gate === 'used') return { ok: false, error: 'passphrase-needed', message: freeAddsUsedMessage(info?.freeAdds ?? null), needs: 'passphrase' };
    // The details from our own iTunes search ride along; the relay uses them only if its Apple lookup fails.
    // Waiting songs with a chosen video (or "only on this device") ride along only when the relay forwards it.
    const queue = others
      .filter((p): p is PendingAdd & { trackId: number } => !!p.trackId && (!p.videoId || videoOk) && (!p.unlisted || unlistedOk))
      .map((p) => ({ trackId: p.trackId, artist: p.artist, title: p.title, durationSec: p.durationSec, ...(p.videoId ? { videoId: p.videoId, force: p.force } : {}), ...(p.unlisted ? { unlisted: p.unlisted } : {}) }));
    const res = await relayAdd(
      c.relay,
      { trackId: song.trackId, artist: song.artist, title: song.title, durationSec: song.durationSec, ...(song.videoId ? { videoId: song.videoId, force: song.force } : {}), ...(song.unlisted ? { unlisted: song.unlisted } : {}) },
      queue,
      passphrase,
    );
    if (!res.ok) {
      const ask = res.error === 'passphrase' || res.error === 'passphrase-needed';
      // A stored passphrase the relay refuses is forgotten, so the prompt starts empty.
      if (res.error === 'passphrase' && passphrase) store.setAddPassphrase(null);
      return { ok: false, error: res.error, message: res.message, ...(ask ? { needs: 'passphrase' as const } : {}) };
    }
    // Sent without the passphrase to a relay that has one: one of this browser's free adds (the relay counts too).
    if (!passphrase && info?.passphrase) store.noteFreeAdd(song.trackId);
    if (song.unlisted && !res.unlisted) {
      // Its /health said version 4+, but it didn't forward "only on this device": the job lists the song for everyone.
      relayVersions.set(c.relay, 1);
      addedSongs.addPending({ ...song, unlisted: undefined, key: songKey(res.song.artist, res.song.title), artist: res.song.artist, title: res.song.title, durationSec: res.song.durationSec ?? song.durationSec, sentAt: Date.now() });
      return { ok: false, error: 'old-relay', message: 'Your relay is an older version: it added this song for everyone. Redeploy it (npx wrangler deploy in cloudflare/add-song-worker) before adding songs only on this device.' };
    }
    if (song.videoId && res.video !== song.videoId) {
      // Its /health said version 3+, but it didn't forward the link: the job searches as before.
      relayVersions.set(c.relay, 1);
      addedSongs.addPending({ ...song, videoId: undefined, force: undefined, key: songKey(res.song.artist, res.song.title), artist: res.song.artist, title: res.song.title, durationSec: res.song.durationSec ?? song.durationSec, sentAt: Date.now() });
      return { ok: false, error: 'old-relay', message: `${OLD_RELAY_MESSAGE} It searched for the song again instead.` };
    }
    // The names the relay sent to the job (Apple's, or ours when it fell back), as the job will write them to songs.json.
    const key = songKey(res.song.artist, res.song.title);
    addedSongs.addPending({
      ...song,
      key,
      artist: res.song.artist,
      title: res.song.title,
      durationSec: res.song.durationSec ?? song.durationSec,
      sentAt: Date.now(),
    });
    return { ok: true, key };
  }
  if (!c.repo || !c.token) return { ok: false, error: 'not-connected', message: 'Connect to GitHub first.', needs: 'connect' };
  const res = await dispatchAddSong(c.token, c.repo, song, others);
  if (!res.ok) {
    const reconnect = res.error === 'auth' || res.error === 'permission' || res.error === 'not-found';
    return { ok: false, error: res.error, message: res.message, ...(reconnect ? { needs: 'connect' as const } : {}) };
  }
  addedSongs.addPending({ ...song, sentAt: Date.now() });
  return { ok: true, key: song.key };
}

/**
 * What a pending card sends again: the same song, by its iTunes ID, with the person's chosen
 * video kept ('same': "Send again", and the automatic resend), a new search ('search': "Try
 * again"), or another video (a pasted link, or "Use it anyway" with force).
 */
export function resendRequest(p: PendingAdd, choice: 'search' | 'same' | { videoId: string; force?: boolean }): Omit<PendingAdd, 'sentAt'> {
  const video =
    choice === 'search'
      ? {}
      : choice === 'same'
        ? p.videoId
          ? { videoId: p.videoId, ...(p.force ? { force: true } : {}) }
          : {}
        : { videoId: choice.videoId, ...(choice.force ? { force: true } : {}) };
  // "Only on this device" stays with every retry: a song is never sent again as a listed one.
  return { key: p.key, artist: p.artist, title: p.title, durationSec: p.durationSec, artworkUrl: p.artworkUrl, trackId: p.trackId, ...video, ...(p.unlisted ? { unlisted: p.unlisted } : {}) };
}

/**
 * Whether "Delete for everyone…" can be offered: 'relay' (the relay has a delete passphrase),
 * 'token' (a GitHub token: no passphrase needed), 'old-relay' (redeploy first), 'off' (the relay
 * has no delete passphrase), 'unknown' (not connected, or /health not read yet: relayInfo()).
 */
export function deleteSupport(c: Connection = githubConnection()): 'relay' | 'token' | 'old-relay' | 'off' | 'unknown' {
  if (!c.relay) return c.repo && c.token ? 'token' : 'unknown';
  const hh = relayInfos.get(c.relay);
  if (!hh) return 'unknown';
  if (hh.version < RELAY_UNLISTED_VERSION) return 'old-relay';
  return hh.remove ? 'relay' : 'off';
}

export type DeleteResult = { ok: true } | { ok: false; error: string; message: string };

/** Delete an added song for everyone (relay: with the delete passphrase; token: directly). Keeps the passphrase after a success. */
export async function deleteForEveryone(videoId: string, passphrase: string | null): Promise<DeleteResult> {
  const c = githubConnection();
  if (c.relay) {
    if (!passphrase) return { ok: false, error: 'passphrase', message: 'Type the delete passphrase first.' };
    const hh = await relayInfo(c.relay);
    if (hh && hh.version < RELAY_UNLISTED_VERSION) return { ok: false, error: 'old-relay', message: OLD_RELAY_DELETE_MESSAGE };
    const res = await relayRemove(c.relay, videoId, passphrase);
    if (!res.ok) {
      if (res.error === 'passphrase') store.setDeletePassphrase(null);
      return res;
    }
    store.setDeletePassphrase(passphrase);
    return { ok: true };
  }
  if (!c.repo || !c.token) return { ok: false, error: 'not-connected', message: 'Connect to GitHub first.' };
  const res = await dispatchRemove(c.token, c.repo, videoId);
  return res.ok ? { ok: true } : { ok: false, error: res.error, message: res.message };
}

/**
 * A dropped song sent again by itself (addedSongs): exactly what "Send again" sends, through
 * sendSong (relay version check, passphrase, this browser's other waiting songs), counted.
 */
export function autoResend(p: PendingAdd): Promise<SendResult> {
  if (!isConnected()) return Promise.resolve({ ok: false, error: 'not-connected', message: 'Connect to GitHub first.', needs: 'connect' });
  return sendSong({ ...resendRequest(p, 'same'), autoResends: (p.autoResends ?? 0) + 1 });
}

addedSongs.setAutoSend(autoResend);

export interface ConnectDialogOptions {
  parent: HTMLElement;
  returnFocus: HTMLElement | null;
  /** Shown above the form, e.g. why the last attempt failed. */
  message?: string;
  submitLabel?: string;
  /** 'passphrase': only ask for the relay passphrase. Default: the full connect step. */
  mode?: 'connect' | 'passphrase';
  /** Called after the token is saved (not called on cancel). */
  onConnected(): void;
}

const TOKEN_STEPS =
  'On GitHub: Settings → Developer settings → Fine-grained tokens → Generate new token. Repository access: only this repository. Repository permissions → Actions: Read and write.';

/**
 * The "Connect to GitHub" step as a dialog ('connect'), or just the relay
 * passphrase ('passphrase'). Returns a function that closes it.
 */
export function openConnectDialog(o: ConnectDialogOptions): () => void {
  const c = githubConnection();
  const mode = o.mode ?? (c.relaySource === 'build' ? 'passphrase' : 'connect');
  const askRepo = !c.repo || c.repoSource === 'saved';
  const input = (id: string, type: string, placeholder: string) =>
    h('input', { id, class: 'text-input', type, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder, 'aria-describedby': 'gh-msg' });
  const relay = input('gh-relay', 'url', 'https://dancedance-add-song.you.workers.dev');
  const pass = input('gh-pass', 'password', mode === 'passphrase' ? 'Passphrase' : 'Only if your relay has one');
  const token = input('gh-token', 'password', 'github_pat_…');
  const repo = input('gh-repo', 'text', 'your-username/dancedance');
  if (c.relaySource === 'saved' && c.relay) relay.value = c.relay;
  if (c.repo) repo.value = repoString(c.repo);
  const msg = h('p', { id: 'gh-msg', class: 'form-msg', role: 'alert' }, o.message ?? '');
  const submit = h('button', { class: 'btn btn-primary', type: 'submit' }, o.submitLabel ?? (mode === 'passphrase' ? 'Save' : 'Connect'));
  const help = c.repo
    ? h('a', { class: 'inline-link', href: `https://github.com/${c.repo.owner}/${c.repo.repo}#adding-a-song-by-search`, target: '_blank', rel: 'noopener noreferrer' }, 'Step-by-step guide')
    : null;
  const buttons = h('div', { class: 'form-row' }, submit, h('button', { class: 'btn', type: 'button', 'data-action': 'cancel' }, 'Cancel'));
  const form =
    mode === 'passphrase'
      ? h('form', { class: 'connect-form', novalidate: true }, h('label', { class: 'field-label', for: 'gh-pass' }, 'Relay passphrase'), pass, msg, buttons)
      : h(
          'form',
          { class: 'connect-form', novalidate: true },
          h('fieldset', { class: 'connect-way' },
            h('legend', { class: 'connect-legend' }, 'Through your relay'),
            h('label', { class: 'field-label', for: 'gh-relay' }, 'Relay address'),
            relay,
            h('label', { class: 'field-label field-gap', for: 'gh-pass' }, 'Passphrase'),
            pass,
          ),
          h('p', { class: 'connect-or' }, 'or'),
          h('fieldset', { class: 'connect-way' },
            h('legend', { class: 'connect-legend' }, 'With a GitHub token'),
            h('p', { class: 'dialog-help' }, TOKEN_STEPS, ' ', help),
            h('label', { class: 'field-label', for: 'gh-token' }, 'GitHub token'),
            token,
            askRepo && h('label', { class: 'field-label field-gap', for: 'gh-repo' }, 'Repository (owner/name)'),
            askRepo && repo,
          ),
          msg,
          buttons,
        );
  const card = h(
    'div',
    { class: 'picker-card dialog-card', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'gh-title' },
    h('h2', { id: 'gh-title', class: 'dialog-title' }, mode === 'passphrase' ? 'Relay passphrase' : 'Connect to GitHub'),
    h(
      'p',
      { class: 'dialog-text' },
      mode === 'passphrase'
        ? 'Your relay asks for a passphrase before it adds songs. Type it once; it is stored only in this browser.'
        : 'Songs are added by the beat-map job in your GitHub repository. If you set up the optional Cloudflare relay, paste its address and nothing secret is kept here; otherwise paste a GitHub token that can only run this repository’s jobs, stored only in this browser.',
    ),
    form,
  );
  const root = h('div', { class: 'picker-backdrop' }, card);
  let open = true;
  let busy = false;
  const close = (refocus: boolean) => {
    if (!open) return;
    open = false;
    token.value = '';
    pass.value = '';
    popScope(scope);
    root.remove();
    if (refocus && o.returnFocus?.isConnected) focusEl(o.returnFocus, { instant: true });
  };
  const scope: Scope = { root, onBack: () => close(true), defaultFocus: () => (mode === 'passphrase' ? pass : relay) };
  const done = () => {
    close(false);
    o.onConnected();
  };

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    msg.textContent = '';
    if (mode === 'passphrase') {
      if (!pass.value) {
        msg.textContent = 'Type the passphrase first.';
        return;
      }
      store.setAddPassphrase(pass.value);
      done();
      return;
    }
    if (relay.value.trim()) {
      const url = parseRelayUrl(relay.value);
      if (!url) {
        msg.textContent = 'The relay address should start with https://, for example https://dancedance-add-song.you.workers.dev';
        relay.focus();
        return;
      }
      busy = true;
      submit.textContent = 'Checking…';
      const health = await relayHealth(url);
      busy = false;
      submit.textContent = o.submitLabel ?? 'Connect';
      if (!open) return;
      if (!health) {
        msg.textContent = 'Couldn’t reach the relay at that address, or it doesn’t accept this site. Check the address and ALLOWED_ORIGINS.';
        return;
      }
      if (!health.ok) {
        msg.textContent = 'The relay answered, but it isn’t set up yet: it needs GITHUB_REPO and the GITHUB_TOKEN secret.';
        return;
      }
      if (health.passphrase && !pass.value) {
        msg.textContent = 'This relay needs its passphrase.';
        pass.focus();
        return;
      }
      store.setAddRelay(url);
      store.setAddPassphrase(pass.value || null);
      done();
      return;
    }
    const t = checkTokenShape(token.value);
    if (!t.ok) {
      msg.textContent = token.value.trim() ? t.message : 'Paste a relay address or a GitHub token.';
      token.focus();
      return;
    }
    if (askRepo) {
      const r = parseRepo(repo.value);
      if (!r) {
        msg.textContent = 'Type the repository as owner/name, for example jo/dancedance.';
        repo.focus();
        return;
      }
      store.setGithubRepo(repoString(r));
    }
    store.setGithubToken(t.token);
    done();
  });
  root.addEventListener('click', (e) => {
    e.stopPropagation();
    if ((e.target as HTMLElement).closest('[data-action="cancel"]')) close(true);
    else if (!card.contains(e.target as Node)) close(true);
  });
  o.parent.appendChild(root);
  pushScope(scope);
  return () => close(true);
}
