import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, CalendarDays, CalendarPlus, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Copy, ExternalLink, Link2, Pencil, Plus, Trash2, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import { api, getApiErrorMessage } from '../api/client.js';
import { useAuth } from '../auth/AuthProvider.jsx';
import Brand from '../components/Brand.jsx';

const CATEGORIES = [
  { key: 'event', label: 'Office events' },
  { key: 'rice', label: 'Rice' },
  { key: 'crop', label: 'Crops' },
  { key: 'livestock', label: 'Livestock health' },
];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const EVENT_TYPES = ['meeting', 'training', 'seed distribution', 'field visit', 'vaccination drive', 'other'];
const DURATIONS = [
  { value: '30', label: '30 minutes' },
  { value: '60', label: '1 hour' },
  { value: '120', label: '2 hours' },
  { value: '180', label: '3 hours' },
  { value: '240', label: 'Half day (4 hours)' },
  { value: '480', label: 'Whole day (8 hours)' },
  { value: 'custom', label: 'Custom end date and time' },
  { value: 'none', label: 'No set end time' },
];
const emptyDraft = (day) => ({ title: '', description: '', eventType: 'meeting', date: day, time: '08:00', duration: '60', endsAt: '', barangayId: '' });
const SCOPE_TEXT = {
  cao_admin: 'Showing every barangay.',
  cao_staff: 'Showing every barangay.',
  barangay_personnel: 'Showing your barangay and city-wide events.',
  farmer: 'Showing your own farm records and events for your barangay.',
};

const pad = (value) => String(value).padStart(2, '0');
const toKey = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const fromKey = (key) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d); };
const parseLocal = (value) => new Date(String(value).replace(' ', 'T'));

function categoryOf(item) {
  if (item.source !== 'system') return 'event';
  const id = String(item.id);
  if (id.startsWith('rice-')) return 'rice';
  if (id.startsWith('crop-')) return 'crop';
  return 'livestock';
}

