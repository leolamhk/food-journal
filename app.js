// 影食記 — app 主邏輯（純前端 PWA：IndexedDB 儲存 + 瀏覽器直接呼叫 AI API）

import * as db from './db.js';
import { analyzeFoodImage, testConnection, PROVIDERS, getProvider } from './ai.js';
import { barChartSVG } from './charts.js';

/* ================= helpers ================= */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad2 = (n) => String(n).padStart(2, '0');
const WD = ['日', '一', '二', '三', '四', '五', '六'];
const dateKey = (d = new Date()) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const fmtInt = (n) => Math.round(Number(n) || 0).toLocaleString('en-US');
const fmt1 = (n) => { const v = Math.round((Number(n) || 0) * 10) / 10; return Number.isInteger(v) ? String(v) : v.toFixed(1); };
const round1 = (n) => Math.round((Number(n) || 0) * 10) / 10;
const foodKey = (name) => String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
const timeStr = (iso) => { const d = new Date(iso); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };

const ICONS = {
  plate: `<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4.6"/></svg>`,
  camera: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8.6A2.6 2.6 0 0 1 5.6 6h1.5l1.2-2h7.4l1.2 2h1.5A2.6 2.6 0 0 1 21 8.6v8.8a2.6 2.6 0 0 1-2.6 2.6H5.6A2.6 2.6 0 0 1 3 17.4z"/><circle cx="12" cy="13" r="3.5"/></svg>`,
};

/* ================= state ================= */

const SETTINGS_KEY = 'foodjournal.settings.v1';
const DEFAULT_SETTINGS = {
  provider: 'openrouter',
  baseUrl: 'https://openrouter.ai/api/v1',
  apiKey: '',
  model: 'openrouter/free',
  goalKcal: 2000,
  goalProtein: 100,
  goalCarbs: 250,
  goalFat: 65,
};

function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    if (!saved.provider) delete saved.model; // 舊版（Gemini）設定
    if (/^google\/gemma-.*:free$/.test(saved.model || '')) delete saved.model; // 香港用唔到
    return { ...DEFAULT_SETTINGS, ...saved };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}
let settings = loadSettings();
function saveSettings(next) {
  settings = next;
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
}

const MEAL_TYPES = [
  { id: 'breakfast', label: '早餐' },
  { id: 'lunch', label: '午餐' },
  { id: 'dinner', label: '晚餐' },
  { id: 'snack', label: '小食' },
];
const mealTypeLabel = (id) => (MEAL_TYPES.find((t) => t.id === id) || { label: '餐' }).label;

let currentTab = 'today';
let statsMonth = { y: new Date().getFullYear(), m: new Date().getMonth() + 1 };
let urlPool = [];

function trackURL(url) { urlPool.push(url); return url; }
function revokeURLs() {
  urlPool.forEach((u) => { try { URL.revokeObjectURL(u); } catch { /* ignore */ } });
  urlPool = [];
}

/* ================= meal math ================= */

function itemKcal(it) {
  return (Number(it.grams) || 0) * (Number(it.kcal100) || 0) / 100;
}
function totalsOfItems(items) {
  const t = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
  for (const it of items || []) {
    const g = (Number(it.grams) || 0) / 100;
    t.kcal += g * (Number(it.kcal100) || 0);
    t.protein += g * (Number(it.p100) || 0);
    t.carbs += g * (Number(it.c100) || 0);
    t.fat += g * (Number(it.f100) || 0);
  }
  return t;
}
function mealTotals(meal) { return totalsOfItems(meal.items || []); }

function autoMealType(d = new Date()) {
  const h = d.getHours() + d.getMinutes() / 60;
  if (h < 10.5) return 'breakfast';
  if (h < 15) return 'lunch';
  if (h < 21) return 'dinner';
  return 'snack';
}

/* ================= toast ================= */

let toastTimer = null;
function toast(msg, ms = 2200) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

/* ================= sheet ================= */

function openSheet(html, { full = false, dismissible = true, onMount, onClose } = {}) {
  const overlay = document.createElement('div');
  overlay.className = 'sheet-overlay';
  overlay.innerHTML = `<div class="sheet${full ? ' full' : ''}" role="dialog" aria-modal="true"><div class="sheet-inner">${html}</div></div>`;
  $('#sheet-root').appendChild(overlay);
  document.body.classList.add('sheet-open');
  requestAnimationFrame(() => requestAnimationFrame(() => overlay.classList.add('open')));

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    overlay.classList.remove('open');
    setTimeout(() => {
      overlay.remove();
      if (!$('#sheet-root').children.length) document.body.classList.remove('sheet-open');
    }, 230);
    if (onClose) { try { onClose(); } catch { /* ignore */ } }
  };

  if (dismissible) {
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
  }
  const body = overlay.querySelector('.sheet-inner');
  $$('[data-close]', body).forEach((btn) => { btn.addEventListener('click', close); });
  if (onMount) onMount(body, close);
  return { el: overlay, body, close };
}

/* ================= image helpers ================= */

function pickImage(capture) {
  return new Promise((resolve) => {
    const input = document.getElementById(capture ? 'file-camera' : 'file-library');
    input.value = '';
    input.onchange = () => {
      const f = input.files && input.files[0];
      if (f) resolve(f);
    };
    input.click();
  });
}

