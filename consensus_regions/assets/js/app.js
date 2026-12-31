/* Consensus Regions 2.0
 * OpenLayers handles the view and the base map; counties, regions and cities are drawn on one canvas,
 * because redrawing thousands of SVG shapes is too slow while zooming on a phone.
 * The data files are made by tools/build_data.py. */
(function () {
  'use strict';

  const VERSION = '2.0';
  const INPUTS = [
    ['Commuters', 'c'], ['Migrants', 'm'], ['GPS trips', 't'], ['States', 's'] // order of the digits in the data
  ];
  const DEFAULTS = { weights: '1111', opacity: 80, base: 'gray', regions: true, states: true, counties: true, cities: true };
  const LAYERS = ['regions', 'states', 'counties', 'cities'];
  const CITE = 'Andris, C., Koylu, C., & Porter, M. A. (2023). Human-network regions as effective geographic units for disease mitigation. EPJ Data Science, 12, 60. https://doi.org/10.1140/epjds/s13688-023-00426-1';
  const BIBTEX = `@article{Andris2023HumanNetworkRegions,
  author  = {Andris, Clio and Koylu, Caglar and Porter, Mason A.},
  title   = {Human-network regions as effective geographic units for disease mitigation},
  journal = {EPJ Data Science},
  volume  = {12},
  number  = {1},
  pages   = {60},
  year    = {2023},
  doi     = {10.1140/epjds/s13688-023-00426-1}
}`;
  const INK = '#1c1d21';
  const HIGHLIGHT = '#00e5ff';
  const FONT = 'Inter, system-ui, -apple-system, "Segoe UI", sans-serif';

  const $ = (id) => document.getElementById(id);
  const number = new Intl.NumberFormat('en-US');
  const escapeXml = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

  let settings = { ...DEFAULTS };
  const past = [];
  const future = [];

  let geo;            // counties, arcs and cities, ready to draw
  let regionData;     // content of regions.json
  let current;        // regions for the current weights
  let selected = -1;  // index of the county whose region is selected
  let hovered = -1;

  let map, view, baseLayer, drawLayer, canvas, painted = '';
  let fitted = true;  // the view still shows the whole country

  /* ---------- Settings, address, undo ---------- */

  function toHash(s) {
    const off = LAYERS.filter((l) => !s[l]);
    const parts = [`w=${s.weights}`];
    if (s.opacity !== DEFAULTS.opacity) parts.push(`o=${s.opacity}`);
    if (s.base !== DEFAULTS.base) parts.push(`b=${s.base}`);
    if (off.length) parts.push(`hide=${off.join('.')}`);
    return '#' + parts.join('&');
  }

  function fromHash(hash) {
    const p = new URLSearchParams(hash.slice(1));
    const s = { ...DEFAULTS };
    if (/^[0-4]{4}$/.test(p.get('w') || '')) s.weights = p.get('w');
    if (/^\d{1,3}$/.test(p.get('o') || '')) s.opacity = Math.min(100, +p.get('o'));
    if (['gray', 'topo', 'none'].includes(p.get('b'))) s.base = p.get('b');
    (p.get('hide') || '').split('.').forEach((l) => { if (LAYERS.includes(l)) s[l] = false; });
    return s;
  }

  function change(values) {
    const next = { ...settings, ...values };
    if (toHash(next) === toHash(settings)) return;
    past.push(settings);
    future.length = 0;
    apply(next);
  }

  function step(from, to) {
    if (!from.length) return;
    to.push(settings);
    apply(from.pop());
  }

  function apply(next) {
    const old = settings;
    settings = next;
    history.replaceState(null, '', toHash(settings));
    syncControls();
    if (old.base !== settings.base) setBase();
    if (!current || old.weights !== settings.weights) {
      computeRegions();
      if (hovered >= 0) hover(-1);
      showSelected();
      $('live').textContent = `${current.count} regions, modularity ${modularityText()}`;
    }
    redraw();
  }

  function syncControls() {
    [...settings.weights].forEach((w, i) => { $(`w-${INPUTS[i][1]}-${w}`).checked = true; });
    $('opacity').value = settings.opacity;
    $('opacity-value').textContent = `${settings.opacity}%`;
    document.querySelectorAll('[data-layer]').forEach((el) => { el.checked = settings[el.dataset.layer]; });
    document.querySelector(`[name="base"][value="${settings.base}"]`).checked = true;
    $('undo').disabled = !past.length;
    $('redo').disabled = !future.length;
    $('equal').disabled = settings.weights === '1111';

    const used = [...settings.weights].filter((w) => w !== '0').length;
    const note = $('weight-note');
    note.hidden = used > 1;
    note.textContent = used === 0
      ? 'All weights are 0, so the map shows the states.'
      : 'Only one input is used, so its weight can be 1 to 4 without changing the regions.';
  }

  /* ---------- Data ---------- */

  async function load(name) {
    const response = await fetch(`data/${name}.json?v=${VERSION}`);
    if (!response.ok) throw new Error(`${name}.json: ${response.status}`);
    return response.json();
  }

  function prepare(raw) {
    const u = raw.unit;
    const arcs = raw.arcs.map((flat) => {
      const pts = new Float64Array(flat.length);
      let x = 0, y = 0;
      for (let i = 0; i < flat.length; i += 2) {
        x += flat[i]; y += flat[i + 1];
        pts[i] = x * u; pts[i + 1] = -y * u; // y points down, as on the canvas
      }
      return pts;
    });
    const sides = arcs.map(() => []);

    const counties = raw.counties.map(([fips, name, state, population, group, rings], index) => {
      const path = new Path2D();
      const outline = [];
      const box = [Infinity, Infinity, -Infinity, -Infinity];
      rings.forEach((ring) => {
        const line = [];
        ring.forEach((a) => {
          const id = a < 0 ? ~a : a;
          const pts = arcs[id];
          if (!sides[id].includes(index)) sides[id].push(index);
          const n = pts.length / 2;
          for (let k = line.length ? 1 : 0; k < n; k++) {
            const j = 2 * (a < 0 ? n - 1 - k : k);
            line.push(pts[j], pts[j + 1]);
          }
        });
        for (let i = 0; i < line.length; i += 2) {
          if (i) path.lineTo(line[i], line[i + 1]); else path.moveTo(line[i], line[i + 1]);
          box[0] = Math.min(box[0], line[i]); box[1] = Math.min(box[1], line[i + 1]);
          box[2] = Math.max(box[2], line[i]); box[3] = Math.max(box[3], line[i + 1]);
        }
        path.closePath();
        outline.push(line);
      });
      return { fips, name, state, population, group, path, outline, box, x: (box[0] + box[2]) / 2, y: (box[1] + box[3]) / 2 };
    });

    const lines = { county: [], state: [], coast: [] };
    sides.forEach((s, id) => {
      if (s.length === 1) lines.coast.push(id);
      else if (s.length === 2) (counties[s[0]].state === counties[s[1]].state ? lines.county : lines.state).push(id);
    });
    const extent = counties.reduce((e, c) => [Math.min(e[0], c.box[0]), Math.min(e[1], -c.box[3]),
      Math.max(e[2], c.box[2]), Math.max(e[3], -c.box[1])], [Infinity, Infinity, -Infinity, -Infinity]);
    const cities = raw.cities.map(([name, x, y]) => ({ name, x: x * u, y: -y * u }));
    geo = { arcs, sides, counties, cities, states: raw.states, extent, lines,
      paths: { county: join(arcs, lines.county), state: join(arcs, lines.state), coast: join(arcs, lines.coast) } };
  }

  function join(arcs, ids) {
    const path = new Path2D();
    ids.forEach((id) => {
      const p = arcs[id];
      path.moveTo(p[0], p[1]);
      for (let i = 2; i < p.length; i += 2) path.lineTo(p[i], p[i + 1]);
    });
    return path;
  }

  function computeRegions() {
    const index = parseInt(settings.weights, 5);
    const [text, ids, colors] = regionData.results[regionData.result[index]];
    const first = regionData.first;
    const colorOf = new Map(ids.map((id, i) => [id, regionData.palette[colors[i]]]));
    const byGroup = Array.from(text, (ch) => {
      const code = ch.charCodeAt(0);
      return code - first - (code > 92 ? 1 : 0); // the backslash is not used
    });
    const regions = new Map();
    const of = geo.counties.map((c) => {
      const id = byGroup[c.group];
      let r = regions.get(id);
      if (!r) regions.set(id, r = { id, color: colorOf.get(id), path: new Path2D(), counties: 0, population: 0, states: new Map() });
      r.path.addPath(c.path);
      r.counties++;
      r.population += c.population;
      r.states.set(c.state, (r.states.get(c.state) || 0) + 1);
      return r;
    });
    const edges = [];
    geo.sides.forEach((s, id) => { if (s.length === 2 && of[s[0]] !== of[s[1]]) edges.push(id); });
    current = { of, regions, count: regions.size, edges, border: join(geo.arcs, edges), modularity: regionData.modularity[index] };
    $('stat-regions').textContent = current.count;
    $('stat-modularity').textContent = modularityText();
  }

  const modularityText = () => (current.modularity === null ? 'n/a' : current.modularity.toFixed(2));

  /* ---------- Drawing ---------- */

  function redraw() {
    painted = '';
    if (drawLayer) drawLayer.changed();
  }

  /* frame: center, resolution (map units per screen pixel), size and ratio (canvas pixels per screen pixel) */
  function paint(ctx, frame, options) {
    const { center, resolution, size, ratio } = frame;
    const scale = ratio / resolution;
    const toMap = () => ctx.setTransform(scale, 0, 0, scale, ratio * size[0] / 2 - center[0] * scale, ratio * size[1] / 2 + center[1] * scale);
    const px = resolution;
    const chosen = selected >= 0 ? current.of[selected] : null;
    toMap();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    current.regions.forEach((r) => {
      ctx.globalAlpha = settings.opacity / 100 * (chosen && r !== chosen ? 0.25 : 1);
      ctx.fillStyle = r.color;
      ctx.fill(r.path);
    });
    ctx.globalAlpha = 1;
    if (settings.counties && !options.moving) {
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = Math.min(0.9, 1500 / resolution) * px;
      ctx.stroke(geo.paths.county);
    }
    ctx.strokeStyle = INK;
    if (settings.states) {
      ctx.lineWidth = 0.9 * px;
      ctx.setLineDash([4 * px, 3 * px]);
      ctx.stroke(geo.paths.state);
      ctx.setLineDash([]);
    }
    if (settings.states || settings.regions) {
      ctx.lineWidth = 0.8 * px;
      ctx.stroke(geo.paths.coast);
    }
    if (settings.regions) {
      ctx.lineWidth = Math.min(2.2, Math.max(1.3, 7000 / resolution)) * px;
      ctx.stroke(current.border);
    }
    if (hovered >= 0 && options.hover) {
      ctx.strokeStyle = INK;
      ctx.lineWidth = 5 * px;
      ctx.stroke(geo.counties[hovered].path);
      ctx.strokeStyle = HIGHLIGHT;
      ctx.lineWidth = 2.5 * px;
      ctx.stroke(geo.counties[hovered].path);
    }
    if (settings.cities) {
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      placeCities(ctx, frame).forEach((c) => {
        ctx.beginPath();
        ctx.arc(c.px, c.py, 2.6, 0, 7);
        ctx.fillStyle = INK;
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.fill();
        ctx.lineWidth = 3;
        ctx.strokeText(c.name, c.tx, c.py);
        ctx.fillText(c.name, c.tx, c.py);
      });
    }
  }

  /* Large cities first; a city is left out when its label would cover another one. */
  function placeCities(ctx, { center, resolution, size }) {
    ctx.font = `500 12px ${FONT}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const boxes = [];
    const placed = [];
    geo.cities.forEach((c) => {
      const x = (c.x - center[0]) / resolution + size[0] / 2;
      const y = (c.y + center[1]) / resolution + size[1] / 2;
      if (x < 4 || y < 8 || x > size[0] - 4 || y > size[1] - 8) return;
      const width = c.width || (c.width = ctx.measureText(c.name).width);
      for (const tx of [x + 6, x - 6 - width]) {
        const b = [Math.min(tx, x) - 5, y - 10, Math.max(tx + width, x) + 5, y + 10];
        if (b[0] < 0 || b[2] > size[0]) continue;
        if (boxes.some((o) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1])) continue;
        boxes.push(b);
        placed.push({ name: c.name, px: x, py: y, tx });
        break;
      }
    });
    return placed;
  }

  function renderLayer(state) {
    const { center, resolution } = state.viewState;
    const [w, h] = state.size;
    const ratio = state.pixelRatio;
    const moving = state.viewHints[0] > 0 || state.viewHints[1] > 0; // animating or dragging
    const key = [center, resolution, w, h, ratio, moving].join();
    if (key === painted) return canvas;
    painted = key;
    const W = Math.round(w * ratio), H = Math.round(h * ratio);
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    paint(ctx, { center, resolution, size: [w, h], ratio }, { moving, hover: true });
    return canvas;
  }

  /* ---------- Map ---------- */

  function setBase() {
    baseLayer.setVisible(settings.base !== 'none');
    if (settings.base === 'none') return;
    const gray = settings.base === 'gray';
    baseLayer.setSource(new ol.source.XYZ({
      url: `https://server.arcgisonline.com/ArcGIS/rest/services/${gray ? 'Canvas/World_Light_Gray_Base' : 'World_Topo_Map'}/MapServer/tile/{z}/{y}/{x}`,
      maxZoom: gray ? 16 : 19,
      crossOrigin: 'anonymous',
      attributions: 'Base map © Esri and data providers'
    }));
  }

  function createMap() {
    proj4.defs('ESRI:102003', '+proj=aea +lat_1=29.5 +lat_2=45.5 +lat_0=37.5 +lon_0=-96 +x_0=0 +y_0=0 +ellps=GRS80 +datum=NAD83 +units=m +no_defs');
    ol.proj.proj4.register(proj4);
    canvas = document.createElement('canvas');
    canvas.className = 'draw';
    Object.assign(canvas.style, { position: 'absolute', left: 0, top: 0, width: '100%', height: '100%' });
    baseLayer = new ol.layer.Tile({ className: 'ol-layer base' });
    drawLayer = new ol.layer.Layer({ render: renderLayer });
    setBase();

    const e = geo.extent, pad = 1.2e6;
    view = new ol.View({
      projection: 'ESRI:102003',
      center: [(e[0] + e[2]) / 2, (e[1] + e[3]) / 2],
      extent: [e[0] - pad, e[1] - pad, e[2] + pad, e[3] + pad],
      constrainOnlyCenter: true,
      minResolution: 60,
      maxResolution: 25000,
      resolution: 5000,
      enableRotation: false
    });
    map = new ol.Map({
      target: 'map',
      layers: [baseLayer, drawLayer],
      view,
      controls: [new ol.control.ScaleLine({ units: 'metric', minWidth: 60 }),
        new ol.control.Attribution({ className: 'credits', collapsible: false })],
      interactions: ol.interaction.defaults({ altShiftDragRotate: false, pinchRotate: false, keyboard: false, mouseWheelZoom: false })
    });
    fit(0);

    map.on('pointerdrag', () => { fitted = false; hover(-1); });
    map.on('singleclick', (ev) => select(countyAt(ev.pixel), ev.originalEvent.pointerType));
    map.on('dblclick', () => { fitted = false; });

    const el = $('map');
    // Small steps, so that one turn of the wheel does not change the scale too much
    el.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      const lines = ev.deltaMode === 1 ? ev.deltaY * 33 : ev.deltaY;
      const turn = Math.max(-1, Math.min(1, lines / 100));
      fitted = false;
      view.adjustZoom(-turn * Math.log2(1.12), map.getEventCoordinate(ev));
    }, { passive: false });
    el.addEventListener('pointermove', (ev) => {
      if (ev.pointerType === 'touch' || ev.buttons) return;
      const pixel = map.getEventPixel(ev);
      hover(countyAt(pixel), pixel);
    });
    el.addEventListener('pointerleave', () => hover(-1));
    el.addEventListener('blur', () => hover(-1));
    el.addEventListener('keydown', mapKeys);

    new ResizeObserver(() => {
      map.updateSize();
      if (fitted) fit(0);
      redraw();
    }).observe(el);
  }

  function fit(duration) {
    fitted = true;
    const [w, h] = map.getSize() || [0, 0];
    if (!w || !h) return;
    // Keep the country clear of the buttons: a row on top on phones, a column on the right elsewhere
    const row = getComputedStyle(document.querySelector('.controls')).flexDirection === 'row';
    const low = h < 480;
    view.fit(geo.extent, { padding: row ? [54, 10, 30, 10] : low ? [12, 58, 30, 12] : [28, 64, 40, 28], duration });
  }

  function zoom(delta) {
    fitted = false;
    view.animate({ zoom: view.getZoom() + delta, duration: 160 });
  }

  const probe = document.createElement('canvas').getContext('2d');
  function countyAt(pixel) {
    const c = map.getCoordinateFromPixel(pixel);
    if (!c) return -1;
    const x = c[0], y = -c[1];
    return geo.counties.findIndex(({ box, path }) =>
      x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3] && probe.isPointInPath(path, x, y, 'evenodd'));
  }

  /* ---------- Hover box, selection, keyboard ---------- */

  function regionLines(r) {
    const names = [...r.states].sort((a, b) => b[1] - a[1]).map(([s]) => geo.states[s]);
    const shown = names.length > 5 ? `${names.slice(0, 4).join(', ')} and ${names.length - 4} more` : names.join(', ');
    return [`Region ${r.id}`, `${number.format(r.counties)} ${r.counties === 1 ? 'county' : 'counties'}, population ${number.format(r.population)}`, shown];
  }

  function fill(el, lines) {
    el.replaceChildren(...lines.map((text, i) => Object.assign(document.createElement(i ? 'div' : 'strong'), { textContent: text })));
  }

  function hover(index, pixel) {
    const tip = $('tip');
    if (index !== hovered) {
      hovered = index;
      redraw();
      tip.hidden = index < 0;
      if (index >= 0) {
        const lines = regionLines(current.of[index]);
        fill(tip, [geo.counties[index].name, lines[0], lines[1]]);
      }
    }
    if (index < 0 || !pixel) return;
    const [w, h] = map.getSize();
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    const x = pixel[0] + 16 + tw > w ? pixel[0] - 16 - tw : pixel[0] + 16;
    const y = pixel[1] + 16 + th > h ? pixel[1] - 12 - th : pixel[1] + 16;
    tip.style.transform = `translate(${Math.max(4, x)}px, ${Math.max(4, y)}px)`;
  }

  function select(index) {
    const same = index >= 0 && selected >= 0 && current.of[index] === current.of[selected];
    selected = same ? -1 : index;
    showSelected();
    redraw();
  }

  /* The county stays selected when the weights change, so its new region can be compared. */
  function showSelected() {
    $('selected').hidden = selected < 0;
    if (selected < 0) return;
    const r = current.of[selected];
    const lines = regionLines(r);
    fill($('selected-text'), [`${lines[0]}, with ${geo.counties[selected].name}`, lines[1], lines[2]]);
    $('selected-swatch').style.background = r.color;
  }

  function mapKeys(ev) {
    const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[ev.key];
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (direction) {
      ev.preventDefault();
      const c = view.getCenter();
      const from = hovered >= 0 ? geo.counties[hovered] : { x: c[0], y: -c[1] };
      let best = -1, bestCost = Infinity;
      geo.counties.forEach((k, i) => {
        if (i === hovered) return;
        const dx = k.x - from.x, dy = k.y - from.y;
        const along = dx * direction[0] + dy * direction[1];
        const across = Math.abs(dx * direction[1]) + Math.abs(dy * direction[0]);
        const cost = hovered < 0 ? Math.hypot(dx, dy) : along > 0 && across <= along ? along + 2 * across : Infinity;
        if (cost < bestCost) { bestCost = cost; best = i; }
      });
      if (best < 0) return;
      const k = geo.counties[best];
      const size = map.getSize();
      let pixel = map.getPixelFromCoordinate([k.x, -k.y]);
      if (pixel[0] < 20 || pixel[1] < 20 || pixel[0] > size[0] - 20 || pixel[1] > size[1] - 20) {
        fitted = false;
        view.setCenter([k.x, -k.y]);
        map.renderSync();
        pixel = map.getPixelFromCoordinate([k.x, -k.y]);
      }
      hover(best, pixel);
      $('live').textContent = $('tip').innerText.replace(/\n+/g, '. ');
    } else if (ev.key === 'Enter' || ev.key === ' ') {
      ev.preventDefault();
      if (hovered < 0) return;
      select(hovered);
      $('live').textContent = selected < 0 ? 'Selection cleared' : $('selected-text').innerText.replace(/\n+/g, '. ');
    } else if (ev.key === 'Escape') {
      hover(-1);
      select(-1);
    } else if (ev.key === '+' || ev.key === '=') zoom(0.5);
    else if (ev.key === '-') zoom(-0.5);
  }

  /* ---------- Export ---------- */

  function caption() {
    const weights = INPUTS.map(([name], i) => `${name} ${settings.weights[i]}`).join(', ');
    return [
      `Consensus regions. Weights: ${weights}. ${current.count} regions, modularity ${modularityText()}.`,
      'Source: Andris, Koylu & Porter (2023), EPJ Data Science 12:60, https://doi.org/10.1140/epjds/s13688-023-00426-1',
      ...(settings.base === 'none' ? [] : ['Base map © Esri and its data providers'])
    ];
  }

  /* Breaks the caption into lines that fit the width of the map. */
  function wrap(ctx, lines, width) {
    ctx.font = `400 12px ${FONT}`;
    return lines.flatMap((text) => {
      const out = [''];
      text.split(' ').forEach((word) => {
        const longer = `${out[out.length - 1]} ${word}`.trim();
        if (ctx.measureText(longer).width > width && out[out.length - 1]) out.push(word);
        else out[out.length - 1] = longer;
      });
      return out;
    });
  }

  function exportCanvas() {
    const size = map.getSize();
    const ratio = Math.max(2, window.devicePixelRatio || 1);
    const out = document.createElement('canvas');
    const ctx = out.getContext('2d');
    const lines = wrap(ctx, caption(), size[0] - 24);
    const foot = lines.length * 17 + 14;
    out.width = Math.round(size[0] * ratio);
    out.height = Math.round((size[1] + foot) * ratio);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, out.width, out.height);
    if (settings.base !== 'none') {
      document.querySelectorAll('#map .base canvas').forEach((c) => {
        const m = /^matrix\((.*)\)$/.exec(c.style.transform);
        const [a, b, d, e, x, y] = m ? m[1].split(',').map(Number) : [1, 0, 0, 1, 0, 0];
        ctx.setTransform(a * ratio, b * ratio, d * ratio, e * ratio, x * ratio, y * ratio);
        ctx.drawImage(c, 0, 0);
      });
    }
    paint(ctx, { center: view.getCenter(), resolution: view.getResolution(), size, ratio }, {});
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, size[1], size[0], foot);
    ctx.fillStyle = INK;
    ctx.font = `400 12px ${FONT}`;
    ctx.textBaseline = 'top';
    lines.forEach((t, i) => ctx.fillText(t, 12, size[1] + 8 + i * 17));
    return out;
  }

  function exportSvg() {
    const [w, h] = map.getSize();
    const center = view.getCenter(), res = view.getResolution();
    const X = (x) => ((x - center[0]) / res + w / 2).toFixed(1);
    const Y = (y) => ((y + center[1]) / res + h / 2).toFixed(1);
    const d = (line) => {
      let s = '';
      for (let i = 0; i < line.length; i += 2) s += `${i ? 'L' : 'M'}${X(line[i])} ${Y(line[i + 1])}`;
      return s;
    };
    const lines = (ids) => ids.map((id) => d(geo.arcs[id])).join('');
    const chosen = selected >= 0 ? current.of[selected] : null;
    const shapes = new Map([...current.regions.values()].map((r) => [r, '']));
    geo.counties.forEach((c, i) => {
      const r = current.of[i];
      shapes.set(r, shapes.get(r) + c.outline.map((o) => d(o) + 'Z').join(''));
    });
    const ctx = document.createElement('canvas').getContext('2d');
    const cities = settings.cities ? placeCities(ctx, { center, resolution: res, size: [w, h] }) : [];
    const text = wrap(ctx, caption().slice(0, 2), w - 24); // the base map is not in the file
    const foot = text.length * 17 + 14;
    const group = (id, attrs, body) => `<g id="${id}" ${attrs}>${body}</g>\n`;
    const path = (value) => `<path d="${value}"/>`;
    const line = (width, more = '') => `fill="none" stroke="${INK}" stroke-width="${width}" stroke-linejoin="round" ${more}`;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h + foot}" viewBox="0 0 ${w} ${h + foot}" font-family="Inter, Arial, sans-serif">
