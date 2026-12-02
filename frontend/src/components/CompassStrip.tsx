'use client';

import { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, Compass } from 'lucide-react';
import { AssistCompass, CompassMoveType, CompassPlanStatus, MOVE_LABEL } from '@/lib/live-assist';
import type { LiveAssist } from '@/hooks/useLiveAssist';

const COLLAPSED_KEY = 'liveAssistCompassCollapsed';

const MOVE_STYLE: Record<CompassMoveType, string> = {
  press: 'bg-red-100 text-red-800',
  reframe: 'bg-indigo-100 text-indigo-800',
  back_off: 'bg-amber-100 text-amber-800',
  probe: 'bg-blue-100 text-blue-800',
  bridge: 'bg-teal-100 text-teal-800',
  close: 'bg-green-100 text-green-800',
};

const STATUS_STYLE: Record<CompassPlanStatus, string> = {
  open: 'bg-gray-100 text-gray-700',
  landed: 'bg-green-100 text-green-800',
  pivoted: 'bg-amber-100 text-amber-800',
  dropped: 'bg-gray-100 text-gray-400 line-through',
};

type Size = 'sm' | 'lg';

/**
 * The Compass (WORK-1156): the call's arc and where to steer next, pinned at
 * the top of the assist panel. The read is the headline; the move is a badge
 * with the line to say; the line of questioning is numbered with the first
 * question highlighted; the plan is status chips; avoid is small text.
 * Collapsible. Each run replaces it in place, and a run that found something
 * material pulses it once. Nothing shows until the first run.
 */
export function CompassStrip({ assist, size }: { assist: LiveAssist; size: Size }) {
  const { compass, compassPulse } = assist;
  const [collapsed, setCollapsed] = useState(false);
  const [pulsing, setPulsing] = useState(false);

  useEffect(() => {
    setCollapsed(localStorage.getItem(COLLAPSED_KEY) === 'true');
  }, []);

  // One pulse per run that changed something, not a loop.
  useEffect(() => {
    if (compassPulse === 0) return;
    setPulsing(true);
    const t = setTimeout(() => setPulsing(false), 1600);
    return () => clearTimeout(t);
  }, [compassPulse]);

  if (!compass) return null;

  const toggle = () =>
    setCollapsed((c) => {
      localStorage.setItem(COLLAPSED_KEY, String(!c));
      return !c;
    });

  return (
    <section
      aria-label="Compass"
      data-testid="assist-compass"
      data-pulsing={pulsing}
      className={`border-b border-gray-200 bg-white transition-shadow duration-700 ${
        pulsing ? 'shadow-[inset_0_0_0_2px_rgba(59,130,246,0.7)]' : ''
      } ${size === 'lg' ? 'px-6 py-4' : 'px-3 py-2.5'}`}
    >
      <CompassBody compass={compass} size={size} collapsed={collapsed} onToggle={toggle} />
    </section>
  );
}

function CompassBody({
  compass,
  size,
  collapsed,
  onToggle,
}: {
  compass: AssistCompass;
  size: Size;
  collapsed: boolean;
  onToggle: () => void;
}) {
  const lg = size === 'lg';
  return (
    <>
      <div className="flex items-start gap-2">
        <Compass className={`${lg ? 'w-5 h-5' : 'w-4 h-4'} text-blue-500 flex-shrink-0 mt-0.5`} aria-hidden />
        <p
          data-testid="compass-read"
          className={`flex-1 min-w-0 font-medium text-gray-900 leading-snug ${lg ? 'text-lg' : 'text-sm'} ${
            collapsed ? 'line-clamp-1' : ''
          }`}
        >
          {compass.read}
        </p>
        <button
          onClick={onToggle}
          title={collapsed ? 'Show the compass' : 'Collapse the compass'}
          aria-expanded={!collapsed}
          className="text-gray-500 hover:text-gray-900 flex-shrink-0"
        >
          {collapsed ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
        </button>
      </div>
      {!collapsed && (
        <div className={`${lg ? 'mt-3 space-y-3' : 'mt-2 space-y-2'}`}>
          <div className="flex items-start gap-2" data-testid="compass-move">
            <span
              className={`font-semibold uppercase tracking-wide rounded flex-shrink-0 ${
                lg ? 'text-xs px-2 py-0.5' : 'text-[10px] px-1.5 py-0.5'
              } ${MOVE_STYLE[compass.move.type]}`}
              title={compass.move.why}
            >
              {MOVE_LABEL[compass.move.type]}
            </span>
            <p className={`text-gray-900 leading-snug ${lg ? 'text-base' : 'text-sm'}`}>“{compass.move.say}”</p>
          </div>
          {compass.line_of_questioning.length > 0 && (
            <ol className={`space-y-1 ${lg ? 'text-sm' : 'text-xs'}`} data-testid="compass-questions">
              {compass.line_of_questioning.map((q, i) => (
                <li
                  key={`${i}-${q}`}
                  className={`flex gap-2 leading-snug ${i === 0 ? 'font-semibold text-gray-900' : 'text-gray-600'}`}
                  data-first={i === 0}
                >
                  <span className="text-gray-400 w-4 flex-shrink-0 text-right">{i + 1}.</span>
                  <span>{q}</span>
                </li>
              ))}
            </ol>
          )}
          {compass.plan.length > 0 && (
            <div className="flex flex-wrap gap-1" data-testid="compass-plan">
              {compass.plan.map((p, i) => (
                <span
                  key={`${i}-${p.item}`}
                  title={p.note ? `${p.status}: ${p.note}` : p.status}
                  className={`rounded px-1.5 py-0.5 ${lg ? 'text-xs' : 'text-[10px]'} ${STATUS_STYLE[p.status]}`}
                >
                  {p.item}
                </span>
              ))}
            </div>
          )}
          {compass.avoid.length > 0 && (
            <p className={`text-gray-500 ${lg ? 'text-xs' : 'text-[10px]'}`} data-testid="compass-avoid">
              Avoid: {compass.avoid.join(' · ')}
            </p>
          )}
        </div>
      )}
    </>
  );
}
