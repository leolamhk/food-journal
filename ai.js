// 影食記 — AI 呼叫（OpenAI 兼容 chat completions；由瀏覽器直接呼叫，key 只存喺本機）

export const PROVIDERS = [
  {
    id: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    keyUrl: 'https://openrouter.ai/settings/keys',
    defaultModel: 'openrouter/free',
    models: [
      'openrouter/free',
      'nvidia/nemotron-3.5-super-vl:free',
      'qwen/qwen3.7-flash',
      'qwen/qwen4-35b-a3b',
    ],
  },
  {
    id: 'dashscope',
    label: '阿里雲百煉 Qwen（國際版）',
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    keyUrl: 'https://modelstudio.console.alibabacloud.com/',
    defaultModel: 'qwen-vl-plus',
    models: ['qwen-vl-plus', 'qwen-vl-max'],
  },
  {
    id: 'custom',
    label: '自訂（OpenAI 兼容）',
    baseUrl: '',
    keyUrl: '',
    defaultModel: '',
    models: [],
  },
];

export function getProvider(id) {
  return PROVIDERS.find((p) => p.id === id) || PROVIDERS[0];
}

const PROMPT = `你係營養分析助理。請分析相片入面嘅食物，估算營養。
規則：
1. 逐項拆開（例如白飯、餸菜、醬汁、飲品分開），只計可食用部分。
2. 用香港常用繁體中文名稱，簡短（例如「白飯」「蒸雞胸」「凍檸茶」）。
3. 估算每項重量（克）；用碗碟、餐具等做比例參考，唔確定就俾合理估計。
4. 估算每 100 克嘅熱量（kcal）、蛋白質、碳水、脂肪（克），要考慮煮法同隱藏油份、醬汁。
5. method 用簡短煮法字眼（蒸／炒／炸／煎／灼／焗／炆／湯／生／飲品 等）。
6. confidence 係 0 至 1，反映你對份量同營養估算嘅信心。
7. 如果相片睇唔到食物，items 回傳空陣列，note 解釋原因。
8. note 寫一句簡短備註（例如醬汁份量、油份提示）。

只可以回覆一個 JSON 物件，唔好加任何解釋或者 markdown。格式：
{"items":[{"name":"食物名","grams":數字,"kcal_per_100g":數字,"protein_per_100g":數字,"carbs_per_100g":數字,"fat_per_100g":數字,"method":"煮法","confidence":0至1}],"note":"備註"}`;

function round1(n) {
  return Math.round(n * 10) / 10;
}

function clamped(v, min, max, fallback = 0) {
  const n = typeof v === 'string' ? Number(v) : v;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function extractText(data) {
  const msg = data && Array.isArray(data.choices) && data.choices[0] && data.choices[0].message;
  if (!msg) return '';
  if (typeof msg.content === 'string') return msg.content;
  if (Array.isArray(msg.content)) {
    return msg.content.map((p) => (p && typeof p.text === 'string' ? p.text : '')).join('');
  }
  return '';
}

function friendlyError(status, message) {
  const m = String(message || '');
  if (status === 401 || status === 403) return 'API key 唔正確或者冇權限，請去「設定」檢查。';
  if (status === 402) return '戶口餘額不足，請增值，或者去「設定」改用免費 model。';
  if (status === 404) return '搵唔到呢個 model 或者網址唔啱，請去「設定」檢查。' + (m ? '（' + m.slice(0, 120) + '）' : '');
  if (status === 429) return '請求太頻密或者免費額度用完，請遲啲再試，或者去「設定」轉另一個 model。';
  if (status >= 500) return 'AI 伺服器暫時出錯，請再試一次。';
  if (/location is not supported/i.test(m)) return '呢個 model 嘅供應商唔支援你所在地區，請去「設定」將 Model 改做 openrouter/free 或者其他 model。';
  if (status === 400) return '請求有問題：' + m.slice(0, 180);
  return m ? m.slice(0, 220) : `請求失敗（HTTP ${status}）`;
}

async function postChat({ baseUrl, apiKey, body, signal }) {
  const url = String(baseUrl || '').trim().replace(/\/+$/, '') + '/chat/completions';
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + apiKey,
      },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (err && err.name === 'AbortError') throw err;
    throw new Error('連線失敗，請檢查網絡同 API 網址後再試。');
  }

  const raw = await res.text();
  let data = null;
  try { data = JSON.parse(raw); } catch { /* non-JSON */ }

  // 有啲供應商會用 HTTP 200 包住錯誤
  const errObj = data && data.error;
  if (!res.ok || errObj) {
    let msg = errObj ? (errObj.message || JSON.stringify(errObj)) : raw;
    const meta = errObj && errObj.metadata;
    if (meta) {
      const detail = typeof meta.raw === 'string' ? meta.raw : (meta.raw ? JSON.stringify(meta.raw) : '');
      msg += (meta.provider_name ? ` [${meta.provider_name}]` : '') + (detail ? ' ' + detail : '');
    }
    const status = res.ok ? Number(errObj.code) || 0 : res.status;
    const e = new Error(friendlyError(status, msg));
    e.status = status;
    e.rawMessage = String(msg);
    throw e;
  }
  return data;
}

function parseJSONLoose(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('no json');
  return JSON.parse(text.slice(start, end + 1));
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

export async function analyzeFoodImage({ baseUrl, apiKey, model, base64, mimeType = 'image/jpeg', signal }) {
  const body = {
    model,
    temperature: 0.2,
    messages: [{
      role: 'user',
      content: [
        { type: 'text', text: PROMPT },
        { type: 'image_url', image_url: { url: `data:${mimeType};base64,${base64}` } },
      ],
    }],
    response_format: { type: 'json_object' },
  };
  let data;
  try {
    data = await postChat({ baseUrl, apiKey, body, signal });
  } catch (err) {
    // 個別 model 唔支援 response_format：除去再試一次（prompt 已要求 JSON）
    if (err && err.status === 400 && /response_format|json/i.test(err.rawMessage || '')) {
      delete body.response_format;
      data = await postChat({ baseUrl, apiKey, body, signal });
    } else {
      throw err;
    }
  }
  const text = extractText(data);
  if (!text) throw new Error('AI 冇回覆內容，請再試一次。');
  let parsed;
  try {
    parsed = parseJSONLoose(text);
  } catch {
    throw new Error('AI 回覆格式有問題，請再試一次，或者去「設定」轉另一個 model。');
  }
  return normalizeResult(parsed);
}

export async function testConnection({ baseUrl, apiKey, model }) {
  const body = { model, messages: [{ role: 'user', content: '請只回覆：OK' }] };
  const data = await postChat({ baseUrl, apiKey, body });
  if (!data || !Array.isArray(data.choices) || !data.choices.length) throw new Error('收到空白回覆，請再試一次。');
  return extractText(data).trim() || 'OK';
}
