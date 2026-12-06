import { BluetoothManager } from './bluetooth.js';
import { Protocol } from './protocol.js';
import { GpxNavigator } from './gpx-nav.js';
import { PairingManager } from './pairing.js';
import { EkdNav, isNativeAndroid } from './native-bridge.js';

const protocol = new Protocol();
const bluetooth = isNativeAndroid ? new BluetoothManager() : null;
if (bluetooth) bluetooth.protocol = protocol;
const gpxNav = new GpxNavigator(protocol);
const pairing = isNativeAndroid ? new PairingManager() : null;

let map = null;
let mapReady = false;
let markerDestino = null;
let markerUsuario = null;
let markerBicicleta = null;
let routeCoordinates = [];
let routeColor = '#2979ff';
let trailCoordinates = [];
let selectedDestination = null;
let activeDestination = null;
let watchId = null;
let routeRequestVersion = 0;
let reverseGeocodeRequestVersion = 0;
let lastReverseGeocodeAt = 0;
let routeProfileRequestVersion = 0;
let routeProfileSamples = [];
let routeProfileTotalMeters = 0;
let navigationRunning = false;
let automaticReroutingEnabled = false;
let autoRecalculationInProgress = false;
let offRouteSince = null;
let simulatedIndex = 0;
let routeDistances = [];
let progressMeters = 0;
let lastKnownPosition = null;
let lastHeadingPosition = null;
let lastSpokenInstruction = '';
let voiceEnabled = true;
let routeProfile = 'trekking';
let routeEstimatedSeconds = null;
let rotationLocked = false;
let rotationToggleButton = null;
let bluetoothReady = false;
let nativeNavigationRequestVersion = 0;
let nativeNavigationActive = false;
let lastBrouterSearchAt = 0;
const NAV_ICON_ROTATION = {
  [protocol.MANEUVER.STRAIGHT]: 0,
  [protocol.MANEUVER.SLIGHT_RIGHT]: 45,
  [protocol.MANEUVER.RIGHT]: 90,
  [protocol.MANEUVER.SHARP_RIGHT]: 135,
  [protocol.MANEUVER.UTURN]: 180,
  [protocol.MANEUVER.SHARP_LEFT]: -135,
  [protocol.MANEUVER.LEFT]: -90,
  [protocol.MANEUVER.SLIGHT_LEFT]: -45
};

// --- Voice Instructions ---
function speakInstruction(text) {
  if (voiceEnabled && 'speechSynthesis' in window && text && text !== lastSpokenInstruction) {
    lastSpokenInstruction = text;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'en-US';
    utterance.rate = 1.05;
    window.speechSynthesis.speak(utterance);
  }
}

function actualizarFuentesMapa() {
  if (!mapReady) return;
  const routeSource = map.getSource('nav-route');
  if (routeSource) {
    routeSource.setData({
      type: 'FeatureCollection',
      features: routeCoordinates.length > 1 ? [{
        type: 'Feature',
        properties: {},
        geometry: { type: 'LineString', coordinates: routeCoordinates.map(point => [point.lon, point.lat]) }
      }] : []
    });
  }
  const trailSource = map.getSource('nav-trail');
  if (trailSource) {
    trailSource.setData({
      type: 'FeatureCollection',
      features: trailCoordinates.length > 1 ? [{
        type: 'Feature',
        properties: {},
        geometry: { type: 'LineString', coordinates: trailCoordinates.map(point => [point.lon, point.lat]) }
      }] : []
    });
  }
  const progressSource = map.getSource('nav-progress');
  if (progressSource) {
    const coordinates = coordenadasProgresoRuta();
    progressSource.setData({
      type: 'FeatureCollection',
      features: coordinates.length > 1 ? [{
        type: 'Feature',
        properties: {},
        geometry: { type: 'LineString', coordinates }
      }] : []
    });
  }
}

function coordenadasProgresoRuta() {
  const points = gpxNav.points;
  if (points.length < 2 || routeDistances.length !== points.length) return [];
  const totalDistance = routeDistances.at(-1) || 0;
  const completedDistance = Math.max(0, Math.min(progressMeters, totalDistance));
  if (completedDistance <= 0) return [];

  const endIndex = routeDistances.findIndex(distance => distance >= completedDistance);
  if (endIndex < 0) return points.map(point => [point.lon, point.lat]);
  const startIndex = Math.max(0, endIndex - 1);
  const startDistance = routeDistances[startIndex];
  const segmentDistance = routeDistances[endIndex] - startDistance;
  const fraction = segmentDistance > 0
    ? (completedDistance - startDistance) / segmentDistance
    : 0;
  const coordinates = points.slice(0, startIndex + 1).map(point => [point.lon, point.lat]);
  const start = points[startIndex];
  const end = points[endIndex];
  coordinates.push([
    start.lon + (end.lon - start.lon) * fraction,
    start.lat + (end.lat - start.lat) * fraction
  ]);
  return coordinates;
}

function prepararFuentesMapa() {
  if (!mapReady) return;
  map.addSource('nav-route', {
    type: 'geojson',
    data: { type: 'FeatureCollection', features: [] }
  });
  map.addLayer({
    id: 'nav-route-line',
    type: 'line',
    source: 'nav-route',
    paint: { 'line-color': routeColor, 'line-width': 6, 'line-opacity': 0.9 },
    layout: { 'line-cap': 'round', 'line-join': 'round' }
  });
  map.addSource('nav-progress', {
    type: 'geojson',
    data: { type: 'FeatureCollection', features: [] }
  });
  map.addLayer({
    id: 'nav-progress-line',
    type: 'line',
    source: 'nav-progress',
    paint: { 'line-color': '#2979ff', 'line-width': 7, 'line-opacity': 0.95 },
    layout: { 'line-cap': 'round', 'line-join': 'round' }
  });
  map.addSource('nav-trail', {
    type: 'geojson',
    data: { type: 'FeatureCollection', features: [] }
  });
  map.addLayer({
    id: 'nav-trail-line',
    type: 'line',
    source: 'nav-trail',
    paint: { 'line-color': '#ff6d00', 'line-width': 4, 'line-opacity': 0.95 },
    layout: { 'line-cap': 'round', 'line-join': 'round' }
  });
  actualizarFuentesMapa();
}

function dibujarRuta(coordinates, color) {
  routeCoordinates = coordinates;
  routeColor = color;
  if (mapReady && map.getLayer('nav-route-line')) {
    map.setPaintProperty('nav-route-line', 'line-color', routeColor);
  }
  actualizarFuentesMapa();
  if (coordinates.length > 1 && mapReady) {
    const bounds = new maplibregl.LngLatBounds();
    coordinates.forEach(point => bounds.extend([point.lon, point.lat]));
    map.fitBounds(bounds, { maxZoom: 18, padding: 40 });
  }
}

function actualizarMarcadorDestino(destination) {
  if (!destination) return;
  actualizarInformacionDestino(destination);
  document.getElementById('navRouteName').textContent = destination.name || 'Destination';
  document.getElementById('navDestinationCoords').textContent =
    `${destination.lat.toFixed(5)}, ${destination.lon.toFixed(5)}`;
  if (!mapReady) return;

  if (markerDestino) markerDestino.remove();
  const markerElement = document.createElement('span');
  markerElement.className = 'destination-marker';
  markerElement.setAttribute('role', 'img');
  markerElement.setAttribute('aria-label', `Destination: ${destination.name || 'Destination'}`);
  markerElement.textContent = '📍';

  markerDestino = new maplibregl.Marker({ element: markerElement, anchor: 'bottom' })
    .setLngLat([destination.lon, destination.lat])
    .addTo(map);
}

function actualizarInformacionDestino(destination) {
  const panel = document.getElementById('destinationInfo');
  const name = document.getElementById('destinationInfoName');
  const coordinates = document.getElementById('destinationInfoCoords');
  if (!destination) {
    panel.classList.add('hidden');
    name.textContent = '';
    coordinates.textContent = '';
    return;
  }
  name.textContent = destination.name || 'Selected destination';
  coordinates.textContent = `${destination.lat.toFixed(5)}, ${destination.lon.toFixed(5)}`;
  panel.classList.remove('hidden');
}

function formatDistance(meters) {
  if (!Number.isFinite(meters)) return '--';
  const feet = meters * 3.28084;
  return feet >= 528 ? `${(meters / 1609.344).toFixed(1)} mi` : `${Math.round(feet)} ft`;
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '--';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `~${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return remainingMinutes ? `~${hours} h ${remainingMinutes} min` : `~${hours} h`;
}

function crearElementoSvg(nombre, atributos) {
  const elemento = document.createElementNS('http://www.w3.org/2000/svg', nombre);
  Object.entries(atributos).forEach(([clave, valor]) => elemento.setAttribute(clave, valor));
  return elemento;
}

function muestrearRuta(points, maxPoints = 100) {
  let distance = 0;
  const measured = points.map((point, index) => {
    if (index > 0) distance += gpxNav.haversine(points[index - 1], point);
    return { ...point, distance };
  });
  if (measured.length <= maxPoints) return measured;
  return Array.from({ length: maxPoints }, (_, index) =>
    measured[Math.round(index * (measured.length - 1) / (maxPoints - 1))]
  );
}

async function prepararPerfilRuta(points) {
  const requestId = ++routeProfileRequestVersion;
  const chart = document.getElementById('routeProfileChart');
  const status = document.getElementById('routeProfileStatus');
  chart.replaceChildren();
  routeProfileSamples = [];
  const samples = muestrearRuta(points);
  routeProfileTotalMeters = samples.at(-1)?.distance || 0;
  if (samples.length < 2) {
    status.textContent = 'The route does not have enough points to show the profile.';
    actualizarProgresoVisual();
    return;
  }

  const missing = samples.filter(point => !Number.isFinite(point.ele));
  let elevationError = '';
  if (missing.length > 0) {
    const params = new URLSearchParams({
      latitude: missing.map(point => point.lat).join(','),
      longitude: missing.map(point => point.lon).join(',')
    });
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(`https://api.open-meteo.com/v1/elevation?${params}`, {
        signal: controller.signal
      });
      if (!response.ok) throw new Error(`The elevation service responded ${response.status}.`);
      const data = await response.json();
      if (requestId !== routeProfileRequestVersion) return;
      if (!Array.isArray(data.elevation) || data.elevation.length !== missing.length) {
        throw new Error('The elevation service returned incomplete data.');
      }
      missing.forEach((point, index) => {
        if (Number.isFinite(data.elevation[index])) point.ele = data.elevation[index];
      });
    } catch (error) {
      if (requestId !== routeProfileRequestVersion) return;
      elevationError = error.message;
      console.error('Could not get route elevation:', error);
    } finally {
      clearTimeout(timeoutId);
    }
  }

  if (requestId !== routeProfileRequestVersion) return;
  const profile = samples.filter(point => Number.isFinite(point.ele));
  if (profile.length < 2) {
    status.textContent = elevationError
      ? `Could not load elevation profile: ${elevationError}`
      : 'No elevation data available for this route.';
    actualizarProgresoVisual();
    return;
  }

  const width = 600, height = 100;
  const left = 10, right = 10, top = 8, bottom = 8;
  const rawMin = Math.min(...profile.map(point => point.ele));
  const rawMax = Math.max(...profile.map(point => point.ele));
  const range = Math.max(rawMax - rawMin, 1);
  const minElevation = rawMin - range * 0.08;
  const maxElevation = rawMax + range * 0.08;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  routeProfileSamples = profile.map(point => ({
    distance: point.distance,
    x: left + (routeProfileTotalMeters > 0 ? point.distance / routeProfileTotalMeters : 0) * plotWidth,
    y: top + (maxElevation - point.ele) / (maxElevation - minElevation) * plotHeight
  }));
  const linePoints = routeProfileSamples.map(point => `${point.x},${point.y}`).join(' ');
  const areaPoints = `${left},${height - bottom} ${linePoints} ${left + plotWidth},${height - bottom}`;
  chart.appendChild(crearElementoSvg('polygon', { points: areaPoints, class: 'route-profile-area' }));
  chart.appendChild(crearElementoSvg('polyline', { points: linePoints, class: 'route-profile-line' }));
  chart.appendChild(crearElementoSvg('line', {
    id: 'routeProfileProgressLine',
    x1: left, x2: left, y1: top, y2: height - bottom,
    class: 'route-profile-progress-line'
  }));
  chart.appendChild(crearElementoSvg('circle', {
    id: 'routeProfileProgressPoint',
    cx: left, cy: routeProfileSamples[0].y, r: 4,
    class: 'route-profile-progress-point'
  }));
  status.textContent = elevationError
    ? `Partial profile; could not get all elevations.`
    : `${Math.round(rawMin * 3.28084)}–${Math.round(rawMax * 3.28084)} ft elevation`;
  actualizarProgresoVisual();
}