function compressImage(file, maxDim = 900, quality = 0.78) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        URL.revokeObjectURL(url);
        const w = img.naturalWidth;
        const h = img.naturalHeight;
        if (!w || !h) throw new Error('bad image');
        const scale = Math.min(1, maxDim / Math.max(w, h));
        const cw = Math.max(1, Math.round(w * scale));
        const ch = Math.max(1, Math.round(h * scale));
        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, cw, ch);
        ctx.drawImage(img, 0, 0, cw, ch);
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('compress failed'))), 'image/jpeg', quality);
      } catch (err) {
        reject(err);
      }
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode failed')); };
    img.src = url;
  });
}

async function blobToBase64(blob) {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

async function prepareImage(file) {
  try {
    const blob = await compressImage(file, 900, 0.78);
    return { blob, base64: await blobToBase64(blob), mimeType: 'image/jpeg' };
  } catch {
    // 壓縮唔到（例如 HEIC）：原圖送俾 AI
    const type = file.type || 'image/jpeg';
    return { blob: file, base64: await blobToBase64(file), mimeType: type };
  }
}

function blobToDataURL(blob) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(blob);
  });
}

async function dataURLToBlob(dataUrl) {
  const res = await fetch(dataUrl);
  return res.blob();
}

/* ================= navigation ================= */

function switchTab(tab) {
  currentTab = tab;
  $$('#tabbar .tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  ['today', 'stats', 'settings'].forEach((name) => {
    const view = document.getElementById('view-' + name);
    if (view) view.hidden = name !== tab;
  });
  $('#fab').hidden = tab !== 'today';
  window.scrollTo(0, 0);
  renderCurrent();
}

async function renderCurrent() {
  if (currentTab === 'today') await renderToday();
  else if (currentTab === 'stats') await renderStats();
  else renderSettings();
}

/* ================= TODAY ================= */

function mealCardHTML(m) {
  const t = mealTotals(m);
  const names = (m.items || []).map((i) => i.name).filter(Boolean).join('、') || '未命名';
  const meta = [mealTypeLabel(m.mealType), timeStr(m.eatenAt)];
  if (m.note) meta.push(m.note);
  return `<button class="card meal-card" data-meal="${esc(m.id)}" type="button">
    <div class="thumb">${ICONS.plate}<img data-meal-id="${esc(m.id)}" alt="" hidden></div>
    <div class="meal-info">
      <div class="meal-title">${esc(names)}</div>
      <div class="meal-sub">${esc(meta.join(' · '))}</div>
    </div>
    <div class="meal-kcal">${fmtInt(t.kcal)}<span> kcal</span></div>
  </button>`;
}

async function hydrateMealThumbs(root, urls) {
  for (const img of $$('img[data-meal-id]', root)) {
    const photo = await db.getPhoto(img.dataset.mealId).catch(() => null);
    if (photo) {
      const url = URL.createObjectURL(photo);
      urls.push(url);
      img.src = url;
      img.hidden = false;
    }
  }
}

function hintHTML() {
  const standalone = window.navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent || '');
  const dismissed = localStorage.getItem('foodjournal.hintDismissed') === '1';
  if (standalone || !isIOS || dismissed) return '';
  return `<div class="card hint-card">
    <div>想似 App 咁用？喺 Safari 撳「分享」→「加入主畫面」。</div>
    <button class="btn-link small" id="dismiss-hint" type="button">知喇</button>
  </div>`;
}

function macroRow(label, val, goal, cls) {
  const g = Number(goal) || 0;
  const pct = g > 0 ? Math.min(100, Math.max(0, (val / g) * 100)) : 0;
  return `<div class="macro">
    <span class="macro-label">${label}</span>
    <span class="macro-track"><span class="macro-fill ${cls}" style="width:${pct.toFixed(1)}%"></span></span>
    <span class="macro-val">${fmt1(val)}${g > 0 ? ' / ' + fmtInt(g) : ''} g</span>
  </div>`;
}

async function renderToday() {
  if (currentTab !== 'today') return;
  const root = $('#view-today');
  revokeURLs();

  const now = new Date();
  const key = dateKey(now);
  let meals = [];
  try {
    meals = await db.listMealsByDate(key);
  } catch {
    meals = [];
  }
  meals.sort((a, b) => String(a.eatenAt).localeCompare(String(b.eatenAt)));
  const totals = meals.reduce((acc, m) => {
    const t = mealTotals(m);
    acc.kcal += t.kcal; acc.protein += t.protein; acc.carbs += t.carbs; acc.fat += t.fat;
    return acc;
  }, { kcal: 0, protein: 0, carbs: 0, fat: 0 });

  const goal = Number(settings.goalKcal) || 0;
  const remain = goal - totals.kcal;
  const over = remain < 0;
  const pct = goal > 0 ? Math.min(100, Math.max(0, (totals.kcal / goal) * 100)) : 0;
  const dateLabel = `${now.getMonth() + 1}月${now.getDate()}日 · 星期${WD[now.getDay()]}`;

  const groupsHTML = MEAL_TYPES.map((type) => {
    const ms = meals.filter((m) => m.mealType === type.id);
    if (!ms.length) return '';
    const sub = ms.reduce((s, m) => s + mealTotals(m).kcal, 0);
    return `<section class="meal-group">
      <h2 class="group-title"><span>${type.label}</span><span class="muted small">${fmtInt(sub)} kcal</span></h2>
      ${ms.map(mealCardHTML).join('')}
    </section>`;
  }).join('');

  root.innerHTML = `
    <header class="page-head">
      <div><div class="date-line">${dateLabel}</div><h1 class="h1">今日</h1></div>
    </header>
    ${hintHTML()}
    <section class="card summary" aria-label="今日總計">
      <div class="summary-top">
        <div>
          <span class="kpi-num">${fmtInt(totals.kcal)}</span><span class="kpi-unit">kcal</span>
          <div class="muted small">目標 ${fmtInt(goal)} kcal</div>
        </div>
        <div class="remain ${over ? 'over' : ''}">
          <div class="remain-num">${fmtInt(Math.abs(remain))}</div>
          <div class="muted small">${over ? '超出 kcal' : '仲可以食 kcal'}</div>
        </div>
      </div>
      <div class="progress"><div class="progress-bar ${over ? 'red' : ''}" style="width:${pct.toFixed(1)}%"></div></div>
      <div class="macros">
        ${macroRow('蛋白質', totals.protein, settings.goalProtein, 'blue')}
        ${macroRow('碳水', totals.carbs, settings.goalCarbs, 'amber')}
        ${macroRow('脂肪', totals.fat, settings.goalFat, 'pink')}
      </div>
    </section>
    ${groupsHTML || `<div class="card empty">
      ${ICONS.plate}
      <div><div class="empty-title">今日未有記錄</div><div class="muted small">撳右下角相機，影低你嘅第一餐</div></div>
    </div>`}
  `;

  const hintBtn = $('#dismiss-hint', root);
  if (hintBtn) {
    hintBtn.onclick = () => {
      localStorage.setItem('foodjournal.hintDismissed', '1');
      const card = hintBtn.closest('.hint-card');
      if (card) card.remove();
    };
  }

  await hydrateMealThumbs(root, urlPool);
  if (currentTab !== 'today') return;
  $$('[data-meal]', root).forEach((card) => {
    card.onclick = () => {
      const meal = meals.find((m) => m.id === card.dataset.meal);
      if (meal) openEditorSheet({ meal });
    };
  });
}

