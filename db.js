// 影食記 — IndexedDB 儲存層（全部資料只留喺呢部裝置）

const DB_NAME = 'foodjournal';
const DB_VERSION = 1;

let dbPromise = null;

export function openDB() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('meals')) {
          const store = db.createObjectStore('meals', { keyPath: 'id' });
          store.createIndex('dateKey', 'dateKey', { unique: false });
        }
        if (!db.objectStoreNames.contains('photos')) {
          db.createObjectStore('photos', { keyPath: 'mealId' });
        }
        if (!db.objectStoreNames.contains('foods')) {
          db.createObjectStore('foods', { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function run(storeNames, mode, fn) {
  return openDB().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(storeNames, mode);
    let result;
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
    result = fn(tx);
  }));
}

function request(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function newId() {
  try {
    if (globalThis.crypto && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch { /* ignore */ }
  return 'm-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

/* ---------- meals ---------- */

export function listMealsByDate(dateKey) {
  return openDB().then((db) => {
    const tx = db.transaction('meals', 'readonly');
    return request(tx.objectStore('meals').index('dateKey').getAll(dateKey));
  }).then((rows) => rows || []);
}

export function listMealsBetween(startKey, endKey) {
  return openDB().then((db) => {
    const tx = db.transaction('meals', 'readonly');
    const range = IDBKeyRange.bound(startKey, endKey);
    return request(tx.objectStore('meals').index('dateKey').getAll(range));
  }).then((rows) => rows || []);
}

export function listAllMeals() {
  return openDB().then((db) => {
    const tx = db.transaction('meals', 'readonly');
    return request(tx.objectStore('meals').getAll());
  }).then((rows) => rows || []);
}

// photoBlob: 新相片（Blob）先會寫入；null / undefined 代表唔改現有相片
export function saveMeal(meal, photoBlob) {
  return run(['meals', 'photos'], 'readwrite', (tx) => {
    tx.objectStore('meals').put(meal);
    if (photoBlob) tx.objectStore('photos').put({ mealId: meal.id, blob: photoBlob });
  });
}

export function deleteMeal(id) {
  return run(['meals', 'photos'], 'readwrite', (tx) => {
    tx.objectStore('meals').delete(id);
    tx.objectStore('photos').delete(id);
  });
}

/* ---------- photos ---------- */

export function getPhoto(mealId) {
  return openDB().then((db) => {
    const tx = db.transaction('photos', 'readonly');
    return request(tx.objectStore('photos').get(mealId));
  }).then((row) => (row ? row.blob : null));
}

/* ---------- foods cache ---------- */

export function getFood(key) {
  return openDB().then((db) => {
    const tx = db.transaction('foods', 'readonly');
    return request(tx.objectStore('foods').get(key));
  }).then((row) => row || null);
}

export function putFood(food) {
  return run('foods', 'readwrite', (tx) => {
    tx.objectStore('foods').put(food);
  });
}

export function listFoods() {
  return openDB().then((db) => {
    const tx = db.transaction('foods', 'readonly');
    return request(tx.objectStore('foods').getAll());
  }).then((rows) => rows || []);
}

/* ---------- misc ---------- */

export function clearAll() {
  return run(['meals', 'photos', 'foods'], 'readwrite', (tx) => {
    tx.objectStore('meals').clear();
    tx.objectStore('photos').clear();
    tx.objectStore('foods').clear();
  });
}