// "Add to Google Calendar" uses Google's public event template link:
// free, no Google sign-in for the system, and nothing is stored by Google
// until the user presses Save in their own calendar.
function googleEventLink(item) {
  const compact = (value) => value.replace(/[-:]/g, '').replace(' ', 'T').slice(0, 15);
  let dates;
  if (item.all_day) {
    const day = fromKey(item.starts_at.slice(0, 10));
    const next = new Date(day); next.setDate(next.getDate() + 1);
    dates = `${toKey(day).replace(/-/g, '')}/${toKey(next).replace(/-/g, '')}`;
  } else {
    const start = parseLocal(item.starts_at);
    const end = item.ends_at ? parseLocal(item.ends_at) : new Date(start.getTime() + 60 * 60 * 1000);
    const local = (date) => compact(`${toKey(date)} ${pad(date.getHours())}:${pad(date.getMinutes())}:00`);
    dates = `${local(start)}/${local(end)}`;
  }
  const details = [item.description, item.barangay_name ? `Barangay: ${item.barangay_name}` : '', 'From AGRI-TRACK'].filter(Boolean).join('\n');
  const params = new URLSearchParams({ action: 'TEMPLATE', text: item.title, dates, details, ctz: 'Asia/Manila' });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

export default function CalendarPage() {
  const { user } = useAuth();
  const canManage = ['cao_admin', 'cao_staff', 'barangay_personnel'].includes(user.role);
  const canSelectBarangay = ['cao_admin', 'cao_staff'].includes(user.role);
  const todayKey = toKey(new Date());

  const [events, setEvents] = useState([]);
  const [barangays, setBarangays] = useState([]);
  const [month, setMonth] = useState(() => { const now = new Date(); return new Date(now.getFullYear(), now.getMonth(), 1); });
  const [selectedDay, setSelectedDay] = useState(todayKey);
  const [visible, setVisible] = useState(() => new Set(CATEGORIES.map((item) => item.key)));
  const [menu, setMenu] = useState(null);
  const [draft, setDraft] = useState(null);
  const [showUpcoming, setShowUpcoming] = useState(false);
  const [showSync, setShowSync] = useState(false);
  const [feedUrl, setFeedUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savingFeed, setSavingFeed] = useState(false);
  const [error, setError] = useState('');

  // A silent reload refreshes the data in the background without clearing
  // or covering what is already on screen.
  const loadData = useCallback(async (silent = false) => {
    setError('');
    if (!silent) setLoading(true);
    try {
      const response = await api.get('/api/calendar');
      setEvents(response.data.data);
      if (canManage && !silent) {
        const barangayResponse = await api.get('/api/barangays');
        setBarangays(barangayResponse.data.data);
      }
    } catch (requestError) {
      setError(getApiErrorMessage(requestError));
    } finally {
      setLoading(false);
    }
  }, [canManage]);
  useEffect(() => { loadData(); }, [loadData]);

  const byDay = useMemo(() => {
    const map = new Map();
    for (const item of events) {
      if (!visible.has(categoryOf(item))) continue;
      const key = String(item.starts_at).slice(0, 10);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(item);
    }
    for (const list of map.values()) list.sort((a, b) => String(a.starts_at).localeCompare(String(b.starts_at)));
    return map;
  }, [events, visible]);

  const cells = useMemo(() => {
    const start = new Date(month);
    start.setDate(1 - start.getDay());
    return Array.from({ length: 42 }, (_, index) => { const day = new Date(start); day.setDate(start.getDate() + index); return day; });
  }, [month]);

  const upcoming = useMemo(() => {
    const end = new Date(); end.setDate(end.getDate() + 30);
    const endKey = toKey(end);
    return [...byDay.entries()].filter(([key]) => key >= todayKey && key <= endKey).sort(([a], [b]) => a.localeCompare(b))
      .flatMap(([, list]) => list).slice(0, 12);
  }, [byDay, todayKey]);

  function moveMonth(step) { setMonth((current) => new Date(current.getFullYear(), current.getMonth() + step, 1)); }
  function goToday() { const now = new Date(); setMonth(new Date(now.getFullYear(), now.getMonth(), 1)); setSelectedDay(todayKey); }
  function toggle(key) { setVisible((current) => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next; }); }
  function openDraft(day) { setMenu(null); setSelectedDay(day); setDraft(emptyDraft(day)); }

  // Edit opens the same form, filled in from the event.
  function openEdit(item) {
    setMenu(null);
    const date = String(item.starts_at).slice(0, 10);
    const time = String(item.starts_at).slice(11, 16);
    let duration = 'none';
    let endsAt = '';
    if (item.ends_at) {
      const minutes = Math.round((parseLocal(item.ends_at) - parseLocal(item.starts_at)) / 60000);
      duration = DURATIONS.some((option) => option.value === String(minutes)) ? String(minutes) : 'custom';
      endsAt = String(item.ends_at).slice(0, 16).replace(' ', 'T');
    }
    setDraft({ id: item.id, title: item.title, description: item.description || '', eventType: item.event_type || 'meeting', date, time, duration, endsAt, barangayId: item.barangay_id ? String(item.barangay_id) : '' });
  }

  async function deleteEvent(item) {
    setMenu(null);
    if (!window.confirm(`Delete "${item.title}"? It will be removed from everyone's calendar and from Google Calendar sync.`)) return;
    try {
      await api.delete(`/api/calendar/events/${item.id}`);
      setEvents((current) => current.filter((event) => !(event.source !== 'system' && String(event.id) === String(item.id))));
      setDraft(null);
      toast.success('Event deleted.');
      loadData(true);
    } catch (requestError) {
      toast.error(getApiErrorMessage(requestError));
    }
  }

  // Right-click (or the keyboard menu key) on a day opens a small menu for that date.
  function openMenu(event, key) {
    event.preventDefault();
    setSelectedDay(key);
    const width = 220;
    const height = canManage ? 150 : 120;
    // The keyboard menu key reports no pointer position; open beside the day instead.
    const box = event.currentTarget.getBoundingClientRect();
    const x = event.clientX || box.left + box.width / 2;
    const y = event.clientY || box.top + box.height / 2;
    setMenu({
      day: key,
      x: Math.max(8, Math.min(x, window.innerWidth - width - 8)),
      y: Math.max(8, Math.min(y, window.innerHeight - height - 8)),
    });
  }

  useEffect(() => {
    if (!menu && !draft && !showSync) return undefined;
    const onKey = (event) => { if (event.key === 'Escape') { setMenu(null); setDraft(null); setShowSync(false); } };
    const closeMenu = () => setMenu(null);
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', closeMenu, true);
    window.addEventListener('resize', closeMenu);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', closeMenu, true);
      window.removeEventListener('resize', closeMenu);
    };
  }, [menu, draft, showSync]);

  function draftEnd(current) {
    if (current.duration === 'none') return null;
    if (current.duration === 'custom') return current.endsAt || null;
    const end = parseLocal(`${current.date}T${current.time}`);
    end.setMinutes(end.getMinutes() + Number(current.duration));
    return `${toKey(end)}T${pad(end.getHours())}:${pad(end.getMinutes())}`;
  }

  async function createEvent(event) {
    event.preventDefault();
    const startsAt = `${draft.date}T${draft.time}`;
    const endsAt = draftEnd(draft);
    if (endsAt && endsAt < startsAt) { toast.error('The event must end after it starts.'); return; }
    setSaving(true);
    try {
      // Barangay personnel always post to their own barangay (the server enforces it).
      const barangayId = canSelectBarangay ? (draft.barangayId ? Number(draft.barangayId) : null) : (user.barangayId ?? null);
      const body = {
        title: draft.title, description: draft.description, eventType: draft.eventType,
        startsAt, endsAt, barangayId: canSelectBarangay ? barangayId : null,
      };
      const response = draft.id
        ? await api.patch(`/api/calendar/events/${draft.id}`, body)
        : await api.post('/api/calendar', body);
      // Show the new event at once, on its own month and day, then refresh
      // quietly from the server so the list stays authoritative.
      const saved = {
        id: response.data.data.id,
        barangay_id: barangayId,
        title: draft.title,
        description: draft.description,
        event_type: draft.eventType,
        starts_at: `${draft.date} ${draft.time}:00`,
        ends_at: endsAt ? `${endsAt.replace('T', ' ')}:00` : null,
        barangay_name: barangays.find((item) => Number(item.id) === Number(barangayId))?.name || (barangayId ? null : 'All barangays'),
        can_edit: true,
      };
      setEvents((current) => [...current.filter((item) => !(draft.id && item.source !== 'system' && String(item.id) === String(draft.id))), saved]);
      setVisible((current) => new Set([...current, 'event']));
      const day = fromKey(draft.date);
      setMonth(new Date(day.getFullYear(), day.getMonth(), 1));
      setSelectedDay(draft.date);
      setDraft(null);
      toast.success(draft.id ? 'Event updated.' : 'Calendar event created.');
      loadData(true);
    } catch (requestError) {
      toast.error(getApiErrorMessage(requestError));
    } finally {
      setSaving(false);
    }
  }

  async function createFeed() {
    setSavingFeed(true);
    try {
      const response = await api.post('/api/calendar/feed-token');
      // Keep the API base path (for example "/public" on Render), not just its origin.
      const apiBase = new URL(api.defaults.baseURL || '/', window.location.href);
      const basePath = apiBase.pathname.replace(/\/+$/, '');
      setFeedUrl(new URL(`${basePath}/api/calendar/feed/${response.data.data.token}.ics`, apiBase.origin).href);
      toast.success('Private calendar link created. Any older link no longer works.');
    } catch (requestError) {
      toast.error(getApiErrorMessage(requestError));
    } finally {
      setSavingFeed(false);
    }
  }

  async function revokeFeed() {
    if (!window.confirm('Stop sharing this calendar? Google Calendar will stop receiving updates.')) return;
    setSavingFeed(true);
    try {
      await api.delete('/api/calendar/feed-token');
      setFeedUrl('');
      toast.success('Calendar sync turned off.');
    } catch (requestError) {
      toast.error(getApiErrorMessage(requestError));
    } finally {
      setSavingFeed(false);
    }
  }

  async function copyFeed() {
    try { await navigator.clipboard.writeText(feedUrl); toast.success('Link copied.'); }
    catch { toast.error('Clipboard access is unavailable. Select and copy the link manually.'); }
  }

  const googleSubscribeUrl = feedUrl ? `https://calendar.google.com/calendar/render?cid=${encodeURIComponent(feedUrl.replace(/^https?:/, 'webcal:'))}` : '';
  const selectedEvents = byDay.get(selectedDay) || [];
  const monthLabel = month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const timeLabel = (item) => item.all_day ? 'All day' : parseLocal(item.starts_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  const eventCard = (item, showDate = false) => (
    <li className={`cal-item cal-${categoryOf(item)}`} key={item.id}>
      <div>
        <strong>{item.title}</strong>
        <small>{showDate && `${fromKey(String(item.starts_at).slice(0, 10)).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} · `}{timeLabel(item)} · {item.barangay_name || 'All barangays'}</small>
        {item.description && <p>{item.description}</p>}
      </div>
      <div className="cal-item-actions">
        <a className="cal-google" href={googleEventLink(item)} rel="noreferrer" target="_blank" title="Add this event to your Google Calendar"><CalendarPlus size={14} /> Google</a>
        {canManage && item.can_edit && <>
          <button className="cal-google" onClick={() => openEdit(item)} type="button"><Pencil size={13} /> Edit</button>
          <button className="cal-google cal-delete" onClick={() => deleteEvent(item)} type="button"><Trash2 size={13} /> Delete</button>
        </>}
      </div>
    </li>
  );

  return (
    <main className="records-page">
      <header className="records-topbar"><Brand /><Link to={user.role === 'farmer' ? '/farmer/dashboard' : '/dashboard'} className="records-back"><ArrowLeft size={16} /> Dashboard</Link></header>
      <section className="records-content">
        <div className="records-heading">
          <div><span className="panel-kicker">SCHEDULE</span><h1>Calendar</h1><p>Office events and dates from the farm records. {SCOPE_TEXT[user.role] || ''}</p></div>
          <div className="cal-sync">
            <button aria-controls="cal-sync-panel" aria-expanded={showSync} className="records-primary secondary cal-sync-button" onClick={() => setShowSync((open) => !open)} type="button"><Link2 size={15} /> Google Calendar sync {showSync ? <ChevronUp size={14} /> : <ChevronDown size={14} />}</button>
            {showSync && <>
              <div className="cal-menu-backdrop" onClick={() => setShowSync(false)} />
              <section aria-label="Sync with Google Calendar" className="cal-sync-panel" id="cal-sync-panel">
                <div className="cal-sync-head"><h2><Link2 size={15} /> Sync with Google Calendar</h2><button aria-label="Close" className="records-text-button" onClick={() => setShowSync(false)} type="button"><X size={14} /></button></div>
                <p className="records-form-hint">Free, one-way sync. Everything on this calendar appears in your Google Calendar and keeps updating; Google refreshes every few hours. For one item right away, use its <strong>Google</strong> button. The private link works like a password.</p>
                {!feedUrl ? (
                  <div className="calendar-feed-actions">
                    <button className="records-primary" disabled={savingFeed} onClick={createFeed} type="button">{savingFeed ? 'Working…' : 'Set up sync'}</button>
                    <button className="records-text-button" disabled={savingFeed} onClick={revokeFeed} type="button">Turn off sync</button>
                  </div>
                ) : (
                  <>
                    <ol className="cal-steps">
                      <li>Press <strong>Open Google Calendar</strong>, then <strong>Add</strong>.</li>
                      <li>If Google does not ask, copy the link and use <em>Other calendars → + → From URL</em>.</li>
                    </ol>
                    <div className="calendar-feed-actions">
                      <a className="records-primary" href={googleSubscribeUrl} rel="noreferrer" target="_blank"><ExternalLink size={15} /> Open Google Calendar</a>
                      <button className="records-primary secondary" onClick={copyFeed} type="button"><Copy size={15} /> Copy link</button>
                    </div>
                    <div className="calendar-feed-link"><input aria-label="Private calendar link" readOnly value={feedUrl} /></div>
                    <button className="records-text-button" disabled={savingFeed} onClick={revokeFeed} type="button">Turn off sync</button>
                  </>
                )}
              </section>
            </>}
          </div>
        </div>
        {error && <div className="records-error" role="alert">{error}<button onClick={() => loadData()} type="button">Retry</button></div>}
        <p className="records-form-hint cal-tip">{canManage ? 'Right-click a date to add an event on it, or to edit or delete that day\'s events. You can also edit or delete an event from the day list.' : 'Right-click a date to view its schedule.'}</p>

        {menu && <>
          <div className="cal-menu-backdrop" onClick={() => setMenu(null)} onContextMenu={(event) => { event.preventDefault(); setMenu(null); }} />
          <div className="cal-menu" role="menu" style={{ left: menu.x, top: menu.y }}>
            <div className="cal-menu-title">{fromKey(menu.day).toLocaleDateString(undefined, { weekday: 'short', month: 'long', day: 'numeric', year: 'numeric' })}</div>
            {canManage && <button autoFocus onClick={() => openDraft(menu.day)} role="menuitem" type="button"><Plus size={14} /> Add event on this date</button>}
            {canManage && (byDay.get(menu.day) || []).filter((item) => item.can_edit && item.source !== 'system').slice(0, 4).map((item) => (
              <button key={`edit-${item.id}`} onClick={() => openEdit(item)} role="menuitem" type="button"><Pencil size={14} /> Edit “{item.title.length > 26 ? `${item.title.slice(0, 26)}…` : item.title}”</button>
            ))}
            <button autoFocus={!canManage} onClick={() => { setSelectedDay(menu.day); setMenu(null); }} role="menuitem" type="button"><CalendarDays size={14} /> View this day</button>
            <button onClick={() => setMenu(null)} role="menuitem" type="button"><X size={14} /> Cancel</button>
          </div>
        </>}

        {draft && <div className="cal-dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setDraft(null); }}>
          <form aria-labelledby="cal-dialog-title" aria-modal="true" className="records-form cal-dialog" onSubmit={createEvent} role="dialog">
            <div className="cal-dialog-head">
              <div><h2 id="cal-dialog-title">{draft.id ? 'Edit event' : 'Add event'}</h2><p className="records-form-hint">{fromKey(draft.date).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</p></div>
              <button aria-label="Close" className="records-text-button" onClick={() => setDraft(null)} type="button"><X size={15} /></button>
            </div>
            <div className="records-form-grid">
              <label>Event type<select onChange={(event) => setDraft({ ...draft, eventType: event.target.value })} value={draft.eventType}>{EVENT_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}</select></label>
              <label>Title<input autoFocus maxLength="200" onChange={(event) => setDraft({ ...draft, title: event.target.value })} placeholder="e.g. Seed distribution" required value={draft.title} /></label>
              <label>Date<input onChange={(event) => setDraft({ ...draft, date: event.target.value })} required type="date" value={draft.date} /></label>
              <label>Start time<input onChange={(event) => setDraft({ ...draft, time: event.target.value })} required type="time" value={draft.time} /></label>
              <label>How long<select onChange={(event) => setDraft({ ...draft, duration: event.target.value })} value={draft.duration}>{DURATIONS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
              {draft.duration === 'custom'
                ? <label>Ends<input min={`${draft.date}T${draft.time}`} onChange={(event) => setDraft({ ...draft, endsAt: event.target.value })} required type="datetime-local" value={draft.endsAt} /></label>
                : <label>Ends<input readOnly value={(() => { const end = draftEnd(draft); return end ? parseLocal(end).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''; })()} /></label>}
              {canSelectBarangay && <label>Audience<select onChange={(event) => setDraft({ ...draft, barangayId: event.target.value })} value={draft.barangayId}><option value="">All barangays</option>{barangays.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
              <label className="records-wide-field">Description<input maxLength="10000" onChange={(event) => setDraft({ ...draft, description: event.target.value })} placeholder="Venue, what to bring, who should attend" value={draft.description} /></label>
            </div>
            <div className="cal-dialog-actions">
              <button className="records-primary" disabled={saving} type="submit">{saving ? 'Saving…' : draft.id ? 'Save changes' : 'Save event'}</button>
              {draft.id && <button className="records-primary secondary cal-delete" onClick={() => deleteEvent(draft)} type="button"><Trash2 size={14} /> Delete</button>}
              <button className="records-primary secondary" onClick={() => setDraft(null)} type="button">Cancel</button>
            </div>
          </form>
        </div>}

        <div className="cal-layout">
          <section className="dashboard-panel cal-month">
            <div className="cal-toolbar">
              <div className="cal-nav">
                <button aria-label="Previous month" onClick={() => moveMonth(-1)} type="button"><ChevronLeft size={16} /></button>
                <h2>{monthLabel}</h2>
                <button aria-label="Next month" onClick={() => moveMonth(1)} type="button"><ChevronRight size={16} /></button>
                <button className="cal-today" onClick={goToday} type="button">Today</button>
              </div>
              <div className="cal-filters" role="group" aria-label="Show categories">
                {CATEGORIES.map((item) => <button aria-pressed={visible.has(item.key)} className={`cal-filter cal-${item.key}`} key={item.key} onClick={() => toggle(item.key)} type="button"><span />{item.label}</button>)}
              </div>
            </div>
            <div className="cal-grid" role="grid" aria-label={monthLabel}>
              {WEEKDAYS.map((day) => <div className="cal-weekday" key={day} role="columnheader">{day}</div>)}
              {cells.map((day) => {
                const key = toKey(day);
                const list = byDay.get(key) || [];
                const classes = ['cal-cell'];
                if (day.getMonth() !== month.getMonth()) classes.push('outside');
                if (key === todayKey) classes.push('today');
                if (key === selectedDay) classes.push('selected');
                return (
                  <button aria-label={`${day.toDateString()}, ${list.length} item${list.length === 1 ? '' : 's'}`} className={classes.join(' ')} key={key} onClick={() => setSelectedDay(key)} onContextMenu={(event) => openMenu(event, key)} role="gridcell" type="button">
                    <span className="cal-date">{day.getDate()}</span>
                    {list.slice(0, 3).map((item) => <span className={`cal-chip cal-${categoryOf(item)}`} key={item.id}>{item.title}</span>)}
                    {list.length > 3 && <span className="cal-more">+{list.length - 3} more</span>}
                  </button>
                );
              })}
            </div>
            {loading && <p className="records-form-hint">Loading calendar…</p>}
          </section>

          <aside className="cal-side">
            <section className="dashboard-panel">
              <div className="panel-title-row"><div><span className="panel-kicker">SELECTED DAY</span><h2><CalendarDays size={16} /> {fromKey(selectedDay).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</h2></div></div>
              <ul className="cal-list">{selectedEvents.length === 0 ? <li className="cal-empty">Nothing scheduled.</li> : selectedEvents.map((item) => eventCard(item))}</ul>
            </section>
            <section className="dashboard-panel">
              <div className="panel-title-row">
                <div><span className="panel-kicker">NEXT 30 DAYS</span><h2>Upcoming <span className="activity-count cal-count">{upcoming.length}</span></h2></div>
                <button aria-controls="cal-upcoming" aria-expanded={showUpcoming} className="records-primary secondary cal-toggle" disabled={upcoming.length === 0} onClick={() => setShowUpcoming((open) => !open)} type="button">{showUpcoming ? <><ChevronUp size={14} /> Hide</> : <><ChevronDown size={14} /> View</>}</button>
              </div>
              {upcoming.length === 0 ? <p className="cal-empty cal-collapsed-note">No upcoming items.</p>
                : showUpcoming ? <ul className="cal-list cal-upcoming" id="cal-upcoming">{upcoming.map((item) => eventCard(item, true))}</ul>
                  : <p className="cal-empty cal-collapsed-note">{upcoming.length} item{upcoming.length === 1 ? '' : 's'} in the next 30 days. Next: {upcoming[0].title}, {fromKey(String(upcoming[0].starts_at).slice(0, 10)).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}.</p>}
            </section>
          </aside>
        </div>

      </section>
    </main>
  );
}
