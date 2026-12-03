import { afterEach, describe, expect, test } from 'bun:test';
import {
  briefStatus,
  type BriefStatusInput,
  carryDraft,
  flushBriefBeforeStop,
  hasUnappliedEdits,
  isApplyShortcut,
  registerBriefFlush,
  takeCarriedDraft,
} from '../../src/lib/brief-stage';

const base: BriefStatusInput = {
  recording: true,
  draft: 'agenda',
  applied: 'agenda',
  applying: false,
  awaitingRead: false,
  applyError: null,
  read: null,
  saved: false,
};

describe('brief staging while recording', () => {
  test('only a changed box has anything to send', () => {
    expect(hasUnappliedEdits('a', 'a')).toBe(false);
    expect(hasUnappliedEdits('a b', 'a')).toBe(true);
    expect(hasUnappliedEdits('', 'a')).toBe(true);
  });

  test('an unsent edit says so, even over a finished read', () => {
    const s = briefStatus({ ...base, draft: 'agenda + note', read: { state: 'done', chars: 6, cards: 2 } });
    expect(s).toEqual({ text: 'Not sent yet', tone: 'pending' });
  });

  test('a read in flight, and an apply still saving, say reading', () => {
    expect(briefStatus({ ...base, read: { state: 'reading', chars: 6 } }).text).toBe('Reading your update…');
    expect(briefStatus({ ...base, applying: true }).text).toBe('Reading your update…');
    // Sent, and the backend's settle wait has not yet started the read.
    expect(briefStatus({ ...base, awaitingRead: true }).text).toBe('Reading your update…');
  });

  test('a read that finished beats the wait for one', () => {
    const s = briefStatus({ ...base, awaitingRead: true, read: { state: 'done', chars: 6, cards: 2 } });
    expect(s.text).toBe('Live Assist is using this · 2 cards');
  });

  test('a finished read says Live Assist is using it, with the card count', () => {
    expect(briefStatus({ ...base, read: { state: 'done', chars: 6, cards: 3 } }).text).toBe('Live Assist is using this · 3 cards');
    expect(briefStatus({ ...base, read: { state: 'done', chars: 6, cards: 1 } }).text).toBe('Live Assist is using this · 1 card');
    expect(briefStatus({ ...base, read: { state: 'done', chars: 6, cards: 0 } }).text).toBe('Live Assist is using this · 0 cards');
  });

  test('a clean box with no read yet is still the text Live Assist uses', () => {
    expect(briefStatus(base).text).toBe('Live Assist is using this');
  });

  test('a read error shows its message', () => {
    const s = briefStatus({ ...base, read: { state: 'error', chars: 6, message: 'model timed out' } });
    expect(s).toEqual({ text: 'model timed out', tone: 'error' });
  });

  test('a failed send keeps the edit unsent and says why', () => {
    const s = briefStatus({ ...base, draft: 'x', applyError: 'too long' });
    expect(s.tone).toBe('error');
    expect(s.text).toContain('too long');
  });

  test('an empty clean box has no status', () => {
    expect(briefStatus({ ...base, draft: '', applied: '' }).text).toBe('');
  });
});

describe('brief before a recording', () => {
  test('a failed autosave stays visible', () => {
    const s = briefStatus({ ...base, recording: false, draft: 'typed', applyError: 'too long' });
    expect(s).toEqual({ text: 'Not saved: too long', tone: 'error' });
  });

  test('autosave shows a quiet Saved only after it landed', () => {
    const pre = { ...base, recording: false };
    expect(briefStatus({ ...pre, saved: true })).toEqual({ text: 'Saved', tone: 'ok' });
    expect(briefStatus({ ...pre, draft: 'typing' }).text).toBe('');
  });
});

describe('a draft left by a box that unmounted mid-call', () => {
  test('the next box takes it once', () => {
    carryDraft('edited', async () => {});
    expect(takeCarriedDraft()).toBe('edited');
    expect(takeCarriedDraft()).toBe(null);
  });

  test('Stop applies a draft nobody took, once', async () => {
    const sent: string[] = [];
    carryDraft('left behind', async (d) => {
      sent.push(d);
    });
    await flushBriefBeforeStop();
    await flushBriefBeforeStop();
    expect(sent).toEqual(['left behind']);
  });

  test('a draft the next box took is not applied at Stop', async () => {
    const sent: string[] = [];
    carryDraft('taken', async (d) => {
      sent.push(d);
    });
    takeCarriedDraft();
    await flushBriefBeforeStop();
    expect(sent).toEqual([]);
  });
});

describe('apply shortcut', () => {
  test('Ctrl+Enter and Cmd+Enter, not plain Enter', () => {
    expect(isApplyShortcut({ key: 'Enter', ctrlKey: true, metaKey: false })).toBe(true);
    expect(isApplyShortcut({ key: 'Enter', ctrlKey: false, metaKey: true })).toBe(true);
    expect(isApplyShortcut({ key: 'Enter', ctrlKey: false, metaKey: false })).toBe(false);
    expect(isApplyShortcut({ key: 'a', ctrlKey: true, metaKey: false })).toBe(false);
  });
});

describe('apply before stop (no lost notes)', () => {
  let off: (() => void)[] = [];
  afterEach(() => {
    off.forEach((f) => f());
    off = [];
  });

  test('every registered box is flushed, and Stop waits for it', async () => {
    const calls: string[] = [];
    off.push(
      registerBriefFlush(async () => {
        await Promise.resolve();
        calls.push('a');
      }),
      registerBriefFlush(async () => {
        calls.push('b');
      }),
    );
    await flushBriefBeforeStop();
    expect(calls.sort()).toEqual(['a', 'b']);
  });

  test('a failing flush does not block Stop or the others', async () => {
    const calls: string[] = [];
    off.push(
      registerBriefFlush(async () => {
        throw new Error('store busy');
      }),
      registerBriefFlush(async () => {
        calls.push('ok');
      }),
    );
    await flushBriefBeforeStop();
    expect(calls).toEqual(['ok']);
  });

  test('an unregistered box is not flushed', async () => {
    const calls: string[] = [];
    registerBriefFlush(async () => {
      calls.push('gone');
    })();
    await flushBriefBeforeStop();
    expect(calls).toEqual([]);
  });
});
