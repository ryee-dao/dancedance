/**
 * "Delete for everyone…" on an added song's menu (web): a small dialog that says what it does,
 * asks for the relay's delete passphrase (none with a GitHub token), and starts the cloud job
 * that takes the song off the shared list (githubConnect.ts deleteForEveryone). The passphrase is
 * kept in this browser after it worked. Every refusal is told in a plain sentence.
 */
import { addedSongs } from './addedSongs';
import { h } from './dom';
import { ensureFocus, focusEl, popScope, pushScope, type Scope } from './focusNav';
import { deleteForEveryone, deleteSupport, githubConnection, relayInfo } from './githubConnect';
import { OLD_RELAY_DELETE_MESSAGE } from '../platform/relay';
import { store } from '../store';
import { toast } from './toast';

/** What the dialog says before anything is sent, when deleting can't work (null: go ahead). */
export function deleteBlocker(support: ReturnType<typeof deleteSupport>): string | null {
  switch (support) {
    case 'old-relay':
      return OLD_RELAY_DELETE_MESSAGE;
    case 'off':
      return 'Deleting songs isn’t switched on for this site: the relay has no delete passphrase. The site’s owner can set one up.';
    default:
      return null;
  }
}

export interface DeleteDialogOptions {
  parent: HTMLElement;
  returnFocus: HTMLElement | null;
  videoId: string;
  title: string;
}

/** Opens the dialog; returns a function that closes it. */
export function openDeleteDialog(o: DeleteDialogOptions): () => void {
  const viaToken = !githubConnection().relay;
  const pass = h('input', {
    id: 'del-pass',
    class: 'text-input',
    type: 'password',
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
    placeholder: 'Delete passphrase',
    'aria-describedby': 'del-msg',
  });
  pass.value = store.deletePassphrase() ?? '';
  const msg = h('p', { id: 'del-msg', class: 'form-msg', role: 'alert' });
  const submit = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Delete for everyone');
  const form = h(
    'form',
    { class: 'connect-form', novalidate: true },
    !viaToken && h('label', { class: 'field-label', for: 'del-pass' }, 'Delete passphrase'),
    !viaToken && pass,
    msg,
    h('div', { class: 'form-row' }, submit, h('button', { class: 'btn', type: 'button', 'data-action': 'cancel' }, 'Cancel')),
  );
  const card = h(
    'div',
    { class: 'picker-card dialog-card', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'del-title' },
    h('h2', { id: 'del-title', class: 'dialog-title' }, 'Delete for everyone?'),
    h(
      'p',
      { class: 'dialog-text' },
      `This takes “${o.title}” off the shared song list for everyone, on every device, and deletes its beat map. It disappears for everyone in a few minutes. Anyone can add it again later.`,
    ),
    h('p', { class: 'dialog-text delete-warn' }, viaToken ? 'It is sent with your GitHub token.' : 'It needs the delete passphrase from the site’s owner.'),
    form,
  );
  const root = h('div', { class: 'picker-backdrop' }, card);
  let open = true;
  let busy = false;
  const close = (refocus: boolean) => {
    if (!open) return;
    open = false;
    pass.value = '';
    popScope(scope);
    root.remove();
    if (refocus && o.returnFocus?.isConnected) focusEl(o.returnFocus, { instant: true });
  };
  const scope: Scope = { root, onBack: () => close(true), defaultFocus: () => (viaToken || pass.value ? submit : pass) };

  // Say at once when deleting can't work here (old relay, no delete passphrase on it).
  const relay = githubConnection().relay;
  if (relay) {
    void relayInfo(relay).then(() => {
      const why = open ? deleteBlocker(deleteSupport()) : null;
      if (why) msg.textContent = why;
    });
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    msg.textContent = '';
    const blocked = deleteBlocker(deleteSupport());
    if (blocked) {
      msg.textContent = blocked;
      return;
    }
    if (!viaToken && !pass.value) {
      msg.textContent = 'Type the delete passphrase first.';
      pass.focus();
      return;
    }
    busy = true;
    submit.textContent = 'Deleting…';
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      busy = false;
      submit.textContent = 'Delete for everyone';
      msg.textContent = 'You’re offline. Connect to the internet and try again.';
      return;
    }
    const res = await deleteForEveryone(o.videoId, viaToken ? null : pass.value);
    busy = false;
    submit.textContent = 'Delete for everyone';
    if (!open) return;
    if (!res.ok) {
      msg.textContent = res.message;
      if (res.error === 'passphrase') {
        pass.value = '';
        pass.focus();
      }
      return;
    }
    close(false);
    // Gone here at once; everywhere else once the job has run and the site is rebuilt.
    addedSongs.hide(o.videoId);
    toast(`Deleted “${o.title}” for everyone. It disappears from everyone’s song list in a few minutes.`, 7000);
    if (o.returnFocus?.isConnected) focusEl(o.returnFocus, { instant: true });
    else ensureFocus();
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