/* ================= capture → analyze → editor ================= */

function openNeedKeySheet() {
  const sheet = openSheet(`
    <div class="sheet-head"><span class="head-spacer"></span><div class="sheet-title">需要 API key</div><button class="btn-link" data-close>取消</button></div>
    <div class="sheet-scroll">
      <p class="muted">去「設定」貼上 API key（例如 OpenRouter），就可以開始影相分析。</p>
      <div class="stack">
        <button class="btn btn-primary block" id="go-settings" type="button">去設定</button>
      </div>
    </div>
  `);
  $('#go-settings', sheet.body).onclick = () => { sheet.close(); switchTab('settings'); };
}

function openCaptureSheet() {
  if (!settings.apiKey) { openNeedKeySheet(); return; }
  let selectedType = autoMealType();
  const sheet = openSheet(`
    <div class="sheet-head">
      <button class="btn-link" data-close>取消</button>
      <div class="sheet-title">新增餐點</div>
      <span class="head-spacer"></span>
    </div>
    <div class="sheet-scroll">
      <div class="field-label" style="margin-top:0">餐次</div>
      <div class="chips" id="cap-types">
        ${MEAL_TYPES.map((t) => `<button class="chip ${t.id === selectedType ? 'active' : ''}" data-type="${t.id}" type="button">${t.label}</button>`).join('')}
      </div>
      <div class="field-label">備註（可選）</div>
      <input class="input" id="cap-note" placeholder="例如：茶餐廳、走汁、自製…" maxlength="80">
      <div class="photo-actions">
        <button class="btn btn-primary big" id="cap-camera" type="button">${ICONS.camera} 影相</button>
        <button class="btn btn-soft big" id="cap-library" type="button">由相簿揀</button>
      </div>
      <p class="muted small center" style="margin-top:16px">相片會傳送俾 AI 供應商分析，並只儲存喺呢部手機。</p>
    </div>
  `);
  const { body, close } = sheet;

  $$('#cap-types .chip', body).forEach((chip) => {
    chip.onclick = () => {
      selectedType = chip.dataset.type;
      $$('#cap-types .chip', body).forEach((c) => c.classList.toggle('active', c === chip));
    };
  });

  const go = async (capture) => {
    const note = $('#cap-note', body).value.trim();
    const file = await pickImage(capture);
    close();
    startAnalyzing({ file, mealType: selectedType, note });
  };
  $('#cap-camera', body).onclick = () => go(true);
  $('#cap-library', body).onclick = () => go(false);
}

async function startAnalyzing({ file, mealType, note }) {
  const previewUrl = URL.createObjectURL(file);
  const controller = new AbortController();
  let cancelled = false;

  const sheet = openSheet(`
    <div class="sheet-head">
      <span class="head-spacer"></span>
      <div class="sheet-title">AI 分析中</div>
      <button class="btn-link" data-close>取消</button>
    </div>
    <div class="sheet-scroll analyze">
      <div class="photo-preview"><img src="${previewUrl}" alt="食物相片"></div>
      <div class="analyze-status">
        <div class="spinner"></div>
        <p class="muted">AI 正在辨識食物同估算份量…</p>
      </div>
    </div>
  `, {
    dismissible: false,
    onClose: () => { cancelled = true; controller.abort(); URL.revokeObjectURL(previewUrl); },
  });

  try {
    const prepared = await prepareImage(file);
    if (cancelled) return;
    const result = await analyzeFoodImage({
      baseUrl: settings.baseUrl,
      apiKey: settings.apiKey,
      model: settings.model,
      base64: prepared.base64,
      mimeType: prepared.mimeType,
      signal: controller.signal,
    });
    if (cancelled) return;
    for (const it of result.items) {
      const cached = await db.getFood(foodKey(it.name)).catch(() => null);
      if (cached) {
        it.kcal100 = cached.kcal100;
        it.p100 = cached.p100;
        it.c100 = cached.c100;
        it.f100 = cached.f100;
        it.cached = true;
      }
    }
    sheet.close();
    openEditorSheet({ meal: null, photoBlob: prepared.blob, mealType, note, aiNote: result.note, items: result.items });
  } catch (err) {
    if (cancelled || (err && err.name === 'AbortError')) return;
    sheet.close();
    openAnalyzeError({ message: (err && err.message) || '分析失敗', retry: () => startAnalyzing({ file, mealType, note }) });
  }
}

