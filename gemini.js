// 影食記 — Gemini Interactions API（由瀏覽器直接呼叫，key 只存喺本機）

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const API_REVISION = '2026-05-20';

export const MODEL_PRESETS = [
  'gemini-3.5-flash-lite',
  'gemini-3.6-flash',
  'gemini-3.8-flash',
  'gemini-flash-latest',
  'gemini-helium',
];

const FOOD_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '食物名稱（繁體中文，香港常用叫法，簡短）' },
          grams: { type: 'number', description: '估計重量（克，可食用部分）' },
          kcal_per_100g: { type: 'number', description: '每 100 克熱量（kcal）' },
          protein_per_100g: { type: 'number', description: '每 100 克蛋白質（克）' },
          carbs_per_100g: { type: 'number', description: '每 100 克碳水化合物（克）' },
          fat_per_100g: { type: 'number', description: '每 100 克脂肪（克）' },
          method: { type: 'string', description: '煮法，例如：蒸、炒、炸、煎、灼、焗、湯、飲品、生' },
          confidence: { type: 'number', description: '0 至 1，對份量同營養估算嘅信心' },
        },
        required: [
          'name', 'grams', 'kcal_per_100g', 'protein_per_100g',
          'carbs_per_100g', 'fat_per_100g', 'method', 'confidence',
        ],
      },
    },
    note: { type: 'string', description: '一句簡短備註' },
  },
  required: ['items', 'note'],
};

const PROMPT = `你係營養分析助理。請分析相片入面嘅食物，估算營養。
規則：
1. 逐項拆開（例如白飯、餸菜、醬汁、飲品分開），只計可食用部分。
2. 用香港常用繁體中文名稱，簡短（例如「白飯」「蒸雞胸」「凍檸茶」）。
3. 估算每項重量（克）；用碗碟、餐具等做比例參考，唔確定就俾合理估計。
4. 估算每 100 克嘅熱量（kcal）、蛋白質、碳水、脂肪（克），要考慮煮法同隱藏油份、醬汁。
5. method 用簡短煮法字眼（蒸／炒／炸／煎／灼／焗／炆／湯／生／飲品 等）。
6. confidence 係 0 至 1，反映你對份量同營養估算嘅信心。
7. 如果相片睇唔到食物，items 回傳空陣列，note 解釋原因。
8. note 寫一句簡短備註（例如醬汁份量、油份提示）。`;

function round1(n) {
  return Math.round(n * 10) / 10;
}

function clamped(v, min, max, fallback = 0) {
  const n = typeof v === 'string' ? Number(v) : v;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function extractText(data) {
  if (!data) return '';
  if (typeof data.output_text === 'string' && data.output_text) return data.output_text;
  let out = '';
  const steps = Array.isArray(data.steps) ? data.steps : [];
  for (const step of steps) {
    if (!step) continue;
    if (step.type === 'model_output' && Array.isArray(step.content)) {
      for (const part of step.content) {
        if (part && part.type === 'text' && typeof part.text === 'string') out += part.text;
      }
    }
  }
  if (!out && typeof data.output_text === 'string') out = data.output_text;
  return out;
}

function friendlyError(status, message) {
  const m = String(message || '');
  if (status === 400) {
    if (/api key/i.test(m)) return 'API key 無效，請去「設定」檢查 key 有冇貼錯。';
    if (/model/i.test(m)) return '呢個 model 唔支援或者名稱唔啱，請去「設定」改 model。';
    return '請求格式有問題：' + m.slice(0, 180);
  }
  if (status === 401 || status === 403) return 'API key 唔正確或者冇權限，請去「設定」檢查。';
  if (status === 404) return '搵唔到呢個 model，請去「設定」改 model 名稱（例如 gemini-3.5-flash-lite）。';
  if (status === 429) return '請求太頻密或者今日免費額度用完，請遲啲再試。';
  if (status >= 500) return 'Gemini 伺服器暫時出錯，請再試一次。';
  return m ? m.slice(0, 220) : `請求失敗（HTTP ${status}）`;
}

async function callAPI({ apiKey, body, signal }) {
  let res;
  try {
    res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
        'Api-Revision': API_REVISION,
      },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (err && err.name === 'AbortError') throw err;
    throw new Error('網絡連線失敗，請檢查網絡後再試。');
  }

  const raw = await res.text();
  let data = null;
  try { data = JSON.parse(raw); } catch { /* non-JSON */ }

  if (!res.ok) {
    const msg = data && data.error && data.error.message ? data.error.message : raw;
    throw new Error(friendlyError(res.status, msg));
  }
  return data;
}

function normalizeResult(parsed) {
  const items = [];
  const rawItems = parsed && Array.isArray(parsed.items) ? parsed.items : [];
  for (const raw of rawItems) {
    const name = String((raw && raw.name) || '').trim();
    if (!name) continue;
    items.push({
      name: name.slice(0, 40),
      grams: Math.round(clamped(raw.grams, 1, 5000, 100)),
      kcal100: Math.round(clamped(raw.kcal_per_100g, 0, 900, 0)),
      p100: round1(clamped(raw.protein_per_100g, 0, 100, 0)),
      c100: round1(clamped(raw.carbs_per_100g, 0, 100, 0)),
      f100: round1(clamped(raw.fat_per_100g, 0, 100, 0)),
      method: String(raw.method || '').trim().slice(0, 20),
      confidence: clamped(raw.confidence, 0, 1, 0.5),
    });
  }
  const note = String((parsed && parsed.note) || '').trim().slice(0, 200);
  return { items, note };
}

export async function analyzeFoodImage({ apiKey, model, base64, mimeType = 'image/jpeg', signal }) {
  const body = {
    model,
    input: [
      { type: 'text', text: PROMPT },
      { type: 'image', data: base64, mime_type: mimeType },
    ],
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: FOOD_SCHEMA,
    },
  };
  const data = await callAPI({ apiKey, body, signal });
  const text = extractText(data);
  if (!text) throw new Error('AI 冇回覆內容，請再試一次。');
  let parsed;
  try {
    parsed = JSON.parse(text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
  } catch {
    throw new Error('AI 回覆格式有問題，請再試一次。');
  }
  return normalizeResult(parsed);
}

export async function testConnection({ apiKey, model }) {
  const body = { model, input: '請只回覆：OK' };
  const data = await callAPI({ apiKey, body });
  const text = extractText(data).trim();
  if (!text) throw new Error('收到空白回覆，請再試一次。');
  return text;
}
