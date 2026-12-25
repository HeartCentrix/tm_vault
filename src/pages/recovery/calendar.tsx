import React, { useState, useRef, useEffect, useMemo } from 'react';
import { RecoverySearch } from '../../hooks/useRecoverySearch';
import {
  type CalendarSelectionScope,
  type CalendarEvent,
  SnapshotService,
  calendarSelectionScope,
} from '../../services/snapshot';
import { parseAsUtc, fmtLocalTime } from '../../utils/datetime';
import { matchesText } from '../../utils/recoverySearch';
import { calEventTitle } from './shared';
import { CalendarPreview } from './previews';

// ==================== Calendar Month View ====================
const EVENT_TYPE_COLORS: Record<string, string> = {
  'Cancelled':      '#dc2626',
  'All Day':        '#7c3aed',
  'Online Meeting': '#0284c7',
  'Recurring':      '#D31245',
  'Recurring Series': '#D31245',
  'Exception':      '#d97706',
  'Meeting':        '#16a34a',
  'Appointment':    '#16a34a',
};

// An explicitly empty calendar scope. Emitted while the event walk is
// still in flight so the toolbar cannot act on a partial set — see the
// onFilteredScopeChange effect below (QA TMV-023).
const EMPTY_CALENDAR_SCOPE: CalendarSelectionScope = {
  itemIds: [], folderPaths: [], count: 0,
};