function openAnalyzeError({ message, retry }) {
  const sheet = openSheet(`
    <div class="sheet-head"><span class="head-spacer"></span><div class="sheet-title">分析失敗</div><button class="btn-link" data-close>取消</button></div>
    <div class="sheet-scroll">
      <p class="error-text">${esc(message)}</p>
      <div class="stack">
        <button class="btn btn-primary block" id="err-retry" type="button">再試一次</button>
        <button class="btn btn-soft block" id="err-settings" type="button">去設定檢查 API key / model</button>
      </div>
    </div>
  `);
  $('#err-retry', sheet.body).onclick = () => { sheet.close(); retry(); };
  $('#err-settings', sheet.body).onclick = () => { sheet.close(); switchTab('settings'); };
}

/* ================= editor ================= */

function itemRowHTML(it, i) {
  const low = typeof it.confidence === 'number' && it.confidence < 0.6;
  return `<div class="item-row" data-idx="${i}">
    <div class="item-main">
      <input class="input item-name" data-f="name" value="${esc(it.name)}" placeholder="食物名稱" autocomplete="off">
      <div class="item-side">
        <input class="input item-grams" data-f="grams" type="number" inputmode="decimal" min="0" step="5" value="${esc(it.grams)}" aria-label="克數">
        <span class="unit">g</span>
      </div>
    </div>
    <div class="item-sub">
      <span class="item-kcal">${fmtInt(itemKcal(it))} kcal</span>
      ${it.method ? `<span class="badge">${esc(it.method)}</span>` : ''}
      ${low ? `<span class="badge warn">低信心</span>` : ''}
      ${it.cached ? `<span class="badge ok">已用記錄</span>` : ''}
      <span class="item-actions">
        <button class="btn-link small" data-act="toggle" type="button">營養/100g</button>
        <button class="btn-link small danger" data-act="del" type="button">刪除</button>
      </span>
    </div>
    <div class="item-detail" hidden>
      <div class="detail-grid">
        <label>熱量 kcal<input class="input" data-f="kcal100" type="number" inputmode="decimal" value="${esc(round1(it.kcal100 ?? 0))}"></label>
        <label>蛋白質 g<input class="input" data-f="p100" type="number" inputmode="decimal" value="${esc(round1(it.p100 ?? 0))}"></label>
        <label>碳水 g<input class="input" data-f="c100" type="number" inputmode="decimal" value="${esc(round1(it.c100 ?? 0))}"></label>
        <label>脂肪 g<input class="input" data-f="f100" type="number" inputmode="decimal" value="${esc(round1(it.f100 ?? 0))}"></label>
      </div>
    </div>
  </div>`;
}

