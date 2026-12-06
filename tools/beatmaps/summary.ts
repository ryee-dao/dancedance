/**
 * GitHub Actions annotations and the Markdown run summary. Pure: no I/O.
 */
import type { PreviewReport } from './previews';
import type { StatusReason, WorkReason } from './select';

export type ResultKind = 'ok' | 'blocked' | 'outdated' | 'withheld' | 'unavailable' | 'error' | 'skipped';

export interface SongResult {
  videoId: string;
  title?: string;
  artist?: string;
  why: WorkReason;
  kind: ResultKind;
  reason?: StatusReason;
  message?: string;
  bpm?: number;
  seconds?: number;
  /** Withheld, but another upload of the song worked and became its video (no longer pending). */
  replacedBy?: string;
}

/** 'withheld': several songs this run and YouTube handed over the audio of none (the session, not one song). */
export type Fatal = 'blocked' | 'outdated' | 'withheld' | 'playlist' | null;

/** One "add a song by search" request. */
export interface AddResult {
  artist: string;
  title: string;
  /** 'planned' = dry run; 'skipped' = not attempted this run. */
  /** 'listed': in songs.json without a beat map yet (the download was refused). */
  /** 'mismatch': the video the person chose doesn't look like the song; not added (the app offers "Use it anyway"). */
  kind: 'added' | 'listed' | 'already' | 'not-found' | 'mismatch' | 'blocked' | 'error' | 'skipped' | 'planned';
  videoId?: string;
  tier?: string;
  videoTitle?: string;
  channel?: string;
  videoSeconds?: number;
  officialSeconds?: number;
  bpm?: number;
  seconds?: number;
  message?: string;
  /** 'listed': why the download failed (the song's map is retried by later runs). */
  cause?: ResultKind;
  /** "Only on this device": not listed in songs.json; the summary doesn't name it. */
  unlisted?: true;
}

/** How the summary names an added song: never by name when it was added only on one device. */
export function addName(a: Pick<AddResult, 'artist' | 'title' | 'unlisted'>): string {
  return a.unlisted ? 'A song added only on one device' : `${a.artist} - ${a.title}`;
}

export interface RunReport {
  results: SongResult[];
  /** Songs added by search (add mode, or automatic retries). */
  adds?: AddResult[];
  plan: { todo: number; done: number; waiting: number; deferred: number };
  /** `skipped`: an add-by-search run, which leaves the playlist for the next regular run. */
  playlist: { configured: boolean; count?: number; error?: string; skipped?: boolean };
  /** Why the run stopped early, if it did ('withheld': several songs in a row got no audio). */
  stoppedEarly?: 'blocked' | 'outdated' | 'withheld';
  /** Contributed-map run (workflow input map_json). */
  contribution?: { videoId?: string; outcome: 'accepted' | 'rejected' | 'ignored'; source?: string; bpm?: number; replaces?: string; message: string };
  /** Remove run (workflow input remove_video; tools/beatmaps/remove.ts). */
  removal?: { videoId: string; outcome: 'removed' | 'already-removed' | 'not-listed'; mapDeleted: boolean; keptMap?: string; message: string };
  /** Song preview links looked up on iTunes this run (previews.ts). */
  previews?: PreviewReport;
  fatal: Fatal;
  usedCookies: boolean;
  dryRun: boolean;
}