function actualizarProgresoVisual() {
  const totalDistance = routeProfileTotalMeters || routeDistances.at(-1) || 0;
  const completedDistance = Math.max(0, Math.min(progressMeters, totalDistance));
  const percent = totalDistance > 0 ? Math.round(completedDistance / totalDistance * 100) : 0;
  const label = `${percent}% · ${formatDistance(completedDistance)} / ${formatDistance(totalDistance)}`;
  const profileProgress = document.getElementById('routeProfileProgress');
  const mapProgressLabel = document.getElementById('mapProgressLabel');
  const mapProgressBar = document.getElementById('mapProgressBar');
  if (profileProgress) profileProgress.textContent = label;
  if (mapProgressLabel) mapProgressLabel.textContent = label;
  if (mapProgressBar) mapProgressBar.value = percent;

  const point = routeProfileSamples[0];
  const progressLine = document.getElementById('routeProfileProgressLine');
  const progressPoint = document.getElementById('routeProfileProgressPoint');
  if (!point || !progressLine || !progressPoint) return;
  const distance = completedDistance;
  let nextIndex = routeProfileSamples.findIndex(sample => sample.distance >= distance);
  if (nextIndex < 0) nextIndex = routeProfileSamples.length - 1;
  const start = routeProfileSamples[Math.max(0, nextIndex - 1)];
  const end = routeProfileSamples[nextIndex];
  const span = end.distance - start.distance;
  const fraction = span > 0 ? (distance - start.distance) / span : 0;
  const x = start.x + (end.x - start.x) * fraction;
  const y = start.y + (end.y - start.y) * fraction;
  progressLine.setAttribute('x1', String(x));
  progressLine.setAttribute('x2', String(x));
  progressPoint.setAttribute('cx', String(x));
  progressPoint.setAttribute('cy', String(y));
}

function actualizarIconoInstruccion() {
  const icon = document.getElementById('navTurnIcon');
  if (!icon) return;
  const path = icon.querySelector('path');
  const turn = gpxNav.turns.find(item => item.distFromStart > progressMeters);
  const maneuver = turn?.code ?? protocol.MANEUVER.STRAIGHT;
  const arrived = maneuver === protocol.MANEUVER.ARRIVE;
  path.setAttribute('d', arrived
    ? 'M12 2.5 14.9 8.4 21.5 9.4 16.8 14l1.1 6.6-5.9-3.1-5.9 3.1L7.2 14 2.5 9.4l6.6-1z'
    : 'M12 2 3 12h6v10h6V12h6z');
  icon.style.transform = arrived ? '' : `rotate(${NAV_ICON_ROTATION[maneuver] || 0}deg)`;
  icon.classList.toggle('arrived', arrived);
  icon.setAttribute('aria-label', turn?.label || (arrived ? 'Destination reached' : 'Continue straight'));
}

function actualizarResumenNavegacion(instruction = '') {
  const totalMeters = routeDistances.at(-1) || 0;
  const remainingMeters = Math.max(0, totalMeters - progressMeters);
  const estimatedSeconds = routeEstimatedSeconds !== null && totalMeters > 0
    ? routeEstimatedSeconds * remainingMeters / totalMeters
    : remainingMeters / (15000 / 3600);
  const turnText = instruction.split('|')[0].trim();
  document.getElementById('navNextTurn').textContent = turnText || 'Follow the route';
  document.getElementById('navSubinstruction').textContent = turnText
    ? 'Next turn'
    : 'Start a route to see the next instruction.';
  actualizarIconoInstruccion();
  document.getElementById('navTotalDistance').textContent = formatDistance(totalMeters);
  document.getElementById('navRemainingDistance').textContent = formatDistance(remainingMeters);
  document.getElementById('navEstimatedTime').textContent = formatDuration(estimatedSeconds);
  actualizarProgresoVisual();
}

function actualizarOrientacionMapa(position, gpsHeading = null) {
  if (!mapReady || !navigationRunning || rotationLocked) return;
  let heading = Number.isFinite(gpsHeading) && gpsHeading >= 0 ? gpsHeading : null;
  if (heading === null && lastHeadingPosition) {
    const movement = gpxNav.haversine(lastHeadingPosition, position);
    if (movement >= 4) heading = gpxNav.bearing(lastHeadingPosition, position);
  }
  lastHeadingPosition = position;
  if (heading !== null) map.rotateTo(heading, { duration: 500 });
}

function actualizarMarcadorUsuario(position) {
  if (!mapReady) return;
  if (!markerUsuario) {
    const element = document.createElement('span');
    element.className = 'user-marker';
    element.setAttribute('aria-label', 'Your location');
    markerUsuario = new maplibregl.Marker({ element, anchor: 'center' }).setLngLat(position).addTo(map);
  } else {
    markerUsuario.setLngLat(position);
  }
}

function actualizarMarcadorBicicleta(position) {
  if (!mapReady) return;
  if (!markerBicicleta) {
    const element = document.createElement('span');
    element.className = 'bike-marker';
    element.setAttribute('role', 'img');
    element.setAttribute('aria-label', 'Current bike position');
    element.textContent = '🚴';
    markerBicicleta = new maplibregl.Marker({ element, anchor: 'center' }).setLngLat(position).addTo(map);
  } else {
    markerBicicleta.setLngLat(position);
  }
}

function actualizarProgresoRuta(position) {
  if (gpxNav.points.length < 2) return;
  let closestDistance = Infinity;
  let closestProgress = progressMeters;
  let closestIndex = simulatedIndex;
  const latScale = 111320;
  const lonScale = latScale * Math.cos(position.lat * Math.PI / 180);

  for (let i = Math.max(0, simulatedIndex - 2); i < gpxNav.points.length - 1; i++) {
    const start = gpxNav.points[i];
    const end = gpxNav.points[i + 1];
    const ax = (start.lon - position.lon) * lonScale;
    const ay = (start.lat - position.lat) * latScale;
    const bx = (end.lon - position.lon) * lonScale;
    const by = (end.lat - position.lat) * latScale;
    const dx = bx - ax;
    const dy = by - ay;
    const lengthSquared = dx * dx + dy * dy;
    const fraction = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lengthSquared));
    const distance = Math.hypot(ax + fraction * dx, ay + fraction * dy);
    if (distance < closestDistance) {
      closestDistance = distance;
      closestProgress = routeDistances[i] + fraction * (routeDistances[i + 1] - routeDistances[i]);
      closestIndex = i;
    }
  }

  if (closestDistance <= toleranciaSeguimiento(position.accuracy)) {
    progressMeters = Math.max(progressMeters, closestProgress);
    simulatedIndex = Math.max(simulatedIndex, closestIndex);
  }
  return closestDistance;
}

function toleranciaSeguimiento(accuracy) {
  return Number.isFinite(accuracy) ? Math.max(50, Math.min(accuracy, 100)) : 50;
}

function comprobarDesvioRuta(distanceFromRoute, accuracy) {
  if (!navigationRunning || !automaticReroutingEnabled || autoRecalculationInProgress) {
    offRouteSince = null;
    return;
  }
  if (distanceFromRoute <= toleranciaSeguimiento(accuracy)) {
    offRouteSince = null;
    return;
  }
  if (offRouteSince === null) {
    offRouteSince = Date.now();
    return;
  }
  if (Date.now() - offRouteSince >= 5000) {
    offRouteSince = null;
    recalcularRuta(true);
  }
}

// --- Map Initialization ---
async function initMap() {
  if (map) return;
  try {
    const response = await fetch('https://tiles.openfreemap.org/styles/liberty');
    if (!response.ok) throw new Error(`The map service responded ${response.status}.`);
    const style = await response.json();
    style.layers = style.layers.filter(layer => layer.type !== 'raster');
    Object.keys(style.sources).forEach(sourceId => {
      if (style.sources[sourceId].type === 'raster') delete style.sources[sourceId];
    });

    map = new maplibregl.Map({
      container: 'mapa',
      style,
      center: (() => { try { const p = JSON.parse(localStorage.getItem('ekd_last_gps') || 'null'); return (p && p.lon && p.lat) ? [p.lon, p.lat] : [-121.8947, 36.6002]; } catch (_) { return [-121.8947, 36.6002]; } })(),
      zoom: 14,
      minZoom: 5,
      maxZoom: 20,
      attributionControl: false
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
    const rotationControl = document.createElement('div');
    rotationControl.className = 'maplibregl-ctrl maplibregl-ctrl-group';
    rotationToggleButton = document.createElement('button');
    rotationToggleButton.type = 'button';
    rotationToggleButton.className = 'map-rotation-toggle';
    rotationToggleButton.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="m15.5 8.5-2.3 4.7-4.7 2.3 2.3-4.7z" fill="currentColor"/></svg>';
    rotationToggleButton.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      setMapRotationLocked(!rotationLocked);
    });
    rotationControl.appendChild(rotationToggleButton);
    map.getContainer().querySelector('.maplibregl-ctrl-top-right').appendChild(rotationControl);
    setMapRotationLocked(rotationLocked);
    map.on('click', event => {
      if (document.getElementById('plannerScreen').classList.contains('hidden')) return;
      const coordinates = `${event.lngLat.lat.toFixed(5)}, ${event.lngLat.lng.toFixed(5)}`;
      selectedDestination = {
        lat: event.lngLat.lat,
        lon: event.lngLat.lng,
        name: coordinates
      };
      document.getElementById('inputBuscador').value = selectedDestination.name;
      document.getElementById('btnAbrirNavegacion').disabled = true;
      actualizarMarcadorDestino(selectedDestination);
      buscarDireccionDestino(selectedDestination);
    });
    map.on('load', () => {
      mapReady = true;
      prepararFuentesMapa();
      dibujarRuta(routeCoordinates, routeColor);
      if (lastKnownPosition) {
        map.flyTo({ center: [lastKnownPosition.lon, lastKnownPosition.lat], zoom: 15 });
        actualizarMarcadorUsuario([lastKnownPosition.lon, lastKnownPosition.lat]);
      }
      const destination = activeDestination || selectedDestination;
      if (destination) actualizarMarcadorDestino(destination);
    });
    map.on('error', event => console.error('Error loading the vector map:', event.error));
  } catch (error) {
    console.error('Could not initialize the vector map:', error);
    document.getElementById('mapa').textContent = 'Could not load vector map. Check your connection and try again.';
  }

  if (navigator.geolocation) {
    navigator.geolocation.getCurrentPosition(pos => {
      lastKnownPosition = { lat: pos.coords.latitude, lon: pos.coords.longitude, acc: pos.coords.accuracy }; try { localStorage.setItem('ekd_last_gps', JSON.stringify(lastKnownPosition)); } catch (_) {}
      if (mapReady) {
        map.flyTo({ center: [lastKnownPosition.lon, lastKnownPosition.lat], zoom: 15 });
        actualizarMarcadorUsuario([lastKnownPosition.lon, lastKnownPosition.lat]);
      }
    }, () => {}, { timeout: 5000 });
  }
}

function setMapRotationLocked(locked) {
  rotationLocked = locked;
  if (rotationLocked) {
    map.dragRotate.disable();
    map.touchZoomRotate.disableRotation();
    map.resetNorth({ duration: 250 });
  } else {
    map.dragRotate.enable();
    map.touchZoomRotate.enableRotation();
  }
  rotationToggleButton.classList.toggle('rotation-locked', rotationLocked);
  rotationToggleButton.classList.toggle('rotation-enabled', !rotationLocked);
  rotationToggleButton.setAttribute('aria-pressed', String(rotationLocked));
  rotationToggleButton.setAttribute(
    'aria-label',
    rotationLocked ? 'Enable map rotation' : 'Lock map rotation'
  );
  rotationToggleButton.title = rotationLocked ? 'Rotation locked; tap to enable rotation' : 'Rotation enabled; tap to lock rotation';
}

// --- Address Autocomplete ---
async function buscarDestinoPorTexto(query) {
  const params = new URLSearchParams({
    format: 'json',
    q: query,
    limit: '1',
    countrycodes: 'us'
  });
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15000);
  let response;
  try {
    response = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
      headers: { 
        'Accept-Language': 'en',
        'User-Agent': 'E-EKDNavPro/1.0 (https://github.com/your-repo; contact@your-domain.com)'
      },
      signal: controller.signal
    });
  } finally {
    clearTimeout(timeoutId);
  }
  if (!response.ok) throw new Error(`The address service responded ${response.status}.`);
  const [result] = await response.json();
  if (!result) throw new Error('Destination not found.');
  const lat = Number(result.lat);
  const lon = Number(result.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    throw new Error('The address service returned invalid coordinates.');
  }
  return { lat, lon, name: result.display_name };
}

async function buscarDireccionDestino(destination) {
  const requestId = ++reverseGeocodeRequestVersion;
  const wait = Math.max(0, 1000 - (Date.now() - lastReverseGeocodeAt));
  if (wait) await new Promise(resolve => setTimeout(resolve, wait));
  if (requestId !== reverseGeocodeRequestVersion) return;
  lastReverseGeocodeAt = Date.now();

  const params = new URLSearchParams({
    lat: String(destination.lat),
    lon: String(destination.lon),
    format: 'jsonv2'
  });
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(`https://nominatim.openstreetmap.org/reverse?${params}`, {
      headers: { 
        'Accept-Language': 'en',
        'User-Agent': 'E-EKDNavPro/1.0 (https://github.com/your-repo; contact@your-domain.com)'
      },
      signal: controller.signal
    });
    if (!response.ok) throw new Error(`The address service responded ${response.status}.`);
    const result = await response.json();
    if (requestId !== reverseGeocodeRequestVersion ||
        selectedDestination?.lat !== destination.lat ||
        selectedDestination?.lon !== destination.lon) return;
    const address = result.display_name?.trim();
    if (!address) return;
    selectedDestination = { ...selectedDestination, name: address };
    document.getElementById('inputBuscador').value = address;
    actualizarMarcadorDestino(selectedDestination);
  } catch (error) {
    if (requestId === reverseGeocodeRequestVersion) {
      console.error('Could not get address for selected point:', error);
    }
  } finally {
    clearTimeout(timeoutId);
  }
}

