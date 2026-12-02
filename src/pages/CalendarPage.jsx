import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, CalendarDays, CalendarPlus, ChevronLeft, ChevronRight, Copy, ExternalLink, Link2, Plus, X } from 'lucide-react';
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
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ title: '', description: '', eventType: 'meeting', startsAt: `${todayKey}T08:00`, endsAt: '', barangayId: '' });
  const [feedUrl, setFeedUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savingFeed, setSavingFeed] = useState(false);
  const [error, setError] = useState('');

  const loadData = useCallback(async () => {
    setError('');
    setLoading(true);
    try {
      const response = await api.get('/api/calendar');
      setEvents(response.data.data);
      if (canManage) {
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
  function openForm() { setForm((current) => ({ ...current, startsAt: `${selectedDay}T08:00`, endsAt: '' })); setShowForm(true); }

  async function createEvent(event) {
    event.preventDefault();
    setSaving(true);
    try {
      await api.post('/api/calendar', { ...form, barangayId: form.barangayId ? Number(form.barangayId) : null, endsAt: form.endsAt || null });
      toast.success('Calendar event created.');
      setForm({ title: '', description: '', eventType: 'meeting', startsAt: `${selectedDay}T08:00`, endsAt: '', barangayId: '' });
      setShowForm(false);
      await loadData();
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
      <a className="cal-google" href={googleEventLink(item)} rel="noreferrer" target="_blank" title="Add this event to your Google Calendar"><CalendarPlus size={14} /> Google</a>
    </li>
  );

  return (
    <main className="records-page">
      <header className="records-topbar"><Brand /><Link to={user.role === 'farmer' ? '/farmer/dashboard' : '/dashboard'} className="records-back"><ArrowLeft size={16} /> Dashboard</Link></header>
      <section className="records-content">
        <div className="records-heading">
          <div><span className="panel-kicker">SCHEDULE</span><h1>Calendar</h1><p>Office events and dates from the farm records. {SCOPE_TEXT[user.role] || ''}</p></div>
          {canManage && <button className="records-primary" onClick={() => (showForm ? setShowForm(false) : openForm())} type="button">{showForm ? <X size={15} /> : <Plus size={15} />} {showForm ? 'Close' : 'Add event'}</button>}
        </div>
        {error && <div className="records-error" role="alert">{error}<button onClick={loadData} type="button">Retry</button></div>}

        {showForm && <form className="records-form" onSubmit={createEvent}>
          <h2>Add a calendar event</h2>
          <div className="records-form-grid">
            <label>Title<input maxLength="200" onChange={(event) => setForm({ ...form, title: event.target.value })} required value={form.title} /></label>
            <label>Event type<select onChange={(event) => setForm({ ...form, eventType: event.target.value })} value={form.eventType}>{EVENT_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}</select></label>
            {canSelectBarangay && <label>Audience<select onChange={(event) => setForm({ ...form, barangayId: event.target.value })} value={form.barangayId}><option value="">All barangays</option>{barangays.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
            <label>Starts<input onChange={(event) => setForm({ ...form, startsAt: event.target.value })} required type="datetime-local" value={form.startsAt} /></label>
            <label>Ends<input min={form.startsAt} onChange={(event) => setForm({ ...form, endsAt: event.target.value })} type="datetime-local" value={form.endsAt} /></label>
            <label className="records-wide-field">Description<input maxLength="10000" onChange={(event) => setForm({ ...form, description: event.target.value })} value={form.description} /></label>
          </div>
          <button className="records-primary" disabled={saving} type="submit">{saving ? 'Saving…' : 'Save event'}</button>
        </form>}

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
                  <button aria-label={`${day.toDateString()}, ${list.length} item${list.length === 1 ? '' : 's'}`} className={classes.join(' ')} key={key} onClick={() => setSelectedDay(key)} role="gridcell" type="button">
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
              <div className="panel-title-row"><div><span className="panel-kicker">NEXT 30 DAYS</span><h2>Upcoming</h2></div><span className="activity-count">{upcoming.length}</span></div>
              <ul className="cal-list">{upcoming.length === 0 ? <li className="cal-empty">No upcoming items.</li> : upcoming.map((item) => eventCard(item, true))}</ul>
            </section>
          </aside>
        </div>

        <section className="records-form calendar-feed-card">
          <div><h2><Link2 size={16} /> Sync with Google Calendar</h2>
            <p className="records-form-hint">Free, one-way sync: everything on this calendar appears in your Google Calendar and keeps updating. Google refreshes subscribed calendars every few hours. To add a single item right away, use its <strong>Google</strong> button above. The private link works like a password; turn sync off at any time.</p></div>
          {!feedUrl ? (
            <div className="calendar-feed-actions">
              <button className="records-primary" disabled={savingFeed} onClick={createFeed} type="button">{savingFeed ? 'Working…' : 'Set up Google Calendar sync'}</button>
              <button className="records-text-button" disabled={savingFeed} onClick={revokeFeed} type="button">Turn off sync</button>
            </div>
          ) : (
            <>
              <ol className="cal-steps">
                <li>Press <strong>Open Google Calendar</strong>, then <strong>Add</strong> in the window that opens.</li>
                <li>If Google does not ask, copy the link and use <em>Other calendars → + → From URL</em> in Google Calendar.</li>
              </ol>
              <div className="calendar-feed-actions">
                <a className="records-primary" href={googleSubscribeUrl} rel="noreferrer" target="_blank"><ExternalLink size={15} /> Open Google Calendar</a>
                <button className="records-primary secondary" onClick={copyFeed} type="button"><Copy size={15} /> Copy link</button>
                <button className="records-text-button" disabled={savingFeed} onClick={revokeFeed} type="button">Turn off sync</button>
              </div>
              <div className="calendar-feed-link"><input aria-label="Private calendar link" readOnly value={feedUrl} /></div>
            </>
          )}
        </section>
      </section>
    </main>
  );
}
