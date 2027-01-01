/* TopicViz: coordinated bar chart, word clouds and county map. No libraries.
   Data files are written by build_mentiontopics_data.py (see geosocial-web/html/topicviz/tools). */
(async () => {
'use strict';

const BASE = 'mentiontopics/';
const $ = id => document.getElementById(id);

// Hue separates elections, civil rights and merged topics; brightness separates topics of one group.
const RAMPS = { // ColorBrewer, 8 classes, as in the paper
  elections: ['#fff5eb', '#fee6ce', '#fdd0a2', '#fdae6b', '#fd8d3c', '#f16913', '#d94801', '#8c2d04'],
  rights: ['#f7fbff', '#deebf7', '#c6dbef', '#9ecae1', '#6baed6', '#4292c6', '#2171b5', '#084594'],
  merged: ['#fcfbfd', '#efedf5', '#dadaeb', '#bcbddc', '#9e9ac8', '#807dba', '#6a51a3', '#4a1486']
};
// Colors stay CSS variables: reading them here fails when a browser runs this before app.css is ready.
const GROUPS = {
  elections_1: { family: 'elections', name: 'Elections', color: 'var(--elections)' },
  elections_2: { family: 'elections', name: 'Elections (2nd)', color: 'var(--elections-2)' },
  merged: { family: 'merged', name: 'Elections and civil rights (merged)', color: 'var(--merged)' },
  rights_2: { family: 'rights', name: 'Civil rights (2nd)', color: 'var(--rights-2)' },
  rights_1: { family: 'rights', name: 'Civil rights', color: 'var(--rights)' }
};
// Events named in Koylu (2019), section 4.2, placed at the interval discussed in the paper.
const EVENTS = [
  { t: 1, name: 'Iran deal' }, { t: 8, name: 'Paris and San Bernardino attacks' }, { t: 15, name: 'Primaries' },
  { t: 23, name: 'Police killings' }, { t: 28, name: 'Debates' }, { t: 30, name: 'Election' }
];
// Paraphrased from Koylu (2019), section 4.3.
const FINDINGS = [
  { t: 13, group: 'elections_1', title: 'Primaries begin',
    text: 'Election talk forms hot spots in the upper Northeast, New Mexico, Colorado, Florida, Tennessee, the coastal Carolinas, and suburbs of Minneapolis, Chicago and New York. Most of these areas held primaries in February or March. Civil rights topics rise nationwide.' },
  { t: 23, group: 'rights_1', title: 'Police killings and Black Lives Matter',
    text: 'After the killings of early July, civil rights conversations focus on race and policing. The topic is less intense than in spring and varies locally.' },
  { t: 28, group: 'rights_1', title: 'Presidential debates',
    text: 'Election talk centers on the September 26 and October 9 debates. Civil rights conversations intensify again, with gender returning to the top words.' },
  { t: 30, group: 'merged', title: 'Election and aftermath',
    text: 'Three related topics appear: voting, the Clinton email controversy, and a merged topic joining the election result with civil rights. The merged topic is discussed across much of the country.' }
];
const APA = 'Koylu, C. (2019). Modeling and visualizing semantic and spatio-temporal evolution of topics in interpersonal communication on Twitter. International Journal of Geographical Information Science, 33(4), 805–832. https://doi.org/10.1080/13658816.2018.1458987';
const BIBTEX = `@article{koylu2019topics,
  author  = {Koylu, Caglar},
  title   = {Modeling and visualizing semantic and spatio-temporal evolution of topics in interpersonal communication on {Twitter}},
  journal = {International Journal of Geographical Information Science},
  volume  = {33},
  number  = {4},
  pages   = {805--832},
  year    = {2019},
  doi     = {10.1080/13658816.2018.1458987}
}`;

const SVG = 'http://www.w3.org/2000/svg';
function el(tag, attrs = {}, ...children) {
  const svg = ['svg', 'g', 'rect', 'text', 'line', 'path'].includes(tag);
  const node = svg ? document.createElementNS(SVG, tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v);
  }
  node.append(...children);
  return node;
}
const swatch = color => el('i', { style: `background:${color}` });
const fmtDate = iso => new Date(iso + 'T12:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const fmtRange = d => `${fmtDate(d.start)}${d.start.slice(0, 4) !== d.end.slice(0, 4) ? ', ' + d.start.slice(0, 4) : ''} – ${fmtDate(d.end)}, ${d.end.slice(0, 4)}`;

async function load(name, as) {
  const r = await fetch(BASE + name);
  if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
  return r[as]();
}

/* ---- state ------------------------------------------------------------------------ */
let DATA, GEO, VALUES;
// `want` is the group the reader last chose, so moving through time stays on that subject.
const state = { t: 1, topic: null, want: 'elections_1', word: null };
const interval = () => DATA.intervals[state.t - 1];

function pickTopic(topics) {
  const family = GROUPS[state.want].family;
  return topics.find(d => d.group === state.want) || topics.find(d => GROUPS[d.group].family === family)
    || topics.find(d => d.group === 'merged') || topics[0];
}
function go(t, group) {
  if (group) state.want = group;
  const changed = t !== state.t || !state.topic;
  state.t = Math.max(1, Math.min(DATA.intervals.length, t));
  state.topic = pickTopic(interval().topics);
  history.replaceState(null, '', `#t=${state.t}&topic=${state.topic.id}`);
  render(changed);
}
function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  const t = Math.round(+p.get('t'));
  if (!(t >= 1 && t <= DATA.intervals.length)) return go(1);
  const topic = DATA.intervals[t - 1].topics.find(d => d.id === +p.get('topic') && p.has('topic'));
  state.topic = null;
  go(t, topic && topic.group);
}
function render(newInterval) {
  const d = interval();
  $('interval').textContent = fmtRange(d);
  $('pairs').textContent = `${d.pairs.toLocaleString('en-US')} reciprocal user pairs · interval ${state.t} of ${DATA.intervals.length}`;
  $('slider').value = state.t;
  $('slider').setAttribute('aria-valuetext', fmtRange(d));
  $('prev').disabled = state.t === 1;
  $('next').disabled = state.t === DATA.intervals.length;
  if (newInterval) {
    drawClouds();
    $('topic-select').replaceChildren(...d.topics.map(t => el('option', { value: t.id }, `${GROUPS[t.group].name} · topic ${t.id}`)));
  }
  $('topic-select').value = state.topic.id;
  $('topic-swatch').style.background = GROUPS[state.topic.group].color;
  document.querySelectorAll('.cloud').forEach(c => {
    const on = +c.dataset.id === state.topic.id;
    c.classList.toggle('selected', on);
    c.firstChild.setAttribute('aria-pressed', on);
  });
  document.querySelectorAll('.finding').forEach((b, i) =>
    b.setAttribute('aria-pressed', FINDINGS[i].t === state.t && FINDINGS[i].group === state.topic.group));
  markBars();
  drawLegend();
  drawMap();
}

/* ---- tooltip ------------------------------------------------------------------------ */
function showTip(x, y, ...content) {
  const tip = $('tip');
  tip.replaceChildren(...content);
  tip.hidden = false;
  const r = tip.getBoundingClientRect();
  tip.style.left = Math.max(8, x + 14 + r.width > innerWidth ? x - r.width - 14 : x + 14) + 'px';
  tip.style.top = Math.max(8, y + 14 + r.height > innerHeight ? y - r.height - 14 : y + 14) + 'px';
}
const hideTip = () => { $('tip').hidden = true; };

/* ---- bar chart ---------------------------------------------------------------------- */
function drawBars() {
  const box = $('bars'), W = box.clientWidth, H = 158;
  const m = { l: 36, r: 6, t: 24, b: 32 }, h = H - m.t - m.b;
  const band = (W - m.l - m.r) / DATA.intervals.length, bw = Math.min(24, band * 0.72);
  const max = 0.16, y = v => m.t + h * (1 - v / max);
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'group', 'aria-label': 'Stacked bar chart of topic probability by interval' });
  for (const v of [0, 0.05, 0.1, 0.15]) {
    svg.append(el('line', { class: 'grid', x1: m.l, x2: W - m.r, y1: y(v), y2: y(v) }),
      el('text', { x: m.l - 6, y: y(v) + 4, 'text-anchor': 'end' }, v ? v.toFixed(2) : '0'));
  }
  DATA.intervals.forEach((d, i) => {
    const x = m.l + band * i, cx = x + band / 2;
    const tip = e => showTip(e.clientX, e.clientY, el('b', {}, fmtRange(d)), ...d.topics.slice().reverse().map(t =>
      el('div', {}, swatch(GROUPS[t.group].color), el('strong', {}, t.prob.toFixed(3)), GROUPS[t.group].name)));
    const col = el('g', { class: 'col', onpointermove: tip, onpointerleave: hideTip },
      el('rect', { class: 'band', x, y: m.t - 4, width: band, height: h + 4, onclick: () => go(i + 1) }));
    let base = 0;
    d.topics.forEach((t, j) => {
      const y1 = y(base), y0 = y(base += t.prob), top = j === d.topics.length - 1;
      const yy = y0 + (top ? 0 : 2), hh = Math.max(1, y1 - yy), r = top ? Math.min(4, hh, bw / 2) : 0, l = cx - bw / 2;
      col.append(el('path', {
        class: 'seg', style: `fill:${GROUPS[t.group].color}`, 'data-words': ' ' + t.words.map(w => w[0]).join(' ') + ' ',
        d: `M${l} ${yy + hh}v${r - hh}q0 ${-r} ${r} ${-r}h${bw - 2 * r}q${r} 0 ${r} ${r}v${hh - r}z`,
        onclick: () => go(i + 1, t.group)
      }));
    });
    const [year, month, day] = d.start.split('-');
    if (day === '01') {
      const name = new Date(d.start + 'T12:00').toLocaleDateString('en-US', { month: 'short' });
      if (band * 2 > 26 || i % 4 === 0) col.append(el('text', { x: cx, y: H - m.b + 14, 'text-anchor': 'middle' }, name));
      if (i === 0 || month === '01') col.append(el('text', { x: cx, y: H - m.b + 28, 'text-anchor': 'middle', 'font-weight': 600 }, year));
    }
    svg.append(col);
  });
  if (W > 620) for (const e of EVENTS) {
    const x = m.l + band * (e.t - 0.5), total = DATA.intervals[e.t - 1].topics.reduce((s, t) => s + t.prob, 0);
    const anchor = e.t === 1 ? 'start' : e.t >= 28 ? 'end' : 'middle';
    svg.append(el('g', { class: 'event', 'pointer-events': 'none' },
      el('line', { x1: x, x2: x, y1: 16, y2: y(total) - 3 }),
      el('text', { x: anchor === 'start' ? x - band / 2 : e.t === 30 ? x + band / 2 : x, y: 11, 'text-anchor': anchor }, e.name)));
  }
  box.replaceChildren(svg);
  const s = $('slider').style; // thumb (16px) centered under each bar
  s.marginLeft = m.l + band / 2 - 8 + 'px';
  s.width = band * (DATA.intervals.length - 1) + 16 + 'px';
  markBars();
}
function markBars() {
  document.querySelectorAll('#bars .col').forEach((c, i) => c.classList.toggle('current', i + 1 === state.t));
  document.querySelectorAll('#bars .seg').forEach(s => s.classList.toggle('faded', !!state.word && !s.dataset.words.includes(` ${state.word} `)));
}
function trace(word) {
  state.word = state.word === word ? null : word;
  const chip = $('word-chip');
  chip.hidden = !state.word;
  if (state.word) {
    const n = DATA.intervals.filter(d => d.topics.some(t => t.words.some(w => w[0] === state.word))).length;
    chip.textContent = `“${state.word}” is a top-20 word in ${n} of ${DATA.intervals.length} intervals ✕`;
    chip.setAttribute('aria-label', chip.textContent.replace('✕', '') + '. Clear');
  }
  markWords();
  markBars();
}
const markWords = () => document.querySelectorAll('.cloud text').forEach(n => n.classList.toggle('traced', n.textContent === state.word));