function openEditorSheet(opts) {
  const existing = opts.meal || null;
  const isNew = !existing;
  const st = {
    id: existing ? existing.id : db.newId(),
    dateKey: existing ? existing.dateKey : dateKey(new Date()),
    eatenAt: existing ? existing.eatenAt : new Date().toISOString(),
    mealType: existing ? existing.mealType : (opts.mealType || autoMealType()),
    note: existing ? (existing.note || '') : (opts.note || ''),
    aiNote: existing ? (existing.aiNote || '') : (opts.aiNote || ''),
    items: ((existing ? existing.items : opts.items) || []).map((it) => ({ ...it })),
    photoBlob: opts.photoBlob || null,
  };
  let previewUrl = null;

  const sheet = openSheet(`
    <div class="sheet-head">
      <button class="btn-link" data-close>取消</button>
      <div class="sheet-title">${isNew ? '確認餐點' : '編輯餐點'}</div>
      <span class="head-spacer"></span>
    </div>
    <div class="sheet-scroll" id="ed-scroll">
      <div class="photo-preview" id="ed-photo" hidden></div>
      <div class="field-label">餐次</div>
      <div class="chips" id="ed-types">
        ${MEAL_TYPES.map((t) => `<button class="chip ${st.mealType === t.id ? 'active' : ''}" data-type="${t.id}" type="button">${t.label}</button>`).join('')}
      </div>
      ${st.aiNote ? `<div class="note-card"><span class="muted small">AI 備註</span><div>${esc(st.aiNote)}</div></div>` : ''}
      <div class="field-label">食物項目</div>
      <div class="items" id="ed-items"></div>
      <button class="add-item" id="ed-add" type="button">＋ 新增項目</button>
      <div class="field-label">備註（可選）</div>
      <input class="input" id="ed-note" placeholder="例如：走汁、食咗一半…" maxlength="80" value="${esc(st.note)}">
      ${isNew ? '' : `<button class="btn btn-danger block" id="ed-delete" type="button" style="margin-top:18px">刪除呢餐</button>`}
    </div>
    <div class="editor-foot">
      <div class="foot-total">
        <div class="num"><span id="ed-total">0</span> <span class="unit">kcal</span></div>
        <div class="macros-line" id="ed-macros"></div>
      </div>
      <button class="btn btn-primary" id="ed-save" type="button">${isNew ? '儲存' : '儲存修改'}</button>
    </div>
  `, {
    full: true,
    dismissible: false,
    onClose: () => { if (previewUrl) { try { URL.revokeObjectURL(previewUrl); } catch { /* ignore */ } } },
  });
  const { body, close } = sheet;

  const itemsEl = $('#ed-items', body);

  function updateTotals() {
    const t = totalsOfItems(st.items);
    $('#ed-total', body).textContent = fmtInt(t.kcal);
    $('#ed-macros', body).textContent = `蛋白質 ${fmt1(t.protein)} g · 碳水 ${fmt1(t.carbs)} g · 脂肪 ${fmt1(t.fat)} g`;
  }

  function renderItems() {
    if (!st.items.length) {
      itemsEl.innerHTML = '<div class="empty-inline muted small">未有項目，撳下面「新增項目」手動加。</div>';
    } else {
      itemsEl.innerHTML = st.items.map(itemRowHTML).join('');
    }
    updateTotals();
  }

  itemsEl.addEventListener('input', (e) => {
    const row = e.target.closest('.item-row');
    if (!row) return;
    const f = e.target.dataset.f;
    if (!f) return;
    const idx = Number(row.dataset.idx);
    const it = st.items[idx];
    if (!it) return;
    if (f === 'name') it.name = e.target.value;
    else it[f] = Number(e.target.value) || 0;
    const kcalEl = row.querySelector('.item-kcal');
    if (kcalEl) kcalEl.textContent = `${fmtInt(itemKcal(it))} kcal`;
    updateTotals();
  });

  itemsEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const row = btn.closest('.item-row');
    if (!row) return;
    const idx = Number(row.dataset.idx);
    if (btn.dataset.act === 'toggle') {
      const detail = row.querySelector('.item-detail');
      if (detail) detail.hidden = !detail.hidden;
    } else if (btn.dataset.act === 'del') {
      st.items.splice(idx, 1);
      renderItems();
    }
  });

  $('#ed-add', body).onclick = () => {
    st.items.push({ name: '', grams: 100, kcal100: 0, p100: 0, c100: 0, f100: 0, method: '', confidence: null });
    renderItems();
    const rows = $$('.item-row', itemsEl);
    const last = rows[rows.length - 1];
    if (last) {
      const nameInput = last.querySelector('.item-name');
      if (nameInput) nameInput.focus();
      const scroll = $('#ed-scroll', body);
      if (scroll) scroll.scrollTop = scroll.scrollHeight;
    }
  };

  $$('#ed-types .chip', body).forEach((chip) => {
    chip.onclick = () => {
      st.mealType = chip.dataset.type;
      $$('#ed-types .chip', body).forEach((c) => c.classList.toggle('active', c === chip));
    };
  });

  // photo preview
  (async () => {
    let blob = st.photoBlob;
    if (!blob && existing) blob = await db.getPhoto(st.id).catch(() => null);
    if (!blob) return;
    previewUrl = URL.createObjectURL(blob);
    const box = $('#ed-photo', body);
    if (!box) return;
    box.innerHTML = `<img src="${previewUrl}" alt="食物相片">`;
    box.hidden = false;
  })();

  // save
  $('#ed-save', body).onclick = async () => {
    const btn = $('#ed-save', body);
    const items = st.items
      .filter((it) => String(it.name || '').trim() !== '')
      .map((it) => ({
        name: String(it.name).trim().slice(0, 40),
        grams: Math.max(0, Number(it.grams) || 0),
        kcal100: Math.max(0, Number(it.kcal100) || 0),
        p100: Math.max(0, Number(it.p100) || 0),
        c100: Math.max(0, Number(it.c100) || 0),
        f100: Math.max(0, Number(it.f100) || 0),
        method: it.method || '',
        confidence: typeof it.confidence === 'number' ? it.confidence : null,
      }));
    if (!items.length) { toast('請至少加一項食物'); return; }

    const meal = {
      id: st.id,
      dateKey: st.dateKey,
      eatenAt: st.eatenAt,
      mealType: st.mealType,
      note: ($('#ed-note', body).value || '').trim().slice(0, 80),
      aiNote: st.aiNote || '',
      items,
      createdAt: existing ? existing.createdAt : new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    btn.disabled = true;
    try {
      await db.saveMeal(meal, st.photoBlob);
      await Promise.all(items.map((it) => db.putFood({
        key: foodKey(it.name), name: it.name,
        kcal100: it.kcal100, p100: it.p100, c100: it.c100, f100: it.f100,
        updatedAt: Date.now(),
      }).catch(() => null)));
      close();
      toast(isNew ? '已儲存' : '已更新');
      renderCurrent();
    } catch (err) {
      btn.disabled = false;
      toast('儲存失敗：' + ((err && err.message) || '未知錯誤'));
    }
  };

  // delete
  const delBtn = $('#ed-delete', body);
  if (delBtn) {
    delBtn.onclick = async () => {
      if (!confirm('確定刪除呢餐？')) return;
      try {
        await db.deleteMeal(st.id);
        close();
        toast('已刪除');
        renderCurrent();
      } catch (err) {
        toast('刪除失敗');
      }
    };
  }

  renderItems();
}

/* ================= STATS ================= */

