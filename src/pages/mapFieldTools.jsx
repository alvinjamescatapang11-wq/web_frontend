import { useEffect, useMemo, useState } from 'react';
import { CalendarClock, Droplets, Layers, MapPin, PawPrint, PenLine, Sprout, Trash2, Wheat, X } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { api, getApiErrorMessage } from '../api/client.js';

const pad = (value) => String(value).padStart(2, '0');
export const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const shortDate = (value) => (value ? new Date(`${String(value).slice(0, 10)}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '—');
const hectares = (value) => (value === null || value === undefined || value === '' ? '—' : `${Number(value).toLocaleString(undefined, { maximumFractionDigits: 2 })} ha`);

// Philippine cropping seasons: plantings from October to March belong to the dry
// season that spans two years; April to September to the wet season.
export function seasonFor(dateKey) {
  const [year, month] = dateKey.split('-').map(Number);
  if (month >= 10) return `Dry season ${year}-${year + 1}`;
  if (month <= 3) return `Dry season ${year - 1}-${year}`;
  return `Wet season ${year}`;
}

/** Area of a small [lat, lng] polygon in hectares (local equirectangular projection). */
export function outlineHectares(points) {
  if (points.length < 3) return 0;
  const radius = 6371008.8;
  const lat0 = (points.reduce((sum, p) => sum + p[0], 0) / points.length) * Math.PI / 180;
  const xy = points.map(([lat, lng]) => [radius * (lng * Math.PI / 180) * Math.cos(lat0), radius * (lat * Math.PI / 180)]);
  let sum = 0;
  for (let i = 0; i < xy.length; i += 1) {
    const [x1, y1] = xy[i];
    const [x2, y2] = xy[(i + 1) % xy.length];
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) / 2 / 10000;
}

export function useReferences(enabled) {
  const [refs, setRefs] = useState({ riceVarieties: [], cropTypes: [], stages: [], livestockCategories: [] });
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    Promise.all([api.get('/api/rice-varieties'), api.get('/api/rice-stages'), api.get('/api/production/references').catch(() => null), api.get('/api/agriculture/references').catch(() => null)])
      .then(([varieties, stages, production, agriculture]) => {
        if (!active) return;
        setRefs({
          riceVarieties: varieties.data.data.filter((item) => !Number(item.is_sample) && item.growth_duration_days),
          stages: stages.data.data,
          cropTypes: production ? production.data.data.cropTypes : [],
          livestockCategories: agriculture ? agriculture.data.data.livestockCategories.filter((item) => !Number(item.is_sample)) : [],
        });
      })
      .catch(() => {});
    return () => { active = false; };
  }, [enabled]);
  return refs;
}

/** The map side panel: one farm's records and the quick actions for it. */
export function FarmPanel({ farmId, canManage, onClose, onAction, onDraw, onMovePin, onChanged, refreshKey }) {
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setError('');
    api.get(`/api/farms/${farmId}/summary`, { timeout: 60000 })
      .then((response) => { if (active) setSummary(response.data.data); })
      .catch((requestError) => { if (active) setError(getApiErrorMessage(requestError)); });
    return () => { active = false; };
  }, [farmId, refreshKey]);

  if (error) return <aside className="map-panel"><div className="map-panel-head"><strong>Farm</strong><button aria-label="Close" className="records-text-button" onClick={onClose} type="button"><X size={14} /></button></div><p className="records-error">{error}</p></aside>;
  if (!summary || Number(summary.farm.id) !== Number(farmId)) return <aside className="map-panel"><p className="records-form-hint">Loading farm…</p></aside>;

  const { farm, ricePlantings, cropPlantings, livestock, harvests, productionByYear } = summary;
  // Archiving keeps the record for the audit trail but removes it from every list.
  async function archive(path, label) {
    if (!window.confirm(`Archive ${label}? It will no longer appear in lists, maps or reports.`)) return;
    try {
      await api.delete(path);
      toast.success('Archived.');
      onChanged(path.startsWith('/api/farms/'));
    } catch (requestError) {
      toast.error(getApiErrorMessage(requestError));
    }
  }
  const activeRice = ricePlantings.filter((item) => item.status !== 'harvested' && Number(item.harvest_count) === 0);
  const activeCrops = cropPlantings.filter((item) => item.status !== 'harvested' && Number(item.harvest_count) === 0);
  return (
    <aside aria-label={`Farm ${farm.farm_name}`} className="map-panel">
      <div className="map-panel-head">
        <div><span className="panel-kicker">{farm.barangay_name}</span><h2>{farm.farm_name || `Farm ${farm.id}`}</h2><p>{farm.farmer_name}{farm.registry_number ? ` · ${farm.registry_number}` : ''}</p></div>
        <button aria-label="Close farm panel" className="records-text-button" onClick={onClose} type="button"><X size={14} /></button>
      </div>
      <dl className="map-panel-facts">
        <div><dt>Area</dt><dd>{hectares(farm.area_hectares)}{farm.boundary ? ' (from outline)' : ''}</dd></div>
        <div><dt>Tenure</dt><dd>{farm.ownership_type || '—'}</dd></div>
        <div><dt>Phone</dt><dd>{farm.phone || '—'}</dd></div>
      </dl>

      {canManage && <div className="map-quick-actions">
        <button onClick={() => onAction('rice', summary)} type="button"><Wheat size={14} /> Rice planting</button>
        <button onClick={() => onAction('crop', summary)} type="button"><Sprout size={14} /> Crop planting</button>
        <button onClick={() => onAction('harvest', summary)} type="button"><Layers size={14} /> Harvest</button>
        <button disabled={activeRice.length === 0} onClick={() => onAction('monitoring', summary)} type="button"><Droplets size={14} /> Stage report</button>
        <button onClick={() => onAction('livestock', summary)} type="button"><PawPrint size={14} /> Add animals</button>
        <button disabled={livestock.length === 0} onClick={() => onAction('health', summary)} type="button"><CalendarClock size={14} /> Animal health</button>
        <button onClick={() => onDraw(summary)} type="button"><PenLine size={14} /> {farm.boundary ? 'Redraw outline' : 'Draw outline'}</button>
        <button onClick={() => onMovePin(summary)} type="button"><MapPin size={14} /> Move pin</button>
      </div>}
      {!canManage && activeRice.length > 0 && <div className="map-quick-actions"><button onClick={() => onAction('monitoring', summary)} type="button"><Droplets size={14} /> Report crop stage</button></div>}

      <section className="map-panel-section">
        <h3><Wheat size={14} /> Rice</h3>
        {ricePlantings.length === 0 ? <p className="cal-empty">No rice plantings.</p> : ricePlantings.map((item) => (
          <div className="map-record" key={`r${item.id}`}>
            <div className="map-record-top"><strong>{item.variety_name}</strong><span>{hectares(item.area_hectares)}</span></div>
            <small>Planted {shortDate(item.planting_date)} · maturity {shortDate(item.expected_maturity_date)}</small>
            {item.estimated_stage && <div className="map-stage" title="Estimated from the planting date and the variety's growth days">
              <div className="map-stage-bar"><span style={{ width: `${item.estimated_stage.progress}%` }} /></div>
              <small>Estimated: <strong>{item.estimated_stage.name}</strong>{item.estimated_stage.daysToMaturity > 0 ? ` · ${item.estimated_stage.daysToMaturity} days to maturity` : ''}</small>
            </div>}
            {item.latest_report && <small>Last report: {item.latest_report.stage} ({item.latest_report.status}), {shortDate(item.latest_report.observedOn)}</small>}
          </div>))}
      </section>
      <section className="map-panel-section">
        <h3><Sprout size={14} /> Crops</h3>
        {cropPlantings.length === 0 ? <p className="cal-empty">No crop plantings.</p> : cropPlantings.map((item) => (
          <div className="map-record" key={`c${item.id}`}>
            <div className="map-record-top"><strong>{item.crop_name}</strong><span>{hectares(item.area_hectares)}{canManage && <button aria-label={`Archive ${item.crop_name} planting`} className="map-archive" onClick={() => archive(`/api/crop-plantings/${item.id}`, `the ${item.crop_name} planting`)} title="Archive this planting" type="button"><Trash2 size={12} /></button>}</span></div>
            <small>Planted {shortDate(item.planting_date)} · harvest {shortDate(item.expected_harvest_date)}{Number(item.harvest_count) > 0 || item.status === 'harvested' ? ' · harvested' : ''}</small>
          </div>))}
      </section>
      {livestock.length > 0 && <section className="map-panel-section">
        <h3><PawPrint size={14} /> Livestock</h3>
        {livestock.map((item) => (
          <div className="map-record" key={`l${item.id}`}>
            <div className="map-record-top"><strong>{item.category_name}</strong><span>{item.quantity} head{canManage && <button aria-label={`Archive ${item.category_name}`} className="map-archive" onClick={() => archive(`/api/livestock/${item.id}`, `the ${item.category_name} record`)} title="Archive these animals" type="button"><Trash2 size={12} /></button>}</span></div>
            {item.next_due && <small><CalendarClock size={12} /> {item.next_due.recordType} due {shortDate(item.next_due.date)}</small>}
          </div>))}
      </section>}
      <section className="map-panel-section">
        <h3><Layers size={14} /> Harvests</h3>
        {harvests.length === 0 ? <p className="cal-empty">No harvests yet.</p> : harvests.map((item) => (
          <div className="map-record compact" key={`h${item.id}`}><span>{shortDate(item.harvested_on)} · {item.commodity || 'Harvest'}</span><strong>{Number(item.quantity).toLocaleString()} {item.unit}</strong></div>))}
        {productionByYear.length > 0 && <p className="map-production">Production: {productionByYear.map((row) => `${row.year} ${Number(row.quantity).toLocaleString()} ${row.unit}`).join(' · ')}</p>}
      </section>
      {canManage && activeCrops.length + activeRice.length > 0 && <p className="records-form-hint">Tip: record the harvest from here and the season's production total updates itself.</p>}
      {canManage && <button className="records-text-button map-archive-farm" onClick={() => archive(`/api/farms/${farm.id}`, 'this farm')} type="button"><Trash2 size={12} /> Archive farm</button>}
    </aside>
  );
}

/** One dialog for every quick action launched from the map. */
export function QuickActionDialog({ action, refs, onClose, onSaved }) {
  const { type, summary, farmIds = [], farmNames = [] } = action;
  const farm = summary?.farm;
  const today = todayKey();
  const activeRice = useMemo(() => (summary?.ricePlantings || []).filter((item) => item.status !== 'harvested' && Number(item.harvest_count) === 0), [summary]);
  const activeCrops = useMemo(() => (summary?.cropPlantings || []).filter((item) => item.status !== 'harvested' && Number(item.harvest_count) === 0), [summary]);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(() => {
    if (type === 'harvest') {
      const first = activeRice[0] ? `rice:${activeRice[0].id}` : activeCrops[0] ? `crop:${activeCrops[0].id}` : '';
      return { source: first, commodity: '', harvestedOn: today, quantity: '', unit: 'kg', qualityNotes: '' };
    }
    if (type === 'monitoring') {
      const planting = activeRice[0];
      return { plantingId: planting ? String(planting.id) : '', stageId: planting?.estimated_stage?.id ? String(Math.min(planting.estimated_stage.id, 6)) : '1', observedOn: today, notes: '' };
    }
    if (type === 'livestock') return { categoryId: '', quantity: '', acquiredOn: today, notes: '' };
    if (type === 'newfarm') return { farmerId: '', farmName: '', areaHectares: '', ownershipType: 'Owner', locationDescription: '' };
    if (type === 'health') return { livestockId: summary?.livestock[0] ? String(summary.livestock[0].id) : '', recordType: 'Vaccination', description: '', administeredOn: today, nextDueOn: '', provider: 'City Veterinary Office, Calapan' };
    return { commodityId: '', plantingDate: today, expectedHarvestDate: '', areaHectares: farm?.area_hectares ? Number(farm.area_hectares) : '', season: seasonFor(today), notes: '' };
  });
  const set = (patch) => setForm((current) => ({ ...current, ...patch }));
  const isBatch = type === 'batch-rice' || type === 'batch-crop';
  const plantingType = type === 'rice' || type === 'batch-rice' ? 'rice' : 'crop';
  const variety = refs.riceVarieties.find((item) => String(item.id) === String(form.commodityId));
  const maturityPreview = variety && form.plantingDate ? (() => { const d = new Date(`${form.plantingDate}T00:00:00`); d.setDate(d.getDate() + Number(variety.growth_duration_days)); return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }); })() : null;

  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    try {
      if (isBatch) {
        const response = await api.post('/api/plantings/batch', {
          type: plantingType, farmIds, plantingDate: form.plantingDate, season: form.season, notes: form.notes,
          riceVarietyId: plantingType === 'rice' ? Number(form.commodityId) : undefined,
          cropTypeId: plantingType === 'crop' ? Number(form.commodityId) : undefined,
          expectedHarvestDate: plantingType === 'crop' ? form.expectedHarvestDate : '',
        }, { timeout: 120000 });
        const { created, skipped } = response.data.data;
        toast.success(`Planting recorded on ${created.length} farm${created.length === 1 ? '' : 's'}.${skipped.length ? ` ${skipped.length} skipped.` : ''}`);
        if (skipped.length) toast(skipped.slice(0, 4).map((item) => `${item.farmName || `Farm ${item.farmId}`}: ${item.reason}`).join('\n'), { duration: 8000 });
      } else if (type === 'rice') {
        const response = await api.post('/api/rice-plantings', { barangayId: farm.barangay_id, farmerId: farm.farmer_id, farmId: farm.id, riceVarietyId: Number(form.commodityId), plantingDate: form.plantingDate, areaHectares: form.areaHectares, season: form.season, notes: form.notes });
        toast.success(`Rice planting saved. Expected maturity: ${shortDate(response.data.data.expectedMaturityDate)}.`);
      } else if (type === 'crop') {
        await api.post('/api/crop-plantings', { farmerId: farm.farmer_id, farmId: farm.id, cropTypeId: Number(form.commodityId), plantingDate: form.plantingDate, expectedHarvestDate: form.expectedHarvestDate, areaHectares: form.areaHectares, season: form.season, notes: form.notes });
        toast.success('Crop planting saved.');
      } else if (type === 'harvest') {
        const [kind, id] = form.source.split(':');
        const response = await api.post('/api/harvests', {
          farmerId: farm.farmer_id, farmId: farm.id, harvestedOn: form.harvestedOn, quantity: form.quantity, unit: form.unit, qualityNotes: form.qualityNotes,
          ricePlantingId: kind === 'rice' ? Number(id) : '', cropPlantingId: kind === 'crop' ? Number(id) : '', productionId: '',
          riceVarietyId: kind === 'other-rice' ? Number(id) : '', cropTypeId: kind === 'other-crop' ? Number(id) : '',
        });
        const result = response.data.data;
        toast.success(result.productionUpdatedAutomatically ? `Harvest saved. Season production total: ${Number(result.productionTotal).toLocaleString()} ${form.unit}.` : 'Harvest saved.');
      } else if (type === 'monitoring') {
        await api.post('/api/rice-monitoring', { plantingId: Number(form.plantingId), stageId: Number(form.stageId), observedOn: form.observedOn, notes: form.notes });
        toast.success('Stage report sent for CAO review.');
      } else if (type === 'livestock') {
        await api.post('/api/livestock', { farmerId: farm.farmer_id, farmId: farm.id, categoryId: Number(form.categoryId), quantity: Number(form.quantity), acquiredOn: form.acquiredOn, notes: form.notes });
        toast.success('Animals added to this farm.');
      } else if (type === 'newfarm') {
        await api.post('/api/farms', { farmerId: Number(form.farmerId), farmName: form.farmName, areaHectares: form.areaHectares, ownershipType: form.ownershipType, locationDescription: form.locationDescription, latitude: action.location[0], longitude: action.location[1] });
        toast.success('Farm added to the map.');
      } else if (type === 'health') {
        await api.post('/api/livestock-health', { livestockId: Number(form.livestockId), recordType: form.recordType, description: form.description, administeredOn: form.administeredOn, nextDueOn: form.nextDueOn, provider: form.provider });
        toast.success('Health record saved.');
      }
      onSaved();
    } catch (requestError) {
      toast.error(getApiErrorMessage(requestError));
    } finally {
      setSaving(false);
    }
  }

  const titles = {
    livestock: 'Add animals', newfarm: 'Add a farm here',
    rice: 'Record rice planting', crop: 'Record crop planting', harvest: 'Record harvest', monitoring: 'Report rice stage', health: 'Record animal health',
    'batch-rice': `Rice planting for ${farmIds.length} farms`, 'batch-crop': `Crop planting for ${farmIds.length} farms`,
  };
  return (
    <div className="cal-dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <form aria-labelledby="map-action-title" aria-modal="true" className="records-form cal-dialog" onSubmit={submit} role="dialog">
        <div className="cal-dialog-head">
          <div><h2 id="map-action-title">{titles[type]}</h2>
            <p className="records-form-hint">{type === 'newfarm' ? `Pin at ${action.location[0].toFixed(5)}, ${action.location[1].toFixed(5)}. Draw its outline afterwards for an exact area.` : isBatch ? `${farmNames.slice(0, 5).join(', ')}${farmNames.length > 5 ? ` and ${farmNames.length - 5} more` : ''}. Each farm uses its own farmer and area.` : `${farm.farm_name} · ${farm.farmer_name} · ${farm.barangay_name}`}</p></div>
          <button aria-label="Close" className="records-text-button" onClick={onClose} type="button"><X size={15} /></button>
        </div>
        <div className="records-form-grid">
          {(type === 'rice' || type === 'crop' || isBatch) && <>
            <label>{plantingType === 'rice' ? 'Rice variety' : 'Crop'}<select autoFocus onChange={(event) => set({ commodityId: event.target.value })} required value={form.commodityId}>
              <option disabled hidden value="">Choose…</option>
              {(plantingType === 'rice' ? refs.riceVarieties : refs.cropTypes).map((item) => <option key={item.id} value={item.id}>{item.name}{item.growth_duration_days ? ` (${item.growth_duration_days} days)` : ''}</option>)}
            </select></label>
            <label>Planting date<input max={today} onChange={(event) => set({ plantingDate: event.target.value, season: seasonFor(event.target.value || today) })} required type="date" value={form.plantingDate} /></label>
            {plantingType === 'crop' && <label>Expected harvest<input min={form.plantingDate} onChange={(event) => set({ expectedHarvestDate: event.target.value })} type="date" value={form.expectedHarvestDate} /></label>}
            {!isBatch && <label>Area (ha)<input min="0.01" onChange={(event) => set({ areaHectares: event.target.value })} step="0.01" type="number" value={form.areaHectares} /></label>}
            <label>Season<input maxLength="80" onChange={(event) => set({ season: event.target.value })} value={form.season} /></label>
            <label className="records-wide-field">Notes<input maxLength="5000" onChange={(event) => set({ notes: event.target.value })} placeholder="e.g. transplanted, irrigated by NIA canal" value={form.notes} /></label>
            {maturityPreview && <p className="records-form-hint records-wide-field">Expected maturity is calculated automatically: {maturityPreview}.</p>}
          </>}
          {type === 'harvest' && <>
            <label className="records-wide-field">What was harvested<select autoFocus onChange={(event) => set({ source: event.target.value })} required value={form.source}>
              <option disabled hidden value="">Choose…</option>
              {activeRice.length > 0 && <optgroup label="Current plantings on this farm">
                {activeRice.map((item) => <option key={`r${item.id}`} value={`rice:${item.id}`}>Rice · {item.variety_name} (planted {shortDate(item.planting_date)})</option>)}
                {activeCrops.map((item) => <option key={`c${item.id}`} value={`crop:${item.id}`}>{item.crop_name} (planted {shortDate(item.planting_date)})</option>)}
              </optgroup>}
              {activeRice.length === 0 && activeCrops.length > 0 && <optgroup label="Current plantings on this farm">{activeCrops.map((item) => <option key={`c${item.id}`} value={`crop:${item.id}`}>{item.crop_name} (planted {shortDate(item.planting_date)})</option>)}</optgroup>}
              <optgroup label="Not linked to a planting">
                {refs.riceVarieties.map((item) => <option key={`or${item.id}`} value={`other-rice:${item.id}`}>Rice · {item.name}</option>)}
                {refs.cropTypes.map((item) => <option key={`oc${item.id}`} value={`other-crop:${item.id}`}>{item.name}</option>)}
              </optgroup>
            </select></label>
            <label>Harvest date<input max={today} onChange={(event) => set({ harvestedOn: event.target.value })} required type="date" value={form.harvestedOn} /></label>
            <label>Quantity<input min="0.001" onChange={(event) => set({ quantity: event.target.value })} required step="0.001" type="number" value={form.quantity} /></label>
            <label>Unit<select onChange={(event) => set({ unit: event.target.value })} value={form.unit}><option value="kg">kg</option><option value="cavans">cavans (50 kg)</option><option value="tons">tons</option></select></label>
            <label className="records-wide-field">Quality notes<input maxLength="5000" onChange={(event) => set({ qualityNotes: event.target.value })} placeholder="e.g. good grain fill" value={form.qualityNotes} /></label>
            <p className="records-form-hint records-wide-field">The harvest is added to this farm's production total for its season automatically. A harvest also closes the planting.</p>
          </>}
          {type === 'monitoring' && <>
            <label className="records-wide-field">Rice planting<select onChange={(event) => { const planting = activeRice.find((item) => String(item.id) === event.target.value); set({ plantingId: event.target.value, stageId: String(planting?.estimated_stage?.id || 1) }); }} required value={form.plantingId}>
              {activeRice.map((item) => <option key={item.id} value={item.id}>{item.variety_name} · planted {shortDate(item.planting_date)}</option>)}
            </select></label>
            <label>Observed stage<select onChange={(event) => set({ stageId: event.target.value })} value={form.stageId}>{refs.stages.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
            <label>Observed on<input max={today} onChange={(event) => set({ observedOn: event.target.value })} required type="date" value={form.observedOn} /></label>
            <label className="records-wide-field">Notes<input maxLength="5000" onChange={(event) => set({ notes: event.target.value })} placeholder="Pests, water level, anything unusual" value={form.notes} /></label>
            <p className="records-form-hint records-wide-field">The stage is pre-selected from the estimate. Change it only if the field looks different.</p>
          </>}
          {type === 'livestock' && <>
            <label>Animal<select autoFocus onChange={(event) => set({ categoryId: event.target.value })} required value={form.categoryId}><option disabled hidden value="">Choose…</option>{refs.livestockCategories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
            <label>Number of heads<input min="1" onChange={(event) => set({ quantity: event.target.value })} required step="1" type="number" value={form.quantity} /></label>
            <label>Acquired on<input max={today} onChange={(event) => set({ acquiredOn: event.target.value })} type="date" value={form.acquiredOn} /></label>
            <label className="records-wide-field">Notes<input maxLength="5000" onChange={(event) => set({ notes: event.target.value })} placeholder="e.g. breed, purpose" value={form.notes} /></label>
          </>}
          {type === 'newfarm' && <NewFarmFields form={form} set={set} />}
          {type === 'health' && <>
            <label>Animals<select onChange={(event) => set({ livestockId: event.target.value })} required value={form.livestockId}>{summary.livestock.map((item) => <option key={item.id} value={item.id}>{item.category_name} ({item.quantity})</option>)}</select></label>
            <label>Record type<select onChange={(event) => set({ recordType: event.target.value })} value={form.recordType}>{['Vaccination', 'Deworming', 'Treatment', 'Check-up'].map((item) => <option key={item}>{item}</option>)}</select></label>
            <label>Given on<input max={today} onChange={(event) => set({ administeredOn: event.target.value })} type="date" value={form.administeredOn} /></label>
            <label>Next due<input min={form.administeredOn} onChange={(event) => set({ nextDueOn: event.target.value })} type="date" value={form.nextDueOn} /></label>
            <label className="records-wide-field">Description<input maxLength="10000" onChange={(event) => set({ description: event.target.value })} placeholder="e.g. hemorrhagic septicemia vaccine, all heads" required value={form.description} /></label>
            <label className="records-wide-field">Provider<input maxLength="150" onChange={(event) => set({ provider: event.target.value })} value={form.provider} /></label>
          </>}
        </div>
        <div className="cal-dialog-actions">
          <button className="records-primary" disabled={saving} type="submit">{saving ? 'Saving…' : 'Save'}</button>
          <button className="records-primary secondary" onClick={onClose} type="button">Cancel</button>
        </div>
      </form>
    </div>
  );
}

function NewFarmFields({ form, set }) {
  const [farmers, setFarmers] = useState([]);
  const [query, setQuery] = useState('');
  useEffect(() => {
    api.get('/api/farms/options').then((response) => setFarmers(response.data.data.farmers)).catch(() => setFarmers([]));
  }, []);
  const matches = farmers.filter((item) => `${item.first_name} ${item.last_name} ${item.barangay_name}`.toLowerCase().includes(query.toLowerCase())).slice(0, 200);
  return <>
    <label>Find farmer<input autoFocus onChange={(event) => setQuery(event.target.value)} placeholder="Type a name or barangay" value={query} /></label>
    <label>Farmer<select onChange={(event) => set({ farmerId: event.target.value })} required value={form.farmerId}><option disabled hidden value="">Choose…</option>{matches.map((item) => <option key={item.id} value={item.id}>{item.last_name}, {item.first_name} · {item.barangay_name}</option>)}</select></label>
    <label>Farm name<input maxLength="150" onChange={(event) => set({ farmName: event.target.value })} required value={form.farmName} /></label>
    <label>Area (ha)<input min="0.01" onChange={(event) => set({ areaHectares: event.target.value })} step="0.01" type="number" value={form.areaHectares} /></label>
    <label>Tenure<select onChange={(event) => set({ ownershipType: event.target.value })} value={form.ownershipType}>{['Owner', 'Tenant', 'Leaseholder'].map((item) => <option key={item}>{item}</option>)}</select></label>
    <label className="records-wide-field">Location<input maxLength="500" onChange={(event) => set({ locationDescription: event.target.value })} placeholder="e.g. beside the irrigation canal" value={form.locationDescription} /></label>
  </>;
}

/** Copy last season: preview the plantings that would be repeated, then create them. */
export function CopySeasonDialog({ barangays, canChooseBarangay, onClose, onSaved }) {
  const [seasons, setSeasons] = useState(null);
  const [fromSeason, setFromSeason] = useState('');
  const [barangay, setBarangay] = useState('');
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.get('/api/plantings/seasons').then((response) => {
      const list = response.data.data.filter((item) => item.nextSeason);
      setSeasons(list);
      if (list[0]) setFromSeason(list[0].season);
    }).catch((requestError) => { toast.error(getApiErrorMessage(requestError)); setSeasons([]); });
  }, []);
  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function run(commit) {
    setBusy(true);
    try {
      const response = await api.post('/api/plantings/copy-season', { fromSeason, barangayId: barangay ? Number(barangay) : '', commit }, { timeout: 120000 });
      if (commit) {
        toast.success(`${response.data.data.plantings.length} plantings created for ${response.data.data.toSeason}.`);
        onSaved();
      } else {
        setPreview(response.data.data);
      }
    } catch (requestError) {
      toast.error(getApiErrorMessage(requestError));
    } finally {
      setBusy(false);
    }
  }

  const rice = preview ? preview.plantings.filter((item) => item.type === 'rice').length : 0;
  const crops = preview ? preview.plantings.length - rice : 0;
  const nextSeason = seasons?.find((item) => item.season === fromSeason)?.nextSeason || '';
  return (
    <div className="cal-dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div aria-labelledby="copy-season-title" aria-modal="true" className="records-form cal-dialog" role="dialog">
        <div className="cal-dialog-head">
          <div><h2 id="copy-season-title">Copy last season</h2><p className="records-form-hint">Repeats each farm's planting in the same season next year: same farm, variety or crop and day of the year. Rice maturity is recalculated. Farms that already have a planting in the new season are skipped.</p></div>
          <button aria-label="Close" className="records-text-button" onClick={onClose} type="button"><X size={15} /></button>
        </div>
        {seasons === null ? <p className="records-form-hint">Loading seasons…</p>
          : seasons.length === 0 ? <p className="records-form-hint">No plantings with a season name such as "Dry season 2026-2027" were found.</p>
            : <>
              <div className="records-form-grid">
                <label>Copy from<select onChange={(event) => { setFromSeason(event.target.value); setPreview(null); }} value={fromSeason}>{seasons.map((item) => <option key={item.season} value={item.season}>{item.season} ({item.ricePlantings} rice, {item.cropPlantings} crops)</option>)}</select></label>
                <label>Into<input readOnly value={nextSeason} /></label>
                {canChooseBarangay && <label>Barangay<select onChange={(event) => { setBarangay(event.target.value); setPreview(null); }} value={barangay}><option value="">All barangays</option>{barangays.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
              </div>
              {preview && <div className="master-preview">
                <div className="master-summary"><span><strong>{rice}</strong> rice plantings</span><span><strong>{crops}</strong> crop plantings</span><span className={preview.skipped.length ? 'has-errors' : ''}><strong>{preview.skipped.length}</strong> skipped</span></div>
                <div className="records-table-wrap master-table"><table className="records-table">
                  <thead><tr><th>Farm</th><th>Barangay</th><th>Planting</th><th>Was</th><th>Will be</th></tr></thead>
                  <tbody>
                    {preview.plantings.map((item) => <tr key={`${item.type}-${item.farmId}-${item.commodityId}-${item.fromDate}`}><td>{item.farm} <small>· {item.farmer}</small></td><td>{item.barangay}</td><td>{item.commodity}</td><td>{shortDate(item.fromDate)}</td><td>{shortDate(item.plantingDate)}{item.maturityDate ? ` (mature ${shortDate(item.maturityDate)})` : ''}</td></tr>)}
                    {preview.skipped.map((item) => <tr className="master-error" key={`s-${item.type}-${item.farm}-${item.commodity}`}><td>{item.farm}</td><td>{item.barangay}</td><td>{item.commodity}</td><td colSpan="2">{item.reason}</td></tr>)}
                  </tbody>
                </table></div>
              </div>}
              <div className="cal-dialog-actions">
                {!preview
                  ? <button className="records-primary" disabled={busy || !fromSeason} onClick={() => run(false)} type="button">{busy ? 'Checking…' : 'Preview'}</button>
                  : <button className="records-primary" disabled={busy || preview.plantings.length === 0} onClick={() => run(true)} type="button">{busy ? 'Creating…' : `Create ${preview.plantings.length} plantings`}</button>}
                <button className="records-primary secondary" onClick={onClose} type="button">Cancel</button>
              </div>
            </>}
      </div>
    </div>
  );
}
