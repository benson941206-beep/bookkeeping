import { initializeApp } from 'https://www.gstatic.com/firebasejs/12.11.0/firebase-app.js';
import {
  createUserWithEmailAndPassword,
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
} from 'https://www.gstatic.com/firebasejs/12.11.0/firebase-auth.js';
import {
  doc,
  getDoc,
  getFirestore,
  runTransaction,
} from 'https://www.gstatic.com/firebasejs/12.11.0/firebase-firestore.js';

const MAX_DOCUMENT_BYTES = 900_000;
const transactionTypes = new Set(['expense', 'income', 'transfer']);
const accountTypes = new Set(['cash', 'bank', 'credit', 'ewallet', 'investment', 'other']);
const firebaseConfig = window.BOOKKEEPING_FIREBASE_CONFIG || {};
const configured = ['apiKey', 'authDomain', 'projectId', 'appId']
  .every((key) => firebaseConfig[key] && !firebaseConfig[key].startsWith('YOUR_'));
const app = configured ? initializeApp(firebaseConfig) : null;
const auth = app ? getAuth(app) : null;
const db = app ? getFirestore(app) : null;
let authReady;
let pendingRead;

if (auth) {
  authReady = new Promise((resolve) => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      unsubscribe();
      resolve(user);
    });
  });
}

class StoreError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function assertConfigured() {
  if (!configured) {
    throw new StoreError('請先在 public/firebase-config.js 填入 Firebase 網頁應用程式設定。', 503);
  }
}

function currentUser() {
  assertConfigured();
  return auth.currentUser;
}

async function signedInUser() {
  assertConfigured();
  await authReady;
  const user = currentUser();
  if (!user) throw new StoreError('請先登入', 401);
  return user;
}