/* ---- word clouds ---------------------------------------------------------------------- */
const measure = document.createElement('canvas').getContext('2d');
function layoutCloud(words, W, H) {
  const lo = Math.sqrt(words[words.length - 1][1]), hi = Math.sqrt(words[0][1]);
  for (let maxSize = 44; ; maxSize *= 0.92) { // largest type that fits every word
    const minSize = Math.max(9, Math.min(13, maxSize * 0.4)), placed = [];
    const fits = words.every(([text, count]) => {
      const size = minSize + (maxSize - minSize) * (hi > lo ? (Math.sqrt(count) - lo) / (hi - lo) : 1);
      measure.font = `700 ${size}px Inter, "Segoe UI", Arial, sans-serif`;
      const w = measure.measureText(text).width / 2 + 3, h = size * 0.56;
      for (let a = 0; a < 90; a += 0.15) {
        const x = W / 2 + a * 2.2 * Math.cos(a), y = H / 2 + a * 2.2 * (H / W) * Math.sin(a);
        if (x - w < 2 || x + w > W - 2 || y - h < 2 || y + h > H - 2) continue;
        if (placed.some(p => Math.abs(p.x - x) < p.w + w && Math.abs(p.y - y) < p.h + h)) continue;
        return placed.push({ text, x, y, w, h, size });
      }
      return false;
    });
    if (fits || maxSize < 14) return placed;
  }
}
function drawClouds() {
  hideTip();
  const cards = interval().topics.map(t => {
    const g = GROUPS[t.group], choose = () => go(state.t, t.group);
    const card = el('div', { class: 'cloud', 'data-id': t.id, style: `background:var(--${g.family}-tint)`, onclick: choose },
      el('button', { title: 'Map this topic' }, swatch(g.color), el('b', {}, g.family === 'merged' ? 'Merged topic' : g.name),
        el('span', { title: 'Probability of the topic in this interval' }, `topic ${t.id} · ${t.prob.toFixed(3)}`)),
      el('svg'));
    return card;
  });
  $('clouds').replaceChildren(...cards);
  cards.forEach((card, i) => {
    const t = interval().topics[i], svg = card.lastChild, W = svg.clientWidth, H = svg.clientHeight;
    if (!W || !H) return; // panel hidden; drawn when the tab opens
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    layoutCloud(t.words, W, H).forEach(p => {
      const [, count, prob] = t.words.find(w => w[0] === p.text);
      const pick = e => { e.stopPropagation(); trace(p.text); };
      svg.append(el('text', {
        x: p.x, y: p.y, 'font-size': p.size, tabindex: 0, role: 'button', 'aria-label': `${p.text}, used ${count} times. Trace through time`,
        onclick: pick, onkeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(e); } },
        onpointermove: e => showTip(e.clientX, e.clientY, el('b', {}, p.text),
          el('div', {}, el('strong', {}, count.toLocaleString('en-US')), 'uses in this topic'),
          el('div', {}, el('strong', {}, (prob * 100).toFixed(1) + '%'), 'of the topic’s words')),
        onpointerleave: hideTip
      }, p.text));
    });
  });
  markWords();
}