async function renderStats() {
  if (currentTab !== 'stats') return;
  const root = $('#view-stats');
  revokeURLs();

  const { y, m } = statsMonth;
  const now = new Date();
  const isFutureMonth = y * 12 + m >= now.getFullYear() * 12 + (now.getMonth() + 1);
  const daysInMonth = new Date(y, m, 0).getDate();
  const firstKey = `${y}-${pad2(m)}-01`;
  const lastKey = `${y}-${pad2(m)}-${pad2(daysInMonth)}`;
  let meals = [];
  try { meals = await db.listMealsBetween(firstKey, lastKey); } catch { meals = []; }

  const byDay = new Map();
  for (const meal of meals) {
    const d = Number(meal.dateKey.slice(8, 10));
    if (!byDay.has(d)) byDay.set(d, { kcal: 0 });
    byDay.get(d).kcal += mealTotals(meal).kcal;
  }
  const values = new Array(daysInMonth).fill(0);
  for (const [d, v] of byDay) values[d - 1] = v.kcal;

  const recordedDays = byDay.size;
  const totalKcal = values.reduce((a, b) => a + b, 0);
  const avgKcal = recordedDays ? totalKcal / recordedDays : 0;
  const goal = Number(settings.goalKcal) || 0;
  const withinDays = goal > 0 ? [...byDay.values()].filter((v) => v.kcal <= goal).length : 0;

  const firstDow = (new Date(y, m - 1, 1).getDay() + 6) % 7; // 星期一 = 0
  const todayKey = dateKey(now);
  let cells = '';
  for (let i = 0; i < firstDow; i++) cells += '<span></span>';
  for (let d = 1; d <= daysInMonth; d++) {
    const rec = byDay.get(d);
    const key = `${y}-${pad2(m)}-${pad2(d)}`;
    let cls = '';
    if (rec && goal > 0) {
      const ratio = rec.kcal / goal;
      cls = ratio <= 0.6 ? 'l1' : ratio <= 1 ? 'l2' : ratio <= 1.2 ? 'l3' : 'l4';
    } else if (rec) {
      cls = 'l2';
    }
    cells += `<button class="cal-cell ${cls}${key === todayKey ? ' today' : ''}" data-day="${d}" type="button" ${rec ? '' : 'disabled'} aria-label="${m}月${d}日${rec ? ' ' + fmtInt(rec.kcal) + ' kcal' : ''}">
      <span class="cal-day">${d}</span>
      ${rec ? `<span class="cal-kcal">${fmtInt(rec.kcal)}</span>` : ''}
    </button>`;
  }

  root.innerHTML = `
    <header class="page-head"><div><div class="date-line">每月統計</div><h1 class="h1">統計</h1></div></header>
    <div class="card month-nav">
      <button class="icon-btn" id="prev-month" type="button" aria-label="上個月">‹</button>
      <div class="month-label">${y}年${m}月</div>
      <button class="icon-btn" id="next-month" type="button" aria-label="下個月" ${isFutureMonth ? 'disabled' : ''}>›</button>
    </div>
    <div class="stat-cards">
      <div class="card stat"><div class="stat-num">${recordedDays}</div><div class="muted small">記錄日數</div></div>
      <div class="card stat"><div class="stat-num">${fmtInt(avgKcal)}</div><div class="muted small">平均 kcal/日</div></div>
      <div class="card stat"><div class="stat-num">${withinDays}</div><div class="muted small">達標日數</div></div>
    </div>
    <section class="card cal-card">
      <div class="cal-head">${['一', '二', '三', '四', '五', '六', '日'].map((d) => `<span>${d}</span>`).join('')}</div>
      <div class="cal-grid">${cells}</div>
      <div class="cal-legend muted small">
        撳日期睇明細
        <span class="legend-dot l2"></span>達標
        <span class="legend-dot l3"></span>偏高
        <span class="legend-dot l4"></span>超標
      </div>
    </section>
    <section class="card chart-card">
      <h2 class="card-title">每日熱量</h2>
      ${barChartSVG({ days: daysInMonth, values, goal })}
    </section>
  `;

  $('#prev-month', root).onclick = () => {
    let mm = statsMonth.m - 1; let yy = statsMonth.y;
    if (mm < 1) { mm = 12; yy -= 1; }
    statsMonth = { y: yy, m: mm };
    renderStats();
  };
  const nextBtn = $('#next-month', root);
  if (nextBtn && !isFutureMonth) {
    nextBtn.onclick = () => {
      let mm = statsMonth.m + 1; let yy = statsMonth.y;
      if (mm > 12) { mm = 1; yy += 1; }
      statsMonth = { y: yy, m: mm };
      renderStats();
    };
  }

  $$('.cal-cell:not([disabled])', root).forEach((cell) => {
    cell.onclick = () => {
      const d = Number(cell.dataset.day);
      openDaySheet(`${y}-${pad2(m)}-${pad2(d)}`);
    };
  });

  const svg = $('.barsvg', root);
  if (svg) {
    svg.addEventListener('click', (e) => {
      const hit = e.target.closest('[data-day]');
      if (!hit) return;
      const d = Number(hit.dataset.day);
      if (byDay.has(d)) openDaySheet(`${y}-${pad2(m)}-${pad2(d)}`);
    });
  }
}

async function openDaySheet(key) {
  const meals = await db.listMealsByDate(key).catch(() => []);
  meals.sort((a, b) => String(a.eatenAt).localeCompare(String(b.eatenAt)));
  const totals = meals.reduce((acc, m) => {
    const t = mealTotals(m);
    acc.kcal += t.kcal; acc.protein += t.protein; acc.carbs += t.carbs; acc.fat += t.fat;
    return acc;
  }, { kcal: 0, protein: 0, carbs: 0, fat: 0 });

  const d = new Date(key + 'T12:00:00');
  const label = `${d.getMonth() + 1}月${d.getDate()}日 · 星期${WD[d.getDay()]}`;
  const urls = [];

  const sheet = openSheet(`
    <div class="sheet-head">
      <button class="btn-link" data-close>關閉</button>
      <div class="sheet-title">${label}</div>
      <span class="head-spacer"></span>
    </div>
    <div class="sheet-scroll">
      <div class="card summary-mini">
        <div><span class="kpi-num-sm">${fmtInt(totals.kcal)}</span> <span class="unit">kcal</span></div>
        <div class="muted small">目標 ${fmtInt(settings.goalKcal)} kcal · 蛋白質 ${fmt1(totals.protein)} g · 碳水 ${fmt1(totals.carbs)} g · 脂肪 ${fmt1(totals.fat)} g</div>
      </div>
      ${meals.length ? meals.map(mealCardHTML).join('') : '<p class="muted center">呢日冇記錄</p>'}
    </div>
  `, { onClose: () => urls.forEach((u) => { try { URL.revokeObjectURL(u); } catch { /* ignore */ } }) });

  await hydrateMealThumbs(sheet.body, urls);
  $$('[data-meal]', sheet.body).forEach((card) => {
    card.onclick = () => {
      const meal = meals.find((m) => m.id === card.dataset.meal);
      if (!meal) return;
      sheet.close();
      openEditorSheet({ meal });
    };
  });
}