<title>Consensus Regions</title>
<clipPath id="frame"><path d="M0 0H${w}V${h}H0Z"/></clipPath>
<path id="background" fill="#fff" d="M0 0H${w}V${h + foot}H0Z"/>
<g id="map" clip-path="url(#frame)">
` +
      group('regions', '', [...shapes].map(([r, s]) =>
        `<path id="region-${r.id}" fill="${r.color}" fill-opacity="${(settings.opacity / 100 * (chosen && r !== chosen ? 0.25 : 1)).toFixed(2)}" d="${s}"/>`).join('\n')) +
      (settings.counties ? group('county-boundaries', `fill="none" stroke="#fff" stroke-width="${Math.min(0.9, 1500 / res).toFixed(2)}"`, path(lines(geo.lines.county))) : '') +
      (settings.states ? group('state-boundaries', line(0.9, 'stroke-dasharray="4 3"'), path(lines(geo.lines.state))) : '') +
      (settings.states || settings.regions ? group('coast-and-border', line(0.8), path(lines(geo.lines.coast))) : '') +
      (settings.regions ? group('region-boundaries', line(Math.min(2.2, Math.max(1.3, 7000 / res)).toFixed(2)), path(lines(current.edges))) : '') +
      (cities.length ? group('cities', `font-size="12" font-weight="500" fill="${INK}" stroke="#fff" stroke-linejoin="round" paint-order="stroke"`, cities.map((c) =>
        `<circle cx="${c.px.toFixed(1)}" cy="${c.py.toFixed(1)}" r="2.6" stroke-width="1.2"/><text x="${c.tx.toFixed(1)}" y="${(c.py + 4).toFixed(1)}" stroke-width="3">${escapeXml(c.name)}</text>`).join('\n')) : '') +
      '</g>\n' +
      group('caption', `font-size="12" fill="${INK}"`, text.map((t, i) => `<text x="12" y="${h + 19 + i * 17}">${escapeXml(t)}</text>`).join('')) +
      '</svg>\n';
  }

  function exportCsv() {
    const quote = (v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const rows = geo.counties.map((c, i) => [c.fips, quote(c.name.replace(/, [^,]*$/, '')), quote(geo.states[c.state]), current.of[i].id].join(','));
    return `fips,county,state,region\n${rows.join('\n')}\n`;
  }

  function save(blob, extension) {
    if (!blob) throw new Error('empty file');
    const [c, m, t, s] = settings.weights;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `consensus_regions_c${c}_m${m}_t${t}_s${s}.${extension}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    toast(`Saved ${link.download}`);
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      document.head.append(Object.assign(document.createElement('script'), { src, onload: resolve, onerror: () => reject(new Error(src)) }));
    });
  }

  async function runExport(type) {
    if (type === 'csv') return save(new Blob([exportCsv()], { type: 'text/csv;charset=utf-8' }), 'csv');
    if (type === 'svg') return save(new Blob([exportSvg()], { type: 'image/svg+xml' }), 'svg');
    const image = exportCanvas();
    if (type === 'tif') {
      if (!window.CanvasToTIFF) await loadScript(`assets/js/support/canvastotiff.min.js?v=${VERSION}`);
      const file = await new Promise((done) => CanvasToTIFF.toArrayBuffer(image, done, { dpi: 192 }));
      return save(new Blob([file], { type: 'image/tiff' }), 'tif');
    }
    const blob = await new Promise((done) => image.toBlob(done, type === 'jpg' ? 'image/jpeg' : 'image/png', 0.95));
    return save(blob, type);
  }

  /* ---------- Interface ---------- */

  let toastTimer;
  function toast(text) {
    $('toast').textContent = text;
    $('toast').classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $('toast').classList.remove('on'), 3000);
  }

  function copy(text, done) {
    const failed = () => toast('Copying was blocked by the browser');
    if (!navigator.clipboard) return failed();
    return navigator.clipboard.writeText(text).then(() => toast(done), failed);
  }

  function togglePanel(open, moveFocus) {
    $('app').classList.toggle('collapsed', !open);
    $('open-settings').hidden = open;
    [$('collapse'), $('open-settings')].forEach((b) => b.setAttribute('aria-expanded', open));
    $('collapse').setAttribute('aria-label', open ? 'Hide settings' : 'Show settings');
    $('collapse').title = `${open ? 'Hide' : 'Show'} settings ( [ )`;
    if (moveFocus) (($('collapse').offsetParent && $('collapse')) || $('open-settings')).focus();
  }

  function buildInterface() {
    $('weights').innerHTML = INPUTS.map(([name, key]) => `<div class="weight" role="radiogroup" aria-labelledby="label-${key}"><span id="label-${key}">${name}</span><div class="steps">${
      [0, 1, 2, 3, 4].map((v) => `<label><input type="radio" name="w-${key}" id="w-${key}-${v}" value="${v}"><span>${v}</span></label>`).join('')}</div></div>`).join('');
    $('weights').addEventListener('change', () => change({
      weights: INPUTS.map(([, key]) => document.querySelector(`[name="w-${key}"]:checked`).value).join('')
    }));
    $('equal').addEventListener('click', () => change({ weights: '1111' }));

    // While the slider moves the map follows; one step is recorded for undo when it is released.
    let before = null;
    $('opacity').addEventListener('input', (ev) => {
      if (!before) before = settings;
      settings = { ...settings, opacity: +ev.target.value };
      $('opacity-value').textContent = `${settings.opacity}%`;
      redraw();
    });
    $('opacity').addEventListener('change', (ev) => {
      if (before) settings = before;
      before = null;
      change({ opacity: +ev.target.value });
    });
    document.querySelectorAll('[data-layer]').forEach((el) => el.addEventListener('change', () => change({ [el.dataset.layer]: el.checked })));
    document.querySelectorAll('[name="base"]').forEach((el) => el.addEventListener('change', () => change({ base: el.value })));

    const tabs = [...document.querySelectorAll('[role="tab"]')];
    const open = (tab) => tabs.forEach((t) => {
      t.setAttribute('aria-selected', t === tab);
      t.tabIndex = t === tab ? 0 : -1;
      $(t.getAttribute('aria-controls')).hidden = t !== tab;
    });
    tabs.forEach((tab, i) => {
      tab.addEventListener('click', () => open(tab));
      tab.addEventListener('keydown', (ev) => {
        const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[ev.key];
        if (to === undefined) return;
        ev.preventDefault();
        const next = tabs[(to + tabs.length) % tabs.length];
        open(next);
        next.focus();
      });
    });
    document.querySelectorAll('.help').forEach((b) => b.addEventListener('click', () => {
      const hint = $(b.getAttribute('aria-controls'));
      hint.hidden = !hint.hidden;
      b.setAttribute('aria-expanded', !hint.hidden);
    }));

    const collapsed = () => $('app').classList.contains('collapsed');
    $('collapse').addEventListener('click', () => togglePanel(collapsed(), true));
    $('open-settings').addEventListener('click', () => togglePanel(true, true));
    document.addEventListener('keydown', (ev) => {
      if (ev.key === '[' && !ev.ctrlKey && !ev.metaKey) togglePanel(collapsed(), $('panel').contains(document.activeElement));
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') {
        ev.preventDefault();
        if (ev.shiftKey) step(future, past); else step(past, future);
      }
    });

    $('undo').addEventListener('click', () => step(past, future));
    $('redo').addEventListener('click', () => step(future, past));
    $('zoom-in').addEventListener('click', () => zoom(0.5));
    $('zoom-out').addEventListener('click', () => zoom(-0.5));
    $('extent').addEventListener('click', () => fit(200));
    $('clear').addEventListener('click', () => { select(-1); $('map').focus({ preventScroll: true }); });
    document.querySelectorAll('[data-export]').forEach((b) => b.addEventListener('click', async () => {
      b.disabled = true;
      try { await runExport(b.dataset.export); } catch (error) {
        console.error(error);
        toast('The file could not be made. Try another format or a smaller window.');
      }
      b.disabled = false;
    }));
    $('copy-link').addEventListener('click', () => copy(location.href, 'Link copied'));
    $('copy-citation').addEventListener('click', () => copy(CITE, 'Citation copied'));
    $('copy-bibtex').addEventListener('click', () => copy(BIBTEX, 'BibTeX copied'));
    $('retry').addEventListener('click', () => location.reload());
    window.addEventListener('hashchange', () => change(fromHash(location.hash)));
  }

  async function start() {
    settings = fromHash(location.hash);
    buildInterface();
    syncControls();
    try {
      const [regions, counties] = await Promise.all([load('regions'), load('counties')]);
      regionData = regions;
      prepare(counties);
      computeRegions();
      createMap();
      $('loading').remove();
      // City labels are measured again once the font has arrived
      document.fonts.load(`500 12px Inter`).then(() => { geo.cities.forEach((c) => { c.width = 0; }); redraw(); }).catch(() => {});
    } catch (error) {
      console.error(error);
      $('error-text').textContent = 'The data files did not arrive. Check the connection and try again.';
      $('error').showModal();
    }
  }

  start();
}());