function setupAutocomplete() {
  const input = document.getElementById('inputBuscador');
  const datalist = document.getElementById('sugerenciasDestino');
  let timeoutId = null;

  input.addEventListener('input', (e) => {
    const query = e.target.value.trim();
    reverseGeocodeRequestVersion++;
    if (selectedDestination && selectedDestination.name !== query) {
      selectedDestination = null;
      document.getElementById('btnAbrirNavegacion').disabled = true;
      actualizarInformacionDestino(null);
    }
    if (query.length < 3) return;

    clearTimeout(timeoutId);
    timeoutId = setTimeout(async () => {
      try {
        const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&countrycodes=us&viewbox=-121.98,36.72,-121.72,36.52&q=${encodeURIComponent(query)}&limit=5&countrycodes=us`, {
          headers: { 
            'Accept-Language': 'en',
            'User-Agent': 'E-EKDNavPro/1.0 (https://github.com/your-repo; contact@your-domain.com)'
          }
        });
        const data = await res.json();
        datalist.innerHTML = '';
        data.forEach(item => {
          const opt = document.createElement('option');
          opt.value = item.display_name;
          opt.dataset.lat = item.lat;
          opt.dataset.lon = item.lon;
          datalist.appendChild(opt);
        });
      } catch (err) {
        console.error('Autocomplete error:', err);
      }
    }, 300);
  });

  input.addEventListener('change', (e) => {
    const val = e.target.value;
    for (let opt of datalist.options) {
      if (opt.value === val) {
        selectedDestination = {
          lat: parseFloat(opt.dataset.lat),
          lon: parseFloat(opt.dataset.lon),
          name: val
        };
        if (map) map.flyTo({ center: [selectedDestination.lon, selectedDestination.lat], zoom: 15 });
        actualizarMarcadorDestino(selectedDestination);
        break;
      }
    }
  });
}

// --- Calculate urban bike route ---
async function calcularRutaYNavegar(
  destLat,
  destLon,
  startPosition = null,
  requestVersion = null,
  enableAutomaticRerouting = true
) {
  const requestId = requestVersion === null ? ++routeRequestVersion : requestVersion;
  try {
    let startLat = lastKnownPosition?.lat ?? 36.6002, startLon = lastKnownPosition?.lon ?? -121.8947; // Default to Monterey, CA 93940
    if (startPosition) {
      startLat = startPosition.lat;
      startLon = startPosition.lon;
    } else if (navigator.geolocation) {
      try {
        // Increased timeout to 10 seconds for better GPS lock
        const pos = await new Promise((res, rej) => navigator.geolocation.getCurrentPosition(res, rej, { 
          enableHighAccuracy: true,
          timeout: 10000 
        }));
        startLat = pos.coords.latitude;
        startLon = pos.coords.longitude;
        lastKnownPosition = { lat: startLat, lon: startLon };
      } catch (err) {
        console.warn('GPS location not available, using default area:', err.message);
      }
    }

    const fetchRoute = async (profile) => {
      const url = new URL('https://brouter.de/brouter');
      url.search = new URLSearchParams({
        lonlats: `${startLon},${startLat}|${destLon},${destLat}`,
        profile: profile,
        alternativeidx: '0',
        format: 'geojson'
      });
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 30000);
      try {
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`Service responded ${response.status}: ${errorText}`);
        }
        return await response.json();
      } finally {
        clearTimeout(timeoutId);
      }
    };

    let data;
    const profilesToTry = Array.from(new Set([routeProfile, 'trekking', 'safety', 'shortest', 'car-eco']));
    let lastRouteError = null;
    for (const profile of profilesToTry) {
      try {
        data = await fetchRoute(profile);
        lastRouteError = null;
        break;
      } catch (err) {
        lastRouteError = err;
        if (!err.message.includes('no track found')) throw err;
        console.warn(`Profile "${profile}" found no track, trying next...`);
      }
    }

    if (lastRouteError) {
      // Fallback to Valhalla (supports Fort Ord tracks, trailheads, and wider road snapping)
      for (const costing of ['bicycle', 'auto']) {
        try {
          const valhallaUrl = 'https://valhalla1.' + 'openstreetmap.de/route';
          const res = await fetch(valhallaUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              locations: [
                { lat: startLat, lon: startLon, radius: 500 },
                { lat: destLat, lon: destLon, radius: 1500 }
              ],
              costing,
              directions_options: { units: 'miles' }
            })
          });
          if (res.ok) {
            const vData = await res.json();
            const legs = vData.trip?.legs;
            if (Array.isArray(legs) && legs.length > 0) {
              // Decode Valhalla precision-6 polyline
              const coords = [];
              for (const leg of legs) {
                let index = 0, lat = 0, lon = 0;
                const str = leg.shape;
                while (index < str.length) {
                  let b, shift = 0, result = 0;
                  do { b = str.charCodeAt(index++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
                  lat += (result & 1) ? ~(result >> 1) : (result >> 1);
                  shift = 0; result = 0;
                  do { b = str.charCodeAt(index++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
                  lon += (result & 1) ? ~(result >> 1) : (result >> 1);
                  coords.push([lon / 1e6, lat / 1e6]);
                }
              }
              if (coords.length >= 2) {
                data = {
                  type: 'FeatureCollection',
                  features: [{
                    type: 'Feature',
                    properties: { 'total-time': vData.trip?.summary?.time || null },
                    geometry: { type: 'LineString', coordinates: coords }
                  }]
                };
                lastRouteError = null;
                break;
              }
            }
          }
        } catch (vErr) {
          console.warn(`Valhalla (${costing}) fallback failed:`, vErr);
        }
      }
    }

    if (lastRouteError) throw lastRouteError;

    if (requestId !== routeRequestVersion) return;
    
    const route = data.features?.find(feature =>
      feature.geometry?.type === 'LineString' && feature.geometry.coordinates?.length >= 2
    );
    
    if (!route) {
      throw new Error(`BRouter could not find a path from (${startLat}, ${startLon}) to (${destLat}, ${destLon}). Check if your location is on a routable road.`);
    }

    const coordinates = route.geometry.coordinates.map(c => ({ lat: c[1], lon: c[0], ele: c[2] }));
    const estimatedSeconds = Number(route.properties?.['total-time']);
    routeEstimatedSeconds = Number.isFinite(estimatedSeconds) && estimatedSeconds > 0 ? estimatedSeconds : null;
    activeDestination = {
      lat: destLat,
      lon: destLon,
      name: selectedDestination?.lat === destLat && selectedDestination?.lon === destLon
        ? selectedDestination.name
        : 'Destination'
    };
    automaticReroutingEnabled = enableAutomaticRerouting;

    let gpxXml = `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1"><trk><trkseg>`;
    coordinates.forEach(c => {
      gpxXml += `<trkpt lat="${c.lat}" lon="${c.lon}">`;
      if (Number.isFinite(c.ele)) gpxXml += `<ele>${c.ele}</ele>`;
      gpxXml += '</trkpt>';
    });
    gpxXml += `</trkseg></trk></gpx>`;

    gpxNav.loadGpxText(gpxXml);
    simulatedIndex = 0;
    progressMeters = 0;

    dibujarRuta(coordinates, '#2979ff');
    document.getElementById('btnAbrirNavegacion').disabled = false;
    actualizarMarcadorDestino(activeDestination);

    iniciarSeguimientoGps();
    abrirPantallaNavegacion();
  } catch (err) {
    if (requestId === routeRequestVersion) alert('Error calculating the route: ' + err.message);
  }
}

async function recalcularRuta(automatic = false) {
  if (automatic && (!navigationRunning || !automaticReroutingEnabled || autoRecalculationInProgress)) return;
  if (!activeDestination) {
    alert('There is no active destination to recalculate the route.');
    return;
  }
  if (!navigator.geolocation) {
    alert('This device does not provide GPS to recalculate the route.');
    return;
  }

  const button = document.getElementById('btnRecalcularRuta');
  const requestId = ++routeRequestVersion;
  offRouteSince = null;
  autoRecalculationInProgress = automatic;
  button.disabled = true;
  button.textContent = 'Recalculating...';
  if (automatic) document.getElementById('infoGiro').textContent = 'Off route; recalculating...';
  try {
    const position = await new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: true,
        maximumAge: 0,
        timeout: 12000
      });
    });
    if (requestId !== routeRequestVersion) return;
    await calcularRutaYNavegar(
      activeDestination.lat,
      activeDestination.lon,
      { lat: position.coords.latitude, lon: position.coords.longitude },
      requestId,
      automaticReroutingEnabled
    );
  } catch (error) {
    if (requestId === routeRequestVersion) {
      console.error('Error getting position for recalculation:', error);
      alert(`Could not recalculate the route: ${error.message}`);
    }
  } finally {
    autoRecalculationInProgress = false;
    button.disabled = false;
    button.textContent = '↻ Recalculate';
  }
}

// --- GPS Tracking and Screen Updates ---
function iniciarSeguimientoGps() {
  if (gpxNav.points.length === 0) return;

  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  navigationRunning = true;
  document.getElementById('btnPararNavPantalla').disabled = false;
  offRouteSince = null;
  simulatedIndex = 0;
  progressMeters = 0;
  routeDistances = [0];
  for (let i = 1; i < gpxNav.points.length; i++) {
    routeDistances.push(routeDistances[i - 1] + gpxNav.haversine(gpxNav.points[i - 1], gpxNav.points[i]));
  }
  prepararPerfilRuta(gpxNav.points);
  if (routeEstimatedSeconds === null) routeEstimatedSeconds = routeDistances.at(-1) / (15000 / 3600);
  lastHeadingPosition = lastKnownPosition;
  const initialNavInfo = gpxNav.getNavFrameForDistance(0);
  document.getElementById('infoGiro').textContent = initialNavInfo.info;
  actualizarResumenNavegacion(initialNavInfo.info);
  trailCoordinates.length = 0;
  actualizarFuentesMapa();
  lastSpokenInstruction = '';
  document.getElementById('btnPararNav').style.display = 'block';
  document.getElementById('btnRecalcularRuta').style.display = activeDestination ? 'inline-block' : 'none';
  if (isNativeAndroid) {
    iniciarServicioNavegacionNativo();
    return;
  }
  speakInstruction('Route started.');

  iniciarSeguimientoGpsWeb();
}

function iniciarSeguimientoGpsWeb() {
  if (!navigator.geolocation) return;
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  watchId = navigator.geolocation.watchPosition(async (pos) => {
    const currentPos = {
      lat: pos.coords.latitude,
      lon: pos.coords.longitude,
      accuracy: pos.coords.accuracy
    };
    actualizarOrientacionMapa(currentPos, pos.coords.heading);
    lastKnownPosition = currentPos;
    const speedMph = (pos.coords.speed || 0) * 2.236936;
    document.getElementById('valVelocidad').textContent = speedMph.toFixed(1);
    actualizarMarcadorUsuario([currentPos.lon, currentPos.lat]);
    actualizarMarcadorBicicleta([currentPos.lon, currentPos.lat]);
    trailCoordinates.push(currentPos);
    const distanceFromRoute = actualizarProgresoRuta(currentPos);
    actualizarFuentesMapa();
    if (!isNativeAndroid || !nativeNavigationActive) {
      comprobarDesvioRuta(distanceFromRoute, currentPos.accuracy);
    }

    const navInfo = gpxNav.getNavFrameForDistance(progressMeters);
    document.getElementById('infoGiro').textContent = navInfo.info;
    actualizarResumenNavegacion(navInfo.info);
    speakInstruction(navInfo.voiceInfo || navInfo.info.split('|')[0]);

    if (bluetooth?.connected && bluetoothReady && (!isNativeAndroid || !nativeNavigationActive)) {
      try {
        await bluetooth.write(navInfo.frame);
      } catch (error) {
        console.error('Error sending navigation via BLE:', error);
        document.getElementById('estadoConexion').textContent = '● Connection error';
        document.getElementById('estadoConexion').style.color = '#ff8a80';
      }
    }
  }, (err) => console.error('GPS error:', err), { enableHighAccuracy: true, maximumAge: 1000, timeout: 10000 });
}

function iniciarServicioNavegacionNativo() {
  const requestVersion = ++nativeNavigationRequestVersion;
  const route = {
    points: gpxNav.points.map(({ lat, lon, ele }) => ({ lat, lon, ele })),
    turns: gpxNav.turns.map(({ index, distFromStart, code, label }) => ({ index, distFromStart, code, label })),
    destination: activeDestination ? { lat: activeDestination.lat, lon: activeDestination.lon } : null,
    automaticRerouting: automaticReroutingEnabled,
    routeColor,
    voiceEnabled,
    routeProfile
  };
  EkdNav.startNavigation(route).then(() => {
    if (requestVersion !== nativeNavigationRequestVersion) {
      if (navigationRunning) iniciarServicioNavegacionNativo();
      else EkdNav.stopNavigation().catch(error => console.error('Could not stop the native service:', error));
      return;
    }
    nativeNavigationActive = true;
  }).catch(error => {
    if (requestVersion !== nativeNavigationRequestVersion) return;
    nativeNavigationActive = false;
    console.error('Could not start Android navigation service:', error);
    document.getElementById('infoGiro').textContent = 'Background GPS is not available: ' + error.message;
    if (navigationRunning) {
      speakInstruction('Route started.');
      iniciarSeguimientoGpsWeb();
    }
  });
}

