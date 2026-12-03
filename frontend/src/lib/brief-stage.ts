// The meeting brief box while a call records (WORK-1155).
//
// Before a recording, typing autosaves (a quiet "Saved" confirms it). During
// one, every save restarts the Live Assist read, so edits are STAGED and sent
// on purpose (the "Update Live Assist" button, Ctrl/Cmd+Enter). This file is
// the pure part: whether there is anything to send, the plain-words status
// line, and the hook that applies staged edits before Stop.
//
// DO NOT autosave while recording: each save cancels the read in flight, so a
// half-typed note could be read.

import type { AssistBriefRead } from './live-assist';

/**
 * After a send the backend waits BRIEF_SETTLE (5 s, live_assist/mod.rs) before
 * it starts the read, so no `reading` event arrives at once. The status says
 * "Reading your update…" through that wait, and gives up after this long when
 * no read comes (assist turned off): then it falls back to "using this".
 */
export const READ_WAIT_MS = 9_000;

export type BriefTone = 'none' | 'pending' | 'busy' | 'ok' | 'error';

export interface BriefStatus {
  text: string;
  tone: BriefTone;
}

export interface BriefStatusInput {
  recording: boolean;
  /** The box text. */
  draft: string;
  /** The text Live Assist (and the saved brief) holds. */
  applied: string;
  /** An apply (`ai_assist_set_brief`) is in flight. */
  applying: boolean;
  /** Sent, and a read is expected (within READ_WAIT_MS) but has not reported yet. */
  awaitingRead: boolean;
  /** The apply failed; its message. */
  applyError: string | null;
  /** The latest brief read since the last apply, if any. */
  read: AssistBriefRead | null;
  /** Before a recording: the last autosave landed. */
  saved: boolean;
}

/** Unsent edits during a recording: the button is enabled only then. */
export function hasUnappliedEdits(draft: string, applied: string): boolean {
  return draft !== applied;
}

export function briefStatus(i: BriefStatusInput): BriefStatus {
  if (!i.recording) {
    // A failed autosave stays visible: nothing retries it until the next edit.
    if (i.applyError && hasUnappliedEdits(i.draft, i.applied)) {
      return { text: `Not saved: ${i.applyError}`, tone: 'error' };
    }
    return i.saved ? { text: 'Saved', tone: 'ok' } : { text: '', tone: 'none' };
  }
  if (hasUnappliedEdits(i.draft, i.applied)) {
    return i.applyError
      ? { text: `Could not send: ${i.applyError}`, tone: 'error' }
      : { text: 'Not sent yet', tone: 'pending' };
  }
  if (i.applying || (i.awaitingRead && !i.read) || i.read?.state === 'reading') {
    return { text: 'Reading your update…', tone: 'busy' };
  }
  if (i.read?.state === 'error') {
    return { text: i.read.message ?? 'Live Assist could not read the update', tone: 'error' };
  }
  if (i.applied.trim() === '') return { text: '', tone: 'none' };
  const n = i.read?.state === 'done' ? i.read.cards : undefined;
  const cards = n === undefined ? '' : ` · ${n} ${n === 1 ? 'card' : 'cards'}`;
  return { text: `Live Assist is using this${cards}`, tone: 'ok' };
}

/** Ctrl+Enter (Cmd+Enter on macOS) sends the staged edits. */
export function isApplyShortcut(e: { key: string; ctrlKey: boolean; metaKey: boolean }): boolean {
  return e.key === 'Enter' && (e.ctrlKey || e.metaKey);
}

// Staged edits must reach the backend BEFORE Stop: the stopped call keeps the
// brief that was saved at that moment with the meeting (stop_calls). The box
// registers its flush here; the Stop button awaits it.
type Flush = () => Promise<void>;
const flushers = new Set<Flush>();

export function registerBriefFlush(fn: Flush): () => void {
  flushers.add(fn);
  return () => {
    flushers.delete(fn);
  };
}

// A box that unmounts mid-recording (a layout switch, assist turned off) must
// NOT save its draft then: that restarts the read. It hands the draft on: the
// next box takes it, or Stop applies it.
let carried: { draft: string; apply: (draft: string) => Promise<void> } | null = null;

export function carryDraft(draft: string, apply: (draft: string) => Promise<void>): void {
  carried = { draft, apply };
}

/** The draft a box left behind, if any; taking it clears it. */
export function takeCarriedDraft(): string | null {
  const draft = carried?.draft ?? null;
  carried = null;
  return draft;
}

/** Apply every box's staged edits and any carried draft. Never throws: Stop must not be blocked. */
export async function flushBriefBeforeStop(): Promise<void> {
  const left = carried;
  carried = null;
  const jobs = [...flushers].map((f) => f());
  if (left) jobs.push(left.apply(left.draft));
  await Promise.all(jobs.map((j) => j.catch((e) => console.error('brief: could not apply before stop', e))));
}
