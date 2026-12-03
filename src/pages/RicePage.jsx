import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Check, ChevronDown, ChevronUp, ClipboardList, RefreshCw, Search, Sprout, Wheat, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import { api, getApiErrorMessage } from '../api/client.js';
import { useAuth } from '../auth/AuthProvider.jsx';
import Brand from '../components/Brand.jsx';

const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const emptyPlanting = { farmerId: '', farmId: '', riceVarietyId: '', plantingDate: today, areaHectares: '', season: '', notes: '' };

// What each growth stage means and what the farm should watch for.
const STAGE_GUIDE = {
  1: { name: 'Seedling', meaning: 'The seed sprouts and grows its first leaves and roots. Lasts about the first three weeks.', watch: 'Keep the water shallow. Guard against golden apple snails (kuhol), birds and rats, and replant missing hills.' },
  2: { name: 'Tillering', meaning: 'The plant sends out side shoots called tillers. More healthy tillers means more grain heads later.', watch: 'Main time for fertilizer top-dressing and weeding.' },
  3: { name: 'Booting', meaning: 'The grain head (panicle) forms inside the stem, which swells like a boot.', watch: 'Keep the field flooded. Lack of water now cuts the yield the most.' },
  4: { name: 'Heading', meaning: 'The grain heads come out of the stem and flower. Each flower is pollinated to become a grain.', watch: 'Keep water steady and avoid spraying during the morning flowering hours.' },
  5: { name: 'Ripening', meaning: 'The grains fill up: milky, then soft dough, then hard. The field turns from green to golden.', watch: 'Watch for rice bugs (atangya) at the milky stage. Drain the field 1 to 2 weeks before harvest.' },
  6: { name: 'Ready for harvest', meaning: 'Mature: about 80 to 85% of the grains are golden and hard.', watch: 'Harvest soon to avoid grain falling off, then record the harvest so production totals update.' },
};
const STAGE_COLORS = { 1: '#9cc47a', 2: '#5f9a3c', 3: '#3f7a4d', 4: '#c9a227', 5: '#d08a1e', 6: '#9b5f16' };

// Plain-language meaning of the parts of a Philippine rice variety name.
function explainVariety(variety) {
  const name = variety.name || '';
  const text = `${name} ${variety.description || ''}`.toLowerCase();
  const parts = [];
  if (/^nsic/i.test(name)) parts.push(['NSIC', 'Approved for release by the National Seed Industry Council, the government body that tests and approves new varieties.']);
  if (/^psb/i.test(name)) parts.push(['PSB', 'Approved by the Philippine Seed Board, the older name of the NSIC. This is an older variety.']);
  const code = name.match(/\bRc\s?(\d+)/i);
  if (code) parts.push([`Rc ${code[1]}`, `"Rc" means rice; ${code[1]} is its registration number.`]);
  const local = name.match(/\(([^)]+)\)/);
  if (local) {
    const nick = local[1];
    let meaning = 'Its common local name, used by farmers and seed sellers.';
    if (/tubigan/i.test(nick)) meaning = '"Tubigan" varieties are bred for irrigated lowland fields (tubig = water).';
    else if (/sahod ulan/i.test(nick)) meaning = '"Sahod Ulan" varieties are bred for rainfed fields.';
    else if (/salinas/i.test(nick)) meaning = '"Salinas" varieties tolerate salty (coastal) fields.';
    else if (/katihan/i.test(nick)) meaning = '"Katihan" varieties are for upland (dry) fields.';
    else if (/mestizo/i.test(nick)) meaning = '"Mestizo" varieties are hybrids.';
    parts.push([nick, meaning]);
  }
  if (text.includes('hybrid') || text.includes('mestizo')) parts.push(['Hybrid', 'High-yielding, but new seed must be bought every season.']);
  else if (text.includes('inbred')) parts.push(['Inbred', 'Good seeds can be kept from the harvest and replanted for a few seasons.']);
  return parts;
}

