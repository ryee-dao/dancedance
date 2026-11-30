import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fullscreenEnabled,
  fullscreenLabel,
  fullscreenSupported,
  initFullscreen,
  isFullscreen,
  isFullscreenKey,
  toggleFullscreen,
  type FullscreenDoc,
} from './fullscreen';

/** A document whose fullscreen state flips like a browser's, firing `fullscreenchange`. */
function mockDoc(opts: { standard?: boolean; webkit?: boolean; enabled?: boolean; reject?: boolean } = {}) {
  const { standard = true, webkit = false, enabled = true, reject = false } = opts;
  const listeners = new Map<string, (() => void)[]>();
  const fire = (type: string) => listeners.get(type)?.forEach((f) => f());
  const root = { tagName: 'HTML' } as unknown as Element;
  const doc: FullscreenDoc & { fire: typeof fire; listeners: typeof listeners } = {
    fire,
    listeners,
    documentElement: {},
    addEventListener(type, fn) {
      listeners.set(type, [...(listeners.get(type) ?? []), fn]);
    },
  };
  if (standard) {
    doc.fullscreenEnabled = enabled;
    doc.fullscreenElement = null;
    doc.documentElement.requestFullscreen = vi.fn(async () => {
      if (reject) throw new TypeError('Permissions check failed');
      doc.fullscreenElement = root;
      fire('fullscreenchange');
    });
    doc.exitFullscreen = vi.fn(async () => {
      doc.fullscreenElement = null;
      fire('fullscreenchange');
    });
  }
  if (webkit) {
    doc.webkitFullscreenEnabled = enabled;
    doc.webkitFullscreenElement = null;
    doc.documentElement.webkitRequestFullscreen = vi.fn(() => {
      doc.webkitFullscreenElement = root;
      fire('webkitfullscreenchange');
    });
    doc.webkitExitFullscreen = vi.fn(() => {
      doc.webkitFullscreenElement = null;
      fire('webkitfullscreenchange');
    });
  }
  return doc;
}

const key = (k: string, extra: Partial<KeyboardEvent> = {}) =>
  ({ key: k, defaultPrevented: false, repeat: false, altKey: false, ctrlKey: false, metaKey: false, ...extra }) as KeyboardEvent;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('fullscreen support', () => {
  it('uses the standard API when present and allowed', () => {
    expect(fullscreenSupported(mockDoc())).toBe(true);
    expect(fullscreenSupported(mockDoc({ enabled: false }))).toBe(false);
  });

  it('falls back to the webkit-prefixed API (older Safari)', () => {
    expect(fullscreenSupported(mockDoc({ standard: false, webkit: true }))).toBe(true);
    expect(fullscreenSupported(mockDoc({ standard: false, webkit: true, enabled: false }))).toBe(false);
  });

  it('is unsupported with neither API (iPhone Safari)', () => {
    expect(fullscreenSupported(mockDoc({ standard: false }))).toBe(false);
  });
});

describe('toggleFullscreen', () => {
  it('enters on the document element, then exits', async () => {
    const doc = mockDoc();
    await toggleFullscreen(doc);
    expect(doc.documentElement.requestFullscreen).toHaveBeenCalledTimes(1);
    expect(isFullscreen(doc)).toBe(true);
    await toggleFullscreen(doc);
    expect(doc.exitFullscreen).toHaveBeenCalledTimes(1);
    expect(isFullscreen(doc)).toBe(false);
  });

  it('reads the real state, so leaving with Esc (outside the app) is followed', async () => {
    const doc = mockDoc();
    await toggleFullscreen(doc);
    // The browser exits on Esc by itself.
    doc.fullscreenElement = null;
    await toggleFullscreen(doc);
    expect(doc.exitFullscreen).not.toHaveBeenCalled();
    expect(doc.documentElement.requestFullscreen).toHaveBeenCalledTimes(2);
  });

  it('uses the webkit calls when only those exist', async () => {
    const doc = mockDoc({ standard: false, webkit: true });
    await toggleFullscreen(doc);
    expect(isFullscreen(doc)).toBe(true);
    await toggleFullscreen(doc);
    expect(doc.webkitExitFullscreen).toHaveBeenCalledTimes(1);
    expect(isFullscreen(doc)).toBe(false);
  });

  it('swallows a refused request and stays out of full screen', async () => {
    const doc = mockDoc({ reject: true });
    await expect(toggleFullscreen(doc)).resolves.toBeUndefined();
    expect(isFullscreen(doc)).toBe(false);
  });
});

describe('the F shortcut', () => {
  const input = (type: string) => ({ tagName: 'INPUT', type }) as unknown as Element;

  it('is F or f without modifiers, not held', () => {
    expect(isFullscreenKey(key('f'), null)).toBe(true);
    expect(isFullscreenKey(key('F'), null)).toBe(true);
    expect(isFullscreenKey(key('g'), null)).toBe(false);
    expect(isFullscreenKey(key('f', { ctrlKey: true }), null)).toBe(false);
    expect(isFullscreenKey(key('f', { metaKey: true }), null)).toBe(false);
    expect(isFullscreenKey(key('f', { repeat: true }), null)).toBe(false);
    expect(isFullscreenKey(key('f', { defaultPrevented: true }), null)).toBe(false);
  });

  it('is ignored while typing in a text field', () => {
    expect(isFullscreenKey(key('f'), input('text'))).toBe(false);
    expect(isFullscreenKey(key('f'), input('search'))).toBe(false);
    expect(isFullscreenKey(key('f'), { tagName: 'TEXTAREA' } as unknown as Element)).toBe(false);
    expect(isFullscreenKey(key('f'), { tagName: 'DIV', isContentEditable: true } as unknown as Element)).toBe(false);
    // Focus on a button or checkbox is not typing.
    expect(isFullscreenKey(key('f'), { tagName: 'BUTTON' } as unknown as Element)).toBe(true);
    expect(isFullscreenKey(key('f'), input('checkbox'))).toBe(true);
  });
});

describe('initFullscreen', () => {
  function stubWindow() {
    const keydown: ((e: KeyboardEvent) => void)[] = [];
    vi.stubGlobal('window', {
      addEventListener: (type: string, fn: (e: KeyboardEvent) => void) => {
        if (type === 'keydown') keydown.push(fn);
      },
    });
    vi.stubGlobal('document', { activeElement: null });
    return keydown;
  }

  it('offers nothing on the TV app or without support', () => {
    const keydown = stubWindow();
    initFullscreen(false, mockDoc());
    expect(fullscreenEnabled()).toBe(false);
    initFullscreen(true, mockDoc({ standard: false }));
    expect(fullscreenEnabled()).toBe(false);
    expect(keydown).toHaveLength(0);
  });

  it('F toggles, and the buttons follow every fullscreenchange (prefixed too)', async () => {
    const keydown = stubWindow();
    const doc = mockDoc();
    initFullscreen(true, doc);
    expect(fullscreenEnabled()).toBe(true);
    expect(doc.listeners.get('fullscreenchange')).toHaveLength(1);
    expect(doc.listeners.get('webkitfullscreenchange')).toHaveLength(1);
    const e = { ...key('f'), preventDefault: vi.fn() } as unknown as KeyboardEvent;
    keydown.forEach((f) => f(e));
    await Promise.resolve();
    expect(e.preventDefault).toHaveBeenCalled();
    expect(isFullscreen(doc)).toBe(true);
  });

  it('labels say what a press will do', () => {
    expect(fullscreenLabel(false)).toBe('Full screen');
    expect(fullscreenLabel(true)).toBe('Exit full screen');
  });
});
