import { useEffect, useMemo, useState } from 'react';
import { CalendarClock, Droplets, Layers, MapPin, PawPrint, PenLine, Sprout, Wheat, X } from 'lucide-react';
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
  const [refs, setRefs] = useState({ riceVarieties: [], cropTypes: [], stages: [] });
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    Promise.all([api.get('/api/rice-varieties'), api.get('/api/rice-stages'), api.get('/api/production/references').catch(() => null)])
      .then(([varieties, stages, production]) => {
        if (!active) return;
        setRefs({
          riceVarieties: varieties.data.data.filter((item) => !Number(item.is_sample) && item.growth_duration_days),
          stages: stages.data.data,
          cropTypes: production ? production.data.data.cropTypes : [],
        });
      })
      .catch(() => {});
    return () => { active = false; };
  }, [enabled]);
  return refs;
}

/** The map side panel: one farm's records and the quick actions for it. */
export function FarmPanel({ farmId, canManage, onClose, onAction, onDraw, onMovePin, refreshKey }) {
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
        <button disabled={livestock.length === 0} onClick={() => onAction('health', summary)} type="button"><PawPrint size={14} /> Animal health</button>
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
            <div className="map-record-top"><strong>{item.crop_name}</strong><span>{hectares(item.area_hectares)}</span></div>
            <small>Planted {shortDate(item.planting_date)} · harvest {shortDate(item.expected_harvest_date)}{Number(item.harvest_count) > 0 || item.status === 'harvested' ? ' · harvested' : ''}</small>
          </div>))}
      </section>
      {livestock.length > 0 && <section className="map-panel-section">
        <h3><PawPrint size={14} /> Livestock</h3>
        {livestock.map((item) => (
          <div className="map-record" key={`l${item.id}`}>
            <div className="map-record-top"><strong>{item.category_name}</strong><span>{item.quantity} head</span></div>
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
    rice: 'Record rice planting', crop: 'Record crop planting', harvest: 'Record harvest', monitoring: 'Report rice stage', health: 'Record animal health',
    'batch-rice': `Rice planting for ${farmIds.length} farms`, 'batch-crop': `Crop planting for ${farmIds.length} farms`,
  };
  return (
    <div className="cal-dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <form aria-labelledby="map-action-title" aria-modal="true" className="records-form cal-dialog" onSubmit={submit} role="dialog">
        <div className="cal-dialog-head">
          <div><h2 id="map-action-title">{titles[type]}</h2>
            <p className="records-form-hint">{isBatch ? `${farmNames.slice(0, 5).join(', ')}${farmNames.length > 5 ? ` and ${farmNames.length - 5} more` : ''}. Each farm uses its own farmer and area.` : `${farm.farm_name} · ${farm.farmer_name} · ${farm.barangay_name}`}</p></div>
          <button aria-label="Close" className="records-text-button" onClick={onClose} type="button"><X size={15} /></button>
        </div>
        <div className="records-form-grid">
          {(type === 'rice' || type === 'crop' || isBatch) && <>
            <label>{plantingType === 'rice' ? 'Rice variety' : 'Crop'}<select autoFocus onChange={(event) => set({ commodityId: event.target.value })} required value={form.commodityId}>
              <option value="">Choose…</option>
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
              <option value="">Choose…</option>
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
