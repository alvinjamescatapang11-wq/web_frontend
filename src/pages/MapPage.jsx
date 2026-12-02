import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, BoxSelect, Check, CopyPlus, MapPin, MapPinPlus, MousePointerClick, PenLine, RefreshCw, Undo2, Wheat, Sprout, X } from 'lucide-react';
import L from 'leaflet';
import 'leaflet.markercluster';
import 'leaflet/dist/leaflet.css';
import 'leaflet.markercluster/dist/MarkerCluster.css';
import 'leaflet.markercluster/dist/MarkerCluster.Default.css';
import { Link } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import { api, getApiErrorMessage } from '../api/client.js';
import { useAuth } from '../auth/AuthProvider.jsx';
import Brand from '../components/Brand.jsx';
import { DEMO_FARM_POINTS, DEMO_MAP_BOUNDS, DEMO_MAP_ZONES, DEMO_PLOT_BOUNDS } from './demoMapData.js';
import { CopySeasonDialog, FarmPanel, QuickActionDialog, outlineHectares, useReferences } from './mapFieldTools.jsx';

const width = 720;
const height = 390;
const padding = 42;

function projectCoordinate(latitude, longitude) {
  return {
    x: padding + ((longitude - DEMO_MAP_BOUNDS.west) / (DEMO_MAP_BOUNDS.east - DEMO_MAP_BOUNDS.west)) * (width - 2 * padding),
    y: height - padding - ((latitude - DEMO_MAP_BOUNDS.south) / (DEMO_MAP_BOUNDS.north - DEMO_MAP_BOUNDS.south)) * (height - 2 * padding),
  };
}

function projectDemoCoordinate(latitude, longitude) {
  return {
    x: padding + ((longitude - DEMO_PLOT_BOUNDS.west) / (DEMO_PLOT_BOUNDS.east - DEMO_PLOT_BOUNDS.west)) * (width - 2 * padding),
    y: height - padding - ((latitude - DEMO_PLOT_BOUNDS.south) / (DEMO_PLOT_BOUNDS.north - DEMO_PLOT_BOUNDS.south)) * (height - 2 * padding),
  };
}

function isWithinCalapanMapArea(farm) {
  const latitude = Number(farm.latitude);
  const longitude = Number(farm.longitude);
  return farm.latitude !== null && farm.latitude !== '' && farm.longitude !== null && farm.longitude !== ''
    && Number.isFinite(latitude) && Number.isFinite(longitude)
    && latitude >= DEMO_MAP_BOUNDS.south && latitude <= DEMO_MAP_BOUNDS.north
    && longitude >= DEMO_MAP_BOUNDS.west && longitude <= DEMO_MAP_BOUNDS.east;
}

function polygonPoints(coordinates) {
  return coordinates.map(([latitude, longitude]) => {
    const point = projectDemoCoordinate(latitude, longitude);
    return `${point.x},${point.y}`;
  }).join(' ');
}

function farmMarkerColor(farm) {
  if (farm.crop_names && farm.livestock_names) return '#7c3aed';
  if (farm.crop_names) return '#d97706';
  if (farm.livestock_names) return '#2563eb';
  return '#45683b';
}

// Saved outline (GeoJSON Polygon, [lng, lat]) to Leaflet [lat, lng] points.
function outlineLatLngs(farm) {
  if (!farm.boundary_geojson) return null;
  try {
    const shape = typeof farm.boundary_geojson === 'string' ? JSON.parse(farm.boundary_geojson) : farm.boundary_geojson;
    const ring = shape?.coordinates?.[0];
    return Array.isArray(ring) && ring.length >= 4 ? ring.slice(0, -1).map(([lng, lat]) => [lat, lng]) : null;
  } catch {
    return null;
  }
}