function aplicarEstadoNavegacionNativo(status) {
  if (!status || !status.running) {
    if (navigationRunning) {
      navigationRunning = false;
      nativeNavigationActive = false;
      document.getElementById('btnPararNavPantalla').disabled = true;
      document.getElementById('btnPararNav').style.display = 'none';
      document.getElementById('btnRecalcularRuta').style.display = 'none';
      document.getElementById('infoGiro').textContent = 'The Android navigation service has stopped.';
    }
    return;
  }
  if (!Array.isArray(status.points) || status.points.length < 2) return;
  gpxNav.points = status.points;
  gpxNav.turns = Array.isArray(status.turns) ? status.turns : [];
  const destinationPoint = status.points.at(-1);
  activeDestination = status.destination || {
    lat: destinationPoint.lat,
    lon: destinationPoint.lon,
    name: 'Route destination'
  };
  actualizarMarcadorDestino(activeDestination);
  automaticReroutingEnabled = Boolean(status.automaticRerouting);
  voiceEnabled = status.voiceEnabled !== false;
  actualizarBotonVoz();
  routeColor = status.routeColor || (automaticReroutingEnabled ? '#2979ff' : '#2979ff');
  navigationRunning = true;
  nativeNavigationActive = true;
  document.getElementById('btnAbrirNavegacion').disabled = false;
  document.getElementById('btnPararNavPantalla').disabled = false;
  document.getElementById('navRouteName').textContent = activeDestination?.name || 'GPX route';
  progressMeters = Number(status.progressMeters) || 0;
  routeDistances = [0];
  for (let i = 1; i < gpxNav.points.length; i++) {
    routeDistances.push(routeDistances[i - 1] + gpxNav.haversine(gpxNav.points[i - 1], gpxNav.points[i]));
  }
  prepararPerfilRuta(gpxNav.points);
  actualizarResumenNavegacion(status.info || '');
  dibujarRuta(gpxNav.points, routeColor);
  document.getElementById('btnPararNav').style.display = 'block';
  document.getElementById('btnRecalcularRuta').style.display = activeDestination ? 'inline-block' : 'none';
  if (status.info) document.getElementById('infoGiro').textContent = status.info;
  if (Number.isFinite(status.latitude) && Number.isFinite(status.longitude)) {
    actualizarPosicionDesdeNativo(status);
  }
}

function actualizarPosicionDesdeNativo(position) {
  const currentPos = { lat: position.latitude, lon: position.longitude };
  actualizarOrientacionMapa(currentPos, position.heading);
  lastKnownPosition = currentPos;
  if (Number.isFinite(position.progressMeters)) progressMeters = Math.max(progressMeters, position.progressMeters);
  actualizarProgresoVisual();
  document.getElementById('valVelocidad').textContent = ((Number(position.speedKmh) || 0) * 0.621371).toFixed(1);
  actualizarMarcadorUsuario([currentPos.lon, currentPos.lat]);
  actualizarMarcadorBicicleta([currentPos.lon, currentPos.lat]);
  trailCoordinates.push(currentPos);
  actualizarFuentesMapa();
  if (position.info) {
    document.getElementById('infoGiro').textContent = position.info;
    actualizarResumenNavegacion(position.info);
  }
}

function actualizarBotonVoz() {
  const btnVoz = document.getElementById('btnVoz');
  if (!btnVoz) return;
  btnVoz.textContent = voiceEnabled ? 'Voice: on' : 'Voice: off';
  btnVoz.setAttribute('aria-pressed', String(voiceEnabled));
  btnVoz.setAttribute('aria-label', voiceEnabled ? 'Disable voice' : 'Enable voice');
  const navVoiceButton = document.getElementById('btnVozNav');
  if (navVoiceButton) {
    navVoiceButton.textContent = voiceEnabled ? 'Voice: on' : 'Voice: off';
    navVoiceButton.setAttribute('aria-pressed', String(voiceEnabled));
  }
}

function detenerNavegacion() {
  if (typeof stopAndSaveRideRecording === "function" && isRecordingRide) stopAndSaveRideRecording();
  routeRequestVersion++;
  navigationRunning = false;
  offRouteSince = null;
  autoRecalculationInProgress = false;
  if (watchId !== null) {
    navigator.geolocation.clearWatch(watchId);
    watchId = null;
  }
  if (isNativeAndroid) {
    nativeNavigationRequestVersion++;
    nativeNavigationActive = false;
    EkdNav.stopNavigation().catch(error => console.error('Could not stop the native service:', error));
  }
  if (bluetooth?.connected && !isNativeAndroid) {
    bluetooth.write(protocol.encodeNavStop()).catch(err => console.error('Error stopping BLE navigation:', err));
  }
  document.getElementById('btnPararNav').style.display = 'none';
  document.getElementById('btnRecalcularRuta').style.display = 'none';
  document.getElementById('btnPararNavPantalla').disabled = true;
  document.getElementById('btnRecalcularNav').style.display = 'none';
  document.getElementById('infoGiro').textContent = 'Navigation stopped';
  actualizarResumenNavegacion('Navigation stopped');
  speakInstruction('Navigation stopped');
}

function abrirPantallaNavegacion() {
  if (typeof startRideRecording === "function" && !isRecordingRide) startRideRecording(null);
  const planner = document.getElementById('plannerScreen');
  const navigationScreen = document.getElementById('navigationScreen');
  const workspace = document.getElementById('workspace');
  if (document.getElementById('btnAbrirNavegacion').disabled) return;
  planner.classList.add('hidden');
  navigationScreen.classList.remove('hidden');
  workspace.classList.add('navigation-mode');
  document.getElementById('navigationMapHost').appendChild(workspace);
  document.getElementById('btnPararNavPantalla').disabled = !navigationRunning;
  document.getElementById('btnRecalcularNav').style.display = activeDestination && navigationRunning ? 'inline-block' : 'none';
  actualizarMarcadorDestino(activeDestination || selectedDestination);
  actualizarResumenNavegacion(document.getElementById('infoGiro').textContent);
  if (map) requestAnimationFrame(() => map.resize());
}

function volverAPlanificacion() {
  const planner = document.getElementById('plannerScreen');
  const navigationScreen = document.getElementById('navigationScreen');
  const workspace = document.getElementById('workspace');
  planner.insertBefore(workspace, document.getElementById('planningFooter'));
  workspace.classList.remove('navigation-mode');
  navigationScreen.classList.add('hidden');
  planner.classList.remove('hidden');
  if (map) requestAnimationFrame(() => map.resize());
}

function tilesParaRegion(bounds) {
  const [west, south, east, north] = bounds;
  const tiles = [];
  const firstLon = Math.floor(west / 5) * 5;
  const lastLon = Math.floor((east - 1e-8) / 5) * 5;
  const firstLat = Math.floor(south / 5) * 5;
  const lastLat = Math.floor((north - 1e-8) / 5) * 5;
  for (let lon = firstLon; lon <= lastLon; lon += 5) {
    for (let lat = firstLat; lat <= lastLat; lat += 5) {
      const lonLabel = `${lon < 0 ? 'W' : 'E'}${Math.abs(lon)}`;
      const latLabel = `${lat < 0 ? 'S' : 'N'}${Math.abs(lat)}`;
      tiles.push(`${lonLabel}_${latLabel}.rd5`);
    }
  }
  return tiles;
}

const BROUTER_DB_NAME = 'bidebizi-brouter';
const BROUTER_DB_VERSION = 1;
const BROUTER_STORE_NAME = 'segments';

function abrirBaseDatosBrouter() {
  if (!('indexedDB' in window)) {
    return Promise.reject(new Error('This browser does not allow saving data inside BideBizi.'));
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(BROUTER_DB_NAME, BROUTER_DB_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(BROUTER_STORE_NAME)) {
        request.result.createObjectStore(BROUTER_STORE_NAME, { keyPath: 'name' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open BRouter storage.'));
    request.onblocked = () => reject(new Error('Close other BideBizi tabs and try again.'));
  });
}

async function leerSegmentosBrouter() {
  const database = await abrirBaseDatosBrouter();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(BROUTER_STORE_NAME, 'readonly');
    const request = transaction.objectStore(BROUTER_STORE_NAME).getAll();
    let segments = [];
    request.onsuccess = () => {
      segments = request.result;
    };
    transaction.oncomplete = () => {
      database.close();
      resolve(segments);
    };
    transaction.onabort = () => {
      database.close();
      reject(transaction.error || request.error || new Error('Could not read saved BRouter data.'));
    };
  });
}

async function guardarSegmentosBrouter(files) {
  const uniqueFiles = Array.from(new Map(files.map(file => [file.name, file])).values());
  const invalidFile = uniqueFiles.find(file => !/^[EW]\d+_[NS]\d+\.rd5$/i.test(file.name) || file.size === 0);
  if (invalidFile) {
    throw new Error(`${invalidFile.name} is not a valid .rd5 segment.`);
  }

  const existingSegments = await leerSegmentosBrouter();
  const existingByName = new Map(existingSegments.map(segment => [segment.name, segment.size]));
  const additionalBytes = uniqueFiles.reduce((total, file) =>
    total + Math.max(0, file.size - (existingByName.get(file.name) || 0)), 0);
  const storage = navigator.storage;
  if (storage?.estimate) {
    const estimate = await storage.estimate();
    if (Number.isFinite(estimate.quota) && Number.isFinite(estimate.usage)) {
      const availableBytes = Math.max(0, estimate.quota - estimate.usage);
      if (additionalBytes > availableBytes) {
        throw new Error(`Not enough space in browser. Need ${(additionalBytes / 1048576).toFixed(1)} MB.`);
      }
    }
  }

  let persistentStorage = null;
  if (storage?.persist) {
    try {
      persistentStorage = await storage.persist();
    } catch (error) {
      console.warn('Could not request persistent storage for BRouter:', error);
    }
  }

  const database = await abrirBaseDatosBrouter();
  await new Promise((resolve, reject) => {
    const transaction = database.transaction(BROUTER_STORE_NAME, 'readwrite');
    const store = transaction.objectStore(BROUTER_STORE_NAME);
    try {
      for (const file of uniqueFiles) {
        store.put({
          name: file.name,
          size: file.size,
          lastModified: file.lastModified,
          blob: file
        });
      }
    } catch (error) {
      transaction.abort();
      database.close();
      reject(error);
      return;
    }
    transaction.onabort = () => reject(transaction.error || new Error('The browser cancelled saving BRouter segments.'));
    transaction.oncomplete = () => {
      database.close();
      resolve();
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error || new Error('Could not save BRouter segments.'));
    };
  });
  return { count: uniqueFiles.length, persistentStorage };
}

async function borrarSegmentosBrouter() {
  const database = await abrirBaseDatosBrouter();
  await new Promise((resolve, reject) => {
    const transaction = database.transaction(BROUTER_STORE_NAME, 'readwrite');
    transaction.objectStore(BROUTER_STORE_NAME).clear();
    transaction.oncomplete = () => {
      database.close();
      resolve();
    };
    transaction.onabort = () => {
      database.close();
      reject(transaction.error || new Error('Could not delete BRouter data.'));
    };
  });
}

async function actualizarResumenDatosBrouter() {
  const segments = await leerSegmentosBrouter();
  const totalBytes = segments.reduce((total, segment) => total + segment.size, 0);
  const summary = document.getElementById('resumenDatosBrouter');
  const deleteButton = document.getElementById('btnBorrarDatosBrouter');
  deleteButton.disabled = segments.length === 0;
  const countLabel = segments.length === 1 ? '1 saved segment' : `${segments.length} saved segments`;
  summary.textContent = segments.length
    ? `${countLabel} in this browser (${formatearTamanoBrouter(totalBytes)}).`
    : 'No BRouter segments saved in this browser.';
}

