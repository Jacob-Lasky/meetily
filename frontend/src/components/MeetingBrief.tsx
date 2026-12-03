'use client';

import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { toast } from 'sonner';
import { ChevronDown, ChevronRight, ClipboardList, Plus, Search } from 'lucide-react';
import { briefEntry, type EarlierMeeting } from '@/lib/ai-assist-settings';
import {
  ASSIST_BRIEF_CLEARED_EVENT,
  ASSIST_BRIEF_EVENT,
  ASSIST_BRIEF_LOADED_EVENT,
  type AssistBriefRead,
} from '@/lib/live-assist';
import {
  briefStatus,
  carryDraft,
  hasUnappliedEdits,
  isApplyShortcut,
  READ_WAIT_MS,
  registerBriefFlush,
  takeCarriedDraft,
} from '@/lib/brief-stage';

const SAVE_DELAY_MS = 600;
const SAVED_SHOWN_MS = 2500;

/**
 * This call's agenda, account and goals, sent with every assist call
 * (`ai_assist_set_brief`). Earlier meetings can be pulled in by searching
 * their titles and summaries. When the recording stops the brief is saved
 * with that meeting and the box is cleared for the next call.
 *
 * Before a recording, typing autosaves. While recording, edits are staged and
 * sent by the "Update Live Assist" button (Ctrl/Cmd+Enter), because each save
 * restarts the read; a status line says where the text is (WORK-1155).
 *
 * `autoOpen` (default true) opens the box when it holds a brief. AI Assist
 * mode passes false during a call, which also closes a box left open before
 * the call, so the brief does not push the cards down (WORK-757).
 */
