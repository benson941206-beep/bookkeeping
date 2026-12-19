'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { URL } = require('node:url');
const Database = require('better-sqlite3');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DEFAULT_DB_PATH = process.env.BOOKKEEPING_DB || path.join(ROOT, 'data', 'bookkeeping.sqlite');
const MAX_BODY_BYTES = 1024 * 1024;
const SESSION_COOKIE = 'bookkeeping_session';
const SESSION_DURATION_MS = 7 * 24 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 10;
const TRANSACTION_TYPES = new Set(['expense', 'income', 'transfer']);
const ACCOUNT_TYPES = new Set(['cash', 'bank', 'credit', 'ewallet', 'investment', 'other']);

function id(prefix = 'id') {
  return `${prefix}_${crypto.randomUUID()}`;
}

function isoDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function daysAgo(days) {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return isoDate(date);
}

function roundMoney(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function defaultCategories() {
  return [
    ['cat_food', '餐飲', 'expense', '🍜', '#f97316'],
    ['cat_transport', '交通', 'expense', '🚇', '#0ea5e9'],
    ['cat_daily', '日用品', 'expense', '🧺', '#84cc16'],
    ['cat_shopping', '購物', 'expense', '🛍️', '#ec4899'],
    ['cat_home', '居住', 'expense', '🏠', '#8b5cf6'],
    ['cat_health', '醫療健康', 'expense', '💊', '#ef4444'],
    ['cat_fun', '娛樂', 'expense', '🎬', '#f59e0b'],
    ['cat_travel', '旅遊', 'expense', '✈️', '#06b6d4'],
    ['cat_education', '學習', 'expense', '📚', '#6366f1'],
    ['cat_other_expense', '其他支出', 'expense', '🧾', '#64748b'],
    ['cat_salary', '薪資', 'income', '💼', '#22c55e'],
    ['cat_bonus', '獎金', 'income', '🎁', '#eab308'],
    ['cat_investment', '投資收益', 'income', '📈', '#14b8a6'],
    ['cat_other_income', '其他收入', 'income', '💰', '#10b981'],
  ].map(([categoryId, name, type, icon, color]) => ({ id: categoryId, name, type, icon, color }));
}

function seedData(mode = 'demo') {
  const demo = mode !== 'empty';
  const accounts = [
    {
      id: 'acc_cash', name: '現金', type: 'cash', currency: 'TWD',
      initialBalance: demo ? 5000 : 0, rateToTWD: 1, creditLimit: 0,
      color: '#22c55e', icon: '💵', createdAt: new Date().toISOString(),
    },
    {
      id: 'acc_bank', name: '銀行帳戶', type: 'bank', currency: 'TWD',
      initialBalance: demo ? 50000 : 0, rateToTWD: 1, creditLimit: 0,
      color: '#0ea5e9', icon: '🏦', createdAt: new Date().toISOString(),
    },
    {
      id: 'acc_credit', name: '信用卡', type: 'credit', currency: 'TWD',
      initialBalance: 0, rateToTWD: 1, creditLimit: 60000,
      color: '#8b5cf6', icon: '💳', createdAt: new Date().toISOString(),
    },
    {
      id: 'acc_ewallet', name: '電子票證', type: 'ewallet', currency: 'TWD',
      initialBalance: demo ? 800 : 0, rateToTWD: 1, creditLimit: 0,
      color: '#f97316', icon: '📱', createdAt: new Date().toISOString(),
    },
  ];

  const projects = [
    { id: 'project_daily', name: '日常生活', budget: 30000, color: '#22c55e', icon: '🌿' },
    { id: 'project_kansai', name: '關西之旅', budget: 60000, color: '#06b6d4', icon: '✈️' },
  ];

  const templates = [
    {
      id: 'tpl_lunch', name: '午餐', type: 'expense', amount: 150,
      accountId: 'acc_cash', categoryId: 'cat_food', projectId: 'project_daily',
      merchant: '', tags: ['外食'], note: '',
    },
    {
      id: 'tpl_metro', name: '捷運', type: 'expense', amount: 30,
      accountId: 'acc_ewallet', categoryId: 'cat_transport', projectId: 'project_daily',
      merchant: '捷運', tags: ['通勤'], note: '',
    },
    {
      id: 'tpl_coffee', name: '咖啡', type: 'expense', amount: 80,
      accountId: 'acc_credit', categoryId: 'cat_food', projectId: 'project_daily',
      merchant: '', tags: ['咖啡'], note: '',
    },
  ];

  const makeTransaction = (input) => {
    const account = accounts.find((item) => item.id === input.accountId);
    const amount = roundMoney(input.amount);
    const rateToTWD = Number(input.rateToTWD || account?.rateToTWD || 1);
    return {
      id: id('tx'),
      type: input.type,
      date: input.date,
      amount,
      toAmount: input.toAmount ? roundMoney(input.toAmount) : null,
      currency: input.currency || account?.currency || 'TWD',
      rateToTWD,
      baseAmount: roundMoney(amount * rateToTWD),
      accountId: input.accountId,
      toAccountId: input.toAccountId || null,
      categoryId: input.categoryId || null,
      projectId: input.projectId || null,
      merchant: input.merchant || '',
      tags: input.tags || [],
      note: input.note || '',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  };

  const transactions = demo ? [
    makeTransaction({
      type: 'income', date: daysAgo(6), amount: 45000, accountId: 'acc_bank',
      categoryId: 'cat_salary', merchant: '範例：薪資', tags: ['範例'],
    }),
    makeTransaction({
      type: 'expense', date: daysAgo(3), amount: 1280, accountId: 'acc_bank',
      categoryId: 'cat_daily', projectId: 'project_daily', merchant: '範例：超市', tags: ['範例', '採買'],
    }),
    makeTransaction({
      type: 'transfer', date: daysAgo(2), amount: 3000, toAmount: 3000,
      accountId: 'acc_bank', toAccountId: 'acc_cash', merchant: '範例：提領現金', tags: ['範例'],
    }),
    makeTransaction({
      type: 'expense', date: daysAgo(1), amount: 180, accountId: 'acc_cash',
      categoryId: 'cat_food', projectId: 'project_daily', merchant: '範例：午餐', tags: ['範例', '外食'],
    }),
    makeTransaction({
      type: 'expense', date: daysAgo(0), amount: 30, accountId: 'acc_ewallet',
      categoryId: 'cat_transport', projectId: 'project_daily', merchant: '範例：捷運', tags: ['範例', '通勤'],
    }),
    makeTransaction({
      type: 'expense', date: daysAgo(0), amount: 95, accountId: 'acc_credit',
      categoryId: 'cat_food', projectId: 'project_daily', merchant: '範例：咖啡', tags: ['範例', '咖啡'],
    }),
  ] : [];

  return {
    version: 1,
    settings: { monthlyBudget: 30000, baseCurrency: 'TWD' },
    accounts,
    categories: defaultCategories(),
    projects,
    templates,
    transactions,
  };
}

function sqlitePath(dbPath) {
  return /\.sqlite$/i.test(dbPath) ? dbPath : dbPath.replace(/\.json$/i, '.sqlite');
}

function openDatabase(dbPath) {
  const storagePath = sqlitePath(dbPath);
  fs.mkdirSync(path.dirname(storagePath), { recursive: true });
  const database = new Database(storagePath);
  database.pragma('journal_mode = WAL');
  database.pragma('foreign_keys = ON');
  database.exec(`
    CREATE TABLE IF NOT EXISTS app_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      data_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
  return database;
}

function ensureDb(dbPath) {
  const storagePath = sqlitePath(dbPath);
  const database = openDatabase(storagePath);
  try {
    const exists = database.prepare('SELECT data_json FROM app_state WHERE id = 1').get();
    if (exists) return;

    let data = seedData('demo');
    const legacyPath = /\.sqlite$/i.test(dbPath)
      ? path.join(path.dirname(dbPath), 'db.json')
      : dbPath;
    if (fs.existsSync(legacyPath)) {
      try {
        const legacy = JSON.parse(fs.readFileSync(legacyPath, 'utf8'));
        if (legacy && Array.isArray(legacy.accounts) && Array.isArray(legacy.transactions)) {
          data = legacy;
        }
      } catch (error) {
        console.error(`無法讀取舊版資料庫 ${legacyPath}:`, error);
      }
    }

    database.prepare(`
      INSERT INTO app_state (id, data_json, updated_at)
      VALUES (1, ?, ?)
    `).run(JSON.stringify(data), new Date().toISOString());
  } finally {
    database.close();
  }
}

function loadDb(dbPath) {
  ensureDb(dbPath);
  const database = openDatabase(dbPath);
  try {
    const row = database.prepare('SELECT data_json FROM app_state WHERE id = 1').get();
    if (!row) throw new Error('資料庫格式不正確');
    const data = JSON.parse(row.data_json);
  if (!data || !Array.isArray(data.accounts) || !Array.isArray(data.transactions)) {
    throw new Error('資料庫格式不正確');
  }
  data.settings = data.settings || { monthlyBudget: 30000, baseCurrency: 'TWD' };
  data.categories = Array.isArray(data.categories) ? data.categories : defaultCategories();
  data.projects = Array.isArray(data.projects) ? data.projects : [];
  data.templates = Array.isArray(data.templates) ? data.templates : [];
  return data;
  } finally {
    database.close();
  }
}

function saveDb(dbPath, data) {
  const database = openDatabase(dbPath);
  try {
    database.prepare(`
      UPDATE app_state
      SET data_json = ?, updated_at = ?
      WHERE id = 1
    `).run(JSON.stringify(data), new Date().toISOString());
  } finally {
    database.close();
  }
}

function accountBalances(data) {
  const balances = new Map(data.accounts.map((account) => [
    account.id,
    Number(account.initialBalance || 0) + Number(account.balanceAdjustment || 0),
  ]));
  for (const tx of data.transactions) {
    if (!balances.has(tx.accountId)) continue;
    if (tx.type === 'income') balances.set(tx.accountId, balances.get(tx.accountId) + Number(tx.amount || 0));
    if (tx.type === 'expense') balances.set(tx.accountId, balances.get(tx.accountId) - Number(tx.amount || 0));
    if (tx.type === 'transfer') {
      balances.set(tx.accountId, balances.get(tx.accountId) - Number(tx.amount || 0));
      if (balances.has(tx.toAccountId)) {
        balances.set(tx.toAccountId, balances.get(tx.toAccountId) + Number(tx.toAmount ?? tx.amount ?? 0));
      }
    }
  }
  return balances;
}

function enrichState(data) {
  const balances = accountBalances(data);
  const accounts = data.accounts.map((account) => {
    const balance = roundMoney(balances.get(account.id) || 0);
    return {
      ...account,
      balance,
      balanceInTWD: roundMoney(balance * Number(account.rateToTWD || 1)),
      availableCredit: account.type === 'credit'
        ? roundMoney(Number(account.creditLimit || 0) + balance)
        : null,
    };
  });
  const transactions = [...data.transactions].sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return String(b.createdAt).localeCompare(String(a.createdAt));
  });
  return {
    settings: data.settings,
    accounts,
    categories: data.categories,
    projects: data.projects,
    templates: data.templates,
    transactions,
    netWorthInTWD: roundMoney(accounts.reduce((sum, account) => sum + account.balanceInTWD, 0)),
  };
}

function monthSummary(data, month) {
  const transactions = data.transactions.filter((tx) => tx.date.startsWith(month));
  const income = roundMoney(transactions
    .filter((tx) => tx.type === 'income')
    .reduce((sum, tx) => sum + Number(tx.baseAmount || 0), 0));
  const expense = roundMoney(transactions
    .filter((tx) => tx.type === 'expense')
    .reduce((sum, tx) => sum + Number(tx.baseAmount || 0), 0));

  const group = (keyFn) => {
    const totals = new Map();
    for (const tx of transactions.filter((item) => item.type === 'expense')) {
      const keys = keyFn(tx);
      for (const key of Array.isArray(keys) ? keys : [keys]) {
        if (!key) continue;
        totals.set(key, roundMoney((totals.get(key) || 0) + Number(tx.baseAmount || 0)));
      }
    }
    return [...totals.entries()]
      .map(([key, total]) => ({ key, total }))
      .sort((a, b) => b.total - a.total);
  };

  const [year, monthNumber] = month.split('-').map(Number);
  const trend = [];
  for (let offset = 5; offset >= 0; offset -= 1) {
    const date = new Date(year, monthNumber - 1 - offset, 1);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    const items = data.transactions.filter((tx) => tx.date.startsWith(key));
    trend.push({
      month: key,
      income: roundMoney(items.filter((tx) => tx.type === 'income')
        .reduce((sum, tx) => sum + Number(tx.baseAmount || 0), 0)),
      expense: roundMoney(items.filter((tx) => tx.type === 'expense')
        .reduce((sum, tx) => sum + Number(tx.baseAmount || 0), 0)),
    });
  }

  const monthlyBudget = Number(data.settings?.monthlyBudget || 0);
  return {
    month,
    income,
    expense,
    balance: roundMoney(income - expense),
    monthlyBudget,
    budgetRemaining: roundMoney(monthlyBudget - expense),
    budgetUsedPercent: monthlyBudget > 0 ? roundMoney((expense / monthlyBudget) * 100) : 0,
    byCategory: group((tx) => tx.categoryId),
    byProject: group((tx) => tx.projectId),
    byAccount: group((tx) => tx.accountId),
    byTag: group((tx) => tx.tags || []),
    trend,
    transactionCount: transactions.length,
  };
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function cleanString(value, maxLength = 120) {
  return String(value ?? '').trim().slice(0, maxLength);
}

function cleanTags(value) {
  const raw = Array.isArray(value) ? value : String(value || '').split(/[,，、]/);
  return [...new Set(raw.map((tag) => cleanString(tag, 30)).filter(Boolean))].slice(0, 12);
}

function positiveNumber(value, field) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) throw new HttpError(400, `${field} 必須大於 0`);
  return roundMoney(number);
}

function nonNegativeNumber(value, field) {
  const number = Number(value || 0);
  if (!Number.isFinite(number) || number < 0) throw new HttpError(400, `${field} 不能小於 0`);
  return roundMoney(number);
}

function validateDate(value) {
  const date = cleanString(value, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) throw new HttpError(400, '日期格式必須是 YYYY-MM-DD');
  const [, year, month, day] = match.map(Number);
  const parsed = new Date(year, month - 1, day);
  if (
    parsed.getFullYear() !== year
    || parsed.getMonth() !== month - 1
    || parsed.getDate() !== day
  ) {
    throw new HttpError(400, '日期不正確');
  }
  return date;
}

function validateMonth(value) {
  const month = cleanString(value || isoDate(new Date()).slice(0, 7), 7);
  if (!/^\d{4}-\d{2}$/.test(month)) throw new HttpError(400, '月份格式必須是 YYYY-MM');
  const monthNumber = Number(month.slice(5, 7));
  if (monthNumber < 1 || monthNumber > 12) throw new HttpError(400, '月份不正確');
  return month;
}

function findRequired(items, itemId, label) {
  const item = items.find((entry) => entry.id === itemId);
  if (!item) throw new HttpError(400, `${label}不存在`);
  return item;
}

function normalizeAccount(input, existing = {}, data) {
  const name = cleanString(input.name ?? existing.name, 60);
  if (!name) throw new HttpError(400, '帳戶名稱不能空白');
  const type = cleanString(input.type ?? existing.type ?? 'cash', 20);
  if (!ACCOUNT_TYPES.has(type)) throw new HttpError(400, '帳戶類型不正確');
  const rateToTWD = Number(input.rateToTWD ?? existing.rateToTWD ?? 1);
  if (!Number.isFinite(rateToTWD) || rateToTWD <= 0) throw new HttpError(400, '匯率必須大於 0');
  const initialBalance = Number(existing.id
    ? existing.initialBalance ?? 0
    : input.initialBalance ?? 0);
  if (
    existing.id
    && input.initialBalance !== undefined
    && Number(input.initialBalance) !== initialBalance
  ) throw new HttpError(400, '初始餘額建立後不可修改，請使用調整目前金額');
  let balanceAdjustment = Number(existing.balanceAdjustment || 0);
  if (input.currentBalance !== undefined) {
    if (!existing.id) throw new HttpError(400, '請先建立帳戶，再調整目前金額');
    const targetBalance = Number(input.currentBalance);
    if (!Number.isFinite(targetBalance)) throw new HttpError(400, '目前金額必須是有效數字');
    const currentBalance = accountBalances(data).get(existing.id) || 0;
    balanceAdjustment = roundMoney(balanceAdjustment + targetBalance - currentBalance);
  }
  return {
    ...existing,
    id: existing.id || id('acc'),
    name,
    type,
    currency: cleanString(input.currency ?? existing.currency ?? 'TWD', 8).toUpperCase() || 'TWD',
    initialBalance: roundMoney(initialBalance),
    balanceAdjustment,
    rateToTWD,
    creditLimit: nonNegativeNumber(input.creditLimit ?? existing.creditLimit ?? 0, '信用額度'),
    color: cleanString(input.color ?? existing.color ?? '#22c55e', 20),
    icon: cleanString(input.icon ?? existing.icon ?? '💵', 8),
    createdAt: existing.createdAt || new Date().toISOString(),
  };
}

function normalizeCategory(input, existing = {}) {
  const name = cleanString(input.name ?? existing.name, 60);
  if (!name) throw new HttpError(400, '分類名稱不能空白');
  const type = cleanString(input.type ?? existing.type ?? 'expense', 20);
  if (!['expense', 'income'].includes(type)) throw new HttpError(400, '分類類型不正確');
  return {
    ...existing,
    id: existing.id || id('cat'),
    name,
    type,
    icon: cleanString(input.icon ?? existing.icon ?? '🧾', 8),
    color: cleanString(input.color ?? existing.color ?? '#64748b', 20),
  };
}

function normalizeProject(input, existing = {}) {
  const name = cleanString(input.name ?? existing.name, 60);
  if (!name) throw new HttpError(400, '專案名稱不能空白');
  const startDateValue = input.startDate ?? existing.startDate ?? '';
  const endDateValue = input.endDate ?? existing.endDate ?? '';
  const startDate = startDateValue ? validateDate(startDateValue) : null;
  const endDate = endDateValue ? validateDate(endDateValue) : null;
  const recurring = input.recurring ?? existing.recurring ?? false;
  if (typeof recurring !== 'boolean') throw new HttpError(400, '重複專案設定不正確');
  if (recurring && !startDate) throw new HttpError(400, '重複專案必須設定開始日期');
  if (endDate && !startDate) throw new HttpError(400, '設定結束日期時必須設定開始日期');
  if (startDate && endDate && endDate < startDate) {
    throw new HttpError(400, '結束日期不可早於開始日期');
  }
  const period = cleanString(input.period ?? existing.period ?? 'monthly', 20);
  if (!['weekly', 'monthly', 'yearly'].includes(period)) {
    throw new HttpError(400, '專案重複週期不正確');
  }
  return {
    ...existing,
    id: existing.id || id('project'),
    name,
    budget: nonNegativeNumber(input.budget ?? existing.budget ?? 0, '專案預算'),
    color: cleanString(input.color ?? existing.color ?? '#06b6d4', 20),
    icon: cleanString(input.icon ?? existing.icon ?? '📌', 8),
    recurring,
    period,
    startDate,
    endDate,
  };
}

function normalizeTransaction(data, input, existing = {}) {
  const type = cleanString(input.type ?? existing.type, 20);
  if (!TRANSACTION_TYPES.has(type)) throw new HttpError(400, '交易類型不正確');

  const accountId = cleanString(input.accountId ?? existing.accountId, 80);
  const account = findRequired(data.accounts, accountId, '帳戶');
  const amount = positiveNumber(input.amount ?? existing.amount, '金額');
  const rateToTWD = Number(input.rateToTWD ?? existing.rateToTWD ?? account.rateToTWD ?? 1);
  if (!Number.isFinite(rateToTWD) || rateToTWD <= 0) throw new HttpError(400, '匯率必須大於 0');

  let toAccountId = null;
  let toAmount = null;
  if (type === 'transfer') {
    toAccountId = cleanString(input.toAccountId ?? existing.toAccountId, 80);
    if (!toAccountId || toAccountId === accountId) {
      throw new HttpError(400, '轉帳需要選擇不同的目標帳戶');
    }
    const toAccount = findRequired(data.accounts, toAccountId, '目標帳戶');
    toAmount = input.toAmount ?? existing.toAmount
      ? positiveNumber(input.toAmount ?? existing.toAmount, '轉入額')
      : roundMoney((amount * rateToTWD) / Number(toAccount.rateToTWD || 1));
  }

  let categoryId = cleanString(input.categoryId ?? existing.categoryId, 80) || null;
  if (type === 'transfer') categoryId = null;
  if (categoryId) {
    const category = findRequired(data.categories, categoryId, '分類');
    if (category.type !== type) throw new HttpError(400, '分類類型與交易類型不一致');
  }

  const projectId = cleanString(input.projectId ?? existing.projectId, 80) || null;
  if (projectId) findRequired(data.projects, projectId, '專案');

  const now = new Date().toISOString();
  return {
    ...existing,
    id: existing.id || id('tx'),
    type,
    date: validateDate(input.date ?? existing.date ?? isoDate(new Date())),
    amount,
    toAmount,
    currency: cleanString(input.currency ?? existing.currency ?? account.currency, 8).toUpperCase(),
    rateToTWD,
    baseAmount: roundMoney(amount * rateToTWD),
    accountId,
    toAccountId,
    categoryId,
    projectId,
    merchant: cleanString(input.merchant ?? existing.merchant, 80),
    tags: cleanTags(input.tags ?? existing.tags ?? []),
    note: cleanString(input.note ?? existing.note, 500),
    createdAt: existing.createdAt || now,
    updatedAt: now,
  };
}

function normalizeTemplate(data, input, existing = {}) {
  const name = cleanString(input.name ?? existing.name, 60);
  if (!name) throw new HttpError(400, '範本名稱不能空白');
  const tx = normalizeTransaction(data, {
    ...input,
    date: input.date || isoDate(new Date()),
  }, { ...existing, id: existing.id || 'template-preview' });
  return {
    id: existing.id || id('tpl'),
    name,
    type: tx.type,
    amount: tx.amount,
    accountId: tx.accountId,
    toAccountId: tx.toAccountId,
    categoryId: tx.categoryId,
    projectId: tx.projectId,
    merchant: tx.merchant,
    tags: tx.tags,
    note: tx.note,
  };
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new HttpError(413, '請求資料太大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new HttpError(400, 'JSON 格式不正確'));
      }
    });
    req.on('error', reject);
  });
}

function csvCell(value) {
  return `"${String(value ?? '').replaceAll('"', '""')}"`;
}

function exportCsv(data) {
  const accountName = new Map(data.accounts.map((item) => [item.id, item.name]));
  const categoryName = new Map(data.categories.map((item) => [item.id, item.name]));
  const projectName = new Map(data.projects.map((item) => [item.id, item.name]));
  const header = ['日期', '類型', '金額', '幣別', '換算台幣', '帳戶', '轉入帳戶', '分類', '專案', '商家/名稱', '標籤', '備註'];
  const typeLabel = { expense: '支出', income: '收入', transfer: '轉帳' };
  const rows = [...data.transactions]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((tx) => [
      tx.date, typeLabel[tx.type] || tx.type, tx.amount, tx.currency, tx.baseAmount,
      accountName.get(tx.accountId) || '', accountName.get(tx.toAccountId) || '',
      categoryName.get(tx.categoryId) || '', projectName.get(tx.projectId) || '',
      tx.merchant || '', (tx.tags || []).join(' '), tx.note || '',
    ].map(csvCell).join(','));
  return `\uFEFF${header.map(csvCell).join(',')}\n${rows.join('\n')}\n`;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function serveStatic(reqPath, res) {
  const relativePath = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
  const filePath = path.resolve(PUBLIC_DIR, relativePath);
  if (!filePath.startsWith(`${PUBLIC_DIR}${path.sep}`) && filePath !== path.join(PUBLIC_DIR, 'index.html')) {
    throw new HttpError(403, '禁止存取');
  }
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    throw new HttpError(404, '找不到檔案');
  }
  const body = fs.readFileSync(filePath);
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[path.extname(filePath)] || 'application/octet-stream',
    'Content-Length': body.length,
    'Cache-Control': 'no-cache',
  });
  res.end(body);
}

function resolveAuthConfig(config, required) {
  const provided = config || {
    username: process.env.APP_USERNAME,
    password: process.env.APP_PASSWORD,
    sessionSecret: process.env.SESSION_SECRET,
  };
  const configuredValues = [provided.username, provided.password, provided.sessionSecret];
  const hasAnyValue = configuredValues.some(Boolean);
  const enabled = hasAnyValue || required;

  if (!enabled) return { enabled: false };
  if (configuredValues.some((value) => !value)) {
    throw new Error('雲端部署需設定 APP_USERNAME、APP_PASSWORD 與 SESSION_SECRET');
  }
  if (String(provided.password).length < 12) {
    throw new Error('APP_PASSWORD 至少需要 12 個字元');
  }
  if (String(provided.sessionSecret).length < 32) {
    throw new Error('SESSION_SECRET 至少需要 32 個字元');
  }

  return {
    enabled: true,
    username: String(provided.username),
    password: String(provided.password),
    sessionSecret: String(provided.sessionSecret),
    secureCookies: provided.secureCookies ?? process.env.NODE_ENV === 'production',
  };
}

function cookieValue(req, name) {
  const prefix = `${name}=`;
  const cookie = (req.headers.cookie || '').split(';').map((part) => part.trim())
    .find((part) => part.startsWith(prefix));
  return cookie ? cookie.slice(prefix.length) : '';
}

function equalSecret(actual, expected) {
  const actualHash = crypto.createHash('sha256').update(String(actual)).digest();
  const expectedHash = crypto.createHash('sha256').update(String(expected)).digest();
  return crypto.timingSafeEqual(actualHash, expectedHash);
}

function createServer(options = {}) {
  const dbPath = options.dbPath || DEFAULT_DB_PATH;
  const auth = resolveAuthConfig(options.auth, options.requireAuth || process.env.NODE_ENV === 'production');
  const sessions = new Map();
  const loginAttempts = new Map();
  let writeQueue = Promise.resolve();
  ensureDb(dbPath);

  return http.createServer(async (req, res) => {
    let releaseWriteLock;
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' https://www.gstatic.com; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' https://*.googleapis.com https://*.firebaseio.com wss://*.firebaseio.com; base-uri 'self'; form-action 'self'",
    );

    try {
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const pathname = decodeURIComponent(url.pathname);
      const method = req.method || 'GET';

      if (!pathname.startsWith('/api/')) {
        if (method !== 'GET') throw new HttpError(405, '不支援的方法');
        if (pathname === '/favicon.ico') {
          res.writeHead(204);
          return res.end();
        }
        return serveStatic(pathname, res);
      }

      if (method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, { ok: true, service: 'Bookkeeping', time: new Date().toISOString() });
      }

      if (method === 'GET' && pathname === '/api/auth/status') {
        const [token, signature] = cookieValue(req, SESSION_COOKIE).split('.');
        const expectedSignature = token
          ? crypto.createHmac('sha256', auth.sessionSecret || '').update(token).digest('base64url')
          : '';
        const expiresAt = sessions.get(token);
        const authenticated = Boolean(
          auth.enabled
          && signature
          && equalSecret(signature, expectedSignature)
          && expiresAt
          && expiresAt > Date.now(),
        );
        if (expiresAt && expiresAt <= Date.now()) sessions.delete(token);
        return sendJson(res, 200, { required: auth.enabled, authenticated });
      }

      if (method === 'POST' && pathname === '/api/auth/login') {
        if (!auth.enabled) return sendJson(res, 404, { error: '找不到 API' });

        const clientKey = req.socket.remoteAddress || 'unknown';
        const now = Date.now();
        const attempt = loginAttempts.get(clientKey);
        if (attempt && now - attempt.startedAt < LOGIN_WINDOW_MS && attempt.count >= MAX_LOGIN_ATTEMPTS) {
          return sendJson(res, 429, { error: '登入嘗試次數過多，請稍後再試' });
        }

        const body = await readJsonBody(req);
        const usernameValid = equalSecret(body.username, auth.username);
        const passwordValid = equalSecret(body.password, auth.password);
        const valid = usernameValid && passwordValid;
        if (!valid) {
          const current = attempt && now - attempt.startedAt < LOGIN_WINDOW_MS
            ? attempt
            : { startedAt: now, count: 0 };
          current.count += 1;
          loginAttempts.set(clientKey, current);
          return sendJson(res, 401, { error: '帳號或密碼錯誤' });
        }

        loginAttempts.delete(clientKey);
        const token = crypto.randomBytes(32).toString('base64url');
        const expiresAt = now + SESSION_DURATION_MS;
        sessions.set(token, expiresAt);
        for (const [session, expiry] of sessions) {
          if (expiry <= now) sessions.delete(session);
        }
        const signature = crypto.createHmac('sha256', auth.sessionSecret).update(token).digest('base64url');
        const secure = auth.secureCookies ? '; Secure' : '';
        res.setHeader(
          'Set-Cookie',
          `${SESSION_COOKIE}=${token}.${signature}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_DURATION_MS / 1000}${secure}`,
        );
        return sendJson(res, 200, { ok: true });
      }

      if (method === 'POST' && pathname === '/api/auth/logout') {
        const token = cookieValue(req, SESSION_COOKIE).split('.')[0];
        if (token) sessions.delete(token);
        const secure = auth.secureCookies ? '; Secure' : '';
        res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`);
        return sendJson(res, 200, { ok: true });
      }

      if (auth.enabled) {
        const [token, signature] = cookieValue(req, SESSION_COOKIE).split('.');
        const expectedSignature = token
          ? crypto.createHmac('sha256', auth.sessionSecret).update(token).digest('base64url')
          : '';
        const expiry = token ? sessions.get(token) : null;
        if (
          !token
          || !signature
          || !equalSecret(signature, expectedSignature)
          || !expiry
          || expiry <= Date.now()
        ) {
          if (token && expiry && expiry <= Date.now()) sessions.delete(token);
          return sendJson(res, 401, { error: '請先登入' });
        }
      }

      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
        const previousWrite = writeQueue;
        writeQueue = new Promise((resolve) => {
          releaseWriteLock = resolve;
        });
        await previousWrite;
      }

      const data = loadDb(dbPath);
      const parts = pathname.split('/').filter(Boolean); // ['api', resource, id?]
      const resource = parts[1];
      const resourceId = parts[2] ? decodeURIComponent(parts[2]) : null;

      if (method === 'GET' && pathname === '/api/state') {
        return sendJson(res, 200, enrichState(data));
      }
      if (method === 'GET' && pathname === '/api/reports') {
        return sendJson(res, 200, monthSummary(data, validateMonth(url.searchParams.get('month'))));
      }
      if (method === 'GET' && pathname === '/api/export.csv') {
        const body = exportCsv(data);
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="bookkeeping.csv"',
          'Content-Length': Buffer.byteLength(body),
        });
        return res.end(body);
      }
      if (method === 'GET' && pathname === '/api/export.json') {
        const body = `${JSON.stringify(data, null, 2)}\n`;
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': 'attachment; filename="bookkeeping-backup.json"',
          'Content-Length': Buffer.byteLength(body),
        });
        return res.end(body);
      }

      if (method === 'POST' && pathname === '/api/import.json') {
        const body = await readJsonBody(req);
        if (!body || !Array.isArray(body.accounts) || !Array.isArray(body.transactions)) {
          throw new HttpError(400, '匯入檔案格式不正確');
        }
        const imported = {
          version: 1,
          settings: body.settings || { monthlyBudget: 30000, baseCurrency: 'TWD' },
          accounts: body.accounts,
          categories: Array.isArray(body.categories) ? body.categories : defaultCategories(),
          projects: Array.isArray(body.projects) ? body.projects : [],
          templates: Array.isArray(body.templates) ? body.templates : [],
          transactions: body.transactions,
        };
        saveDb(dbPath, imported);
        return sendJson(res, 200, enrichState(imported));
      }

      if (method === 'POST' && pathname === '/api/reset') {
        const body = await readJsonBody(req);
        const reset = seedData(body.mode === 'empty' ? 'empty' : 'demo');
        saveDb(dbPath, reset);
        return sendJson(res, 200, enrichState(reset));
      }

      if (method === 'PUT' && pathname === '/api/settings') {
        const body = await readJsonBody(req);
        data.settings = {
          ...data.settings,
          monthlyBudget: nonNegativeNumber(body.monthlyBudget ?? data.settings.monthlyBudget, '每月預算'),
          baseCurrency: 'TWD',
        };
        saveDb(dbPath, data);
        return sendJson(res, 200, enrichState(data));
      }

      const collections = {
        accounts: { items: data.accounts, normalize: (input, existing) => normalizeAccount(input, existing, data) },
        categories: { items: data.categories, normalize: (input, existing) => normalizeCategory(input, existing) },
        projects: { items: data.projects, normalize: (input, existing) => normalizeProject(input, existing) },
        templates: { items: data.templates, normalize: (input, existing) => normalizeTemplate(data, input, existing) },
        transactions: { items: data.transactions, normalize: (input, existing) => normalizeTransaction(data, input, existing) },
      };
      const collection = collections[resource];
      if (!collection) throw new HttpError(404, '找不到 API');

      if (method === 'GET' && !resourceId) {
        return sendJson(res, 200, collection.items);
      }

      if (method === 'POST' && !resourceId) {
        const body = await readJsonBody(req);
        const item = collection.normalize(body);
        collection.items.push(item);
        saveDb(dbPath, data);
        return sendJson(res, 201, item);
      }

      if ((method === 'PUT' || method === 'PATCH') && resourceId) {
        const index = collection.items.findIndex((item) => item.id === resourceId);
        if (index < 0) throw new HttpError(404, '找不到資料');
        const body = await readJsonBody(req);
        const item = collection.normalize(body, collection.items[index]);
        collection.items[index] = item;
        saveDb(dbPath, data);
        return sendJson(res, 200, item);
      }

      if (method === 'DELETE' && resourceId) {
        const index = collection.items.findIndex((item) => item.id === resourceId);
        if (index < 0) throw new HttpError(404, '找不到資料');
        if (resource === 'accounts' && data.transactions.some(
          (tx) => tx.accountId === resourceId || tx.toAccountId === resourceId,
        )) {
          throw new HttpError(409, '此帳戶已有交易紀錄，不能刪除');
        }
        if (resource === 'categories' && data.transactions.some((tx) => tx.categoryId === resourceId)) {
          throw new HttpError(409, '此分類已有交易紀錄，不能刪除');
        }
        if (resource === 'projects' && data.transactions.some((tx) => tx.projectId === resourceId)) {
          throw new HttpError(409, '此專案已有交易紀錄，不能刪除');
        }
        const [removed] = collection.items.splice(index, 1);
        saveDb(dbPath, data);
        return sendJson(res, 200, { ok: true, removed });
      }

      throw new HttpError(405, '不支援的方法');
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500;
      if (status >= 500) console.error(error);
      return sendJson(res, status, { error: error.message || '伺服器錯誤' });
    } finally {
      if (releaseWriteLock) releaseWriteLock();
    }
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '127.0.0.1';
  const isLoopback = ['127.0.0.1', '::1', 'localhost'].includes(host);
  const server = createServer({ requireAuth: !isLoopback || process.env.NODE_ENV === 'production' });
  server.listen(port, host, () => {
    console.log(`Bookkeeping 已啟動：http://${host}:${port}`);
    console.log(`資料檔案：${DEFAULT_DB_PATH}`);
  });
}

module.exports = { createServer, seedData, monthSummary, enrichState };