/* ---- map ---------------------------------------------------------------------------------- */
const canvas = $('canvas'), ctx = canvas.getContext('2d');
const view = { k: 1, x: 0, y: 0, fit: 1 };
let counties, outlines, borders, hover = -1, classFilter = -1, frame = 0;
const N = () => GEO.fips.length;
const raw = i => VALUES[state.topic.layer * N() + i];
const value = i => raw(i) === 65535 ? null : raw(i) * DATA.scale;
const classOf = v => { let c = 0; while (c < 7 && v >= DATA.breaks[c]) c++; return c; };
const ramp = () => RAMPS[GROUPS[state.topic.group].family];

function buildPaths() {
  const P = GEO.points;
  outlines = new Path2D();
  counties = GEO.rings.map(ring => {
    const path = new Path2D(), box = [1e9, 1e9, -1e9, -1e9];
    ring.forEach((p, j) => {
      const x = P[2 * p], y = P[2 * p + 1];
      j ? path.lineTo(x, y) : path.moveTo(x, y);
      box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y);
    });
    path.closePath();
    outlines.addPath(path);
    return { path, box };
  });
  borders = new Path2D();
  for (let i = 0; i < GEO.borders.length; i += 2) {
    const a = GEO.borders[i], b = GEO.borders[i + 1];
    borders.moveTo(P[2 * a], P[2 * a + 1]);
    borders.lineTo(P[2 * b], P[2 * b + 1]);
  }
}
function fitMap() {
  const W = canvas.clientWidth, H = canvas.clientHeight, legend = W > 520 ? 110 : 0; // room for the legend card
  view.k = view.fit = Math.min((W - 24 - legend) / GEO.width, (H - 24) / GEO.height);
  view.x = (W - legend - GEO.width * view.k) / 2;
  view.y = legend ? (H - GEO.height * view.k) / 2 : 52; // narrow: zoom buttons above, legend below
  drawMap();
}
function drawMap() {
  if (!frame && VALUES) frame = requestAnimationFrame(() => { frame = 0; paint(); });
}
function paint() {
  const dpr = devicePixelRatio || 1, W = canvas.clientWidth, H = canvas.clientHeight;
  if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(view.k * dpr, 0, 0, view.k * dpr, view.x * dpr, view.y * dpr);
  const fills = Array.from({ length: 9 }, () => new Path2D()); // one path per class; 8 = no data
  counties.forEach((c, i) => { const v = value(i); fills[v === null ? 8 : classOf(v)].addPath(c.path); });
  fills.forEach((path, c) => {
    ctx.globalAlpha = classFilter < 0 || classFilter === c ? 1 : 0.12;
    ctx.fillStyle = c === 8 ? '#d5d8de' : ramp()[c];
    ctx.fill(path);
  });
  ctx.globalAlpha = 1;
  ctx.lineJoin = ctx.lineCap = 'round';
  ctx.lineWidth = 0.5 / view.k; ctx.strokeStyle = 'rgba(28,29,33,.13)'; ctx.stroke(outlines);
  ctx.lineWidth = 1 / view.k; ctx.strokeStyle = 'rgba(28,29,33,.55)'; ctx.stroke(borders);
  if (hover >= 0) { ctx.lineWidth = 2.5 / view.k; ctx.strokeStyle = '#1c1d21'; ctx.stroke(counties[hover].path); }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.font = '600 11px Inter, "Segoe UI", Arial, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(255,255,255,.8)'; ctx.fillStyle = '#1c1d21';
  for (const [name, x, y, area] of GEO.labels) {
    if (Math.sqrt(area * 2e4) * view.k < 30) continue; // label states with room for one
    const px = x * view.k + view.x, py = y * view.k + view.y;
    ctx.strokeText(name, px, py); ctx.fillText(name, px, py);
  }
}
function countyAt(e) {
  const r = canvas.getBoundingClientRect();
  const x = (e.clientX - r.left - view.x) / view.k, y = (e.clientY - r.top - view.y) / view.k;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return counties.findIndex(({ path, box }) => x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3] && ctx.isPointInPath(path, x, y));
}
function zoomAt(factor, x = canvas.clientWidth / 2, y = canvas.clientHeight / 2) {
  const k = Math.max(view.fit * 0.8, Math.min(view.fit * 16, view.k * factor));
  view.x = x - (x - view.x) * k / view.k;
  view.y = y - (y - view.y) * k / view.k;
  view.k = k;
  drawMap();
}
function setHover(i) { if (i !== hover) { hover = i; drawMap(); } }
function countyTip(e) {
  const i = countyAt(e);
  setHover(i);
  if (i < 0) return hideTip();
  const v = value(i), g = GROUPS[state.topic.group];
  showTip(e.clientX, e.clientY, el('b', {}, `${GEO.names[i]}, ${GEO.states[GEO.fips[i].slice(0, 2)]}`),
    v === null ? el('small', {}, 'No data for this interval')
      : el('div', {}, swatch(g.color), el('strong', {}, v.toFixed(4)), g.name),
    ...(v === null ? [] : [el('small', {}, `Class ${classOf(v) + 1} of 8, low to high`)]));
}
function bindMap() {
  const pointers = new Map();
  canvas.addEventListener('pointerdown', e => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    canvas.classList.add('dragging');
    if (e.pointerType !== 'mouse') countyTip(e);
  });
  canvas.addEventListener('pointermove', e => {
    const p = pointers.get(e.pointerId);
    if (!p) return countyTip(e);
    const others = [...pointers].filter(([id]) => id !== e.pointerId).map(d => d[1]);
    if (others.length) { // pinch
      const o = others[0], r = canvas.getBoundingClientRect();
      const before = Math.hypot(p.x - o.x, p.y - o.y), after = Math.hypot(e.clientX - o.x, e.clientY - o.y);
      if (before) zoomAt(after / before, o.x - r.left, o.y - r.top);
    } else {
      view.x += e.clientX - p.x; view.y += e.clientY - p.y;
      if (e.clientX !== p.x || e.clientY !== p.y) hideTip();
      drawMap();
    }
    p.x = e.clientX; p.y = e.clientY;
  });
  const up = e => { pointers.delete(e.pointerId); if (!pointers.size) canvas.classList.remove('dragging'); };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('pointerleave', () => { hideTip(); setHover(-1); });
  canvas.addEventListener('wheel', e => {
    // Where the page itself scrolls (small screens), zoom only with Ctrl or a trackpad pinch.
    if (document.documentElement.scrollHeight > innerHeight + 1 && !e.ctrlKey) return;
    e.preventDefault();
    const r = canvas.getBoundingClientRect(), unit = e.deltaMode === 1 ? 30 : 1;
    zoomAt(Math.exp(-e.deltaY * unit * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });
  canvas.addEventListener('dblclick', e => { const r = canvas.getBoundingClientRect(); zoomAt(2, e.clientX - r.left, e.clientY - r.top); });
  $('zin').onclick = () => zoomAt(1.6);
  $('zout').onclick = () => zoomAt(1 / 1.6);
  $('zfit').onclick = fitMap;
}
function drawLegend() {
  const edges = [0, ...DATA.breaks, DATA.max].map(v => v.toFixed(3));
  $('classes').replaceChildren(...ramp().map((color, c) => el('div', {
    onpointerenter: () => { classFilter = c; drawMap(); },
    onpointerleave: () => { classFilter = -1; drawMap(); }
  }, swatch(color), `${edges[c]} – ${edges[c + 1]}`)).reverse());
}
function downloadCsv() {
  const d = interval(), t = state.topic;
  const lines = GEO.fips.map((f, i) => [f, `"${GEO.names[i]}"`, GEO.states[f.slice(0, 2)], value(i) === null ? '' : value(i).toFixed(6)].join(','));
  const url = URL.createObjectURL(new Blob([['fips,county,state,probability', ...lines].join('\n')], { type: 'text/csv' }));
  el('a', { href: url, download: `topicviz_${d.start}_${d.end}_${t.group}_topic${t.id}.csv` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ---- controls ------------------------------------------------------------------------------ */
let timer = null;
function stop() {
  clearInterval(timer); timer = null;
  $('play').classList.remove('playing');
  $('play').setAttribute('aria-label', 'Play');
}
function play() {
  if (timer) return stop();
  if (state.t === DATA.intervals.length) go(1);
  $('play').classList.add('playing');
  $('play').setAttribute('aria-label', 'Pause');
  timer = setInterval(() => {
    go(state.t + 1);
    if (state.t === DATA.intervals.length) stop();
  }, 1300);
}
function showTab(name) {
  for (const n of ['topics', 'findings', 'paper']) {
    const on = n === name;
    $('pane-' + n).hidden = !on;
    $('tab-' + n).setAttribute('aria-selected', on);
    $('tab-' + n).tabIndex = on ? 0 : -1;
  }
  if (name === 'topics') { drawClouds(); render(false); }
}
async function copy(button, text) {
  const label = button.textContent;
  try { await navigator.clipboard.writeText(text); button.textContent = 'Copied'; }
  catch { button.textContent = 'Copy failed'; }
  setTimeout(() => { button.textContent = label; }, 1600);
}
function bindControls() {
  const step = n => { stop(); go(state.t + n); };
  $('prev').onclick = () => step(-1);
  $('next').onclick = () => step(1);
  $('play').onclick = play;
  $('slider').oninput = e => { stop(); go(+e.target.value); };
  $('bars').addEventListener('pointerdown', stop);
  $('topic-select').onchange = e => go(state.t, interval().topics.find(t => t.id === +e.target.value).group);
  $('word-chip').onclick = () => trace(state.word);
  $('csv').onclick = downloadCsv;
  $('copy-citation').onclick = e => copy(e.currentTarget, APA);
  $('copy-bibtex').onclick = e => copy(e.currentTarget, BIBTEX);
  const tabs = [...document.querySelectorAll('[role=tab]')];
  tabs.forEach((tab, i) => {
    tab.onclick = () => showTab(tab.id.slice(4));
    tab.onkeydown = e => {
      const n = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (!n) return;
      e.stopPropagation();
      const next = tabs[(i + n + tabs.length) % tabs.length];
      next.focus(); next.click();
    };
  });
  $('findings').append(...FINDINGS.map(f => el('button', { class: 'finding', onclick: () => { stop(); go(f.t, f.group); } },
    el('small', {}, fmtRange(DATA.intervals[f.t - 1])), el('b', {}, f.title), f.text)));
  document.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|SELECT)$/.test(e.target.tagName)) return;
    if (e.key === 'ArrowRight') step(1);
    else if (e.key === 'ArrowLeft') step(-1);
    else if (e.key === 'Escape' && state.word) trace(state.word);
    else if (e.key === ' ' && e.target === document.body) { e.preventDefault(); play(); }
  });
  addEventListener('hashchange', readHash);
  let wait;
  const resized = new ResizeObserver(() => {
    clearTimeout(wait);
    wait = setTimeout(() => { drawBars(); drawClouds(); render(false); if (VALUES) fitMap(); }, 120);
  });
  resized.observe($('bars'));
  resized.observe($('map'));
}

/* ---- start: charts first, map as soon as its files arrive -------------------------------------- */
const mapFiles = Promise.all([load('counties.json', 'json'), load('values.bin', 'arrayBuffer')]);
mapFiles.catch(() => {}); // reported below
try {
  DATA = await load('topics.json', 'json');
  bindControls();
  drawBars();
  readHash();
  document.fonts.ready.then(() => { drawClouds(); render(false); });
} catch (error) {
  console.error(error);
  $('interval').textContent = 'The topic data could not be loaded. Please reload the page.';
  return;
}
try {
  const [geo, buffer] = await mapFiles;
  GEO = geo;
  const bytes = new DataView(buffer);
  VALUES = Uint16Array.from({ length: buffer.byteLength / 2 }, (_, i) => bytes.getUint16(2 * i, true));
  buildPaths();
  bindMap();
  $('status').hidden = true;
  fitMap();
} catch (error) {
  console.error(error);
  $('status').textContent = 'The map data could not be loaded. Please reload the page.';
}
})();