/* ================= SETTINGS ================= */

function renderSettings() {
  const root = $('#view-settings');
  revokeURLs();

  root.innerHTML = `
    <header class="page-head"><div><div class="date-line">本機資料 · 唔會上傳</div><h1 class="h1">設定</h1></div></header>

    <section class="card form-card">
      <h2 class="card-title">AI 分析</h2>
      <label class="field"><span>供應商</span>
        <select class="input" id="set-provider">${PROVIDERS.map((p) => `<option value="${esc(p.id)}"${p.id === settings.provider ? ' selected' : ''}>${esc(p.label)}</option>`).join('')}</select>
      </label>
      <label class="field" id="field-base"${settings.provider === 'custom' ? '' : ' hidden'}><span>API 網址</span>
        <input class="input" id="set-base" type="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="https://…/v1" value="${esc(settings.baseUrl)}">
      </label>
      <label class="field"><span>API Key</span>
        <input class="input" id="set-key" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="貼上 API key" value="${esc(settings.apiKey)}">
      </label>
      <label class="field"><span>Model</span>
        <input class="input" id="set-model" list="model-presets" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(settings.model)}">
        <datalist id="model-presets"></datalist>
      </label>
      <div class="row">
        <button class="btn btn-soft" id="btn-test" type="button">測試連線</button>
        <span class="small muted" id="test-result"></span>
      </div>
      <p class="muted small"><span id="key-hint"></span>Key 只會儲存喺呢部手機。</p>
    </section>

    <section class="card form-card">
      <h2 class="card-title">每日目標</h2>
      <div class="goal-grid">
        <label class="field"><span>熱量 (kcal)</span><input class="input" id="set-kcal" type="number" inputmode="numeric" min="500" max="10000" step="50" value="${esc(settings.goalKcal)}"></label>
        <label class="field"><span>蛋白質 (g)</span><input class="input" id="set-p" type="number" inputmode="numeric" min="0" max="500" step="5" value="${esc(settings.goalProtein)}"></label>
        <label class="field"><span>碳水 (g)</span><input class="input" id="set-c" type="number" inputmode="numeric" min="0" max="1000" step="5" value="${esc(settings.goalCarbs)}"></label>
        <label class="field"><span>脂肪 (g)</span><input class="input" id="set-f" type="number" inputmode="numeric" min="0" max="500" step="5" value="${esc(settings.goalFat)}"></label>
      </div>
      <button class="btn btn-primary block" id="btn-save-settings" type="button">儲存設定</button>
    </section>

    <section class="card form-card">
      <h2 class="card-title">備份</h2>
      <p class="muted small">資料只喺呢部手機。換機或者刪 App 前，記得匯出備份（包含記錄、相片同目標）。</p>
      <div class="row">
        <button class="btn btn-soft" id="btn-export" type="button">匯出備份</button>
        <button class="btn btn-soft" id="btn-import" type="button">匯入備份</button>
      </div>
      <div class="muted small" id="storage-info"></div>
    </section>

    <section class="card form-card">
      <h2 class="card-title">清除資料</h2>
      <p class="muted small">會刪除所有餐點記錄、相片同食物快取，不能復原。</p>
      <button class="btn btn-danger block" id="btn-clear" type="button">清除所有資料</button>
    </section>

    <p class="muted small center">影食記 · 個人版 v1.0 · 資料只儲存喺你部手機</p>
  `;

  const providerSel = $('#set-provider', root);
  const baseInput = $('#set-base', root);
  const modelInput = $('#set-model', root);
  const applyProvider = (resetFields) => {
    const p = getProvider(providerSel.value);
    $('#field-base', root).hidden = p.id !== 'custom';
    $('#model-presets', root).innerHTML = p.models.map((m) => `<option value="${esc(m)}"></option>`).join('');
    $('#key-hint', root).innerHTML = p.keyUrl
      ? `去 <a href="${esc(p.keyUrl)}" target="_blank" rel="noopener">${esc(p.label)}</a> 申請 API key。`
      : '填入任何 OpenAI 兼容服務嘅網址（以 /v1 結尾）、key 同支援圖片嘅 model。';
    if (resetFields) {
      baseInput.value = p.baseUrl;
      modelInput.value = p.defaultModel;
    }
  };
  applyProvider(false);
  providerSel.onchange = () => applyProvider(true);
  const readAI = () => {
    const p = getProvider(providerSel.value);
    return {
      provider: p.id,
      baseUrl: p.id === 'custom' ? baseInput.value.trim() : p.baseUrl,
      apiKey: $('#set-key', root).value.trim(),
      model: modelInput.value.trim(),
    };
  };

  const testBtn = $('#btn-test', root);
  testBtn.onclick = async () => {
    const { baseUrl, apiKey, model } = readAI();
    const out = $('#test-result', root);
    if (!apiKey) { out.textContent = '請先貼上 API key'; out.className = 'small err-text'; return; }
    if (!baseUrl || !model) { out.textContent = '請填 API 網址同 model'; out.className = 'small err-text'; return; }
    testBtn.disabled = true;
    out.textContent = '測試中…';
    out.className = 'small muted';
    try {
      await testConnection({ baseUrl, apiKey, model });
      out.textContent = '連線成功';
      out.className = 'small ok-text';
    } catch (err) {
      out.textContent = (err && err.message) || '連線失敗';
      out.className = 'small err-text';
    } finally {
      testBtn.disabled = false;
    }
  };

  $('#btn-save-settings', root).onclick = () => {
    const ai = readAI();
    if (!/^https:\/\//.test(ai.baseUrl)) { toast('API 網址要以 https:// 開頭'); return; }
    if (!ai.model) { toast('請填 model'); return; }
    const kcal = Number($('#set-kcal', root).value);
    if (!Number.isFinite(kcal) || kcal < 500 || kcal > 10000) { toast('熱量目標請輸入 500–10000'); return; }
    const parseMacro = (v, def) => {
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 && n <= 1000 ? Math.round(n) : def;
    };
    saveSettings({
      ...ai,
      goalKcal: Math.round(kcal),
      goalProtein: parseMacro($('#set-p', root).value, settings.goalProtein),
      goalCarbs: parseMacro($('#set-c', root).value, settings.goalCarbs),
      goalFat: parseMacro($('#set-f', root).value, settings.goalFat),
    });
    toast('已儲存設定');
    renderSettings();
  };

  $('#btn-export', root).onclick = exportBackup;
  $('#btn-import', root).onclick = () => $('#file-import').click();

  $('#btn-clear', root).onclick = async () => {
    if (!confirm('確定清除所有資料？所有記錄同相片會永久刪除。')) return;
    try {
      await db.clearAll();
      toast('已清除所有資料');
      renderSettings();
    } catch {
      toast('清除失敗');
    }
  };

  db.listAllMeals().then((ms) => {
    const info = $('#storage-info', root);
    if (info) info.textContent = `現時有 ${ms.length} 餐記錄`;
  }).catch(() => {});
}

/* ================= backup ================= */

async function exportBackup() {
  toast('準備備份中…');
  try {
    const meals = await db.listAllMeals();
    const out = [];
    for (const m of meals) {
      const photo = await db.getPhoto(m.id).catch(() => null);
      out.push({ ...m, photo: photo ? await blobToDataURL(photo) : null });
    }
    const foods = await db.listFoods();
    const data = {
      app: 'food-journal',
      version: 1,
      exportedAt: new Date().toISOString(),
      settings: {
        goalKcal: settings.goalKcal,
        goalProtein: settings.goalProtein,
        goalCarbs: settings.goalCarbs,
        goalFat: settings.goalFat,
        provider: settings.provider,
        baseUrl: settings.baseUrl,
        model: settings.model,
      },
      meals: out,
      foods,
    };
    const file = new File([JSON.stringify(data)], `ying-shek-gei-backup-${dateKey()}.json`, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: '影食記備份' });
        toast('已匯出備份');
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') { toast('已取消'); return; }
        // 其他錯誤：跌落去下載
      }
    }
    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
    toast('已匯出備份');
  } catch (err) {
    toast('匯出失敗：' + ((err && err.message) || '未知錯誤'));
  }
}