export default function MapPage() {
  const { user } = useAuth();
  const canManage = ['cao_admin', 'cao_staff', 'barangay_personnel'].includes(user.role);
  const mapContainer = useRef(null);
  const mapRef = useRef(null);
  const layersRef = useRef(null);
  const markersRef = useRef(new Map());
  const draftLayerRef = useRef(null);
  const pinPreviewRef = useRef(null);
  const fittedRef = useRef(false);
  const modeRef = useRef({ mode: 'browse' });

  const [farms, setFarms] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [boundaryError, setBoundaryError] = useState('');
  const [mapReady, setMapReady] = useState(false);
  const [osmConsent, setOsmConsent] = useState(false);
  const [mode, setMode] = useState('browse'); // browse | select | draw | pin | addfarm
  const [boxing, setBoxing] = useState(false);
  const [copySeason, setCopySeason] = useState(false);
  const [openFarmId, setOpenFarmId] = useState(null);
  const [panelRefresh, setPanelRefresh] = useState(0);
  const [selection, setSelection] = useState(() => new Set());
  const [draftPoints, setDraftPoints] = useState([]);
  const [drawFarm, setDrawFarm] = useState(null);
  const [pinFarm, setPinFarm] = useState(null);
  const [pinLocation, setPinLocation] = useState(null);
  const [action, setAction] = useState(null);
  const [barangayFilter, setBarangayFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const refs = useReferences(true);
  modeRef.current = { mode, openFarm: setOpenFarmId, addFarmAt: (point) => setAction({ type: 'newfarm', location: point }) };

  const loadFarms = useCallback(async () => {
    setError('');
    try {
      // The Render free instance can take over 50 seconds to wake after inactivity.
      const response = await api.get('/api/farms', { timeout: 60000 });
      const farmRecords = response?.data?.data;
      if (!Array.isArray(farmRecords)) throw new Error('Farm locations could not be loaded because the service returned an invalid response.');
      setFarms(farmRecords);
    } catch (requestError) {
      setError(getApiErrorMessage(requestError));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { loadFarms(); }, [loadFarms]);

  const points = useMemo(() => farms.filter(isWithinCalapanMapArea).map((farm) => ({ ...farm, ...projectCoordinate(Number(farm.latitude), Number(farm.longitude)) })), [farms]);
  const isDemo = !loading && farms.length === 0;
  const outsideAreaCount = farms.filter((farm) => farm.latitude !== null && farm.latitude !== '' && !isWithinCalapanMapArea(farm)).length;
  const barangayNames = useMemo(() => [...new Set(farms.map((farm) => farm.barangay_name))].sort(), [farms]);
  const farmsById = useMemo(() => new Map(farms.map((farm) => [String(farm.id), farm])), [farms]);
  const barangayOptions = useMemo(() => {
    const seen = new Map();
    farms.forEach((farm) => seen.set(String(farm.barangay_id), { id: farm.barangay_id, name: farm.barangay_name }));
    return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [farms]);

  // 1. Create the map once, after the user opts in to OpenStreetMap tiles.
  useEffect(() => {
    if (!osmConsent || isDemo || !mapContainer.current || mapRef.current) return undefined;
    const map = L.map(mapContainer.current, {
      center: [13.37, 121.16], zoom: 13, minZoom: 10, maxZoom: 19,
      maxBounds: [[DEMO_MAP_BOUNDS.south, DEMO_MAP_BOUNDS.west], [DEMO_MAP_BOUNDS.north, DEMO_MAP_BOUNDS.east]],
      maxBoundsViscosity: 0.9, zoomControl: false, scrollWheelZoom: true, doubleClickZoom: false,
    });
    L.control.zoom({ position: 'topright' }).addTo(map);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, crossOrigin: true,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
    }).addTo(map);
    layersRef.current = { outlines: L.layerGroup().addTo(map), markers: L.markerClusterGroup({ maxClusterRadius: 40, disableClusteringAtZoom: 16 }).addTo(map) };
    draftLayerRef.current = L.layerGroup().addTo(map);

    map.on('click', (event) => {
      const current = modeRef.current.mode;
      const point = [Number(event.latlng.lat.toFixed(7)), Number(event.latlng.lng.toFixed(7))];
      if (current === 'draw') setDraftPoints((list) => [...list, point]);
      if (current === 'pin') setPinLocation(point);
      if (current === 'addfarm') modeRef.current.addFarmAt(point);
    });

    const boundaryUrl = import.meta.env.VITE_BARANGAY_BOUNDARIES_URL;
    if (boundaryUrl) {
      fetch(boundaryUrl, { headers: { Accept: 'application/geo+json, application/json' } })
        .then((response) => { if (!response.ok) throw new Error('Boundary data request failed.'); return response.json(); })
        .then((geoJson) => {
          L.geoJSON(geoJson, {
            style: { color: '#285e7a', weight: 2, fillColor: '#5ba6b8', fillOpacity: 0.06 }, interactive: false,
            onEachFeature: (feature, layer) => { const label = feature.properties?.name || feature.properties?.barangay; if (label) layer.bindTooltip(String(label)); },
          }).addTo(map);
        })
        .catch(() => setBoundaryError('Official barangay boundary data could not be loaded.'));
    }
    const resizeObserver = new ResizeObserver(() => map.invalidateSize({ pan: false }));
    resizeObserver.observe(mapContainer.current);
    mapRef.current = map;
    setMapReady(true);
    return () => {
      resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
      layersRef.current = null;
      markersRef.current = new Map();
      fittedRef.current = false;
      setMapReady(false);
    };
  }, [osmConsent, isDemo]);

  // 2. Redraw farm pins and outlines whenever the farm data changes.
  useEffect(() => {
    const map = mapRef.current;
    const layers = layersRef.current;
    if (!map || !layers) return;
    layers.markers.clearLayers();
    layers.outlines.clearLayers();
    markersRef.current = new Map();
    points.forEach((farm) => {
      const marker = L.circleMarker([Number(farm.latitude), Number(farm.longitude)], { radius: 8, color: '#ffffff', weight: 2, fillColor: farmMarkerColor(farm), fillOpacity: 1 });
      marker.bindTooltip(`${farm.farm_name || `Farm ${farm.id}`} · ${farm.farmer_name}`);
      marker.on('click', (event) => {
        L.DomEvent.stopPropagation(event);
        const current = modeRef.current.mode;
        if (current === 'select') {
          setSelection((set) => { const next = new Set(set); const key = String(farm.id); if (next.has(key)) next.delete(key); else next.add(key); return next; });
        } else if (current === 'browse') {
          modeRef.current.openFarm(String(farm.id));
        }
      });
      layers.markers.addLayer(marker);
      markersRef.current.set(String(farm.id), marker);
      const outline = outlineLatLngs(farm);
      if (outline) {
        L.polygon(outline, { color: farmMarkerColor(farm), weight: 2, fillOpacity: 0.15 })
          .bindTooltip(`${farm.farm_name} · ${Number(farm.area_hectares).toFixed(2)} ha`)
          .on('click', (event) => { if (modeRef.current.mode === 'browse') { L.DomEvent.stopPropagation(event); modeRef.current.openFarm(String(farm.id)); } })
          .addTo(layers.outlines);
      }
    });
    if (!fittedRef.current && points.length) {
      map.fitBounds(L.latLngBounds(points.map((farm) => [Number(farm.latitude), Number(farm.longitude)])), { padding: [30, 30], maxZoom: 14 });
      fittedRef.current = true;
    }
  }, [points, mapReady]);

  // 3. Highlight selected and opened farms.
  useEffect(() => {
    markersRef.current.forEach((marker, id) => {
      const farm = farmsById.get(id);
      const selected = selection.has(id);
      const open = id === String(openFarmId);
      marker.setStyle({ radius: selected || open ? 10 : 8, color: selected ? '#111827' : open ? '#f59e0b' : '#ffffff', weight: selected || open ? 3 : 2, fillColor: farm ? farmMarkerColor(farm) : '#45683b' });
    });
  }, [selection, openFarmId, farmsById, points]);

  // 4. Show the outline being drawn, or the new pin position.
  useEffect(() => {
    const layer = draftLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    if (mode === 'draw' && draftPoints.length) {
      if (draftPoints.length >= 3) L.polygon(draftPoints, { color: '#f59e0b', weight: 2, dashArray: '6 4', fillOpacity: 0.2 }).addTo(layer);
      else L.polyline(draftPoints, { color: '#f59e0b', weight: 2, dashArray: '6 4' }).addTo(layer);
      draftPoints.forEach((point) => L.circleMarker(point, { radius: 4, color: '#f59e0b', fillColor: '#fff', fillOpacity: 1, weight: 2, interactive: false }).addTo(layer));
    }
    if (mode === 'pin' && pinLocation) L.circleMarker(pinLocation, { radius: 10, color: '#f59e0b', fillColor: '#fde68a', fillOpacity: 1, weight: 3 }).addTo(layer);
  }, [mode, draftPoints, pinLocation]);

  useEffect(() => {
    if (mapContainer.current) mapContainer.current.style.cursor = mode === 'draw' || mode === 'pin' || mode === 'addfarm' || boxing ? 'crosshair' : '';
  }, [mode, boxing]);

  // 5. Box selection: drag a rectangle; every farm inside it is added to the selection.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !boxing) return undefined;
    const container = map.getContainer();
    let start = null;
    let rectangle = null;
    map.dragging.disable();
    const down = (event) => { if (event.button !== 0) return; start = map.mouseEventToLatLng(event); event.preventDefault(); };
    const move = (event) => {
      if (!start) return;
      const bounds = L.latLngBounds(start, map.mouseEventToLatLng(event));
      if (rectangle) rectangle.setBounds(bounds);
      else rectangle = L.rectangle(bounds, { color: '#111827', weight: 1, dashArray: '4 4', fillOpacity: 0.08, interactive: false }).addTo(map);
    };
    const up = (event) => {
      if (!start) return;
      const bounds = L.latLngBounds(start, map.mouseEventToLatLng(event));
      start = null;
      if (rectangle) { rectangle.remove(); rectangle = null; }
      const inside = points.filter((farm) => bounds.contains([Number(farm.latitude), Number(farm.longitude)])).map((farm) => String(farm.id));
      setSelection((current) => new Set([...current, ...inside]));
      if (inside.length) toast.success(`${inside.length} farm${inside.length === 1 ? '' : 's'} added to the selection.`);
      setBoxing(false);
    };
    container.addEventListener('mousedown', down);
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    return () => {
      container.removeEventListener('mousedown', down);
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      if (rectangle) rectangle.remove();
      map.dragging.enable();
    };
  }, [boxing, points]);

  function changeMode(next) {
    setMode(next);
    setBoxing(false);
    setDraftPoints([]);
    setPinLocation(null);
    if (next !== 'select') setSelection(new Set());
    if (next === 'select') setOpenFarmId(null);
  }

  function selectInView() {
    const map = mapRef.current;
    if (!map) return;
    const bounds = map.getBounds();
    setSelection((current) => {
      const next = new Set(current);
      points.filter((farm) => bounds.contains([Number(farm.latitude), Number(farm.longitude)]) && (!barangayFilter || farm.barangay_name === barangayFilter)).forEach((farm) => next.add(String(farm.id)));
      return next;
    });
  }

  function selectBarangay(name) {
    setBarangayFilter(name);
    if (!name) return;
    setSelection(new Set(points.filter((farm) => farm.barangay_name === name).map((farm) => String(farm.id))));
    const inBarangay = points.filter((farm) => farm.barangay_name === name);
    if (inBarangay.length && mapRef.current) mapRef.current.fitBounds(L.latLngBounds(inBarangay.map((farm) => [Number(farm.latitude), Number(farm.longitude)])), { padding: [40, 40], maxZoom: 16 });
  }

  function startDraw(summary) {
    setDrawFarm(summary.farm);
    changeMode('draw');
    const map = mapRef.current;
    if (map && summary.farm.latitude) map.setView([Number(summary.farm.latitude), Number(summary.farm.longitude)], Math.max(map.getZoom(), 17));
    toast('Click the corners of the parcel on the map, then press Save outline.', { duration: 5000 });
  }

  function startMovePin(summary) {
    setPinFarm(summary.farm);
    changeMode('pin');
    toast('Click the map where this farm is.', { duration: 4000 });
  }

  async function saveOutline() {
    if (!drawFarm || draftPoints.length < 3) return;
    setBusy(true);
    try {
      const response = await api.patch(`/api/farms/${drawFarm.id}/boundary`, { outline: draftPoints });
      toast.success(`Outline saved. Area: ${Number(response.data.data.areaHectares).toFixed(2)} ha.`);
      changeMode('browse');
      setOpenFarmId(String(drawFarm.id));
      setPanelRefresh((value) => value + 1);
      await loadFarms();
    } catch (requestError) {
      toast.error(getApiErrorMessage(requestError));
    } finally {
      setBusy(false);
    }
  }

  async function savePin() {
    if (!pinFarm || !pinLocation) return;
    setBusy(true);
    try {
      await api.patch(`/api/farms/${pinFarm.id}/location`, { latitude: pinLocation[0], longitude: pinLocation[1] });
      toast.success('Farm location saved.');
      changeMode('browse');
      setOpenFarmId(String(pinFarm.id));
      await loadFarms();
    } catch (requestError) {
      toast.error(getApiErrorMessage(requestError));
    } finally {
      setBusy(false);
    }
  }

  function openBatch(type) {
    const ids = [...selection];
    setAction({ type, farmIds: ids.map(Number), farmNames: ids.map((id) => farmsById.get(id)?.farm_name || `Farm ${id}`) });
  }

  async function afterSave() {
    const wasBatch = action?.type?.startsWith('batch') || action?.type === 'newfarm';
    setAction(null);
    setPanelRefresh((value) => value + 1);
    if (wasBatch) changeMode('browse');
    await loadFarms();
  }

  const draftArea = outlineHectares(draftPoints);
  const showInteractive = osmConsent && !isDemo;

  return (
    <main className="records-page">
      <header className="records-topbar"><Brand /><Link to={user.role === 'farmer' ? '/farmer/dashboard' : '/dashboard'} className="records-back"><ArrowLeft size={16} /> Dashboard</Link></header>
      <section className="records-content">
        <div className="records-heading"><div><span className="panel-kicker">FARM LOCATIONS · CALAPAN CITY, ORIENTAL MINDORO</span><h1>{isDemo ? 'Calapan City demo map' : 'Calapan City farm map'}</h1>
          <p>{isDemo ? 'Presentation preview with illustrative farm points and conceptual zones.' : canManage ? 'Click a farm to see its records and log field work. Select several farms to record one planting for all of them.' : 'Click your farm to see its records and report your crop stage.'}</p></div>
          <button className="records-primary secondary" disabled={loading} onClick={() => loadFarms()} type="button"><RefreshCw size={15} /> Refresh</button></div>
        {error && <div className="records-error" role="alert">{error}<button onClick={() => loadFarms()} type="button">Retry</button></div>}
        {boundaryError && <div className="records-note" role="status">{boundaryError} Farm points are still available.</div>}
        {!isDemo && !loading && <label className="map-consent">
          <input checked={osmConsent} onChange={(event) => setOsmConsent(event.target.checked)} type="checkbox" />
          Load the free interactive OpenStreetMap. The map provider receives your IP address and the requested map area.
        </label>}

        {showInteractive && canManage && <div className="map-toolbar" role="toolbar" aria-label="Map tools">
          <div className="map-modes">
            <button aria-pressed={mode === 'browse'} onClick={() => changeMode('browse')} type="button"><MousePointerClick size={14} /> Browse</button>
            <button aria-pressed={mode === 'select'} onClick={() => changeMode('select')} type="button"><Check size={14} /> Select farms</button>
            <button aria-pressed={mode === 'addfarm'} onClick={() => changeMode('addfarm')} type="button"><MapPinPlus size={14} /> Add farm</button>
          </div>
          <button className="map-copy-season" onClick={() => setCopySeason(true)} type="button"><CopyPlus size={14} /> Copy last season</button>
          {mode === 'addfarm' && <div className="map-select-tools"><span><MapPinPlus size={14} /> Click the map where the new farm is.</span></div>}
          {mode === 'select' && <div className="map-select-tools">
            <select aria-label="Select all farms in a barangay" onChange={(event) => selectBarangay(event.target.value)} value={barangayFilter}><option disabled hidden value="">Select a whole barangay…</option>{barangayNames.map((name) => <option key={name}>{name}</option>)}</select>
            <button aria-pressed={boxing} className={boxing ? 'active' : ''} onClick={() => setBoxing((value) => !value)} type="button"><BoxSelect size={14} /> {boxing ? 'Drag on the map…' : 'Draw a box'}</button>
            <button onClick={selectInView} type="button">Add farms in view</button>
            <button disabled={!selection.size} onClick={() => setSelection(new Set())} type="button">Clear</button>
            <span className="map-selected-count">{selection.size} selected</span>
            <button className="primary" disabled={!selection.size} onClick={() => openBatch('batch-rice')} type="button"><Wheat size={14} /> Rice planting</button>
            <button className="primary" disabled={!selection.size} onClick={() => openBatch('batch-crop')} type="button"><Sprout size={14} /> Crop planting</button>
          </div>}
          {mode === 'draw' && <div className="map-select-tools">
            <span><PenLine size={14} /> Outlining <strong>{drawFarm?.farm_name}</strong>: {draftPoints.length} point{draftPoints.length === 1 ? '' : 's'}{draftPoints.length >= 3 ? ` · ${draftArea.toFixed(2)} ha` : ''}</span>
            <button disabled={!draftPoints.length} onClick={() => setDraftPoints((list) => list.slice(0, -1))} type="button"><Undo2 size={14} /> Undo</button>
            <button className="primary" disabled={busy || draftPoints.length < 3} onClick={saveOutline} type="button">{busy ? 'Saving…' : 'Save outline'}</button>
            <button onClick={() => { changeMode('browse'); setOpenFarmId(String(drawFarm.id)); }} type="button"><X size={14} /> Cancel</button>
          </div>}
          {mode === 'pin' && <div className="map-select-tools">
            <span><MapPin size={14} /> Placing <strong>{pinFarm?.farm_name}</strong>{pinLocation ? `: ${pinLocation[0].toFixed(5)}, ${pinLocation[1].toFixed(5)}` : ': click the map'}</span>
            <button className="primary" disabled={busy || !pinLocation} onClick={savePin} type="button">{busy ? 'Saving…' : 'Save location'}</button>
            <button onClick={() => { changeMode('browse'); setOpenFarmId(String(pinFarm.id)); }} type="button"><X size={14} /> Cancel</button>
          </div>}
        </div>}

        <div className={`map-workspace${openFarmId && mode === 'browse' ? ' with-panel' : ''}`}>
          <section className="dashboard-panel coordinate-panel">
            {loading ? <div className="chart-empty"><strong>Loading farm locations…</strong></div>
              : showInteractive ? <div aria-label="Calapan farm locations map" className="interactive-map-container map-tall" ref={mapContainer} role="region">
                  {!mapReady && <div className="chart-empty"><strong>Loading interactive map…</strong></div>}
                </div>
                : <svg aria-label={isDemo ? 'Illustrative Calapan City map with demo farm points and conceptual zones' : 'Relative plot of saved farm coordinates'} className="coordinate-plot" role="img" viewBox={`0 0 ${width} ${height}`}>
                  <rect height={height} rx="10" width={width} fill="#fbfcfa" />
                  {[0, 1, 2, 3, 4].map((line) => {
                    const x = padding + (width - 2 * padding) * line / 4;
                    const y = padding + (height - 2 * padding) * line / 4;
                    return <g key={line}><line x1={x} y1={padding} x2={x} y2={height - padding} stroke="#e8ece4" strokeDasharray="4 5" /><line x1={padding} y1={y} x2={width - padding} y2={y} stroke="#e8ece4" strokeDasharray="4 5" /></g>;
                  })}
                  {isDemo && <>
                    {DEMO_MAP_ZONES.map((zone) => <g key={zone.name}><polygon points={polygonPoints(zone.coordinates)} fill="#98b67f" fillOpacity="0.22" stroke="#718f5d" strokeDasharray="5 4" strokeWidth="2" /></g>)}
                    <text className="demo-map-title" x={width / 2} y="25" textAnchor="middle">CALAPAN CITY · ILLUSTRATIVE DEMO AREA</text>
                  </>}
                  {(isDemo ? DEMO_FARM_POINTS.map((farm) => ({ ...farm, ...projectDemoCoordinate(farm.latitude, farm.longitude) })) : points).map((farm) => <g key={farm.id}>
                    <circle cx={farm.x} cy={farm.y} r="8" fill={isDemo ? '#5f8745' : farmMarkerColor(farm)} stroke="#fff" strokeWidth="3" />
                    <title>{`${farm.farm_name || `Farm ${farm.id}`} · ${farm.farmer_name || ''}`}</title>
                  </g>)}
                </svg>}
            {!loading && <div className="map-legend"><MapPin size={14} /> {points.length} farm{points.length === 1 ? '' : 's'} on the map{outsideAreaCount ? ` · ${outsideAreaCount} outside the Calapan map area not shown` : ''}{!showInteractive && !isDemo ? ' · turn on the interactive map above to log field work' : ''}</div>}
          </section>
          {openFarmId && mode === 'browse' && <FarmPanel canManage={canManage} farmId={openFarmId} onAction={(type, summary) => setAction({ type, summary })} onChanged={(farmArchived) => { if (farmArchived) setOpenFarmId(null); setPanelRefresh((value) => value + 1); loadFarms(); }} onClose={() => setOpenFarmId(null)} onDraw={startDraw} onMovePin={startMovePin} refreshKey={panelRefresh} />}
        </div>

        {!isDemo && <div className="map-category-legend" aria-label="Map marker categories">
          <span><i style={{ backgroundColor: '#d97706' }} /> Crops</span>
          <span><i style={{ backgroundColor: '#2563eb' }} /> Livestock</span>
          <span><i style={{ backgroundColor: '#7c3aed' }} /> Crops and livestock</span>
          <span><i style={{ backgroundColor: '#45683b' }} /> Rice or no records</span>
          <span><i className="ring" /> Selected</span>
        </div>}

        <div className="records-table-wrap"><table className="records-table">
          <thead><tr><th>Farm</th><th>Farmer</th><th>Barangay</th><th>Area</th><th>Outline</th></tr></thead>
          <tbody>{loading ? <tr><td className="records-empty" colSpan="5">Loading farm records…</td></tr>
            : farms.length === 0 ? <tr><td className="records-empty" colSpan="5">No farm records yet.</td></tr>
              : farms.map((farm) => <tr className={String(farm.id) === String(openFarmId) ? 'map-row-open' : ''} key={farm.id} onClick={() => { if (showInteractive) { setOpenFarmId(String(farm.id)); changeMode('browse'); if (isWithinCalapanMapArea(farm)) mapRef.current?.setView([Number(farm.latitude), Number(farm.longitude)], Math.max(mapRef.current.getZoom(), 15)); } }}>
                <td>{farm.farm_name || `Farm ${farm.id}`}</td><td>{farm.farmer_name}</td><td>{farm.barangay_name}</td>
                <td>{farm.area_hectares ? `${Number(farm.area_hectares).toFixed(2)} ha` : '—'}</td><td>{outlineLatLngs(farm) ? 'Drawn' : isWithinCalapanMapArea(farm) ? 'Pin only' : 'No location'}</td></tr>)}
          </tbody>
        </table></div>
      </section>
      {action && <QuickActionDialog action={action} onClose={() => setAction(null)} onSaved={afterSave} refs={refs} />}
      {copySeason && <CopySeasonDialog barangays={barangayOptions} canChooseBarangay={['cao_admin', 'cao_staff'].includes(user.role)} onClose={() => setCopySeason(false)} onSaved={() => { setCopySeason(false); setPanelRefresh((value) => value + 1); loadFarms(); }} />}
    </main>
  );
}