export function MeetingBrief({
  defaultOpen,
  autoOpen = true,
  isRecording,
}: {
  defaultOpen: boolean;
  autoOpen?: boolean;
  isRecording: boolean;
}) {
  const [brief, setBrief] = useState('');
  const [open, setOpen] = useState(defaultOpen);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<EarlierMeeting[] | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef('');
  // The text the backend holds: what Live Assist uses and the meeting keeps.
  const [applied, setApplied] = useState('');
  const appliedRef = useRef('');
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [read, setRead] = useState<AssistBriefRead | null>(null);
  const [saved, setSaved] = useState(false);
  const [awaitingRead, setAwaitingRead] = useState(false);
  const awaitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inflight = useRef<Promise<void> | null>(null);
  const recordingRef = useRef(isRecording);
  recordingRef.current = isRecording;
  const autoOpenRef = useRef(autoOpen);
  autoOpenRef.current = autoOpen;
  useEffect(() => {
    if (!autoOpen) setOpen(false);
  }, [autoOpen]);

  useEffect(() => {
    invoke<string>('ai_assist_get_brief')
      .then((b) => {
        // A box that unmounted mid-call left its unsent edits: keep editing them.
        const carried = takeCarriedDraft();
        const draft = carried ?? b;
        latest.current = draft;
        markApplied(b);
        setBrief(draft);
        // Left behind by a call that has since ended: save it now rather than lose it.
        if (carried !== null && !recordingRef.current && carried !== b) change(carried);
        if (draft && autoOpenRef.current) setOpen(true);
      })
      .catch((e) => console.error('ai assist: could not load the brief', e));
    // Only the brief that was kept with the stopped meeting is cleared: a
    // box already holding a brief typed for the next call keeps it (and its
    // pending save).
    const unlisten = listen<{ brief: string }>(ASSIST_BRIEF_CLEARED_EVENT, (e) => {
      if (latest.current !== e.payload.brief) return;
      if (saveTimer.current) {
        clearTimeout(saveTimer.current);
        saveTimer.current = null;
      }
      latest.current = '';
      markApplied('');
      setRead(null);
      setBrief('');
    });
    // A brief prepared from the calendar went into the empty box as a
    // recording started (WORK-677). The backend only loads it into an empty
    // box; one typed here but not yet saved still wins, and its pending save
    // replaces the prepared one.
    const unlistenLoaded = listen<{ brief: string }>(ASSIST_BRIEF_LOADED_EVENT, (e) => {
      if (latest.current.trim() !== '') return;
      latest.current = e.payload.brief;
      markApplied(e.payload.brief);
      setBrief(e.payload.brief);
      if (autoOpenRef.current) setOpen(true);
    });
    // Only the newest read matters; one that was superseded is dropped.
    const unlistenRead = listen<AssistBriefRead>(ASSIST_BRIEF_EVENT, (e) => {
      setRead(e.payload.state === 'cancelled' ? null : e.payload);
      if (e.payload.state !== 'cancelled') stopAwaiting();
    });
    // Stop applies the staged edits first, so the meeting keeps them.
    const unregister = registerBriefFlush(async () => {
      if (inflight.current) await inflight.current;
      if (hasUnappliedEdits(latest.current, appliedRef.current)) await apply();
    });
    return () => {
      unlisten.then((un) => un());
      unlistenLoaded.then((un) => un());
      unlistenRead.then((un) => un());
      unregister();
      if (saveTimer.current) clearTimeout(saveTimer.current);
      if (savedTimer.current) clearTimeout(savedTimer.current);
      if (awaitTimer.current) clearTimeout(awaitTimer.current);
      if (hasUnappliedEdits(latest.current, appliedRef.current)) {
        // Mid-recording a save would restart the read: hand the draft on.
        if (recordingRef.current) {
          carryDraft(latest.current, (text) => invoke<void>('ai_assist_set_brief', { brief: text }));
        } else {
          apply();
        }
      }
    };
  }, []);

  const stopAwaiting = () => {
    if (awaitTimer.current) clearTimeout(awaitTimer.current);
    awaitTimer.current = null;
    setAwaitingRead(false);
  };

  const markApplied = (text: string) => {
    appliedRef.current = text;
    setApplied(text);
  };

  // Send the box text to the backend (it saves it and restarts the read).
  const apply = (): Promise<void> => {
    const run = send();
    inflight.current = run;
    return run.finally(() => {
      if (inflight.current === run) inflight.current = null;
    });
  };

  const send = async () => {
    const text = latest.current;
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    setApplying(true);
    setApplyError(null);
    setRead(null);
    stopAwaiting();
    try {
      await invoke('ai_assist_set_brief', { brief: text });
      markApplied(text);
      if (!recordingRef.current) {
        setSaved(true);
        if (savedTimer.current) clearTimeout(savedTimer.current);
        savedTimer.current = setTimeout(() => setSaved(false), SAVED_SHOWN_MS);
      } else if (text.trim() !== '') {
        // The read starts after the backend's settle wait: say so until it
        // reports (or give up if no read comes).
        setAwaitingRead(true);
        awaitTimer.current = setTimeout(stopAwaiting, READ_WAIT_MS);
      }
    } catch (e) {
      setApplyError(String(e));
      toast.error('Could not save the meeting brief', { description: String(e) });
    } finally {
      setApplying(false);
    }
  };

  const change = (text: string) => {
    latest.current = text;
    setBrief(text);
    setSaved(false);
    setApplyError(null);
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    // While recording the edit waits for the button: a save restarts the read.
    if (recordingRef.current) return;
    saveTimer.current = setTimeout(() => {
      saveTimer.current = null;
      apply();
    }, SAVE_DELAY_MS);
  };

  // A recording starts: pending autosave goes now, so the call opens on the
  // text in the box. One that ends with unsent edits sends them (Stop already
  // did, through the registered flush; this covers a stop from the tray).
  useEffect(() => {
    if (hasUnappliedEdits(latest.current, appliedRef.current)) apply();
    setRead(null);
  }, [isRecording]);

  const dirty = hasUnappliedEdits(brief, applied);
  const status = briefStatus({ recording: isRecording, draft: brief, applied, applying, awaitingRead, applyError, read, saved });

  // Earlier meetings matching the words typed (title or summary).
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults(null);
      return;
    }
    let current = true;
    const t = setTimeout(() => {
      invoke<EarlierMeeting[]>('ai_assist_find_meetings', { query: q })
        .then((r) => current && setResults(r))
        .catch((e) => console.error('ai assist: meeting search failed', e));
    }, 250);
    return () => {
      current = false;
      clearTimeout(t);
    };
  }, [query]);

  const add = (m: EarlierMeeting) => {
    change(brief.trim() ? `${brief.trimEnd()}\n\n${briefEntry(m)}` : briefEntry(m));
  };

  return (
    <div className="border-b border-gray-200 bg-white" data-testid="meeting-brief">
      <button
        className="w-full flex items-center gap-2 px-3 py-2 text-left text-sm font-medium text-gray-800 hover:bg-gray-50"
        onClick={() => setOpen((o) => !o)}
      >
        {open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
        <ClipboardList className="w-4 h-4 text-gray-500" />
        <span className="flex-1">Meeting brief</span>
        {!open && brief && <span className="text-xs text-gray-500 truncate max-w-[9rem]">{brief.split('\n')[0]}</span>}
      </button>
      {open && (
        <div className="px-3 pb-3 space-y-2">
          <textarea
            aria-label="Meeting brief"
            rows={5}
            className="w-full rounded-md border border-gray-300 bg-white p-2 text-xs text-gray-900 placeholder:text-gray-500 focus:outline-none focus:ring-1 focus:ring-blue-400"
            placeholder="Agenda, account, who is on the call, what you want out of it…"
            value={brief}
            onChange={(e) => change(e.target.value)}
            onKeyDown={(e) => {
              if (isRecording && isApplyShortcut(e)) {
                e.preventDefault();
                if (dirty && !applying) apply();
              }
            }}
          />
          <div className="flex items-center gap-2 min-h-[1.75rem]">
            {isRecording && (
              <button
                className="rounded-md bg-blue-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-blue-700 disabled:bg-gray-200 disabled:text-gray-500"
                disabled={!dirty || applying}
                onClick={() => apply()}
                title="Send these edits to Live Assist (Ctrl+Enter)"
              >
                Update Live Assist
              </button>
            )}
            <p
              role="status"
              data-testid="brief-status"
              className={
                status.tone === 'error'
                  ? 'text-[11px] text-red-600'
                  : status.tone === 'pending'
                    ? 'text-[11px] font-medium text-amber-600'
                    : 'text-[11px] text-gray-600'
              }
            >
              {status.text}
            </p>
          </div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2 top-2" />
            <input
              aria-label="Find earlier meetings"
              className="w-full rounded-md border border-gray-300 bg-white pl-7 pr-2 py-1 text-xs text-gray-900 placeholder:text-gray-500"
              placeholder="Add earlier meetings: account, person, topic"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          {results && (
            <ul className="max-h-48 overflow-y-auto space-y-1">
              {results.length === 0 && <li className="text-xs text-gray-500">No earlier meeting mentions that.</li>}
              {results.map((m) => (
                <li key={m.id} className="flex items-start gap-2 rounded border border-gray-200 p-2">
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-medium text-gray-800 truncate" title={m.title}>
                      {m.title}
                    </p>
                    <p className="text-[11px] text-gray-500">
                      {m.created_at.slice(0, 10)}
                      {m.summary ? '' : ' · no summary yet'}
                    </p>
                  </div>
                  <button
                    className="text-blue-600 hover:text-blue-800 disabled:text-gray-300"
                    title="Add its summary to the brief"
                    disabled={brief.includes(briefEntry(m))}
                    onClick={() => add(m)}
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="text-[11px] text-gray-500">
            {isRecording
              ? 'Edits are sent when you press Update Live Assist. Saved with the meeting and cleared when the recording stops.'
              : 'Sent with every card. Saved with the meeting and cleared when the recording stops.'}
          </p>
        </div>
      )}
    </div>
  );
}