async function importBackup(file) {
  let data;
  try {
    data = JSON.parse(await file.text());
  } catch {
    toast('檔案格式唔啱');
    return;
  }
  if (!data || data.app !== 'food-journal' || !Array.isArray(data.meals)) {
    toast('唔係影食記備份檔');
    return;
  }
  const existing = await db.listAllMeals().catch(() => []);
  if (!confirm(`匯入會取代現有資料（現有 ${existing.length} 餐 → 備份 ${data.meals.length} 餐）。確定？`)) return;
  try {
    await db.clearAll();
    for (const m of data.meals) {
      const { photo, ...meal } = m;
      await db.saveMeal(meal, photo ? await dataURLToBlob(photo) : null);
    }
    for (const f of data.foods || []) {
      if (f && f.key) await db.putFood(f);
    }
    if (data.settings) {
      saveSettings({
        ...settings,
        goalKcal: Number(data.settings.goalKcal) || settings.goalKcal,
        goalProtein: Number.isFinite(Number(data.settings.goalProtein)) ? Number(data.settings.goalProtein) : settings.goalProtein,
        goalCarbs: Number.isFinite(Number(data.settings.goalCarbs)) ? Number(data.settings.goalCarbs) : settings.goalCarbs,
        goalFat: Number.isFinite(Number(data.settings.goalFat)) ? Number(data.settings.goalFat) : settings.goalFat,
      });
    }
    toast(`已匯入 ${data.meals.length} 餐`);
    renderCurrent();
  } catch (err) {
    toast('匯入失敗：' + ((err && err.message) || '未知錯誤'));
  }
}

/* ================= boot ================= */

function bindGlobal() {
  $$('#tabbar .tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });
  $('#fab').addEventListener('click', openCaptureSheet);
  $('#file-import').addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (f) await importBackup(f);
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !document.body.classList.contains('sheet-open')) renderCurrent();
  });
}

async function init() {
  bindGlobal();
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
  try { await db.openDB(); } catch (err) { toast('瀏覽器儲存空間用唔到'); }
  switchTab('today');
}

init();
