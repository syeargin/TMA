import { Injectable } from '@angular/core';
import { FREEZE_MS, type FreezeCause } from '@shared/usage';

/** How recent something must be to count as what set a freeze off. */
const RECENT_MS = 3000;
const INPUT_MS = 1000;
/** A page open all day won't report more than this. */
const MAX_REPORTS = 10;
const BEAT_MS = 200;

export type Freeze = { ms: number; cause: FreezeCause };

type Marks = { returned?: number; live?: number; save?: number; input?: number };

/**
 * What was going on just before a freeze. What just happened on the page wins over what the browser
 * says was running, because a live update or a save shows up as ordinary code running after a fetch.
 * `invoker` is what the browser says ran longest, when it says (Chrome's long-animation-frame).
 */
export function causeOf(start: number, marks: Marks, invoker?: { type?: string; name?: string }): FreezeCause {
  const within = (t: number | undefined, ms: number) => t !== undefined && start - t <= ms && start - t >= -50;
  if (within(marks.returned, RECENT_MS)) return 'returning';
  if (within(marks.live, RECENT_MS)) return 'live';
  if (within(marks.save, RECENT_MS)) return 'save';
  if (within(marks.input, INPUT_MS)) return 'input';
  const type = invoker?.type ?? '', name = invoker?.name ?? '';
  if (!type) return 'drawing';
  if (type === 'event-listener') {
    if (/click|input|key|pointer|touch|change|submit|mouse/i.test(name)) return 'input';
    return /WebSocket|message|XMLHttpRequest|load/i.test(name) ? 'loading' : 'timer';
  }
  if (type === 'resolve-promise' || type === 'reject-promise') return 'loading';
  if (type === 'user-callback') return /FrameRequestCallback/.test(name) ? 'drawing' : 'timer';
  return 'drawing';
}

type LoafScript = { invokerType?: string; invoker?: string; duration: number; sourceURL?: string; sourceFunctionName?: string };
type LoafEntry = PerformanceEntry & { scripts?: LoafScript[] };

/**
 * Notices when the page stops answering for FREEZE_MS or more, and says so in the console and to the
 * usage counts (site admin › Health): which page, on what kind of device, how long, and what came just
 * before. Chrome and Edge tell us exactly (long animation frames); elsewhere a heartbeat notices the gap.
 */
@Injectable({ providedIn: 'root' })
export class FreezeMonitor {
  private readonly marks: Marks = {};
  private reports = 0;
  private running = false;

  /** Something that tends to be heavy is about to happen: a live update or a reload after a save. */
  mark(what: 'live' | 'save') { this.marks[what] = now(); }

  start(report: (f: Freeze) => void) {
    if (this.running || typeof window === 'undefined' || typeof performance === 'undefined') return;
    this.running = true;
    const found = (f: Freeze) => {
      console.warn(`[Teem Hub] The page froze for ${f.ms} ms (${f.cause}).`);
      if (this.reports++ < MAX_REPORTS) report(f);
    };
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') this.marks.returned = now(); });
    for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, () => { this.marks.input = now(); }, { capture: true, passive: true });

    const types = (typeof PerformanceObserver !== 'undefined' && PerformanceObserver.supportedEntryTypes) || [];
    if (types.includes('long-animation-frame')) {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries() as LoafEntry[]) {
          if (e.duration < FREEZE_MS) continue;
          const top = [...(e.scripts ?? [])].sort((a, b) => b.duration - a.duration)[0];
          const cause = causeOf(e.startTime, this.marks, top && { type: top.invokerType, name: top.invoker });
          if (top) console.warn('[Teem Hub] Longest work in that freeze:', top.invoker, top.sourceFunctionName || '', top.sourceURL || '', `${Math.round(top.duration)} ms`);
          found({ ms: Math.round(e.duration), cause });
        }
      }).observe({ type: 'long-animation-frame', buffered: false });
    } else if (types.includes('longtask')) {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) if (e.duration >= FREEZE_MS) found({ ms: Math.round(e.duration), cause: causeOf(e.startTime, this.marks) });
      }).observe({ type: 'longtask', buffered: false });
    } else {
      // Safari: a timer that should tick every BEAT_MS. A late tick while the page is showing is a freeze.
      let last = now(), shown = document.visibilityState === 'visible';
      setInterval(() => {
        const t = now(), late = t - last - BEAT_MS, wasShown = shown;
        shown = document.visibilityState === 'visible';
        if (wasShown && shown && late >= FREEZE_MS) found({ ms: Math.round(late), cause: causeOf(last + BEAT_MS, this.marks) });
        last = t;
      }, BEAT_MS);
    }
  }
}

const now = () => performance.now();