export function CalendarMonthView({ snapshotId, selectedItems, onItemCheck, onFilteredScopeChange, onCalendarFilterChange, onFilterActiveChange }: {
  snapshotId: string;
  selectedItems: Set<string>;
  onItemCheck: (itemId: string) => void;
  // Emitted whenever the sidebar's "narrowed to a subset?" state flips.
  // The parent needs this SEPARATELY from the scope: an untouched
  // sidebar reports a scope of every event in the calendar, which is a
  // view, not a selection. Gating Download / Recover on the scope alone
  // left both enabled — and pointed at all 5,418 events — with nothing
  // ticked (QA TMV-001).
  onFilterActiveChange?: (active: boolean) => void;
  // Emitted whenever the sidebar filter set changes so the parent can
  // scope Download / Recover to just those events. Carries the SCOPE, not
  // a raw id list: on the heaviest account the filtered set is 35,026
  // events and enumerating those ids into the export POST body blows past
  // the 1 MiB proxy limit in front of the API (see calendarSelectionScope).
  onFilteredScopeChange?: (scope: CalendarSelectionScope) => void;
  // Emitted whenever the per-calendar filter set changes (the
  // "Calendar" section of the sidebar — values are folderPath strings
  // like "Calendar/United States holidays"). Parent passes these to
  // DownloadModal as ``folderPaths`` so PST export becomes available
  // and the backend gets the right calendar-source scope.
  onCalendarFilterChange?: (paths: string[]) => void;
}) {
  const query = React.useContext(RecoverySearch);
  const [allEvents, setAllEvents] = useState<CalendarEvent[]>([]);
  const [loading, setLoading] = useState(Boolean(snapshotId));
  // Rollup while the multi-page event walk is in flight (35,026 events on
  // the heaviest account here = 36 round trips), and a settled notice when
  // the walk did NOT yield the complete set. The grid, the filter sidebar
  // and the Download id set are all derived from allEvents, so a partial
  // load must be visible rather than looking like a smaller calendar.
  const [loadProgress, setLoadProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [loadNotice, setLoadNotice] = useState<string | null>(null);
  const [activeFilters, setActiveFilters] = useState<Set<string>>(new Set());
  // Per-calendar filter — keys are the folderPath value stored on each
  // CALENDAR_EVENT item (e.g. "Calendar/United States holidays"). Empty
  // set = show events from every calendar.
  const [activeCalendarFilters, setActiveCalendarFilters] = useState<Set<string>>(new Set());
  const [viewDate, setViewDate] = useState<Date>(new Date());
  // Event opened in the detail modal. Null = closed. Mail and Contacts
  // both have a preview pane; the calendar tab hides the right panel
  // (the grid takes the width), so an event's details had nowhere to go
  // and clicking one did nothing at all (QA TMV-019).
  const [detailEvent, setDetailEvent] = useState<CalendarEvent | null>(null);
  // Active popover state. Anchored to the day-cell's bounding rect (not
  // the cursor) so the popover stays put while the user moves toward it.
  // `pinned` flips to true on click — disables auto-close on mouseLeave.
  // We store the full rect (left/right/top/bottom) so the popover can
  // right-align with the cell when it would overflow the viewport on
  // the right edge — last-2-columns case.
  const [popover, setPopover] = useState<{
    day: number;
    cellLeft: number;
    cellRight: number;
    cellTop: number;
    cellBottom: number;
    pinned: boolean;
  } | null>(null);

  // Hover-bridge close timer. Cell-mouseLeave does NOT close immediately;
  // it schedules a close in CLOSE_DELAY_MS so the cursor can travel from
  // the cell to the popover without losing state. The popover's own
  // mouseEnter cancels this timer; its mouseLeave reschedules it.
  // Without this bridge, the popover repositioned to whatever day-cell
  // sat underneath the popover area, breaking single-event selection.
  const closeTimer = useRef<number | null>(null);
  const CLOSE_DELAY_MS = 180;
  const cancelClose = () => {
    if (closeTimer.current != null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  };
  const scheduleClose = () => {
    cancelClose();
    closeTimer.current = window.setTimeout(() => {
      setPopover(prev => (prev?.pinned ? prev : null));
    }, CLOSE_DELAY_MS);
  };

  // Dismiss pinned popover on outside-click or Escape (menu-style).
  useEffect(() => {
    if (!popover?.pinned) return;
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && target.closest('.cal-hover-tooltip, .cal-day-cell')) return;
      setPopover(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPopover(null);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [popover?.pinned]);

  // The parent keys CalendarMonthView by snapshot. Also ignore late
  // progress callbacks from an aborted page walk within the same mount.

  // Load EVERY event for this snapshot. viewDate stays on today's month
  // (the initial value passed to useState) so the user always lands on
  // the current month when they open the Calendar tab.
  useEffect(() => {
    if (!snapshotId) return;
    // Abort so switching account mid-walk stops the remaining page
    // requests instead of finishing a 36-page load nobody is looking at.
    const controller = new AbortController();
    // Cached wrapper: re-opening the Calendar tab (this component unmounts
    // on every tab switch) must not re-pay the 36-request walk against the
    // 22M-row snapshot_items table. Keyed on snapshotId, so a fresh backup
    // — which resolves this tab to a NEW snapshot id — still refetches.
    SnapshotService.listAllCalendarEventsCached(snapshotId, {
      signal: controller.signal,
      onProgress: (loaded, total) => {
        if (controller.signal.aborted) return;
        setLoadProgress(loaded < total ? { loaded, total } : null);
      },
      // Paint the first 1,000 events the moment they land (~1.3 s)
      // instead of holding a blank grid for the whole six-page walk
      // (~3–4 s) — QA TMV-023. /calendar has no date-window parameter
      // (probed 2026-08-11: start/end and from/to are ignored, and
      // size > 1000 is a 422), and the sidebar's type/calendar counts
      // plus the export scope are all derived from the full array, so
      // "just fetch the visible month" is not on the table without a
      // backend change. `loading` stays true and the progress readout
      // keeps counting, so a partial grid is never presented as the
      // whole calendar; the .then below replaces it wholesale.
      onFirstPage: (firstPage) => {
        if (controller.signal.aborted) return;
        setAllEvents(firstPage);
      },
    })
      .then(({ events, total, truncated }) => {
        if (controller.signal.aborted) return;  // stale — a newer snapshot was selected
        setAllEvents(events);
        setLoadNotice(truncated
          ? `Showing ${events.length.toLocaleString()} of ${total.toLocaleString()} events`
          : null);
      })
      .catch(err => {
        if (controller.signal.aborted) return;
        // Unmounting (tab switch) aborts the walk — that is teardown, not
        // a failed load, so it must not be reported as one.
        if (err?.name === 'AbortError') return;
        console.error(err);
        // Clear rather than leave a half-loaded month on screen — an
        // empty grid with a notice beats a grid that looks complete.
        setAllEvents([]);
        setLoadNotice('Could not load events');
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
          setLoadProgress(null);
        }
      });
    return () => { controller.abort(); };
  }, [snapshotId]);

  // ── Derived state, all memoized ─────────────────────────────────────────
  // Every one of these walks the whole event array, and re-renders here are
  // HOVER-driven (the day-cell popover sets state on mouseEnter/mouseLeave).
  // Unmemoized at 35,026 events that measured 59 ms of derivation per
  // re-render — versus 2.5 ms at the old 1,000-event truncation cap —
  // before React even started reconciling.

  // Unique event types for the filter sidebar, with their counts (one pass
  // instead of one allEvents.filter() per rendered type row).
  const eventTypeCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const e of allEvents) counts.set(e.eventType, (counts.get(e.eventType) || 0) + 1);
    return counts;
  }, [allEvents]);
  const eventTypes = useMemo(
    () => Array.from(eventTypeCounts.keys()).sort(), [eventTypeCounts],
  );

  // Unique calendar folder paths for the per-calendar filter, with counts.
  // Each event is tagged with folderPath = "Calendar/<calendarName>" at
  // backup time — we use the full path as the filter key and strip the
  // "Calendar/" prefix for display.
  const calendarPathCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const e of allEvents) {
      if (!e.folderPath) continue;
      counts.set(e.folderPath, (counts.get(e.folderPath) || 0) + 1);
    }
    return counts;
  }, [allEvents]);
  const calendarPaths = useMemo(
    () => Array.from(calendarPathCounts.keys()).sort((a, b) => {
      if (a < b) return -1;
      return a > b ? 1 : 0;
    }), [calendarPathCounts],
  );

  // Apply both filters. Type filter and calendar filter are AND'ed; an
  // empty filter set on either side means "don't filter on that axis".
  const visibleEvents = useMemo(() => allEvents.filter(e => {
    if (activeFilters.size > 0 && !activeFilters.has(e.eventType)) return false;
    if (activeCalendarFilters.size > 0 && (!e.folderPath || !activeCalendarFilters.has(e.folderPath))) return false;
    return matchesText(query, e.subject, e.name, e.location, e.organizer, e.organizerEmail);
  }), [allEvents, activeFilters, activeCalendarFilters, query]);

  // Notify parent of the current selection SCOPE so Download / Recover can
  // target exactly these events. Not a raw id list: enumerating 35,026 ids
  // put the export POST body over the 1 MiB nginx default in front of the
  // API and both actions started 413-ing on the heaviest account.
  // calendarSelectionScope keeps ids while they fit and otherwise hands the
  // backend the calendar folder paths to resolve itself.
  const filteredScope = useMemo(
    () => calendarSelectionScope(visibleEvents, { typeFiltered: !!query || activeFilters.size > 0 }),
    [visibleEvents, activeFilters, query],
  );
  useEffect(() => {
    if (!onFilteredScopeChange) return;
    // NEVER emit a scope built from a PARTIAL event set. TMV-023 added an
    // early first-page paint so the grid stops showing a 12s blank, but
    // `allEvents` then holds 1,000 of 5,418 events while the walk continues.
    // The Event Type sidebar renders straight off that array, so during the
    // window a user could tick a type and arm Download/Recover against 3.5%
    // of the data (measured on snapshot 6c726320: page 1 has 4 of the 8 real
    // event types; "Online Meeting" reads 2 events instead of 57). Before the
    // early paint, allEvents stayed [] and both buttons were hard-disabled —
    // so the paint created this window and this guard closes it. An empty
    // scope keeps them disabled until the set is complete.
    onFilteredScopeChange(loading ? EMPTY_CALENDAR_SCOPE : filteredScope);
  }, [filteredScope, onFilteredScopeChange, loading]);

  // Notify parent whenever the "Calendar" filter section selection
  // changes. The DownloadModal uses this to enable PST export — PST
  // only makes sense when the user has picked a calendar source from
  // the sidebar (a real folder), not when they're just filtering by
  // event-type or browsing all events.
  useEffect(() => {
    if (!onCalendarFilterChange) return;
    // A folder path would also include events excluded by text or type.
    onCalendarFilterChange(query || activeFilters.size ? [] : Array.from(activeCalendarFilters));
  }, [query, activeFilters, activeCalendarFilters, onCalendarFilterChange]);

  // "Has the user narrowed the grid?" — the only thing that turns the
  // filtered view into a selection the toolbar may act on. Reported
  // separately from the scope because an untouched sidebar produces a
  // scope of EVERY event (QA TMV-001).
  const filterActive = activeFilters.size > 0 || activeCalendarFilters.size > 0;
  useEffect(() => {
    if (!onFilterActiveChange) return;
    // Same reason as the scope emission above: a filter ticked against a
    // partially-loaded set must not flip the toolbar live.
    onFilterActiveChange(filterActive && !loading);
  }, [filterActive, onFilterActiveChange, loading]);

  const year = viewDate.getFullYear();
  const month = viewDate.getMonth();
  const monthLabel = viewDate.toLocaleString('default', { month: 'long', year: 'numeric' });

  const firstDow = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: (number | null)[] = [
    ...Array(firstDow).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];
  while (cells.length % 7 !== 0) cells.push(null);

  // Group visible events by day, and count them, in ONE memoized pass.
  // Parse UTC-as-UTC so the bucketed day reflects the viewer's local
  // calendar. Unmemoized this ran twice per hover-driven re-render (once
  // here, once for the month total) — two parseAsUtc calls per event, 59 ms
  // at 35,026 events.
  const { eventsByDay, totalVisible } = useMemo(() => {
    const y = viewDate.getFullYear();
    const m = viewDate.getMonth();
    const byDay: Record<number, CalendarEvent[]> = {};
    let inMonth = 0;
    for (const ev of visibleEvents) {
      if (!ev.start) continue;
      const d = parseAsUtc(ev.start);
      if (!d) continue;
      if (d.getFullYear() === y && d.getMonth() === m) {
        const day = d.getDate();
        if (!byDay[day]) byDay[day] = [];
        byDay[day].push(ev);
        inMonth++;
      }
    }
    return { eventsByDay: byDay, totalVisible: inMonth };
  }, [visibleEvents, viewDate]);

  const today = new Date();
  const isToday = (day: number) =>
    today.getFullYear() === year && today.getMonth() === month && today.getDate() === day;

  const toggleFilter = (type: string) => {
    setActiveFilters(prev => {
      const next = new Set(prev);
      if (next.has(type)) next.delete(type); else next.add(type);
      return next;
    });
  };

  return (
    <div className="cal-full-view">
      {/* Left: Filter sidebar */}
      <div className="cal-filter-sidebar">
        {query && !loading && <div role="status">{visibleEvents.length.toLocaleString()} matching event{visibleEvents.length === 1 ? '' : 's'}</div>}
        <div className="cal-filter-header">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{width:14,height:14}}>
            <rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/>
            <line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>
          </svg>
          Calendars
        </div>

        <div className="cal-filter-section">
          <label
            className={`cal-filter-all${activeFilters.size === 0 && activeCalendarFilters.size === 0 ? ' active' : ''}`}
            style={{display:'flex',alignItems:'center',gap:8,cursor:'pointer',width:'100%'}}
          >
            <input
              type="checkbox"
              checked={activeFilters.size === 0 && activeCalendarFilters.size === 0}
              onChange={() => { setActiveFilters(new Set()); setActiveCalendarFilters(new Set()); }}
              style={{margin:0}}
            />
            <span className="cal-filter-dot" style={{background:'#16a34a'}} />
            <span style={{flex:1,textAlign:'left'}}>All events</span>
            <span className="cal-filter-count">{allEvents.length}</span>
          </label>
        </div>

        <div className="cal-filter-divider" />

        <div className="cal-filter-section-label">Event Type</div>
        <div className="cal-filter-section">
          {eventTypes.map(type => {
            const color = EVENT_TYPE_COLORS[type] || '#64748b';
            const count = eventTypeCounts.get(type) || 0;
            const isActive = activeFilters.has(type);
            return (
              <label
                key={type}
                className={`cal-filter-item${isActive ? ' active' : ''}`}
                style={{display:'flex',alignItems:'center',gap:8,cursor:'pointer',width:'100%'}}
              >
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={() => toggleFilter(type)}
                  style={{margin:0}}
                />
                <span className="cal-filter-dot" style={{background: color}} />
                <span className="cal-filter-label" style={{flex:1,textAlign:'left'}}>{type}</span>
                <span className="cal-filter-count">{count}</span>
              </label>
            );
          })}
        </div>

        {/* Per-calendar filter — every event rows carries
            folderPath="Calendar/<calendarName>" from the backup handler.
            Split on / and show the tail as a display label. Empty set =
            "show all calendars". */}
        {calendarPaths.length > 0 && (
          <>
            <div className="cal-filter-divider" />
            <div className="cal-filter-section-label">Calendar</div>
            <div className="cal-filter-section">
              {calendarPaths.map(path => {
                const display = path.includes('/') ? path.slice(path.indexOf('/') + 1) : path;
                const count = calendarPathCounts.get(path) || 0;
                const isActive = activeCalendarFilters.has(path);
                return (
                  <label
                    key={path}
                    className={`cal-filter-item${isActive ? ' active' : ''}`}
                    style={{display:'flex',alignItems:'center',gap:8,cursor:'pointer',width:'100%'}}
                  >
                    <input
                      type="checkbox"
                      checked={isActive}
                      onChange={() => {
                        setActiveCalendarFilters(prev => {
                          const next = new Set(prev);
                          if (next.has(path)) next.delete(path);
                          else next.add(path);
                          return next;
                        });
                      }}
                      style={{margin:0}}
                    />
                    <span className="cal-filter-dot" style={{background: '#2d3748'}} />
                    <span className="cal-filter-label" style={{flex:1,textAlign:'left'}} title={path}>{display}</span>
                    <span className="cal-filter-count">{count}</span>
                  </label>
                );
              })}
            </div>
          </>
        )}

        {loading && (
          <div className="cal-filter-loading">
            <div className="spinner-sm" />
            {loadProgress && (
              <span>{loadProgress.loaded.toLocaleString()} / {loadProgress.total.toLocaleString()}</span>
            )}
          </div>
        )}

        <div className="cal-filter-divider" />
        <div className="cal-filter-stat">
          <span>{totalVisible} event{totalVisible !== 1 ? 's' : ''} this month</span>
        </div>
        {!loading && loadNotice && (
          <div className="cal-filter-stat">
            <span>{loadNotice}</span>
          </div>
        )}
      </div>

      {/* Right: Calendar grid */}
      <div className="cal-month-view">
        {/* Navigation bar */}
        <div className="cal-month-nav">
          <button className="cal-nav-today" onClick={() => setViewDate(new Date())}>Today</button>
          <div className="cal-nav-arrows">
            <button className="cal-nav-arrow" onClick={() => setViewDate(new Date(year, month - 1, 1))}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{width:14,height:14}}><polyline points="15 18 9 12 15 6"/></svg>
            </button>
            <button className="cal-nav-arrow" onClick={() => setViewDate(new Date(year, month + 1, 1))}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{width:14,height:14}}><polyline points="9 18 15 12 9 6"/></svg>
            </button>
          </div>
          <span className="cal-month-label">{monthLabel}</span>
          <div style={{marginLeft:'auto',display:'flex',gap:8,alignItems:'center'}}>
            {activeFilters.size > 0 && (
              <button className="cal-clear-filters" onClick={() => setActiveFilters(new Set())}>
                Clear filters ({activeFilters.size})
              </button>
            )}
          </div>
        </div>

        {/* DOW row — separate from the cell grid so the 6 week rows can
            share the remaining vertical space equally without a scrollbar. */}
        <div className="cal-month-dow-row">
          {['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'].map(d => (
            <div key={d} className="cal-dow-header">{d}</div>
          ))}
        </div>

        <div className="cal-month-grid">
          {cells.map((day, i) => {
            const dayEvents = day ? (eventsByDay[day] || []) : [];
            const hasEvents = dayEvents.length > 0;
            return (
              <div
                key={i}
                className={`cal-day-cell${!day ? ' cal-day-empty' : ''}${day && isToday(day) ? ' cal-day-today' : ''}${hasEvents ? ' cal-day-has-events' : ''}${popover?.day === day ? ' cal-day-pinned' : ''}`}
                onMouseEnter={day && hasEvents ? (e) => {
                  // While pinned, hovering other cells must NOT replace
                  // the pinned popover.
                  if (popover?.pinned && popover.day !== day) return;
                  cancelClose();
                  // Capture rect synchronously — see onClick comment.
                  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  setPopover(prev => ({
                    day,
                    cellLeft: r.left,
                    cellRight: r.right,
                    cellTop: r.top,
                    cellBottom: r.bottom,
                    pinned: prev?.pinned && prev.day === day ? true : false,
                  }));
                } : undefined}
                onMouseLeave={() => {
                  // Schedule (don't immediately close) so cursor can
                  // travel onto the popover within CLOSE_DELAY_MS.
                  if (!popover?.pinned) scheduleClose();
                }}
                onClick={day && hasEvents ? (e) => {
                  e.stopPropagation();
                  cancelClose();
                  // Capture rect BEFORE the state-updater callback —
                  // React reuses synthetic events and `e.currentTarget`
                  // is null by the time the updater runs asynchronously.
                  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  setPopover(prev => {
                    if (prev?.pinned && prev.day === day) {
                      // Clicking the same pinned cell again closes.
                      return null;
                    }
                    return {
                      day,
                      cellLeft: r.left, cellRight: r.right,
                      cellTop: r.top, cellBottom: r.bottom,
                      pinned: true,
                    };
                  });
                } : undefined}
                role={day && hasEvents ? 'button' : undefined}
                tabIndex={day && hasEvents ? 0 : undefined}
                onKeyDown={day && hasEvents ? (e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    cancelClose();
                    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                    setPopover({
                      day,
                      cellLeft: r.left, cellRight: r.right,
                      cellTop: r.top, cellBottom: r.bottom,
                      pinned: true,
                    });
                  }
                } : undefined}
              >
                {day && (
                  <>
                    <span className="cal-day-number">{day}</span>
                    {hasEvents && (
                      <div className="cal-day-events-list" aria-label={`${dayEvents.length} event${dayEvents.length === 1 ? '' : 's'}`}>
                        {dayEvents.map(ev => {
                          const cancelled = ev.isCancelled || /^(canceled|cancelled):\s*/i.test(ev.subject || '');
                          const title = calEventTitle(ev.subject);
                          return (
                            <button
                              key={ev.id}
                              type="button"
                              className={`cal-day-event-label${cancelled ? ' cancelled' : ''}`}
                              style={{ borderLeftColor: cancelled ? '#dc2626' : (EVENT_TYPE_COLORS[ev.eventType] || '#16a34a') }}
                              title={(cancelled ? '[Cancelled] ' : '') + title}
                              // Opening the detail must not also
                              // re-anchor / toggle the day popover the
                              // cell's own onClick drives.
                              onClick={(e) => { e.stopPropagation(); setDetailEvent(ev); }}
                            >
                              {cancelled && <span className="cal-day-event-tag">Cancelled</span>}
                              <span className="cal-day-event-name">{title}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>

        {/* Single popover anchored to the active day-cell's bounding rect.
            Always interactive — checkboxes are clickable in both hover and
            pinned modes. The hover bridge (onMouseEnter cancels the close
            timer, onMouseLeave reschedules) keeps it visible while the
            cursor travels between the cell and the popover. */}
        {popover && (eventsByDay[popover.day]?.length ?? 0) > 0 && (
          <CalendarHoverTooltip
            day={popover.day}
            cellLeft={popover.cellLeft}
            cellRight={popover.cellRight}
            cellTop={popover.cellTop}
            cellBottom={popover.cellBottom}
            events={eventsByDay[popover.day] || []}
            selectedItems={selectedItems}
            onItemCheck={onItemCheck}
            onOpenDetail={setDetailEvent}
            interactive={true}
            pinned={popover.pinned}
            onPopoverEnter={cancelClose}
            onPopoverLeave={() => { if (!popover.pinned) scheduleClose(); }}
            onClose={() => setPopover(null)}
          />
        )}

        {/* Event detail — the calendar tab has no right preview pane
            (the grid takes the full width), so the detail rides in a
            modal. Same CalendarPreview component the other tabs use. */}
        {detailEvent && (
          <CalendarEventModal event={detailEvent} onClose={() => setDetailEvent(null)} />
        )}
      </div>
    </div>
  );
}

/** Modal wrapper around CalendarPreview. Closes on Escape, on the
 *  backdrop, and on the × — matching the pinned-popover dismissal the
 *  grid already teaches. */
function CalendarEventModal({ event, onClose }: Readonly<{
  event: CalendarEvent;
  onClose: () => void;
}>) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div
      className="cal-detail-overlay"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      onMouseDown={(e) => e.stopPropagation()}
      role="presentation"
    >
      <dialog
        open
        className="cal-detail-modal"
        aria-modal="true"
        aria-label="Event details"
      >
        <button
          type="button"
          className="cal-detail-close"
          onClick={onClose}
          aria-label="Close event details"
        >×</button>
        <CalendarPreview item={event} />
      </dialog>
    </div>
  );
}

function CalendarHoverTooltip({
  day, cellLeft, cellRight, cellTop, cellBottom,
  events, selectedItems, onItemCheck, onOpenDetail,
  interactive = false, pinned = false,
  onClose, onPopoverEnter, onPopoverLeave,
}: {
  day: number;
  // Full day-cell rect — needed so popover can right-align with cell
  // when it would overflow the viewport on the right (last 2 columns).
  cellLeft: number;
  cellRight: number;
  cellTop: number;
  cellBottom: number;
  events: CalendarEvent[];
  selectedItems: Set<string>;
  onItemCheck: (id: string) => void;
  /** Open the full detail modal for one event (QA TMV-019). */
  onOpenDetail?: (ev: CalendarEvent) => void;
  interactive?: boolean;
  pinned?: boolean;
  onClose?: () => void;
  onPopoverEnter?: () => void;
  onPopoverLeave?: () => void;
}) {
  // Offset the popover so it doesn't sit on top of the trigger. Clamp
  // to viewport so cells in the right column / bottom row don't push it
  // off-screen.
  const GAP = 6;
  const PAD = 8;
  const maxW = 280;
  const estimatedH = Math.min(360, 56 + events.length * 22);
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1920;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 1080;

  // Default: popover sits just below the cell, left-aligned with it.
  let left = cellLeft;
  let top = cellBottom + GAP;

  // Right-overflow → shift left only by the OVERFLOW amount (not
  // right-aligning to the cell's right edge). Right-aligning made the
  // popover land on the 3rd-last column visually because the popover
  // is wider than a cell; a small viewport-clamping shift keeps it
  // attached to the originating cell.
  const overflow = (left + maxW) - (vw - PAD);
  if (overflow > 0) {
    left = Math.max(PAD, left - overflow);
  }
  // Bottom-overflow → flip above the cell.
  let placeAbove = false;
  if (top + estimatedH > vh - PAD) {
    top = Math.max(PAD, cellTop - GAP - estimatedH);
    placeAbove = true;
  }

  // Arrow position — points at the source cell's center. Computed in
  // popover-local coordinates so the arrow stays glued to the cell
  // even when the popover shifts left to avoid right-overflow. Clamped
  // so the arrow never sits outside the popover's visible area.
  const cellCenter = (cellLeft + cellRight) / 2;
  const arrowX = Math.max(14, Math.min(maxW - 14, cellCenter - left));
  return (
    <div
      className={`cal-hover-tooltip${pinned ? ' cal-hover-tooltip-pinned' : ''}${placeAbove ? ' cal-hover-tooltip-above' : ''}`}
      style={{
        left, top, maxWidth: maxW,
        // CSS custom prop drives the arrow ::after positioning so it
        // always points at the source cell, even when the popover
        // shifted left to fit the viewport.
        '--cal-arrow-x': `${arrowX}px`,
      } as React.CSSProperties & { '--cal-arrow-x': string }}
      role={interactive ? 'dialog' : undefined}
      aria-label={interactive ? `Day ${day} events` : undefined}
      onClick={e => e.stopPropagation()}
      onMouseDown={e => e.stopPropagation()}
      onMouseEnter={onPopoverEnter}
      onMouseLeave={onPopoverLeave}
    >
      <div className="cal-hover-header">
        <span>Day {day} · {events.length} event{events.length === 1 ? '' : 's'}</span>
        {interactive && onClose && (
          <button
            className="cal-hover-close"
            onClick={onClose}
            aria-label="Close"
            type="button"
          >×</button>
        )}
      </div>
      <div className="cal-hover-list">
        {events.map(ev => {
          const cancelled = ev.isCancelled || /^(canceled|cancelled):\s*/i.test(ev.subject || '');
          const color = cancelled ? '#dc2626' : (EVENT_TYPE_COLORS[ev.eventType] || '#16a34a');
          const isChecked = selectedItems.has(ev.id);
          const when = ev.start
            ? fmtLocalTime(ev.start, { hour: 'numeric', minute: '2-digit' })
            : '';
          const title = calEventTitle(ev.subject);
          return (
            <div key={ev.id} className={`cal-hover-row${isChecked ? ' checked' : ''}${cancelled ? ' cancelled' : ''}`}>
              <input
                type="checkbox"
                className="cal-hover-check"
                checked={isChecked}
                onChange={() => onItemCheck(ev.id)}
                onClick={e => e.stopPropagation()}
                aria-label={when ? `Select ${title} at ${when}` : `Select ${title}`}
              />
              <span className="cal-hover-dot" style={{ background: color }} />
              {/* The subject is the affordance that opens the detail —
                  the checkbox keeps owning selection, so ticking an
                  event never pops a modal over the grid. */}
              <button
                type="button"
                className="cal-hover-subject cal-hover-subject-btn"
                title={title}
                onClick={(e) => { e.stopPropagation(); onOpenDetail?.(ev); }}
              >
                {cancelled && <span className="cal-day-event-tag" style={{ marginRight: 6 }}>Cancelled</span>}
                {title}
              </button>
              {when && <span className="cal-hover-time">{when}</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