function formatearTamanoBrouter(bytes) {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

async function buscarRegionesBrouter() {
  const queryInput = document.getElementById('inputRegionBrouter');
  const select = document.getElementById('selectRegionBrouter');
  const downloadButton = document.getElementById('btnDescargarDatosBrouter');
  const searchButton = document.getElementById('btnBuscarRegionBrouter');
  const status = document.getElementById('estadoDatosBrouter');
  const query = queryInput.value.trim();
  if (query.length < 2) {
    status.textContent = 'Type at least two characters to search.';
    return;
  }

  searchButton.disabled = true;
  downloadButton.disabled = true;
  select.disabled = true;
  select.replaceChildren(new Option('Searching…', ''));
  status.textContent = 'Searching for country or region worldwide...';
  try {
    const wait = Math.max(0, 1000 - (Date.now() - lastBrouterSearchAt));
    if (wait) await new Promise(resolve => setTimeout(resolve, wait));
    lastBrouterSearchAt = Date.now();
    const params = new URLSearchParams({
      q: query,
      format: 'jsonv2',
      limit: '10',
      addressdetails: '1',
      countrycodes: 'us'
    });
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000);
    let response;
    try {
      response = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
        headers: { 
          'Accept-Language': 'en',
          'User-Agent': 'E-EKDNavPro/1.0 (https://github.com/your-repo; contact@your-domain.com)'
        },
        signal: controller.signal
      });
    } finally {
      clearTimeout(timeoutId);
    }
    if (!response.ok) throw new Error(`The search service responded ${response.status}.`);
    const results = await response.json();
    select.replaceChildren();
    results.forEach((result, index) => {
      if (!Array.isArray(result.boundingbox) || result.boundingbox.length !== 4) return;
      const [south, north, west, east] = result.boundingbox.map(Number);
      if (![west, south, east, north].every(Number.isFinite) || east <= west || north <= south) return;
      const option = new Option(result.display_name, String(index));
      option.dataset.bounds = JSON.stringify([west, south, east, north]);
      select.add(option);
    });
    if (select.options.length === 0) {
      select.add(new Option('No regions found with downloadable boundaries', ''));
      status.textContent = 'Try a country, province, or city name.';
      return;
    }
    select.disabled = false;
    downloadButton.disabled = false;
    status.textContent = `${select.options.length} results. Choose one to download its 5° segments; the size may be large.`;
  } catch (error) {
    console.error('Error searching BRouter regions:', error);
    select.replaceChildren(new Option('Could not complete search', ''));
    status.textContent = `Could not search region: ${error.message}`;
  } finally {
    searchButton.disabled = false;
  }
}

async function descargarDatosBrouter() {
  const select = document.getElementById('selectRegionBrouter');
  const status = document.getElementById('estadoDatosBrouter');
  const selectedOption = select.selectedOptions[0];
  if (!selectedOption?.dataset.bounds) throw new Error('Search and select a valid BRouter region.');
  const bounds = JSON.parse(selectedOption.dataset.bounds);
  const region = { label: selectedOption.textContent, bounds };
  const tiles = tilesParaRegion(bounds);
  if (tiles.length === 0) throw new Error('The selected region does not contain downloadable segments.');
  if (!window.confirm(`Downloading ${tiles.length} data files for ${region.label}. Files may take hundreds of MB. Continue?`)) return;

  const button = document.getElementById('btnDescargarDatosBrouter');
  button.disabled = true;
  try {
    for (let index = 0; index < tiles.length; index++) {
      const filename = tiles[index];
      status.textContent = `Requesting ${index + 1} of ${tiles.length}: ${filename}`;
      const url = `https://brouter.de/brouter/segments4/${filename}`;
      if (isNativeAndroid) {
        await EkdNav.downloadBrouterSegment({ url, filename });
      } else {
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        link.rel = 'noopener';
        document.body.appendChild(link);
        link.click();
        link.remove();
      }
      if (index < tiles.length - 1) {
        await new Promise(resolve => setTimeout(resolve, 700));
      }
    }
    const downloadLocation = isNativeAndroid ? 'the Android Downloads folder' : 'the browser Downloads folder';
    status.textContent = `Requested ${tiles.length} files for ${region.label}. Check ${downloadLocation} then import them into BideBizi.`;
  } finally {
    button.disabled = false;
  }
}

// --- Save Vector Map Offline ---
function tileX(longitude, zoom) {
  return Math.floor((longitude + 180) / 360 * (2 ** zoom));
}

function tileY(latitude, zoom) {
  const radians = Math.max(-85.05112878, Math.min(85.05112878, latitude)) * Math.PI / 180;
  return Math.floor((1 - Math.asinh(Math.tan(radians)) / Math.PI) / 2 * (2 ** zoom));
}

async function crearListaTeselas(bounds) {
  const response = await fetch('https://tiles.openfreemap.org/planet');
  if (!response.ok) throw new Error(`The map service responded ${response.status}.`);
  const tileJson = await response.json();
  const template = tileJson.tiles?.[0];
  if (!template || !Number.isInteger(tileJson.minzoom) || !Number.isInteger(tileJson.maxzoom)) {
    throw new Error('The vector map service returned an invalid configuration.');
  }

  const urls = new Set();
  for (let zoom = tileJson.minzoom; zoom <= tileJson.maxzoom; zoom++) {
    const tileCount = 2 ** zoom;
    const minX = tileX(bounds.getWest(), zoom);
    const maxX = tileX(bounds.getEast(), zoom);
    const minY = tileY(bounds.getNorth(), zoom);
    const maxY = tileY(bounds.getSouth(), zoom);
    for (let x = minX; x <= maxX; x++) {
      const wrappedX = ((x % tileCount) + tileCount) % tileCount;
      for (let y = minY; y <= maxY; y++) {
        if (y >= 0 && y < tileCount) {
          urls.add(template.replace('{z}', zoom).replace('{x}', wrappedX).replace('{y}', y));
          if (urls.size > 2000) {
            throw new Error('The area is too large. Zoom in the map and try again.');
          }
        }
      }
    }
  }
  return Array.from(urls);
}

async function serviceWorkerMessage(type, data = {}, timeoutMs = 120000) {
  const registration = await navigator.serviceWorker.ready;
  const worker = navigator.serviceWorker.controller || registration.active;
  if (!worker) throw new Error('Service Worker is not active. Reload the app and try again.');

  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => {
      channel.port1.close();
      reject(new Error('Timed out processing offline map.'));
    }, timeoutMs);
    channel.port1.onmessage = event => {
      clearTimeout(timer);
      channel.port1.close();
      if (event.data?.error) {
        reject(new Error(event.data.error));
        return;
      }
      resolve(event.data);
    };
    try {
      worker.postMessage({ type, ...data }, [channel.port2]);
    } catch (error) {
      clearTimeout(timer);
      channel.port1.close();
      reject(error);
    }
  });
}

async function guardarMapaOffline() {
  if (!mapReady) return;
  if (!('serviceWorker' in navigator)) {
    alert('This browser does not allow saving offline maps.');
    return;
  }

  const button = document.getElementById('btnGuardarOffline');
  button.disabled = true;
  document.getElementById('btnBorrarOffline').disabled = true;
  button.textContent = 'Downloading...';
  try {
    const urls = await crearListaTeselas(map.getBounds());
    const result = await serviceWorkerMessage('CACHE_VECTOR_TILES', { urls }, 600000);
    const sizeMb = (result.bytesUsed / 1000000).toFixed(1);
    const limitMessage = result.limitReached ? ' 75 MB limit reached.' : '';
    const failureMessage = result.failed ? ` ${result.failed} tiles could not be saved.` : '';
    alert(`Vector map available offline: ${result.cached} tiles, ${sizeMb} MB of 75 MB.${limitMessage}${failureMessage}`);
  } catch (error) {
    console.error('Error saving the offline map:', error);
    alert(`Could not save the offline map: ${error.message}`);
  } finally {
    button.disabled = false;
    document.getElementById('btnBorrarOffline').disabled = false;
    button.textContent = 'Download map';
  }
}

async function borrarMapaOffline() {
  const button = document.getElementById('btnBorrarOffline');
  button.disabled = true;
  document.getElementById('btnGuardarOffline').disabled = true;
  try {
    await serviceWorkerMessage('CLEAR_VECTOR_TILES');
    alert('The downloaded vector maps were deleted.');
  } catch (error) {
    console.error('Error deleting the offline map:', error);
    alert(`Could not delete the offline map: ${error.message}`);
  } finally {
    button.disabled = false;
    document.getElementById('btnGuardarOffline').disabled = false;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  document.addEventListener('visibilitychange', () => {
    if (isNativeAndroid && document.visibilityState === 'visible') {
      EkdNav.getNavigationStatus()
        .then(aplicarEstadoNavegacionNativo)
        .catch(error => console.error('Could not update Android navigation:', error));
    }
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.error('Error registering the Service Worker:', err);
    });
  }

  if (isNativeAndroid) {
    document.getElementById('backgroundNotice').hidden = true;
    EkdNav.addListener('navigationUpdate', update => {
      if (navigationRunning) actualizarPosicionDesdeNativo(update);
      else if (update.running) {
        EkdNav.getNavigationStatus()
          .then(aplicarEstadoNavegacionNativo)
          .catch(error => console.error('Could not retrieve Android state:', error));
      }
    }).catch(error => console.error('Could not listen to Android navigation:', error));
    EkdNav.addListener('routeUpdated', route => {
      if (!navigationRunning) {
        EkdNav.getNavigationStatus()
          .then(aplicarEstadoNavegacionNativo)
          .catch(error => console.error('Could not retrieve Android route:', error));
        return;
      }
      if (!Array.isArray(route.points) || route.points.length < 2) return;
      gpxNav.points = route.points;
      gpxNav.turns = route.turns || [];
      progressMeters = Number(route.progressMeters) || 0;
      routeEstimatedSeconds = null;
      routeDistances = [0];
      for (let i = 1; i < gpxNav.points.length; i++) {
        routeDistances.push(routeDistances[i - 1] + gpxNav.haversine(gpxNav.points[i - 1], gpxNav.points[i]));
      }
      prepararPerfilRuta(gpxNav.points);
      actualizarResumenNavegacion(route.info || '');
      routeColor = route.routeColor || '#2979ff';
      dibujarRuta(gpxNav.points, routeColor);
    }).catch(error => console.error('Could not listen to recalculated route:', error));
    EkdNav.addListener('navigationError', event => {
      document.getElementById('infoGiro').textContent = event.message || 'Android navigation service error.';
      if (navigationRunning && nativeNavigationActive && watchId === null) {
        nativeNavigationActive = false;
        iniciarSeguimientoGpsWeb();
      }
    }).catch(error => console.error('Could not listen to navigation errors:', error));
    EkdNav.addListener('rerouteError', event => {
      document.getElementById('infoGiro').textContent = event.message || 'Could not recalculate route.';
    }).catch(error => console.error('Could not listen to recalculation errors:', error));
    EkdNav.getNavigationStatus()
      .then(aplicarEstadoNavegacionNativo)
      .catch(error => console.error('Could not retrieve navigation state:', error));
  }

  initMap();
  setupAutocomplete();

  if (isNativeAndroid) {
    document.getElementById('nativeConnectionControls').classList.remove('hidden');
  } else {
    document.getElementById('nativeConnectionControls').remove();
    document.getElementById('dialogConexion').remove();
  }

  if (isNativeAndroid) {
    const btnConectar = document.getElementById('btnConectar');
    const dialogConexion = document.getElementById('dialogConexion');
    const btnPairConnect = document.getElementById('btn-pair-connect');
    const btnCerrarConexion = document.getElementById('btnCerrarConexion');
    const inputMac = document.getElementById('manual-mac-input');

    bluetooth.addEventListener('statuschange', event => {
      const status = event.detail.status;
      const statusLabel = document.getElementById('estadoConexion');
      if (status === 'disconnected') {
        bluetoothReady = false;
        statusLabel.textContent = '● Disconnected';
        statusLabel.style.color = '#ff8a80';
        btnConectar.style.display = '';
      } else if (status === 'connecting' || status === 'reconnecting') {
        statusLabel.textContent = '● Connecting...';
        statusLabel.style.color = '#ffca28';
      } else if (status === 'connected') {
        bluetoothReady = true;
        statusLabel.textContent = '● EKD01 Connected';
        statusLabel.style.color = '#2979ff';
        btnConectar.style.display = 'none';
      }
    });

    inputMac.addEventListener('input', () => pairing.validateManualAddress());
    inputMac.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !btnPairConnect.disabled) btnPairConnect.click();
    });

    document.getElementById('btn-retry-camera').addEventListener('click', () => pairing.start());
    btnCerrarConexion.addEventListener('click', () => {
      pairing.stop();
      dialogConexion.close();
    });
    dialogConexion.addEventListener('close', () => pairing.stop());

    btnConectar.addEventListener('click', () => {
      dialogConexion.showModal();
      pairing.start();
    });

    btnPairConnect.addEventListener('click', async () => {
      btnPairConnect.disabled = true;
      btnConectar.disabled = true;
      try {
        document.getElementById('estadoConexion').textContent = '● Connecting...';
        await bluetooth.connectNative(inputMac.value);
        bluetoothReady = true;

        document.getElementById('estadoConexion').textContent = '● EKD01 Connected';
        document.getElementById('estadoConexion').style.color = '#2979ff';
        btnConectar.style.display = 'none';
        bluetooth.startHeartbeat(15000);
        pairing.stop();
        dialogConexion.close();
      } catch (err) {
        bluetoothReady = false;
        document.getElementById('estadoConexion').textContent = '● Disconnected';
        document.getElementById('estadoConexion').style.color = '#ff8a80';
        if (bluetooth.connected) await bluetooth.disconnect();
        document.getElementById('qr-status').textContent = `Could not connect: ${err.message}`;
        alert('BLE error: ' + err.message);
      } finally {
        btnPairConnect.disabled = false;
        btnConectar.disabled = false;
      }
    });
  }

  const btnIr = document.getElementById('btnIr');
  if (btnIr) {
    btnIr.addEventListener('click', async () => {
      const inputDestino = document.getElementById('inputBuscador');
      const query = inputDestino.value.trim();
      if (!selectedDestination || selectedDestination.name !== query) {
        if (query.length < 3) {
          alert('Enter a destination or select it on the map.');
          return;
        }
        btnIr.disabled = true;
        btnIr.textContent = 'Searching for destination...';
        try {
          selectedDestination = await buscarDestinoPorTexto(query);
          inputDestino.value = selectedDestination.name;
          map?.flyTo({ center: [selectedDestination.lon, selectedDestination.lat], zoom: 14 });
          actualizarMarcadorDestino(selectedDestination);
        } catch (err) {
          alert(`Could not find the destination: ${err.message}`);
          return;
        } finally {
          btnIr.disabled = false;
          btnIr.textContent = 'Find route';
        }
      }
      calcularRutaYNavegar(selectedDestination.lat, selectedDestination.lon);
    });
  }

  const regionQuery = document.getElementById('inputRegionBrouter');
  document.getElementById('btnBuscarRegionBrouter').addEventListener('click', buscarRegionesBrouter);
  regionQuery.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      buscarRegionesBrouter();
    }
  });
  document.getElementById('selectRegionBrouter').addEventListener('change', event => {
    document.getElementById('btnDescargarDatosBrouter').disabled =
      !event.target.selectedOptions[0]?.dataset.bounds;
  });
  document.getElementById('selectRouteProfile').addEventListener('change', event => {
    routeProfile = event.target.value;
  });
  document.getElementById('btnDescargarDatosBrouter').addEventListener('click', () => {
    descargarDatosBrouter().catch(error => {
      console.error('Error downloading BRouter data:', error);
      document.getElementById('estadoDatosBrouter').textContent = `Could not start downloads: ${error.message}`;
    });
  });
  const brouterFilesInput = document.getElementById('inputArchivosBrouter');
  const importBrouterButton = document.getElementById('btnImportarDatosBrouter');
  const brouterSummary = document.getElementById('resumenDatosBrouter');
  importBrouterButton.addEventListener('click', () => brouterFilesInput.click());
  brouterFilesInput.addEventListener('change', async () => {
    const files = Array.from(brouterFilesInput.files || []);
    brouterFilesInput.value = '';
    if (files.length === 0) return;
    importBrouterButton.disabled = true;
    importBrouterButton.textContent = 'Saving…';
    try {
      const result = await guardarSegmentosBrouter(files);
      let summaryError = null;
      try {
        await actualizarResumenDatosBrouter();
      } catch (error) {
        summaryError = error;
        console.error('Error updating the BRouter summary:', error);
      }
      const persistenceNotice = result.persistentStorage === false
        ? ' The browser may delete data to free up space.'
        : '';
      const savedCount = result.count === 1
        ? '1 segment saved in BideBizi.'
        : `${result.count} segments saved in BideBizi.`;
      document.getElementById('estadoDatosBrouter').textContent =
        summaryError
          ? `${result.count} segments saved, but the summary could not be updated: ${summaryError.message}`
          : `${savedCount}${persistenceNotice}`;
    } catch (error) {
      console.error('Error saving BRouter data:', error);
      document.getElementById('estadoDatosBrouter').textContent = `Could not save BRouter data: ${error.message}`;
    } finally {
      importBrouterButton.disabled = false;
      importBrouterButton.textContent = 'Import .rd5 to BideBizi';
    }
  });
  document.getElementById('btnBorrarDatosBrouter').addEventListener('click', async () => {
    if (!window.confirm('Delete all BRouter segments saved in this browser?')) return;
    try {
      await borrarSegmentosBrouter();
      await actualizarResumenDatosBrouter();
      document.getElementById('estadoDatosBrouter').textContent = 'BRouter saved data deleted.';
    } catch (error) {
      console.error('Error deleting BRouter data:', error);
      document.getElementById('estadoDatosBrouter').textContent = `Could not delete BRouter data: ${error.message}`;
    }
  });
  actualizarResumenDatosBrouter().catch(error => {
    console.error('Error reading saved BRouter data:', error);
    brouterSummary.textContent = `Could not read BRouter storage: ${error.message}`;
    importBrouterButton.disabled = true;
  });

  const inputGpx = document.getElementById('inputGpx');
  if (inputGpx) {
    inputGpx.addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      inputGpx.value = '';
      const reader = new FileReader();
      reader.onload = (event) => {
        try {
          const navData = gpxNav.loadGpxText(event.target.result);
          routeRequestVersion++;
          automaticReroutingEnabled = false;
          routeEstimatedSeconds = null;
          const destination = navData.points[navData.points.length - 1];
          activeDestination = { lat: destination.lat, lon: destination.lon, name: 'Route destination' };
          simulatedIndex = 0;
          progressMeters = 0;
          document.getElementById('btnAbrirNavegacion').disabled = false;
          actualizarMarcadorDestino(activeDestination);
          dibujarRuta(navData.points, '#2979ff');
          iniciarSeguimientoGps();
          abrirPantallaNavegacion();
        } catch (err) {
          alert('Error reading GPX: ' + err.message);
        }
      };
      reader.readAsText(file);
    });
  }

  const btnPararNav = document.getElementById('btnPararNav');
  if (btnPararNav) {
    btnPararNav.addEventListener('click', detenerNavegacion);
  }

  document.getElementById('btnRecalcularRuta').addEventListener('click', recalcularRuta);
  document.getElementById('btnAbrirNavegacion').addEventListener('click', abrirPantallaNavegacion);
  document.getElementById('btnVolverPlanificacion').addEventListener('click', volverAPlanificacion);
  document.getElementById('btnVolverPlanificacionFooter').addEventListener('click', volverAPlanificacion);
  document.getElementById('btnPararNavPantalla').addEventListener('click', detenerNavegacion);
  document.getElementById('btnRecalcularNav').addEventListener('click', recalcularRuta);
  document.getElementById('btnVozNav').addEventListener('click', () => document.getElementById('btnVoz').click());

  const btnGuardarOffline = document.getElementById('btnGuardarOffline');
  if (btnGuardarOffline) {
    btnGuardarOffline.addEventListener('click', guardarMapaOffline);
  }

  document.getElementById('btnBorrarOffline').addEventListener('click', borrarMapaOffline);
  const btnVoz = document.getElementById('btnVoz');
  btnVoz.addEventListener('click', () => {
    voiceEnabled = !voiceEnabled;
    if (!voiceEnabled && 'speechSynthesis' in window) window.speechSynthesis.cancel();
    actualizarBotonVoz();
    if (isNativeAndroid) {
      EkdNav.setVoiceEnabled({ enabled: voiceEnabled })
        .catch(error => console.error('Could not change navigation voice:', error));
    }
  });

});