const fmt = (date) => (date ? new Date(`${date}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '—');
const fmtShort = (date) => (date ? new Date(`${date}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '—');

function StageBar({ stage }) {
  const total = stage.totalDays || 1;
  const steps = stage.timeline.slice(0, 5);
  return (
    <div className="rice-stagebar" aria-label={`Day ${stage.day} of ${total}, ${stage.name}`}>
      {steps.map((step, index) => {
        const end = stage.timeline[index + 1].startDay;
        const width = ((end - step.startDay) / total) * 100;
        const state = stage.day >= end ? 'done' : stage.id === step.id ? 'current' : 'upcoming';
        return <span className={`rice-stagebar-seg ${state}`} key={step.id} style={{ width: `${width}%`, '--seg': STAGE_COLORS[step.id] }} title={`${step.name}: day ${step.startDay} to ${end - 1} (${fmtShort(step.date)})`} />;
      })}
      <i className="rice-stagebar-today" style={{ left: `${Math.min(100, stage.progress)}%` }} />
    </div>
  );
}

function PlantingCard({ item, onReport }) {
  const [open, setOpen] = useState(false);
  const stage = item.estimated_stage;
  if (!stage) return null;
  const guide = STAGE_GUIDE[stage.id] || null;
  const harvestDue = stage.daysToMaturity <= 0;
  return (
    <article className={`rice-card${harvestDue ? ' due' : ''}`}>
      <header className="rice-card-head">
        <div>
          <strong>{item.farmer_name}</strong>
          <small>{item.farm_name || `Farm ${item.farm_id}`} · {item.barangay_name}{item.area_hectares ? ` · ${Number(item.area_hectares).toLocaleString()} ha` : ''}</small>
        </div>
        <span className="rice-stage-pill" style={{ '--seg': STAGE_COLORS[stage.id] || '#8a9387' }}>{stage.name}</span>
      </header>

      <div className="rice-seed-chip" title="Seed variety planted"><Sprout size={12} /> {item.variety_name} <em>{item.growth_duration_days} days</em></div>

      <div className="rice-daycount">
        <span><b>Day {stage.day}</b> of {stage.totalDays}</span>
        <span>{harvestDue ? <b className="rice-due">Due for harvest{stage.daysToMaturity < 0 ? ` (${-stage.daysToMaturity} days past)` : ''}</b> : <><b>{stage.daysToMaturity}</b> days to harvest</>}</span>
      </div>
      <StageBar stage={stage} />

      {guide && <p className="rice-card-meaning">{guide.meaning}</p>}
      <dl className="rice-card-facts">
        <div><dt>Planted</dt><dd>{fmt(item.planting_date)}</dd></div>
        <div><dt>Next stage</dt><dd>{stage.next ? <>{stage.next.name} in {stage.next.inDays} {stage.next.inDays === 1 ? 'day' : 'days'} <small>({fmtShort(stage.next.date)})</small></> : 'Harvest now'}</dd></div>
        <div><dt>Expected harvest</dt><dd>{fmt(item.expected_maturity_date)}</dd></div>
        <div><dt>Field report</dt><dd>{item.latest_report ? <>{item.latest_report.stage} <small>({fmtShort(item.latest_report.observed_on)}, approved)</small></> : 'None yet'}{item.pending_reports > 0 && <small className="rice-pending"> · {item.pending_reports} waiting review</small>}</dd></div>
      </dl>

      <div className="rice-card-actions">
        <button className="records-text-button" onClick={() => setOpen((value) => !value)} type="button">{open ? <ChevronUp size={14} /> : <ChevronDown size={14} />} {open ? 'Hide' : 'Stage'} schedule</button>
        <button className="records-text-button" onClick={() => onReport(item)} type="button"><ClipboardList size={14} /> Report stage</button>
      </div>
      {open && <ol className="rice-timeline">
        {stage.timeline.map((step, index) => {
          const end = stage.timeline[index + 1]?.startDay;
          const state = stage.id > step.id ? 'done' : stage.id === step.id ? 'current' : 'upcoming';
          return (
            <li className={state} key={step.id} style={{ '--seg': STAGE_COLORS[step.id] }}>
              <span className="rice-timeline-dot" />
              <div>
                <strong>{step.name}</strong> <small>{fmt(step.date)} · day {step.startDay}{end ? `–${end - 1}` : '+'}{state === 'current' ? ' · now' : ''}</small>
                {watchLine(step.id, state)}
              </div>
            </li>
          );
        })}
      </ol>}
    </article>
  );
}

function watchLine(id, state) {
  if (state === 'done') return null;
  return <p>{STAGE_GUIDE[id].watch}</p>;
}

export default function RicePage() {
  const { user } = useAuth();
  const [tab, setTab] = useState('growing');
  const [board, setBoard] = useState({ plantings: [], varieties: [], stages: [] });
  const [plantings, setPlantings] = useState([]);
  const [submissions, setSubmissions] = useState([]);
  const [farmers, setFarmers] = useState([]);
  const [farms, setFarms] = useState([]);
  const [plantingForm, setPlantingForm] = useState(emptyPlanting);
  const [showPlantingForm, setShowPlantingForm] = useState(false);
  const [plantingId, setPlantingId] = useState('');
  const [stageId, setStageId] = useState('');
  const [observedOn, setObservedOn] = useState(today);
  const [notes, setNotes] = useState('');
  const [rejectionReasons, setRejectionReasons] = useState({});
  const [query, setQuery] = useState('');
  const [stageFilter, setStageFilter] = useState('');
  const [varietyFilter, setVarietyFilter] = useState('');
  const [barangayFilter, setBarangayFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const canReview = ['cao_admin', 'cao_staff'].includes(user.role);
  const canManagePlantings = ['cao_admin', 'cao_staff', 'barangay_personnel'].includes(user.role);
  const stages = board.stages;
  const varieties = board.varieties;

  const loadData = useCallback(async () => {
    setError('');
    setLoading(true);
    try {
      const requests = [
        api.get('/api/rice-monitoring/board'),
        api.get('/api/rice-plantings', { params: { perPage: 100 } }),
        api.get('/api/rice-monitoring', { params: { perPage: 100 } }),
      ];
      if (canManagePlantings) {
        requests.push(api.get('/api/farms'), api.get('/api/farms/options'));
      }
      const [boardResponse, plantingResponse, monitoringResponse, farmsResponse, optionsResponse] = await Promise.all(requests);
      const boardData = boardResponse.data.data;
      setBoard(boardData);
      setPlantings(plantingResponse.data.data.data);
      setSubmissions(monitoringResponse.data.data.data);
      setPlantingId((current) => current || String(boardData.plantings[0]?.id || ''));
      setStageId((current) => current || String(boardData.plantings[0]?.estimated_stage?.id || boardData.stages[0]?.id || ''));
      if (canManagePlantings) {
        setFarms(farmsResponse.data.data);
        setFarmers(optionsResponse.data.data.farmers);
      }
    } catch (requestError) {
      setError(getApiErrorMessage(requestError));
    } finally {
      setLoading(false);
    }
  }, [canManagePlantings]);

  useEffect(() => { loadData(); }, [loadData]);

  const growing = board.plantings.filter((item) => item.estimated_stage);
  const stageCounts = useMemo(() => {
    const counts = {};
    growing.forEach((item) => { const id = item.estimated_stage.id || 0; counts[id] = counts[id] || { count: 0, area: 0 }; counts[id].count += 1; counts[id].area += Number(item.area_hectares || 0); });
    return counts;
  }, [growing]);
  const barangays = useMemo(() => [...new Set(growing.map((item) => item.barangay_name))].sort(), [growing]);
  const filtered = growing.filter((item) => {
    const text = `${item.farmer_name} ${item.farm_name || ''} ${item.barangay_name} ${item.variety_name}`.toLowerCase();
    return (!query || text.includes(query.toLowerCase()))
      && (!stageFilter || String(item.estimated_stage.id || 0) === stageFilter)
      && (!varietyFilter || String(item.rice_variety_id) === varietyFilter)
      && (!barangayFilter || item.barangay_name === barangayFilter);
  }).sort((a, b) => a.estimated_stage.daysToMaturity - b.estimated_stage.daysToMaturity);
  const totalArea = growing.reduce((sum, item) => sum + Number(item.area_hectares || 0), 0);
  const dueSoon = growing.filter((item) => item.estimated_stage.daysToMaturity <= 14).length;

  function startReport(item) {
    setPlantingId(String(item.id));
    setStageId(String(item.estimated_stage?.id || 1));
    setObservedOn(today);
    setTab('reports');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function submitUpdate(event) {
    event.preventDefault();
    setSaving(true);
    try {
      await api.post('/api/rice-monitoring', {
        plantingId: Number(plantingId),
        stageId: Number(stageId),
        observedOn,
        notes: notes.trim() || null,
      });
      toast.success('Monitoring update sent for review.');
      setNotes('');
      await loadData();
    } catch (requestError) {
      toast.error(getApiErrorMessage(requestError));
    } finally {
      setSaving(false);
    }
  }

  async function createPlanting(event) {
    event.preventDefault();
    const farmer = farmers.find((item) => String(item.id) === plantingForm.farmerId);
    if (!farmer) {
      toast.error('Choose an active farmer.');
      return;
    }
    setSaving(true);
    try {
      await api.post('/api/rice-plantings', {
        ...plantingForm,
        farmerId: Number(plantingForm.farmerId),
        farmId: Number(plantingForm.farmId),
        riceVarietyId: Number(plantingForm.riceVarietyId),
        barangayId: Number(farmer.barangay_id),
        areaHectares: plantingForm.areaHectares || null,
        season: plantingForm.season.trim() || null,
        notes: plantingForm.notes.trim() || null,
      });
      toast.success('Rice planting record created. It now appears under Growing now.');
      setPlantingForm(emptyPlanting);
      setShowPlantingForm(false);
      await loadData();
    } catch (requestError) {
      toast.error(getApiErrorMessage(requestError));
    } finally {
      setSaving(false);
    }
  }

  const selectedFarmer = farmers.find((item) => String(item.id) === plantingForm.farmerId);
  const availableFarms = farms.filter((farm) => String(farm.farmer_id) === plantingForm.farmerId);
  const pendingCount = submissions.filter((item) => item.status === 'pending').length;

  async function reviewSubmission(id, status) {
    const rejectionReason = status === 'rejected' ? (rejectionReasons[id] || '').trim() : '';
    if (status === 'rejected' && !rejectionReason) {
      toast.error('Enter a reason before rejecting this update.');
      return;
    }
    try {
      await api.patch(`/api/rice-monitoring/${id}`, { status, rejectionReason });
      toast.success(status === 'approved' ? 'Monitoring update approved.' : 'Monitoring update rejected.');
      await loadData();
    } catch (requestError) {
      toast.error(getApiErrorMessage(requestError));
    }
  }

  const tabs = [
    ['growing', `Growing now (${growing.length})`],
    ['seeds', 'Seed types & stages'],
    ['reports', `Field reports${pendingCount ? ` (${pendingCount} to review)` : ''}`],
    ['records', 'All planting records'],
  ];

  return (
    <main className="records-page">
      <header className="records-topbar">
        <Brand />
        <Link to={user.role === 'farmer' ? '/farmer/dashboard' : '/dashboard'} className="records-back">
          <ArrowLeft size={16} /> Dashboard
        </Link>
      </header>
      <section className="records-content">
        <div className="records-heading">
          <div>
            <span className="panel-kicker">RICE PRODUCTION</span>
            <h1>Rice monitoring</h1>
            <p>Every rice field that is planted now, how many days it has grown, its stage, and when it will be ready for harvest.</p>
          </div>
          <button className="records-primary" disabled={loading} onClick={loadData} type="button">
            <RefreshCw size={15} /> Refresh
          </button>
        </div>

        {error && <div className="records-error" role="alert">{error}<button onClick={loadData} type="button">Retry</button></div>}

        <div className="presentation-tabs" role="tablist" aria-label="Rice monitoring sections">
          {tabs.map(([key, label]) => <button aria-selected={tab === key} className={`presentation-tab${tab === key ? ' selected' : ''}`} key={key} onClick={() => setTab(key)} role="tab" type="button">{label}</button>)}
        </div>

        {tab === 'growing' && <>
          <div className="rice-summary">
            <div className="rice-summary-total"><span>Fields growing</span><strong>{growing.length}</strong><small>{totalArea ? `${totalArea.toLocaleString(undefined, { maximumFractionDigits: 2 })} ha` : '—'} · {dueSoon} ready within 14 days</small></div>
            {[1, 2, 3, 4, 5, 6].map((id) => (
              <button aria-pressed={stageFilter === String(id)} className={`rice-summary-stage${stageFilter === String(id) ? ' active' : ''}`} key={id} onClick={() => setStageFilter((value) => (value === String(id) ? '' : String(id)))} style={{ '--seg': STAGE_COLORS[id] }} type="button">
                <span>{STAGE_GUIDE[id].name}</span><strong>{stageCounts[id]?.count || 0}</strong><small>{stageCounts[id]?.area ? `${stageCounts[id].area.toLocaleString(undefined, { maximumFractionDigits: 2 })} ha` : 'fields'}</small>
              </button>
            ))}
          </div>

          <div className="records-toolbar rice-filters">
            <label className="records-search"><Search size={14} /><input aria-label="Search fields" onChange={(event) => setQuery(event.target.value)} placeholder="Search farmer, farm, barangay or seed" value={query} /></label>
            {barangays.length > 1 && <select aria-label="Barangay" onChange={(event) => setBarangayFilter(event.target.value)} value={barangayFilter}>
              <option value="">All barangays</option>
              {barangays.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>}
            <select aria-label="Seed variety" onChange={(event) => setVarietyFilter(event.target.value)} value={varietyFilter}>
              <option value="">All seed varieties</option>
              {varieties.map((variety) => <option key={variety.id} value={variety.id}>{variety.name}</option>)}
            </select>
            <span>{filtered.length} of {growing.length} fields · soonest harvest first</span>
          </div>

          {loading ? <p className="records-empty">Loading rice fields…</p>
            : growing.length === 0 ? <p className="records-empty"><Sprout size={20} /> No rice is planted right now. Plantings recorded on the Farm map appear here automatically.</p>
              : filtered.length === 0 ? <p className="records-empty">No fields match these filters.</p>
                : <div className="rice-board">{filtered.map((item) => <PlantingCard item={item} key={item.id} onReport={startReport} />)}</div>}
          <p className="records-note"><Sprout size={14} /> Stages are estimated every day from the planting date and the seed's growth days. Booting starts about 65 days before harvest, heading about 30 and ripening about 20, because these stages take about the same time in every variety; only the tillering period changes. Field reports confirm what is seen on the farm.</p>
        </>}

        {tab === 'seeds' && <>
          <h2 className="rice-section-title">Seed types planted in Calapan</h2>
          <div className="rice-seed-grid">
            {varieties.map((variety) => {
              const planted = growing.filter((item) => Number(item.rice_variety_id) === Number(variety.id));
              const area = planted.reduce((sum, item) => sum + Number(item.area_hectares || 0), 0);
              const days = variety.stage_days || {};
              return (
                <article className="rice-seed-card" key={variety.id}>
                  <header><Wheat size={16} /><div><strong>{variety.name}</strong><small>{variety.growth_duration_days} days from planting to harvest</small></div></header>
                  {variety.description && <p>{variety.description}</p>}
                  <dl className="rice-seed-parts">{explainVariety(variety).map(([term, meaning]) => <div key={term}><dt>{term}</dt><dd>{meaning}</dd></div>)}</dl>
                  <div className="rice-seed-schedule">
                    {[1, 2, 3, 4, 5, 6].map((id) => <span key={id} style={{ '--seg': STAGE_COLORS[id] }}><b>{STAGE_GUIDE[id].name}</b> day {days[id] ?? '—'}</span>)}
                  </div>
                  <small className="rice-seed-count">Growing now: {planted.length} {planted.length === 1 ? 'field' : 'fields'}{area ? `, ${area.toLocaleString(undefined, { maximumFractionDigits: 2 })} ha` : ''}</small>
                </article>
              );
            })}
          </div>

          <h2 className="rice-section-title">The six growth stages</h2>
          <ol className="rice-stage-guide">
            {[1, 2, 3, 4, 5, 6].map((id) => (
              <li key={id} style={{ '--seg': STAGE_COLORS[id] }}>
                <span className="rice-stage-num">{id}</span>
                <div><strong>{STAGE_GUIDE[id].name}</strong><p>{STAGE_GUIDE[id].meaning}</p><p className="rice-stage-watch"><b>What to watch:</b> {STAGE_GUIDE[id].watch}</p></div>
              </li>
            ))}
          </ol>
        </>}

        {tab === 'reports' && <>
          <section className="records-form rice-update-form">
            <h2>Report the stage seen on the field</h2>
            {!growing.length ? (
              <p className="rice-empty">No rice is planted in your area right now.</p>
            ) : (
              <form onSubmit={submitUpdate}>
                <div className="records-form-grid">
                  <label>Rice field
                    <select onChange={(event) => { const item = growing.find((planting) => String(planting.id) === event.target.value); setPlantingId(event.target.value); setStageId(String(item?.estimated_stage?.id || 1)); }} required value={plantingId}>
                      {growing.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.farmer_name} · {item.farm_name || `Farm ${item.farm_id}`} · {item.variety_name} (day {item.estimated_stage.day})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>Stage seen
                    <select onChange={(event) => setStageId(event.target.value)} required value={stageId}>
                      {stages.map((stage) => <option key={stage.id} value={stage.id}>{stage.name}</option>)}
                    </select>
                  </label>
                  <label>Observed on
                    <input max={today} onChange={(event) => setObservedOn(event.target.value)} required type="date" value={observedOn} />
                  </label>
                  <label>Field notes
                    <input maxLength="5000" onChange={(event) => setNotes(event.target.value)} placeholder="Optional observations" value={notes} />
                  </label>
                </div>
                <p className="rice-empty">The stage is filled in from the estimate. Change it if the field looks different.</p>
                <button className="records-primary" disabled={saving || !stages.length} type="submit">
                  <ClipboardList size={15} /> {saving ? 'Submitting…' : 'Submit for review'}
                </button>
              </form>
            )}
          </section>

          <div className="records-toolbar"><strong>Field reports</strong><span>{submissions.length} records</span></div>
          <div className="records-table-wrap">
            <table className="records-table">
              <thead><tr><th>Observation</th><th>Farmer &amp; variety</th><th>Growth stage</th><th>Notes</th><th>Status</th>{canReview && <th>Review</th>}</tr></thead>
              <tbody>
                {loading ? <tr><td className="records-empty" colSpan={canReview ? 6 : 5}>Loading rice records…</td></tr>
                  : submissions.length === 0 ? <tr><td className="records-empty" colSpan={canReview ? 6 : 5}><Sprout size={20} />No field reports yet.</td></tr>
                    : submissions.map((item) => (
                      <tr key={item.id}>
                        <td><strong>{item.observed_on}</strong><small>Submitted {new Date(item.submitted_at).toLocaleDateString()}</small></td>
                        <td><strong>{item.farmer_name}</strong><small>{item.variety_name}</small></td>
                        <td>{item.stage}</td>
                        <td>{item.notes || '—'}{item.rejection_reason && <small className="rice-rejection-note">Reason: {item.rejection_reason}</small>}</td>
                        <td><span className={`record-status ${item.status === 'approved' ? 'active' : item.status === 'rejected' ? 'inactive' : ''}`}>{item.status}</span></td>
                        {canReview && <td className="rice-review-actions">
                          {item.status === 'pending' ? (
                            <>
                              <input aria-label="Rejection reason" maxLength="1000" onChange={(event) => setRejectionReasons({ ...rejectionReasons, [item.id]: event.target.value })} placeholder="Reason if rejecting" value={rejectionReasons[item.id] || ''} />
                              <button aria-label="Approve submission" className="records-text-button" onClick={() => reviewSubmission(item.id, 'approved')} type="button"><Check size={15} /> Approve</button>
                              <button aria-label="Reject submission" className="records-text-button reject" onClick={() => reviewSubmission(item.id, 'rejected')} type="button"><X size={15} /> Reject</button>
                            </>
                          ) : <span>{item.reviewed_by_name || 'Reviewed'}</span>}
                        </td>}
                      </tr>
                    ))}
              </tbody>
            </table>
          </div>
          <p className="records-note"><Sprout size={14} /> Approval is limited to CAO Admin and CAO Staff. The farmer is notified of the result.</p>
        </>}

        {tab === 'records' && <>
          {canManagePlantings && <section className="records-form rice-update-form">
            <div className="rice-form-heading">
              <h2>Add a rice planting</h2>
              <button className="records-text-button" onClick={() => setShowPlantingForm((open) => !open)} type="button">
                {showPlantingForm ? 'Cancel' : 'Add planting'}
              </button>
            </div>
            {!showPlantingForm && <p className="rice-empty">Faster: record plantings for many farms at once on the <Link to="/map">Farm map</Link>.</p>}
            {showPlantingForm && <form onSubmit={createPlanting}>
              {varieties.length === 0 && <p className="rice-empty">No verified rice variety and maturity duration are configured. Add CAO-approved reference data before creating a planting; sample values are deliberately excluded.</p>}
              <div className="records-form-grid">
                <label>Farmer<select onChange={(event) => setPlantingForm({ ...plantingForm, farmerId: event.target.value, farmId: '' })} required value={plantingForm.farmerId}>
                  <option disabled hidden value="">Select a farmer</option>
                  {farmers.map((farmer) => <option key={farmer.id} value={farmer.id}>{farmer.first_name} {farmer.last_name} · {farmer.barangay_name}</option>)}
                </select></label>
                <label>Farm<select disabled={!plantingForm.farmerId} onChange={(event) => setPlantingForm({ ...plantingForm, farmId: event.target.value })} required value={plantingForm.farmId}>
                  <option disabled hidden value="">Select a farm</option>
                  {availableFarms.map((farm) => <option key={farm.id} value={farm.id}>{farm.farm_name || `Farm ${farm.id}`}</option>)}
                </select></label>
                <label>Seed variety<select onChange={(event) => setPlantingForm({ ...plantingForm, riceVarietyId: event.target.value })} required value={plantingForm.riceVarietyId}>
                  <option disabled hidden value="">Select a variety</option>
                  {varieties.map((variety) => <option key={variety.id} value={variety.id}>{variety.name} · {variety.growth_duration_days} days</option>)}
                </select></label>
                <label>Planting date<input max={today} onChange={(event) => setPlantingForm({ ...plantingForm, plantingDate: event.target.value })} required type="date" value={plantingForm.plantingDate} /></label>
                <label>Area (hectares)<input min="0.0001" step="0.0001" type="number" onChange={(event) => setPlantingForm({ ...plantingForm, areaHectares: event.target.value })} value={plantingForm.areaHectares} /></label>
                <label>Season<input maxLength="80" onChange={(event) => setPlantingForm({ ...plantingForm, season: event.target.value })} value={plantingForm.season} /></label>
                <label>Notes<input maxLength="5000" onChange={(event) => setPlantingForm({ ...plantingForm, notes: event.target.value })} value={plantingForm.notes} /></label>
              </div>
              {selectedFarmer && <p className="rice-empty">Barangay is taken from the farmer record: {selectedFarmer.barangay_name}.</p>}
              <button className="records-primary" disabled={saving || !varieties.length || !availableFarms.length} type="submit">{saving ? 'Saving…' : 'Create rice planting'}</button>
              {plantingForm.farmerId && !availableFarms.length && <p className="rice-empty">This farmer has no farm records. Add a farm before creating a planting.</p>}
            </form>}
          </section>}

          <div className="records-toolbar"><strong>All rice plantings</strong><span>Latest {plantings.length}, including harvested</span></div>
          <div className="records-table-wrap"><table className="records-table">
            <thead><tr><th>Planting date</th><th>Farmer &amp; variety</th><th>Farm / barangay</th><th>Area</th><th>Expected harvest</th><th>Stage</th><th>Status</th></tr></thead>
            <tbody>{loading ? <tr><td className="records-empty" colSpan="7">Loading rice plantings…</td></tr>
              : plantings.length === 0 ? <tr><td className="records-empty" colSpan="7"><Sprout size={20} />No rice planting records yet.</td></tr>
                : plantings.map((item) => <tr key={item.id}>
                  <td>{item.planting_date}</td><td><strong>{item.farmer_name}</strong><small>{item.variety_name}</small></td>
                  <td>{item.farm_name || `Farm ${item.farm_id}`}<small>{item.barangay_name}</small></td>
                  <td>{item.area_hectares ? `${Number(item.area_hectares).toLocaleString()} ha` : '—'}</td>
                  <td>{item.expected_maturity_date || '—'}</td>
                  <td>{item.estimated_stage ? <div className="map-stage"><strong>{item.estimated_stage.name}</strong><div className="map-stage-bar"><span style={{ width: `${item.estimated_stage.progress}%` }} /></div><small>{item.estimated_stage.name === 'Harvested' ? 'Harvest recorded' : item.estimated_stage.daysToMaturity > 0 ? `Day ${item.estimated_stage.day} · ${item.estimated_stage.daysToMaturity} days to harvest` : 'Due for harvest'}</small></div> : '—'}</td>
                  <td><span className={`record-status ${item.status === 'harvested' ? 'inactive' : 'active'}`}>{item.status}</span></td>
                </tr>)}
            </tbody>
          </table></div>
        </>}
      </section>
    </main>
  );
}