/** Escape an annotation message (GitHub workflow-command data). */
export function escapeData(s: string): string {
  return s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

/** Escape an annotation property value such as `title`. */
export function escapeProperty(s: string): string {
  return escapeData(s).replace(/:/g, '%3A').replace(/,/g, '%2C');
}

export function annotation(level: 'error' | 'warning' | 'notice', title: string, message: string): string {
  return `::${level} title=${escapeProperty(title)}::${escapeData(message)}`;
}

function cell(s: string | undefined): string {
  return (s ?? '').replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ');
}

const KIND_LABEL: Record<ResultKind, string> = {
  ok: 'OK',
  blocked: 'Blocked',
  outdated: 'yt-dlp outdated',
  withheld: 'No audio offered (retried later)',
  unavailable: 'Unavailable',
  error: 'Error',
  skipped: 'Skipped',
};

const ADD_LABEL: Record<AddResult['kind'], string> = {
  added: 'Added',
  listed: 'Listed (beat map pending)',
  already: 'Already added',
  'not-found': 'Not found',
  mismatch: 'Chosen video doesn’t match',
  blocked: 'Blocked',
  error: 'Error',
  skipped: 'Not tried',
  planned: 'Planned',
};

export const COOKIES_HELP =
  'YouTube is bot-blocking the GitHub runner. Add cookies from a spare Google account (never your main one) as the ' +
  'repository secret `YT_COOKIES`: Settings -> Secrets and variables -> Actions -> New repository secret. ' +
  'The README section "When the beat-map job goes red" has step-by-step instructions.';

export const OUTDATED_HELP =
  'yt-dlp could not understand YouTube. The job installs the latest yt-dlp on every run, so a fix usually arrives within ' +
  'a few days of YouTube changing something. If you pinned yt-dlp with the `YTDLP_VERSION` repository variable, raise ' +
  'or delete it. Make sure the job still installs Deno (yt-dlp needs it for YouTube).';

export const WITHHELD_HELP =
  'YouTube handed the signed-in cloud job the audio of none of the songs it tried this run (HTTP 403 or no audio formats). ' +
  'The songs stay listed and playable, and later runs retry them by themselves. If this lasts, check the ' +
  '"Start the PO token provider" step of this run (it should say the provider is ready), or run ' +
  '`npm run beatmaps:local -- --push` on your Mac.';

export const PENDING_HELP =
  'YouTube offered this machine no audio for it right now (it does that now and then, per video, to the signed-in cloud job). ' +
  'The song stays listed and playable: the app finds the beat by listening. Later runs try again by themselves, so nothing needs doing.';

/** Songs whose beat map waits because YouTube offered no audio this run (not a failure of the run). */
export function pendingMaps(r: RunReport): string[] {
  const name = (artist: string | undefined, title: string | undefined, id: string) => (title ? (artist ? `${artist} - ${title}` : title) : id);
  return [
    ...(r.adds ?? []).filter((a) => a.kind === 'listed' && a.cause === 'withheld').map((a) => (a.unlisted ? addName(a) : name(a.artist, a.title, a.videoId ?? ''))),
    ...r.results.filter((x) => x.kind === 'withheld' && !x.replacedBy).map((x) => name(x.artist, x.title, x.videoId)),
  ];
}

export function renderSummary(r: RunReport): string {
  const out: string[] = [];
  const ok = r.results.filter((x) => x.kind === 'ok').length;
  const failed = r.results.length - ok;
  out.push(`## Beat maps${r.dryRun ? ' (dry run)' : ''}`);
  out.push('');
  if (r.contribution) {
    const c = r.contribution;
    const label = c.outcome === 'accepted' ? 'Accepted' : c.outcome === 'rejected' ? 'Rejected' : 'Not needed';
    out.push(`### Contributed beat map${c.videoId ? `: [${c.videoId}](https://www.youtube.com/watch?v=${c.videoId})` : ''}`);
    out.push('');
    out.push(`${label}${c.source ? ` (${c.source}${c.bpm !== undefined ? `, ${c.bpm.toFixed(1)} BPM` : ''}${c.replaces ? `, replaces the ${c.replaces} map` : ''})` : ''}: ${cell(c.message)}`);
    out.push('');
    return out.join('\n');
  }
  if (r.removal) {
    const m = r.removal;
    out.push(`### Song removed for everyone: [${m.videoId}](https://www.youtube.com/watch?v=${m.videoId})`);
    out.push('');
    out.push(cell(m.message));
    out.push('');
    return out.join('\n');
  }
  if (r.fatal === 'blocked') {
    out.push(`> [!CAUTION]\n> **YouTube is bot-blocking this runner.** ${COOKIES_HELP}${r.usedCookies ? ' Cookies were used on this run, so they may have expired: export fresh ones.' : ''}`);
    out.push('');
  } else if (r.fatal === 'outdated') {
    out.push(`> [!CAUTION]\n> **yt-dlp is out of date or could not run.** ${OUTDATED_HELP}`);
    out.push('');
  } else if (r.fatal === 'withheld') {
    out.push(`> [!CAUTION]\n> **YouTube handed over no audio this run.** ${WITHHELD_HELP}`);
    out.push('');
  } else if (r.stoppedEarly === 'blocked') {
    out.push('> [!WARNING]\n> YouTube started rate-limiting part-way through, so this run stopped early. The rest will be retried on later runs.');
    out.push('');
  } else if (r.stoppedEarly === 'withheld') {
    out.push('> [!NOTE]\n> YouTube offered no audio for several songs in a row, so this run stopped early to go easy on it. The rest will be tried on later runs.');
    out.push('');
  }
  const pending = pendingMaps(r);
  if (pending.length && !r.dryRun) {
    out.push(`> [!NOTE]\n> **Beat map pending (retried automatically):** ${pending.map(cell).join(', ')}. ${PENDING_HELP}`);
    out.push('');
  }
  if (r.playlist.error) {
    out.push(`> [!WARNING]\n> Could not read the playlist: ${r.playlist.error}`);
    out.push('');
  }
  const pl = r.playlist.skipped
    ? 'playlist: not read on an add-a-song run'
    : r.playlist.configured
    ? r.playlist.count !== undefined
      ? `playlist: ${r.playlist.count} songs`
      : 'playlist: not read'
    : 'playlist: `PLAYLIST_URL` not set (starter pack only)';
  out.push(
    (r.dryRun ? `Would process ${r.results.length} song(s). ` : `Processed ${r.results.length} song(s): ${ok} ok, ${failed} not ok. `) +
      `Already up to date: ${r.plan.done}. Waiting to retry: ${r.plan.waiting}. Left for later runs: ${r.plan.deferred}. ` +
      `${pl}. Cookies: ${r.usedCookies ? 'yes' : 'no'}.`,
  );
  if (r.previews && (r.previews.looked || r.previews.failed || r.previews.left)) {
    const p = r.previews;
    out.push('');
    out.push(
      `Preview links (iTunes): looked up ${p.looked}, found ${p.found}, no confident match ${p.none}` +
        `${p.failed ? `; stopped early: ${cell(p.failed)} (tried again next run)` : ''}. Still to look up: ${p.left}.`,
    );
  }
  if (r.adds?.length) {
    out.push('');
    out.push('### Added by search');
    out.push('');
    out.push('| Song | Result | Video | Kind | Length (video / official) | Details |');
    out.push('| --- | --- | --- | --- | --- | --- |');
    for (const a of r.adds) {
      // An unlisted song's video title would name it: the ID only.
      const named = a.videoTitle && !a.unlisted;
      const video = a.videoId ? `[${a.videoId}](https://www.youtube.com/watch?v=${a.videoId})${named ? ` ${cell(a.videoTitle!)}${a.channel ? ` (${cell(a.channel)})` : ''}` : ''}` : '';
      const len = a.videoSeconds !== undefined || a.officialSeconds !== undefined ? `${a.videoSeconds ?? '?'} s / ${a.officialSeconds ?? '?'} s` : '';
      out.push(`| ${cell(addName(a))} | ${ADD_LABEL[a.kind]} | ${video} | ${a.tier ?? ''} | ${len} | ${cell(a.message)} |`);
    }
  }
  if (r.results.length) {
    out.push('');
    out.push('| Video | Song | Why | Result | BPM | Time | Details |');
    out.push('| --- | --- | --- | --- | --- | --- | --- |');
    for (const x of r.results) {
      const song = x.title ? (x.artist ? `${x.artist} - ${x.title}` : x.title) : '';
      out.push(
        `| [${x.videoId}](https://www.youtube.com/watch?v=${x.videoId}) | ${cell(song)} | ${x.why} | ${r.dryRun && x.kind === 'ok' ? 'Planned' : KIND_LABEL[x.kind]} | ` +
          `${x.bpm !== undefined ? x.bpm.toFixed(1) : ''} | ${x.seconds !== undefined ? `${x.seconds.toFixed(1)} s` : ''} | ${cell(x.message)} |`,
      );
    }
  }
  out.push('');
  return out.join('\n');
}

/** Annotation lines to print (one per problem type, not one per song). */
export function renderAnnotations(r: RunReport): string[] {
  const lines: string[] = [];
  if (r.fatal === 'blocked') lines.push(annotation('error', 'YouTube is bot-blocking this runner', COOKIES_HELP));
  if (r.fatal === 'outdated') lines.push(annotation('error', 'yt-dlp is out of date', OUTDATED_HELP));
  if (r.fatal === 'withheld') lines.push(annotation('error', 'YouTube handed over no audio this run', WITHHELD_HELP));
  if (r.fatal === 'playlist') lines.push(annotation('error', 'Could not read the playlist', r.playlist.error ?? 'unknown error'));
  else if (r.playlist.error) lines.push(annotation('warning', 'Could not read the playlist', r.playlist.error));
  if (r.stoppedEarly === 'blocked' && r.fatal !== 'blocked') {
    lines.push(annotation('warning', 'YouTube rate limit', 'Stopped early after several blocked downloads; the rest will be retried later.'));
  }
  if (r.stoppedEarly === 'withheld' && r.fatal !== 'withheld') {
    lines.push(annotation('warning', 'Stopped early', 'YouTube offered no audio for several songs in a row; the rest will be tried on later runs.'));
  }
  for (const a of r.adds ?? []) {
    if (a.kind === 'not-found' || a.kind === 'error') lines.push(annotation('warning', `Could not add ${addName(a)}`, a.message ?? ''));
    if (a.kind === 'mismatch') lines.push(annotation('notice', `Chosen video doesn't match ${addName(a)}`, `${a.message ?? ''} Not added; the app offers "Use it anyway".`));
  }
  if (!r.dryRun) for (const name of pendingMaps(r)) lines.push(annotation('warning', `Beat map pending: ${name}`, PENDING_HELP));
  for (const x of r.results) {
    if (x.kind === 'ok' || x.kind === 'skipped' || x.kind === 'withheld') continue;
    if ((x.kind === 'blocked' && r.fatal === 'blocked') || (x.kind === 'outdated' && r.fatal === 'outdated')) continue;
    lines.push(annotation('warning', `${KIND_LABEL[x.kind]}: ${x.videoId}`, x.message ?? ''));
  }
  return lines;
}