// ============================================================================
// KOMOOT-STYLE RIDE RECORDER, SAVED RIDES LIBRARY & PERSONAL BEST PACE TIMER
// ============================================================================
const RIDES_DB_NAME = "ekdnav-recorded-rides";
const RIDES_STORE = "rides";


const RIDES_LS_KEY = "ekdnav_saved_rides_v1";

function readRidesFallback() {
  try { return JSON.parse(localStorage.getItem(RIDES_LS_KEY) || "[]"); } catch (_) { return []; }
}

function writeRidesFallback(list) {
  try { localStorage.setItem(RIDES_LS_KEY, JSON.stringify(list)); } catch (_) {}
}

function openRidesDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(RIDES_DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(RIDES_STORE)) req.result.createObjectStore(RIDES_STORE, { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getAllSavedRides() {
  try {
    const db = await openRidesDb();
    const list = await new Promise((resolve, reject) => {
      const tx = db.transaction(RIDES_STORE, "readonly");
      const req = tx.objectStore(RIDES_STORE).getAll();
      req.onsuccess = () => resolve(req.result || []);
      tx.oncomplete = () => db.close();
      tx.onerror = () => { db.close(); reject(tx.error); };
    });
    if (list.length > 0) writeRidesFallback(list);
    const merged = list.length > 0 ? list : readRidesFallback();
    return merged.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  } catch (_) {
    return readRidesFallback().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }
}

async function saveRecordedRide(ride) {
  const list = readRidesFallback().filter(r => r.id !== ride.id);
  list.unshift(ride);
  writeRidesFallback(list);
  try {
    const db = await openRidesDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(RIDES_STORE, "readwrite");
      tx.objectStore(RIDES_STORE).put(ride);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    });
  } catch (_) {}
}

async function deleteSavedRide(id) {
  writeRidesFallback(readRidesFallback().filter(r => r.id !== id));
  try {
    const db = await openRidesDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(RIDES_STORE, "readwrite");
      tx.objectStore(RIDES_STORE).delete(id);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    });
  } catch (_) {}
}