function roundMoney(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function id(prefix) {
  return `${prefix}_${crypto.randomUUID()}`;
}

function dateString(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function daysAgo(days) {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return dateString(date);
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
    const now = new Date().toISOString();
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
      createdAt: now,
      updatedAt: now,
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

function normalizeState(data = {}) {
  return {
    version: 1,
    settings: data.settings || { monthlyBudget: 30000, baseCurrency: 'TWD' },
    accounts: Array.isArray(data.accounts) ? data.accounts : [],
    categories: Array.isArray(data.categories) ? data.categories : defaultCategories(),
    projects: Array.isArray(data.projects) ? data.projects : [],
    templates: Array.isArray(data.templates) ? data.templates : [],
    transactions: Array.isArray(data.transactions) ? data.transactions : [],
  };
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
  const total = (items, type) => roundMoney(items
    .filter((tx) => tx.type === type)
    .reduce((sum, tx) => sum + Number(tx.baseAmount || 0), 0));
  const group = (keyFn) => {
    const totals = new Map();
    for (const tx of transactions.filter((item) => item.type === 'expense')) {
      const keys = keyFn(tx);
      for (const key of Array.isArray(keys) ? keys : [keys]) {
        if (key) totals.set(key, roundMoney((totals.get(key) || 0) + Number(tx.baseAmount || 0)));
      }
    }
    return [...totals.entries()].map(([key, amount]) => ({ key, total: amount }))
      .sort((a, b) => b.total - a.total);
  };
  const [year, monthNumber] = month.split('-').map(Number);
  const trend = [];
  for (let offset = 5; offset >= 0; offset -= 1) {
    const date = new Date(year, monthNumber - 1 - offset, 1);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    const items = data.transactions.filter((tx) => tx.date.startsWith(key));
    trend.push({ month: key, income: total(items, 'income'), expense: total(items, 'expense') });
  }
  const income = total(transactions, 'income');
  const expense = total(transactions, 'expense');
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

function cleanString(value, maxLength = 120) {
  return String(value ?? '').trim().slice(0, maxLength);
}

function cleanTags(value) {
  const raw = Array.isArray(value) ? value : String(value || '').split(/[,，、]/);
  return [...new Set(raw.map((tag) => cleanString(tag, 30)).filter(Boolean))].slice(0, 12);
}

function positiveNumber(value, field) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) throw new StoreError(`${field} 必須大於 0`);
  return roundMoney(number);
}

function nonNegativeNumber(value, field) {
  const number = Number(value || 0);
  if (!Number.isFinite(number) || number < 0) throw new StoreError(`${field} 不能小於 0`);
  return roundMoney(number);
}

function validateDate(value) {
  const date = cleanString(value, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) throw new StoreError('日期格式必須是 YYYY-MM-DD');
  const [, year, month, day] = match.map(Number);
  const parsed = new Date(year, month - 1, day);
  if (
    parsed.getFullYear() !== year
    || parsed.getMonth() !== month - 1
    || parsed.getDate() !== day
  ) throw new StoreError('日期不正確');
  return date;
}

function findRequired(items, itemId, label) {
  const item = items.find((entry) => entry.id === itemId);
  if (!item) throw new StoreError(`${label}不存在`);
  return item;
}

function normalizeAccount(input, existing = {}, data) {
  const name = cleanString(input.name ?? existing.name, 60);
  if (!name) throw new StoreError('帳戶名稱不能空白');
  const type = cleanString(input.type ?? existing.type ?? 'cash', 20);
  if (!accountTypes.has(type)) throw new StoreError('帳戶類型不正確');
  const rateToTWD = Number(input.rateToTWD ?? existing.rateToTWD ?? 1);
  if (!Number.isFinite(rateToTWD) || rateToTWD <= 0) throw new StoreError('匯率必須大於 0');
  const initialBalance = Number(existing.id
    ? existing.initialBalance ?? 0
    : input.initialBalance ?? 0);
  if (
    existing.id
    && input.initialBalance !== undefined
    && Number(input.initialBalance) !== initialBalance
  ) throw new StoreError('初始餘額建立後不可修改，請使用調整目前金額');
  let balanceAdjustment = Number(existing.balanceAdjustment || 0);
  if (input.currentBalance !== undefined) {
    if (!existing.id) throw new StoreError('請先建立帳戶，再調整目前金額');
    const targetBalance = Number(input.currentBalance);
    if (!Number.isFinite(targetBalance)) throw new StoreError('目前金額必須是有效數字');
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
  if (!name) throw new StoreError('分類名稱不能空白');
  const type = cleanString(input.type ?? existing.type ?? 'expense', 20);
  if (!['expense', 'income'].includes(type)) throw new StoreError('分類類型不正確');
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
  if (!name) throw new StoreError('專案名稱不能空白');
  const startDateValue = input.startDate ?? existing.startDate ?? '';
  const endDateValue = input.endDate ?? existing.endDate ?? '';
  const startDate = startDateValue ? validateDate(startDateValue) : null;
  const endDate = endDateValue ? validateDate(endDateValue) : null;
  const recurring = input.recurring ?? existing.recurring ?? false;
  if (typeof recurring !== 'boolean') throw new StoreError('重複專案設定不正確');
  if (recurring && !startDate) throw new StoreError('重複專案必須設定開始日期');
  if (endDate && !startDate) throw new StoreError('設定結束日期時必須設定開始日期');
  if (startDate && endDate && endDate < startDate) {
    throw new StoreError('結束日期不可早於開始日期');
  }
  const period = cleanString(input.period ?? existing.period ?? 'monthly', 20);
  if (!['weekly', 'monthly', 'yearly'].includes(period)) {
    throw new StoreError('專案重複週期不正確');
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
  if (!transactionTypes.has(type)) throw new StoreError('交易類型不正確');
  const accountId = cleanString(input.accountId ?? existing.accountId, 80);
  const account = findRequired(data.accounts, accountId, '帳戶');
  const amount = positiveNumber(input.amount ?? existing.amount, '金額');
  const rateToTWD = Number(input.rateToTWD ?? existing.rateToTWD ?? account.rateToTWD ?? 1);
  if (!Number.isFinite(rateToTWD) || rateToTWD <= 0) throw new StoreError('匯率必須大於 0');
  let toAccountId = null;
  let toAmount = null;
  if (type === 'transfer') {
    toAccountId = cleanString(input.toAccountId ?? existing.toAccountId, 80);
    if (!toAccountId || toAccountId === accountId) {
      throw new StoreError('轉帳需要選擇不同的目標帳戶');
    }
    const toAccount = findRequired(data.accounts, toAccountId, '目標帳戶');
    toAmount = input.toAmount ?? existing.toAmount
      ? positiveNumber(input.toAmount ?? existing.toAmount, '轉入額')
      : roundMoney((amount * rateToTWD) / Number(toAccount.rateToTWD || 1));
  }
  let categoryId = cleanString(input.categoryId ?? existing.categoryId, 80) || null;
  if (type === 'transfer') categoryId = null;
  if (categoryId && findRequired(data.categories, categoryId, '分類').type !== type) {
    throw new StoreError('分類類型與交易類型不一致');
  }
  const projectId = cleanString(input.projectId ?? existing.projectId, 80) || null;
  if (projectId) findRequired(data.projects, projectId, '專案');
  const now = new Date().toISOString();
  return {
    ...existing,
    id: existing.id || id('tx'),
    type,
    date: validateDate(input.date ?? existing.date ?? dateString(new Date())),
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
  if (!name) throw new StoreError('範本名稱不能空白');
  const tx = normalizeTransaction(data, {
    ...input,
    date: input.date || dateString(new Date()),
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
    ].map((value) => `"${String(value ?? '').replaceAll('"', '""')}"`).join(','));
  return `\uFEFF${header.map((value) => `"${value}"`).join(',')}\n${rows.join('\n')}\n`;
}

function parseBody(options) {
  if (!options.body) return {};
  return typeof options.body === 'string' ? JSON.parse(options.body) : options.body;
}

function cloudError(error) {
  const messages = {
    'auth/email-already-in-use': '這個 Email 已經註冊',
    'auth/invalid-credential': 'Email 或密碼錯誤',
    'auth/invalid-email': 'Email 格式不正確',
    'auth/weak-password': '密碼至少需要 6 個字元',
    'auth/too-many-requests': '登入嘗試次數過多，請稍後再試',
    'auth/operation-not-allowed': '請先在 Firebase Authentication 啟用 Email/Password 登入',
    'auth/network-request-failed': '網路連線失敗，請檢查網路後重試',
    'permission-denied': 'Firestore 權限被拒絕，請確認安全規則已設定',
    'resource-exhausted': '已達 Firebase 免費方案用量上限，請稍後再試',
  };
  if (error instanceof StoreError) return error;
  return new StoreError(messages[error.code] || error.message || 'Firebase 請求失敗', 500);
}

async function readData() {
  const user = await signedInUser();
  if (!pendingRead) {
    pendingRead = (async () => {
      const reference = doc(db, 'users', user.uid);
      let result;
      await runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(reference);
        if (snapshot.exists()) {
          result = normalizeState(snapshot.data());
          return;
        }
        result = seedData();
        transaction.set(reference, { ...result, updatedAt: new Date().toISOString() });
      });
      return result;
    })().finally(() => {
      pendingRead = null;
    });
  }
  return pendingRead;
}

async function updateData(mutator) {
  const user = await signedInUser();
  const reference = doc(db, 'users', user.uid);
  return runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(reference);
    const data = snapshot.exists() ? normalizeState(snapshot.data()) : seedData();
    const result = mutator(data);
    const serialized = JSON.stringify(data);
    if (new TextEncoder().encode(serialized).byteLength > MAX_DOCUMENT_BYTES) {
      throw new StoreError('帳本資料已接近 Firebase 單筆文件上限，請先匯出備份。', 413);
    }
    transaction.set(reference, { ...data, updatedAt: new Date().toISOString() });
    return result;
  });
}

async function mutateCollection(resource, resourceId, method, body) {
  return updateData((data) => {
    if (resource === 'settings' && method === 'PUT') {
      data.settings = {
        ...data.settings,
        monthlyBudget: nonNegativeNumber(body.monthlyBudget ?? data.settings.monthlyBudget, '每月預算'),
        baseCurrency: 'TWD',
      };
      return data.settings;
    }

    const definitions = {
      accounts: { items: data.accounts, normalize: (input, existing) => normalizeAccount(input, existing, data) },
      categories: { items: data.categories, normalize: normalizeCategory },
      projects: { items: data.projects, normalize: normalizeProject },
      templates: { items: data.templates, normalize: normalizeTemplate },
      transactions: { items: data.transactions, normalize: normalizeTransaction },
    };
    const collection = definitions[resource];
    if (!collection) throw new StoreError('找不到 API', 404);
    if (method === 'GET' && !resourceId) return collection.items;

    if (method === 'POST' && !resourceId) {
      const item = resource === 'templates' || resource === 'transactions'
        ? collection.normalize(data, body)
        : collection.normalize(body);
      collection.items.push(item);
      return item;
    }

    const index = collection.items.findIndex((item) => item.id === resourceId);
    if (index < 0) throw new StoreError('找不到資料', 404);
    if (method === 'PUT' || method === 'PATCH') {
      const item = resource === 'templates' || resource === 'transactions'
        ? collection.normalize(data, body, collection.items[index])
        : collection.normalize(body, collection.items[index]);
      collection.items[index] = item;
      return item;
    }
    if (method === 'DELETE') {
      if (resource === 'accounts' && data.transactions.some(
        (tx) => tx.accountId === resourceId || tx.toAccountId === resourceId,
      )) throw new StoreError('此帳戶已有交易紀錄，不能刪除', 409);
      if (resource === 'categories' && data.transactions.some((tx) => tx.categoryId === resourceId)) {
        throw new StoreError('此分類已有交易紀錄，不能刪除', 409);
      }
      if (resource === 'projects' && data.transactions.some((tx) => tx.projectId === resourceId)) {
        throw new StoreError('此專案已有交易紀錄，不能刪除', 409);
      }
      const [removed] = collection.items.splice(index, 1);
      return { ok: true, removed };
    }
    throw new StoreError('不支援的方法', 405);
  });
}

export async function api(path, options = {}) {
  try {
    assertConfigured();
    const url = new URL(path, window.location.href);
    const pathname = url.pathname;
    const method = options.method || 'GET';
    const body = parseBody(options);

    if (pathname === '/api/auth/status' && method === 'GET') {
      await authReady;
      return { required: true, authenticated: Boolean(currentUser()) };
    }
    if (pathname === '/api/auth/login' && method === 'POST') {
      await signInWithEmailAndPassword(auth, body.username, body.password);
      return { ok: true };
    }
    if (pathname === '/api/auth/register' && method === 'POST') {
      await createUserWithEmailAndPassword(auth, body.username, body.password);
      return { ok: true };
    }
    if (pathname === '/api/auth/logout' && method === 'POST') {
      await signOut(auth);
      return { ok: true };
    }
    if (pathname === '/api/state' && method === 'GET') return enrichState(await readData());
    if (pathname === '/api/reports' && method === 'GET') {
      const month = url.searchParams.get('month') || dateString(new Date()).slice(0, 7);
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new StoreError('月份格式不正確');
      return monthSummary(await readData(), month);
    }
    if (pathname === '/api/export.json' && method === 'GET') return readData();
    if (pathname === '/api/export.csv' && method === 'GET') return exportCsv(await readData());
    if (pathname === '/api/import.json' && method === 'POST') {
      let imported;
      try {
        imported = typeof options.body === 'string' ? JSON.parse(options.body) : body;
      } catch {
        throw new StoreError('JSON 格式不正確');
      }
      if (!imported || !Array.isArray(imported.accounts) || !Array.isArray(imported.transactions)) {
        throw new StoreError('匯入檔案格式不正確');
      }
      const normalized = normalizeState(imported);
      await updateData((data) => {
        Object.assign(data, normalized);
        return data;
      });
      return enrichState(normalized);
    }
    if (pathname === '/api/reset' && method === 'POST') {
      const reset = seedData(body.mode === 'empty' ? 'empty' : 'demo');
      await updateData((data) => {
        Object.assign(data, reset);
      });
      return enrichState(reset);
    }

    const parts = pathname.split('/').filter(Boolean).map(decodeURIComponent);
    if (parts[0] !== 'api' || !parts[1]) throw new StoreError('找不到 API', 404);
    const resourceId = parts[2] || null;
    const result = await mutateCollection(parts[1], resourceId, method, body);
    return method === 'GET' ? result : result;
  } catch (error) {
    throw cloudError(error);
  }
}