function formatElapsedClock(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "--:--";
  const totalSec = Math.floor(ms / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = n => String(n).padStart(2, "0");
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

function computeTrackMeters(pts) {
  let dist = 0;
  for (let i = 1; i < pts.length; i++) dist += gpxNav.haversine(pts[i - 1], pts[i]);
  return dist;
}

function buildGpxFromPoints(name, pts) {
  const safeName = (name || "Recorded Ride").replace(/[<>&"']/g, "");
  let xml = `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="E-EKDNavPro"><trk><name>${safeName}</name><trkseg>`;
  for (const p of pts) {
    xml += `<trkpt lat="${p.lat}" lon="${p.lon}">`;
    if (Number.isFinite(p.ele)) xml += `<ele>${p.ele}</ele>`;
    if (p.time) xml += `<time>${new Date(p.time).toISOString()}</time>`;
    xml += `</trkpt>`;
  }
  return xml + `</trkseg></trk></gpx>`;
}



let isRecordingRide = false, recordedTrack = [], recordingStartTime = null;
let recordingWatchId = null, recordingTimerInterval = null;
let activeReplayRideId = null, activeReplayBestMs = null, cachedSavedRides = [];
let isRideAutoPaused = false, accumulatedPausedMs = 0, autoPauseStartedAt = null, lastGpsMoveAt = null;
const AUTO_PAUSE_SPEED_MPS = 0.67;

function getActiveMovingMs() {
  if (!recordingStartTime) return 0;
  const currentPause = (isRideAutoPaused && autoPauseStartedAt) ? (Date.now() - autoPauseStartedAt) : 0;
  return Math.max(0, Date.now() - recordingStartTime - accumulatedPausedMs - currentPause);
}

function ensureDirectionalArrowOnMap() {
  if (typeof map === "undefined" || !map) return;
  const applyArrow = () => {
    if (!map.hasImage("rider-heading-arrow")) {
      const size = 48, c = document.createElement("canvas");
      c.width = size; c.height = size;
      const ctx = c.getContext("2d");
      ctx.beginPath(); ctx.arc(24, 24, 20, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(41, 121, 255, 0.25)"; ctx.fill();
      ctx.beginPath(); ctx.moveTo(24, 6); ctx.lineTo(38, 38); ctx.lineTo(24, 31); ctx.lineTo(10, 38); ctx.closePath();
      ctx.fillStyle = "#2979ff"; ctx.fill();
      ctx.lineWidth = 2.5; ctx.strokeStyle = "#ffffff"; ctx.stroke();
      map.addImage("rider-heading-arrow", ctx.getImageData(0, 0, size, size));
    }
    if (!map.getSource("rider-arrow-src")) {
      map.addSource("rider-arrow-src", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addLayer({
        id: "rider-arrow-layer", type: "symbol", source: "rider-arrow-src",
        layout: { "icon-image": "rider-heading-arrow", "icon-size": 0.85, "icon-rotate": ["get", "bearing"], "icon-rotation-alignment": "map", "icon-allow-overlap": true }
      });
    }
  };
  if (map.isStyleLoaded()) applyArrow();
  else map.once("load", applyArrow);
}

function updateRiderArrowPosition(lon, lat, headingDeg) {
  ensureDirectionalArrowOnMap();
  const src = (typeof map !== "undefined" && map) ? map.getSource("rider-arrow-src") : null;
  if (!src) return;
  const bearing = Number.isFinite(headingDeg) ? headingDeg : 0;
  src.setData({ type: "FeatureCollection", features: [{ type: "Feature", properties: { bearing }, geometry: { type: "Point", coordinates: [lon, lat] } }] });
}

function updateLivePaceBanner() {
  const banners = ["livePaceBanner", "mainPaceBanner"].map(id => document.getElementById(id)).filter(Boolean);
  if (!banners.length) return;
  if (!isRecordingRide || !recordingStartTime) { banners.forEach(b => b.style.display = "none"); return; }
  const elapsedMs = getActiveMovingMs();
  const distMiles = (computeTrackMeters(recordedTrack) / 1609.344).toFixed(2);
  let prText = "";
  if (activeReplayBestMs) {
    const diffMs = elapsedMs - activeReplayBestMs;
    const sign = diffMs <= 0 ? "-" : "+";
    const color = diffMs <= 0 ? "#00e676" : "#ff8a80";
    prText = ` · PR: ${formatElapsedClock(activeReplayBestMs)} (<span style="color:${color};font-weight:700;">${sign}${formatElapsedClock(Math.abs(diffMs))}</span>)`;
  }
  const badge = isRideAutoPaused ? `⏸ <strong style="color:#ffd54f;">Auto-Paused:</strong>` : `🔴 <strong>Moving:</strong>`;
  banners.forEach(b => { b.style.display = "block"; b.innerHTML = `${badge} ${formatElapsedClock(elapsedMs)} · ${distMiles} mi${prText}`; });
}

function setRecordButtonsState(recording) {
  ["btnRecordRide", "btnNavStopSaveRide"].forEach(id => {
    const b = document.getElementById(id);
    if (!b) return;
    b.classList.toggle("is-recording", !!recording);
    if (recording) {
      b.textContent = "⏺ Recording (Stop & Save)";
      if (id === "btnNavStopSaveRide") b.style.display = "inline-block";
    } else if (id === "btnRecordRide") {
      b.textContent = "▶ Start Ride";
    } else {
      b.style.display = "none";
    }
  });
}


let activeReplayTargetMeters = 0;
let loopFinishTriggered = false;

function checkAutomaticLoopComplete(currentPt) {
  if (!isRecordingRide || loopFinishTriggered || !currentPt) return;
  const riddenMeters = computeTrackMeters(recordedTrack);

  // Case A: Replaying a saved ride or loaded GPX route
  if (activeReplayRideId && activeReplayTargetMeters >= 100) {
    const targetRide = cachedSavedRides.find(r => r.id === activeReplayRideId);
    const endPt = targetRide?.points?.[targetRide.points.length - 1];
    if (endPt && riddenMeters >= activeReplayTargetMeters * 0.75) {
      const distToEnd = gpxNav.haversine(currentPt, endPt);
      if (distToEnd <= 15) {
        loopFinishTriggered = true;
        if (typeof hablar === "function") hablar("Loop complete. Saving your ride.");
        setTimeout(() => stopAndSaveRideRecording(), 400);
      }
    }
    return;
  }

  // Case B: Free-ride loop starting & returning to the same trailhead (at least 0.25 mi ridden)
  if (!activeReplayRideId && recordedTrack.length >= 10 && riddenMeters >= 400) {
    const startPt = recordedTrack[0];
    const distToTrailhead = gpxNav.haversine(currentPt, startPt);
    if (distToTrailhead <= 15) {
      loopFinishTriggered = true;
      if (typeof hablar === "function") hablar("Trailhead loop complete. Stopping recording.");
      setTimeout(() => stopAndSaveRideRecording(), 400);
    }
  }
}

let rideScreenWakeLock = null;

async function enablePocketGpsRecording() {
  try {
    if (navigator.wakeLock?.request) rideScreenWakeLock = await navigator.wakeLock.request("screen");
  } catch (_) {}
  try {
    if (isNativeAndroid && EkdNav?.startNavigationService) {
      await EkdNav.startNavigationService({ title: "E-EKDNavPro Ride Recording", text: "Tracking GPS in background" });
    }
  } catch (_) {}
}

async function disablePocketGpsRecording() {
  try { if (rideScreenWakeLock) { await rideScreenWakeLock.release(); rideScreenWakeLock = null; } } catch (_) {}
  try {
    if (isNativeAndroid && EkdNav?.stopNavigationService && !navigationRunning) {
      await EkdNav.stopNavigationService();
    }
  } catch (_) {}
}

function startRideRecording(replayRide = null) {
  if (isRecordingRide) return;
  setRecordButtonsState(true); enablePocketGpsRecording();
  isRecordingRide = true; recordedTrack = []; recordingStartTime = Date.now();
  isRideAutoPaused = false; accumulatedPausedMs = 0; autoPauseStartedAt = null; lastGpsMoveAt = Date.now();
  activeReplayRideId = replayRide ? replayRide.id : null; activeReplayBestMs = replayRide ? replayRide.bestDurationMs : null; activeReplayTargetMeters = replayRide ? (replayRide.distanceMeters || computeTrackMeters(replayRide.points || [])) : 0; loopFinishTriggered = false;
  setRecordButtonsState(true);
  if (!replayRide) { trailCoordinates.length = 0; if (typeof map !== "undefined" && map?.getLayer("rastro-line")) map.setPaintProperty("rastro-line", "line-color", "#2979ff"); }
  if (lastKnownPosition) { recordedTrack.push({ lat: lastKnownPosition.lat, lon: lastKnownPosition.lon, ele: null, time: Date.now() }); updateRiderArrowPosition(lastKnownPosition.lon, lastKnownPosition.lat, 0); }
  if (navigator.geolocation) {
    recordingWatchId = navigator.geolocation.watchPosition(pos => {
    const pt = { lat: pos.coords.latitude, lon: pos.coords.longitude, ele: Number.isFinite(pos.coords.altitude) ? pos.coords.altitude : null, time: Date.now() };
    const last = recordedTrack[recordedTrack.length - 1], stepMeters = last ? gpxNav.haversine(last, pt) : 0;
    const gpsSpeed = Number.isFinite(pos.coords.speed) ? pos.coords.speed : null;
    const moving = gpsSpeed !== null ? (gpsSpeed >= AUTO_PAUSE_SPEED_MPS) : (stepMeters >= 3);
    if (moving) {
      lastGpsMoveAt = Date.now();
      if (isRideAutoPaused) { isRideAutoPaused = false; if (autoPauseStartedAt) { accumulatedPausedMs += Date.now() - autoPauseStartedAt; autoPauseStartedAt = null; } }
    } else if (!isRideAutoPaused && lastGpsMoveAt && (Date.now() - lastGpsMoveAt) >= 4000) {
      isRideAutoPaused = true; autoPauseStartedAt = Date.now();
    }
    if (!last || stepMeters >= 3) {
      recordedTrack.push(pt);
      trailCoordinates.push(pt); actualizarMarcadorUsuario([pt.lon, pt.lat]); actualizarMarcadorBicicleta([pt.lon, pt.lat]); updateRiderArrowPosition(pt.lon, pt.lat, pos.coords.heading); actualizarFuentesMapa();
    }
    updateLivePaceBanner();
    checkAutomaticLoopComplete(pt);
  }, err => console.warn("Recording GPS warning:", err), { enableHighAccuracy: true, maximumAge: 1000, timeout: 10000 });
  } else {
    alert("Note: Browser GPS API unavailable; timer started.");
  }
  recordingTimerInterval = setInterval(updateLivePaceBanner, 1000);
  updateLivePaceBanner();
}

async function stopAndSaveRideRecording() {
  if (!isRecordingRide) return;
  isRecordingRide = false;
  if (recordingWatchId !== null) { navigator.geolocation.clearWatch(recordingWatchId); recordingWatchId = null; }
  if (recordingTimerInterval !== null) { clearInterval(recordingTimerInterval); recordingTimerInterval = null; }
  const elapsedMs = getActiveMovingMs(), distMeters = computeTrackMeters(recordedTrack);
  isRideAutoPaused = false; accumulatedPausedMs = 0; autoPauseStartedAt = null;
  setRecordButtonsState(false); disablePocketGpsRecording(); updateLivePaceBanner();
  if (recordedTrack.length === 0 && lastKnownPosition) recordedTrack.push({ lat: lastKnownPosition.lat, lon: lastKnownPosition.lon, ele: null, time: Date.now() });
  if (recordedTrack.length === 0) { alert("No GPS fix yet—wait for the blue dot on the map and try again."); activeReplayRideId = null; activeReplayBestMs = null; return; }
  if (activeReplayRideId) {
    const existing = (await getAllSavedRides()).find(r => r.id === activeReplayRideId);
    if (existing) {
      const prevBest = existing.bestDurationMs || existing.durationMs, isNewPr = elapsedMs < prevBest;
      existing.bestDurationMs = Math.min(prevBest, elapsedMs); existing.lastDurationMs = elapsedMs; existing.rideCount = (existing.rideCount || 1) + 1;
      await saveRecordedRide(existing); await renderSavedRidesList();
      alert(isNewPr ? `🏆 NEW PERSONAL BEST on "${existing.name}"! Moving Time: ${formatElapsedClock(elapsedMs)}` : `Ride finished on "${existing.name}"! Moving Time: ${formatElapsedClock(elapsedMs)} (Best: ${formatElapsedClock(existing.bestDurationMs)})`);
      activeReplayRideId = null; activeReplayBestMs = null; return;
    }
  }
  const defaultName = `Monterey Ride ${new Date().toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
  const rideName = window.prompt("Save recorded ride as:", defaultName);
  if (rideName === null) return;
  const spanMs = (recordedTrack.length >= 2 && recordedTrack[recordedTrack.length - 1].time > recordedTrack[0].time) ? Math.min(elapsedMs, recordedTrack[recordedTrack.length - 1].time - recordedTrack[0].time) : elapsedMs;
  const activeHrs = (spanMs > 0 ? spanMs : elapsedMs) / 3600000;
  const avgMph = activeHrs > 0 ? (distMeters / 1609.344) / activeHrs : 0;
  const ride = { id: "ride_" + Date.now(), name: rideName.trim() || defaultName, createdAt: Date.now(), distanceMeters: distMeters, durationMs: elapsedMs, bestDurationMs: elapsedMs, avgMph, rideCount: 1, points: recordedTrack };
  await saveRecordedRide(ride); await renderSavedRidesList();
  alert(`Saved "${ride.name}" (${(distMeters / 1609.344).toFixed(2)} mi in ${formatElapsedClock(elapsedMs)} moving time).`);
}

function replaySavedRide(ride) {
  if (!ride || !Array.isArray(ride.points) || ride.points.length < 2) return;
  const navData = gpxNav.loadGpxText(buildGpxFromPoints(ride.name, ride.points));
  routeRequestVersion++; automaticReroutingEnabled = false; routeEstimatedSeconds = (ride.bestDurationMs || ride.durationMs || 0) / 1000 || null;
  const destination = navData.points[navData.points.length - 1];
  activeDestination = { lat: destination.lat, lon: destination.lon, name: ride.name };
  simulatedIndex = 0; progressMeters = 0;
  document.getElementById("btnAbrirNavegacion").disabled = false;
  actualizarMarcadorDestino(activeDestination); dibujarRuta(navData.points, "#ff1744"); iniciarSeguimientoGps(); abrirPantallaNavegacion();
  if (!isRecordingRide) startRideRecording(ride);
}

function mountRideRecorderUI() {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.getRegistrations().then(r => r.forEach(x => x.unregister())).catch(() => {});
  }
  const recBtn = document.getElementById("btnRecordRide");
  if (!recBtn || recBtn.dataset.bound) return;
  recBtn.dataset.bound = "1";
  recBtn.addEventListener("click", () => isRecordingRide ? stopAndSaveRideRecording() : startRideRecording(null));
  recBtn.parentElement?.insertAdjacentHTML("afterend", `<div id="mainPaceBanner" style="display:none;padding:6px 10px;border-radius:8px;background:#162230;border:1px solid #2979ff;color:#fff;font-size:0.88rem;text-align:center;"></div>`);
  const drawer = document.getElementById("savedRidesDrawer");
  const toggleBtn = document.getElementById("btnToggleSavedRides");
  toggleBtn?.addEventListener("click", () => {
    if (!drawer) return;
    const opening = drawer.style.display === "none";
    drawer.style.display = opening ? "block" : "none";
    toggleBtn.classList.toggle("is-open", opening);
    if (opening) renderSavedRidesList();
  });
  document.getElementById("btnTriggerImportGpx")?.addEventListener("click", () => {
    document.getElementById("inputImportKomootGpx")?.click();
  });
  document.getElementById("inputImportKomootGpx")?.addEventListener("change", async e => {
    const file = e.target.files?.[0];
    if (file) await importKomootGpxFile(file);
    e.target.value = "";
  });
  document.getElementById("savedRidesList")?.addEventListener("click", async e => {
    const btn = e.target.closest("button[data-ride-action]");
    if (!btn) return;
    const ride = cachedSavedRides.find(r => r.id === btn.dataset.rideId);
    if (!ride) return;
    if (btn.dataset.rideAction === "play") { if (drawer) drawer.style.display = "none"; replaySavedRide(ride); }
    else if (btn.dataset.rideAction === "gpx") {
      const blob = new Blob([buildGpxFromPoints(ride.name, ride.points)], { type: "application/gpx+xml" });
      const url = URL.createObjectURL(blob), a = document.createElement("a");
      a.href = url; a.download = `${ride.name.replace(/[^a-z0-9_-]+/gi, "_")}.gpx`;
      document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
    } else if (btn.dataset.rideAction === "del" && window.confirm(`Delete saved ride "${ride.name}"?`)) {
      await deleteSavedRide(ride.id); await renderSavedRidesList();
    }
  });
  renderSavedRidesList();
  const stopNavBtn = document.getElementById("btnPararNav") || document.getElementById("btnRecalcularNav");
  if (stopNavBtn && stopNavBtn.parentElement && !document.getElementById("btnNavStopSaveRide")) {
    stopNavBtn.insertAdjacentHTML("beforebegin", `<button id="btnNavStopSaveRide" type="button" style="display:${isRecordingRide ? "inline-block" : "none"};padding:8px 12px;border-radius:8px;border:none;background:#d32f2f;color:#fff;font-weight:700;cursor:pointer;">⏹ Stop & Save</button>`);
    document.getElementById("btnNavStopSaveRide")?.addEventListener("click", () => {
      if (isRecordingRide) stopAndSaveRideRecording();
    });
  }
  const navNextTurn = document.getElementById("navNextTurn");
  if (navNextTurn && navNextTurn.parentElement && !document.getElementById("livePaceBanner")) {
    navNextTurn.parentElement.insertAdjacentHTML("beforeend", `<div id="livePaceBanner" style="display:none;margin-top:6px;padding:4px 8px;border-radius:6px;background:rgba(0,0,0,0.35);font-size:0.85rem;"></div>`);
  }
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountRideRecorderUI);
else mountRideRecorderUI();

async function importGpxToSavedRides(file, silent = true) {
  if (!file) return;
  try {
    const text = await file.text();
    const doc = new DOMParser().parseFromString(text, "application/xml");
    const trkpts = Array.from(doc.querySelectorAll("trkpt, rtept"));
    if (trkpts.length < 2) return;
    const points = [];
    for (const pt of trkpts) {
      const lat = parseFloat(pt.getAttribute("lat")), lon = parseFloat(pt.getAttribute("lon"));
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      const ele = parseFloat(pt.querySelector("ele")?.textContent);
      const time = Date.parse(pt.querySelector("time")?.textContent || "");
      points.push({ lat, lon, ele: Number.isFinite(ele) ? ele : null, time: Number.isFinite(time) ? time : null });
    }
    if (points.length < 2) return;
    const distMeters = computeTrackMeters(points);
    const timedPts = points.filter(p => Number.isFinite(p.time));
    const durationMs = (timedPts.length >= 2 && timedPts[timedPts.length - 1].time > timedPts[0].time)
      ? (timedPts[timedPts.length - 1].time - timedPts[0].time)
      : Math.round(((distMeters / 1609.344) / 10) * 3600000);
    const rawName = doc.querySelector("trk > name, metadata > name, rte > name")?.textContent?.trim();
    const name = rawName || file.name.replace(/\.gpx$/i, "");
    const avgMph = durationMs > 0 ? (distMeters / 1609.344) / (durationMs / 3600000) : 0;
    await saveRecordedRide({ id: "ride_" + Date.now(), name, createdAt: Date.now(), distanceMeters: distMeters, durationMs, bestDurationMs: durationMs, avgMph, rideCount: 1, points });
    await renderSavedRidesList();
  } catch (err) { console.error("GPX library save error:", err); }
}

document.getElementById("inputGpx")?.addEventListener("change", e => {
  const f = e.target.files?.[0];
  if (f) importGpxToSavedRides(f, true);
});

async function renderSavedRidesList() {
  const container = document.getElementById("savedRidesList");
  if (!container) return;
  const renderRows = (list) => {
    cachedSavedRides = list;
    if (!list.length) {
      container.innerHTML = `<div style="opacity:0.8;font-size:0.85rem;padding:6px 0;">No saved rides yet. Tap <strong>▶ Start Ride</strong> or load a <strong>.gpx</strong> file!</div>`;
      return;
    }
    container.innerHTML = list.map(ride => {
      const miles = ((ride.distanceMeters || 0) / 1609.344).toFixed(2);
      const bestStr = formatElapsedClock(ride.bestDurationMs || ride.durationMs || 0);
      const mph = (ride.avgMph || 0).toFixed(1);
      const dateStr = new Date(ride.createdAt || Date.now()).toLocaleDateString("en-US", { month: "short", day: "numeric" });
      const safeName = (ride.name || "Saved Ride").replace(/[<>&"]/g, "");
      return `<div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;margin-top:6px;border-radius:8px;background:rgba(255,255,255,0.07);border:1px solid rgba(255,255,255,0.12);"><div style="flex:1;min-width:150px;"><div style="font-weight:700;font-size:0.95rem;">${safeName}</div><div style="font-size:0.8rem;opacity:0.85;">${miles} mi · Best: <strong>${bestStr}</strong> · ${mph} mph · ${dateStr}</div></div><div style="display:flex;gap:6px;"><button type="button" data-ride-action="play" data-ride-id="${ride.id}" style="padding:6px 10px;border-radius:6px;border:none;background:#00c853;color:#000;font-weight:700;cursor:pointer;">▶ Ride</button><button type="button" data-ride-action="gpx" data-ride-id="${ride.id}" style="padding:6px 8px;border-radius:6px;border:1px solid rgba(255,255,255,0.25);background:transparent;color:inherit;cursor:pointer;">⬇ GPX</button><button type="button" data-ride-action="del" data-ride-id="${ride.id}" style="padding:6px 8px;border-radius:6px;border:1px solid rgba(255,82,82,0.4);background:transparent;color:#ff8a80;cursor:pointer;">🗑</button></div></div>`;
    }).join("");
  };
  renderRows(readRidesFallback().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)));
  try {
    const all = await getAllSavedRides();
    renderRows(all);
  } catch (_) {}
}
renderSavedRidesList();

function mountTrailAndSatelliteControls() {
  if (typeof map === "undefined" || !map || document.getElementById("btnToggleMtbTrails")) return;
  const ctrlWrap = map.getContainer()?.querySelector(".maplibregl-ctrl-top-right");
  if (!ctrlWrap) return;

  const rotBtn = ctrlWrap.querySelector(".map-rotation-toggle");
  if (rotBtn) {
    rotBtn.style.width = "auto";
    rotBtn.style.padding = "6px 8px";
    rotBtn.style.fontSize = "16px";
    rotBtn.style.fontWeight = "700";
    const syncRotLabel = () => { rotBtn.textContent = "🧭"; };
    syncRotLabel();
    rotBtn.addEventListener("click", () => setTimeout(syncRotLabel, 0));
  }

  const group = document.createElement("div");
  group.className = "maplibregl-ctrl maplibregl-ctrl-group";
  group.style.display = "flex";
  group.style.flexDirection = "column";
  group.innerHTML = `
    <button id="btnToggleMtbTrails" type="button" title="Show MTB Singletrack & Fire Roads in Glow Yellow" style="width:auto;padding:6px 8px;font-size:16px;font-weight:700;white-space:nowrap;">🌲</button>
    <button id="btnToggleSatellite" type="button" title="Satellite View" style="width:auto;padding:6px 8px;font-size:16px;font-weight:700;white-space:nowrap;">🛰</button>
    <button id="btnCenterMyLocation" type="button" title="Center on My Location" style="width:auto;padding:6px 8px;font-size:16px;font-weight:700;white-space:nowrap;">🎯</button>
  `;
  ctrlWrap.appendChild(group);

  let trailsOn = false, satOn = false, lastTrailFetchKey = "";

  const ensureSatLayer = () => {
    const satUrl = "https://server." + "arcgisonline.com" + "/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
    if (!map.getSource("esri-sat-src")) {
      map.addSource("esri-sat-src", { type: "raster", tiles: [satUrl], tileSize: 256, maxzoom: 19 });
    }
    const firstLineOrSymbol = (map.getStyle()?.layers || []).find(l => l.type === "line" || l.type === "symbol")?.id;
    if (!map.getLayer("esri-sat-layer")) {
      map.addLayer({ id: "esri-sat-layer", type: "raster", source: "esri-sat-src", layout: { visibility: "none" } }, firstLineOrSymbol);
    }
  };

  const ensureOsmTrailsLayer = () => {
    if (!map.getSource("osm-mtb-trails-src")) {
      map.addSource("osm-mtb-trails-src", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    }
    if (!map.getLayer("osm-mtb-trails-glow")) {
      map.addLayer({
        id: "osm-mtb-trails-glow",
        type: "line",
        source: "osm-mtb-trails-src",
        layout: { "line-join": "round", "line-cap": "round", visibility: "none" },
        paint: { "line-color": "#ffea00", "line-width": 7, "line-opacity": 0.35 }
      });
    }
    if (!map.getLayer("osm-mtb-trails-line")) {
      map.addLayer({
        id: "osm-mtb-trails-line",
        type: "line",
        source: "osm-mtb-trails-src",
        layout: { "line-join": "round", "line-cap": "round", visibility: "none" },
        paint: { "line-color": "#ffee00", "line-width": 3, "line-opacity": 0.98 }
      });
    }
    if (!map.getLayer("osm-mtb-trails-label")) {
      map.addLayer({
        id: "osm-mtb-trails-label",
        type: "symbol",
        source: "osm-mtb-trails-src",
        layout: {
          "symbol-placement": "line",
          "text-field": ["get", "name"],
          "text-size": 11,
          "text-max-angle": 30,
          visibility: "none"
        },
        paint: { "text-color": "#ffee00", "text-halo-color": "#000000", "text-halo-width": 1.5 }
      });
    }
  };

  const TRAIL_CACHE_KEY = "ekd_cached_osm_trails_v1";

  const drawCachedTrails = () => {
    try {
      const cached = JSON.parse(localStorage.getItem(TRAIL_CACHE_KEY) || "null");
      if (cached && cached.type === "FeatureCollection") {
        map.getSource("osm-mtb-trails-src")?.setData(cached);
        return cached.features.length;
      }
    } catch (_) {}
    return 0;
  };

  const loadOsmTrailsForView = async (force = false) => {
    if (!trailsOn) return;
    ensureOsmTrailsLayer();
    drawCachedTrails();

    const c = map.getCenter();
    const sLat = (c.lat - 0.055).toFixed(3);
    const wLon = (c.lng - 0.065).toFixed(3);
    const nLat = (c.lat + 0.055).toFixed(3);
    const eLon = (c.lng + 0.065).toFixed(3);
    const key = `${sLat},${wLon},${nLat},${eLon}`;
    if (!force && key === lastTrailFetchKey) return;
    lastTrailFetchKey = key;

    const btnTrails = document.getElementById("btnToggleMtbTrails");
    if (btnTrails) btnTrails.textContent = "⏳";

    const query = `[out:json][timeout:10];way["highway"~"^(path|track|cycleway|bridleway|footway)$"](${sLat},${wLon},${nLat},${eLon});out geom;`;
    const mirrors = [
      "https://lz4.overpass-api." + "de/api/interpreter",
      "https://z.overpass-api." + "de/api/interpreter",
      "https://overpass.kumi." + "systems/api/interpreter"
    ];

    try {
      let data = null;
      for (const url of mirrors) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 8000);
        try {
          const res = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: "data=" + encodeURIComponent(query),
            signal: ctrl.signal
          });
          clearTimeout(timer);
          if (res.ok) { data = await res.json(); break; }
        } catch (_) { clearTimeout(timer); }
      }
      if (!data) throw new Error("All trail mirrors timed out");

      const features = (data.elements || [])
        .filter(el => el.type === "way" && Array.isArray(el.geometry) && el.geometry.length >= 2)
        .map(el => ({
          type: "Feature",
          properties: { name: el.tags?.name || el.tags?.ref || "" },
          geometry: { type: "LineString", coordinates: el.geometry.map(g => [g.lon, g.lat]) }
        }));
      const fc = { type: "FeatureCollection", features };
      map.getSource("osm-mtb-trails-src")?.setData(fc);
      try { localStorage.setItem(TRAIL_CACHE_KEY, JSON.stringify(fc)); } catch (_) {}
    } catch (err) {
      console.error("Trail fetch failed:", err);
      lastTrailFetchKey = "";
    } finally {
      if (btnTrails) btnTrails.textContent = "🌲";
    }
  };

  if (map.isStyleLoaded()) { ensureSatLayer(); ensureOsmTrailsLayer(); }
  else map.once("load", () => { ensureSatLayer(); ensureOsmTrailsLayer(); });

  map.on("moveend", () => { if (trailsOn) loadOsmTrailsForView(false); });

  document.getElementById("btnCenterMyLocation")?.addEventListener("click", e => {
    e.preventDefault(); e.stopPropagation();
    const btn = e.currentTarget;
    btn.style.background = "#00c853";
    setTimeout(() => { btn.style.background = ""; }, 400);
    const flyToUser = (lon, lat) => {
      map.flyTo({ center: [lon, lat], zoom: Math.max(map.getZoom(), 16), essential: true });
      if (typeof actualizarMarcadorUsuario === "function") actualizarMarcadorUsuario([lon, lat]);
    };
    if (typeof lastKnownPosition !== "undefined" && lastKnownPosition) flyToUser(lastKnownPosition.lon, lastKnownPosition.lat);
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(pos => {
        if (typeof lastKnownPosition !== "undefined") {
          lastKnownPosition = { lat: pos.coords.latitude, lon: pos.coords.longitude, acc: pos.coords.accuracy };
          try { localStorage.setItem("ekd_last_gps", JSON.stringify(lastKnownPosition)); } catch (_) {}
        }
        flyToUser(pos.coords.longitude, pos.coords.latitude);
      }, () => {}, { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 });
    }
  });

  const btnTrails = document.getElementById("btnToggleMtbTrails");
  const btnSat = document.getElementById("btnToggleSatellite");

  btnTrails?.addEventListener("click", e => {
    e.preventDefault(); e.stopPropagation();
    ensureOsmTrailsLayer();
    trailsOn = !trailsOn;
    const vis = trailsOn ? "visible" : "none";
    ["osm-mtb-trails-glow", "osm-mtb-trails-line", "osm-mtb-trails-label"].forEach(id => {
      if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", vis);
    });
    btnTrails.style.background = trailsOn ? "#00c853" : "";
    if (trailsOn) loadOsmTrailsForView(true);
  });

  btnSat?.addEventListener("click", e => {
    e.preventDefault(); e.stopPropagation();
    ensureSatLayer();
    satOn = !satOn;
    map.setLayoutProperty("esri-sat-layer", "visibility", satOn ? "visible" : "none");
    btnSat.style.background = satOn ? "#00c853" : "";
  });
}

setInterval(() => { if (typeof map !== "undefined" && map && map.isStyleLoaded()) mountTrailAndSatelliteControls(); }, 1000);
