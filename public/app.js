'use strict';

const state = {
  data: null,
  report: null,
  month: currentMonth(),
  selectedDate: today(),
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

function currentMonth() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function today() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function formatDateLabel(value) {
  const [year, month, day] = value.split('-').map(Number);
  return new Intl.DateTimeFormat('zh-TW', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    weekday: 'short',
  }).format(new Date(year, month - 1, day));
}

async function changeCalendarMonth(offset) {
  const [year, month] = state.month.split('-').map(Number);
  const next = new Date(year, month - 1 + offset, 1);
  const nextMonth = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`;
  const selectedDay = Number(state.selectedDate.slice(-2));
  const lastDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
  state.month = nextMonth;
  state.selectedDate = `${nextMonth}-${String(Math.min(selectedDay, lastDay)).padStart(2, '0')}`;
  renderCalendar();
  try {
    await loadData();
  } catch (error) {
    showToast(error.message, true);
  }
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function money(amount, currency = 'TWD') {
  const value = Number(amount || 0);
  if (currency === 'TWD') {
    return `NT$${value.toLocaleString('zh-TW', { maximumFractionDigits: value % 1 ? 2 : 0 })}`;
  }
  return `${currency} ${value.toLocaleString('zh-TW', { maximumFractionDigits: 2 })}`;
}

function calculateAmount(expression) {
  const normalized = expression.replaceAll('×', '*').replaceAll('÷', '/').replaceAll('−', '-');
  const tokens = [];
  let position = 0;
  while (position < normalized.length) {
    if (/\s/.test(normalized[position])) {
      position += 1;
      continue;
    }
    const number = normalized.slice(position).match(/^(?:\d+(?:\.\d*)?|\.\d+)/);
    if (number) {
      tokens.push(Number(number[0]));
      position += number[0].length;
      continue;
    }
    if ('+-*/'.includes(normalized[position])) {
      tokens.push(normalized[position]);
      position += 1;
      continue;
    }
    throw new Error('請輸入有效算式');
  }
  if (!tokens.length) throw new Error('請輸入金額');

  let index = 0;
  const parseFactor = () => {
    const token = tokens[index];
    if (token === '+' || token === '-') {
      index += 1;
      return (token === '-' ? -1 : 1) * parseFactor();
    }
    if (typeof token !== 'number') throw new Error('算式尚未完成');
    index += 1;
    return token;
  };
  const parseTerm = () => {
    let result = parseFactor();
    while (tokens[index] === '*' || tokens[index] === '/') {
      const operator = tokens[index];
      index += 1;
      const right = parseFactor();
      if (operator === '/' && right === 0) throw new Error('除數不可為 0');
      result = operator === '*' ? result * right : result / right;
    }
    return result;
  };
  const parseExpression = () => {
    let result = parseTerm();
    while (tokens[index] === '+' || tokens[index] === '-') {
      const operator = tokens[index];
      index += 1;
      const right = parseTerm();
      result = operator === '+' ? result + right : result - right;
    }
    return result;
  };

  const result = parseExpression();
  if (index !== tokens.length || !Number.isFinite(result)) throw new Error('請輸入有效算式');
  return result;
}

function updateAmountCalculation() {
  const expression = $('#transactionForm').elements.amount.value.trim();
  const output = $('#amountCalculationResult');
  if (!expression) {
    output.textContent = '輸入金額或使用下方鍵盤';
    return;
  }
  try {
    output.textContent = `計算結果：${money(calculateAmount(expression))}`;
  } catch (error) {
    output.textContent = error.message;
  }
}

function accountById(id) {
  return state.data?.accounts.find((item) => item.id === id);
}
function categoryById(id) {
  return state.data?.categories.find((item) => item.id === id);
}
function projectById(id) {
  return state.data?.projects.find((item) => item.id === id);
}

function dateToUtc(value) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? null : date;
}

function utcDateString(date) {
  return date.toISOString().slice(0, 10);
}

function addProjectCycles(date, period, count) {
  const result = new Date(date);
  if (period === 'weekly') {
    result.setUTCDate(result.getUTCDate() + count * 7);
  } else if (period === 'monthly') {
    const targetMonth = result.getUTCMonth() + count;
    const target = new Date(Date.UTC(result.getUTCFullYear(), targetMonth, 1));
    const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
    target.setUTCDate(Math.min(date.getUTCDate(), lastDay));
    return target;
  } else {
    const targetYear = result.getUTCFullYear() + count;
    const lastDay = new Date(Date.UTC(targetYear, result.getUTCMonth() + 1, 0)).getUTCDate();
    result.setUTCFullYear(targetYear, result.getUTCMonth(), Math.min(date.getUTCDate(), lastDay));
  }
  return result;
}

function projectPeriod(project) {
  const start = dateToUtc(project.startDate);
  const end = dateToUtc(project.endDate);
  if (!project.recurring && !start && !end && state.report?.month) {
    const [year, month] = state.report.month.split('-').map(Number);
    return {
      start: `${state.report.month}-01`,
      end: utcDateString(new Date(Date.UTC(year, month, 0))),
    };
  }
  if (!project.recurring || !start) {
    return { start: project.startDate || null, end: project.endDate || null };
  }

  const todayDate = dateToUtc(today());
  const effectiveDate = end && todayDate > end ? end : todayDate;
  let cycleCount;
  if (project.period === 'weekly') {
    cycleCount = Math.max(0, Math.floor((effectiveDate - start) / (7 * 86400000)));
  } else if (project.period === 'yearly') {
    cycleCount = Math.max(0, effectiveDate.getUTCFullYear() - start.getUTCFullYear());
    if (effectiveDate >= start && addProjectCycles(start, 'yearly', cycleCount) > effectiveDate) cycleCount -= 1;
  } else {
    cycleCount = Math.max(0, (effectiveDate.getUTCFullYear() - start.getUTCFullYear()) * 12
      + effectiveDate.getUTCMonth() - start.getUTCMonth());
    if (effectiveDate >= start && addProjectCycles(start, 'monthly', cycleCount) > effectiveDate) cycleCount -= 1;
  }

  const cycleStart = addProjectCycles(start, project.period, cycleCount);
  const nextCycleStart = addProjectCycles(start, project.period, cycleCount + 1);
  const cycleEnd = new Date(nextCycleStart);
  cycleEnd.setUTCDate(cycleEnd.getUTCDate() - 1);
  return {
    start: utcDateString(cycleStart),
    end: end && end < cycleEnd ? utcDateString(end) : utcDateString(cycleEnd),
  };
}

function projectSpent(project, period) {
  return state.data.transactions
    .filter((transaction) => transaction.projectId === project.id
      && transaction.type === 'expense'
      && (!period.start || transaction.date >= period.start)
      && (!period.end || transaction.date <= period.end))
    .reduce((sum, transaction) => sum + Number(transaction.baseAmount || 0), 0);
}

function showToast(message, isError = false) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.toggle('error', isError);
  toast.classList.add('show');
  window.setTimeout(() => toast.classList.remove('show'), 2800);
}

async function api(path, options = {}) {
  if (!window.bookkeepingApi) throw new Error('Firebase 尚未初始化');
  try {
    return await window.bookkeepingApi(path, options);
  } catch (error) {
    if (error.status === 401 && !path.startsWith('/api/auth/')) showLoginView();
    throw error;
  }
}

function showLoginView() {
  document.body.classList.remove('auth-checking', 'authenticated');
  document.body.classList.add('login-required');
  $('#loginScreen').hidden = false;
  $('#loginError').textContent = '';
}

function showAppView() {
  document.body.classList.remove('auth-checking', 'login-required');
  document.body.classList.add('authenticated');
  $('#loginScreen').hidden = true;
  $('#loginForm').reset();
}

function bindAuthEvents() {
  $('#loginForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = $('#loginSubmit');
    const payload = Object.fromEntries(new FormData(form));
    button.disabled = true;
    $('#loginError').textContent = '';
    try {
      await api('/api/auth/login', { method: 'POST', body: JSON.stringify(payload) });
      showAppView();
      $('#logoutButton').hidden = false;
      await loadData();
      startCloudSync();
    } catch (error) {
      if (document.body.classList.contains('authenticated')) {
        const banner = $('#connectionBanner');
        banner.textContent = `帳本讀取失敗：${error.message}`;
        banner.hidden = false;
        showToast(error.message, true);
      } else {
        $('#loginError').textContent = error.message;
      }
    } finally {
      button.disabled = false;
    }
  });

  $('#registerButton').addEventListener('click', async () => {
    const form = $('#loginForm');
    if (!form.reportValidity()) return;
    const button = $('#registerButton');
    const payload = Object.fromEntries(new FormData(form));
    button.disabled = true;
    $('#loginError').textContent = '';
    try {
      await api('/api/auth/register', { method: 'POST', body: JSON.stringify(payload) });
      showAppView();
      $('#logoutButton').hidden = false;
      await loadData();
      startCloudSync();
      showToast('帳號已建立');
    } catch (error) {
      if (document.body.classList.contains('authenticated')) {
        const banner = $('#connectionBanner');
        banner.textContent = `帳本讀取失敗：${error.message}`;
        banner.hidden = false;
        showToast(error.message, true);
      } else {
        $('#loginError').textContent = error.message;
      }
    } finally {
      button.disabled = false;
    }
  });

  $('#logoutButton').addEventListener('click', async () => {
    try {
      await api('/api/auth/logout', { method: 'POST' });
      state.data = null;
      state.report = null;
      showLoginView();
    } catch (error) {
      showToast(error.message, true);
    }
  });
}

function startCloudSync() {
  let syncInProgress = false;
  window.setInterval(async () => {
    const activeElement = document.activeElement;
    if (
      syncInProgress
      || !state.data
      || !document.body.classList.contains('authenticated')
      || document.hidden
      || document.querySelector('dialog[open]')
      || ['INPUT', 'SELECT', 'TEXTAREA'].includes(activeElement?.tagName)
    ) return;

    syncInProgress = true;
    try {
      await loadData();
    } catch (error) {
      showToast(`同步失敗：${error.message}`, true);
    } finally {
      syncInProgress = false;
    }
  }, 15000);
}

async function loadData() {
  const [data, report] = await Promise.all([
    api('/api/state'),
    api(`/api/reports?month=${encodeURIComponent(state.month)}`),
  ]);
  state.data = data;
  state.report = report;
  render();
}

function setView(view) {
  $$('.main-nav [data-view]').forEach((button) => {
    button.classList.toggle('active', button.dataset.view === view);
  });
  $$('.view').forEach((section) => {
    section.classList.toggle('active', section.id === `view-${view}`);
  });
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function barList(items, labelForKey, colorForKey = () => '#16a34a') {
  if (!items.length) return '<div class="empty-state">這個月還沒有支出紀錄</div>';
  const max = Math.max(...items.map((item) => item.total), 1);
  return items.map((item) => `
    <div>
      <div class="stack-item-head">
        <strong>${escapeHtml(labelForKey(item.key))}</strong>
        <span>${money(item.total)}</span>
      </div>
      <div class="mini-track">
        <div class="mini-bar" data-width="${Math.max(3, (item.total / max) * 100)}" style="background:${escapeHtml(colorForKey(item.key))}"></div>
      </div>
    </div>
  `).join('');
}

function applyBarWidths(root = document) {
  $$('[data-width]', root).forEach((element) => {
    element.style.width = `${Math.min(100, Number(element.dataset.width || 0))}%`;
  });
}

function renderCalendar() {
  const [year, month] = state.month.split('-').map(Number);
  const firstWeekday = new Date(year, month - 1, 1).getDay();
  const daysInMonth = new Date(year, month, 0).getDate();
  const cellCount = Math.ceil((firstWeekday + daysInMonth) / 7) * 7;
  const cells = Array.from({ length: firstWeekday }, () => (
    '<span class="calendar-empty" aria-hidden="true"></span>'
  ));
  const currentDate = today();
  const transactionTypesByDate = new Map();
  for (const transaction of state.data.transactions) {
    if (!transaction.date.startsWith(`${state.month}-`)) continue;
    if (!transactionTypesByDate.has(transaction.date)) {
      transactionTypesByDate.set(transaction.date, new Set());
    }
    transactionTypesByDate.get(transaction.date).add(transaction.type);
  }
  const typeLabels = { expense: '支出', income: '收入', transfer: '轉帳' };

  for (let day = 1; day <= daysInMonth; day += 1) {
    const date = `${state.month}-${String(day).padStart(2, '0')}`;
    const selected = date === state.selectedDate;
    const transactionTypes = transactionTypesByDate.get(date) || new Set();
    const markers = ['expense', 'income', 'transfer']
      .filter((type) => transactionTypes.has(type));
    const markerLabel = markers.length ? `，有${markers.map((type) => typeLabels[type]).join('、')}` : '';
    const classes = [
      'calendar-day',
      selected ? 'selected' : '',
      date === currentDate ? 'today' : '',
    ].filter(Boolean).join(' ');
    cells.push(`
      <button
        class="${classes}"
        type="button"
        data-calendar-date="${date}"
        aria-label="${year}年${month}月${day}日${date === currentDate ? '，今天' : ''}${markerLabel}"
        aria-pressed="${selected}"
      >
        <span class="calendar-day-number">${day}</span>
        <span class="calendar-day-markers" aria-hidden="true">
          ${markers.map((type) => `<span class="calendar-dot ${type}"></span>`).join('')}
        </span>
      </button>
    `);
  }

  while (cells.length < cellCount) {
    cells.push('<span class="calendar-empty" aria-hidden="true"></span>');
  }

  $('#calendarMonthLabel').textContent = `${year} 年 ${month} 月`;
  $('#selectedDateLabel').textContent = formatDateLabel(state.selectedDate);
  $('#calendarGrid').innerHTML = cells.join('');
}

function transactionHtml(tx) {
  const category = categoryById(tx.categoryId);
  const account = accountById(tx.accountId);
  const toAccount = accountById(tx.toAccountId);
  const icon = tx.type === 'transfer' ? '⇄' : category?.icon || '🧾';
  const title = tx.merchant || (tx.type === 'transfer' ? '帳戶轉帳' : category?.name || '未命名交易');
  const accountLabels = tx.type === 'transfer'
    ? [account?.name || '未知帳戶', toAccount?.name || '未知帳戶']
    : [account?.name || '未知帳戶'];
  const amountLabel = tx.type === 'income'
    ? `+ ${money(tx.amount, tx.currency)}`
    : tx.type === 'expense'
      ? `− ${money(tx.amount, tx.currency)}`
      : `⇄ ${money(tx.amount, tx.currency)}`;
  const accountBubbles = accountLabels.map((label) => (
    `<span class="transaction-account">${escapeHtml(label)}</span>`
  )).join(tx.type === 'transfer' ? '<span class="transaction-account-arrow" aria-hidden="true">→</span>' : '');
  return `
    <button class="transaction-item" type="button" data-edit-transaction="${escapeHtml(tx.id)}">
      <span class="transaction-icon">${escapeHtml(icon)}</span>
      <span class="transaction-title">${escapeHtml(title)}</span>
      <span class="transaction-side ${tx.type === 'transfer' ? 'transfer-side' : ''}">
        <span class="transaction-amount ${escapeHtml(tx.type)}">${escapeHtml(amountLabel)}</span>
        <span class="transaction-accounts ${tx.type === 'transfer' ? 'transfer-accounts' : ''}">${accountBubbles}</span>
      </span>
    </button>
  `;
}

function renderTransactions() {
  const dailyTransactions = state.data.transactions.filter((tx) => tx.date === state.selectedDate);
  $('#dayTransactions').innerHTML = dailyTransactions.length
    ? dailyTransactions.map(transactionHtml).join('')
    : '<div class="empty-state">當天還沒有紀錄，點「記一筆」開始吧</div>';

  const query = $('#searchInput').value.trim().toLowerCase();
  const type = $('#typeFilter').value;
  const accountId = $('#accountFilter').value;
  const projectId = $('#projectFilter').value;
  const filtered = state.data.transactions.filter((tx) => {
    if (!tx.date.startsWith(state.month)) return false;
    if (type && tx.type !== type) return false;
    if (accountId && tx.accountId !== accountId && tx.toAccountId !== accountId) return false;
    if (projectId && tx.projectId !== projectId) return false;
    if (!query) return true;
    const haystack = [
      tx.merchant, tx.note, categoryById(tx.categoryId)?.name,
      projectById(tx.projectId)?.name, accountById(tx.accountId)?.name,
      ...(tx.tags || []),
    ].join(' ').toLowerCase();
    return haystack.includes(query);
  });

  $('#transactionCountText').textContent = `${state.month} 共 ${filtered.length} 筆`;
  if (!filtered.length) {
    $('#allTransactions').innerHTML = '<div class="empty-state">找不到符合條件的紀錄</div>';
    return;
  }

  $('#allTransactions').innerHTML = filtered.map(transactionHtml).join('');
}

function renderProjects() {
  const html = state.data.projects.length ? state.data.projects.map((project) => {
    const period = projectPeriod(project);
    const spent = projectSpent(project, period);
    const percent = project.budget > 0 ? Math.min(100, (spent / project.budget) * 100) : 0;
    const cadenceLabel = project.recurring
      ? { weekly: '每週重複', monthly: '每月重複', yearly: '每年重複' }[project.period] || '重複專案'
      : '專案期間';
    const dateLabel = period.start || period.end
      ? `${period.start || '不限起日'} ～ ${period.end || '不限迄日'}`
      : '未設定期間';
    return `
      <div>
        <div class="stack-item-head">
          <strong>${escapeHtml(project.icon)} ${escapeHtml(project.name)}</strong>
          <span>${money(spent)}${project.budget ? ` / ${money(project.budget)}` : ''}</span>
        </div>
        <small class="muted">${escapeHtml(cadenceLabel)} · ${escapeHtml(dateLabel)}</small>
        <div class="mini-track"><div class="mini-bar" data-width="${percent}" style="background:${escapeHtml(project.color)}"></div></div>
      </div>
    `;
  }).join('') : '<div class="empty-state">還沒有專案</div>';
  $('#projectSummary').innerHTML = html;
  $('#projectList').innerHTML = state.data.projects.length ? state.data.projects.map((project) => `
    <button class="chip" type="button" data-edit-project="${escapeHtml(project.id)}">
      ${escapeHtml(project.icon)} ${escapeHtml(project.name)}
      <small>${project.recurring ? ({ weekly: '每週', monthly: '每月', yearly: '每年' }[project.period] || '重複') : '單次'}
        · ${project.budget ? `預算 ${money(project.budget)}` : '未設預算'}</small>
    </button>
  `).join('') : '<div class="empty-state">還沒有專案</div>';
}

function renderAccounts() {
  const typeLabel = {
    cash: '現金', bank: '銀行', credit: '信用卡',
    ewallet: '電子票證／錢包', investment: '投資', other: '其他',
  };
  $('#accountList').innerHTML = state.data.accounts.map((account) => `
    <button class="account-card" type="button" data-edit-account="${escapeHtml(account.id)}">
      <span class="account-icon">${escapeHtml(account.icon)}</span>
      <span class="account-info">
        <strong>${escapeHtml(account.name)}</strong>
        <small>${escapeHtml(typeLabel[account.type] || account.type)} · ${escapeHtml(account.currency)}</small>
      </span>
      <span class="account-balance">
        <strong>${money(account.balance, account.currency)}</strong>
        ${account.currency !== 'TWD' ? `<small>約 ${money(account.balanceInTWD)}</small>` : ''}
        ${account.type === 'credit' ? `<small>可用 ${money(account.availableCredit, account.currency)} / ${money(account.creditLimit, account.currency)}</small>` : ''}
      </span>
    </button>
  `).join('');
}

function renderReports() {
  $('#reportCategories').innerHTML = barList(
    state.report.byCategory,
    (key) => `${categoryById(key)?.icon || '🧾'} ${categoryById(key)?.name || '未分類'}`,
    (key) => categoryById(key)?.color || '#16a34a',
  );
  $('#reportProjects').innerHTML = barList(
    state.report.byProject,
    (key) => `${projectById(key)?.icon || '📌'} ${projectById(key)?.name || '未指定專案'}`,
    (key) => projectById(key)?.color || '#06b6d4',
  );
  $('#reportAccounts').innerHTML = barList(
    state.report.byAccount,
    (key) => `${accountById(key)?.icon || '👛'} ${accountById(key)?.name || '未知帳戶'}`,
    (key) => accountById(key)?.color || '#16a34a',
  );
  $('#reportTags').innerHTML = barList(state.report.byTag, (key) => `#${key}`, () => '#f97316');

  const max = Math.max(...state.report.trend.flatMap((item) => [item.income, item.expense]), 1);
  $('#trendChart').innerHTML = state.report.trend.map((item) => `
    <div class="trend-month">
      <div class="trend-bars" title="${escapeHtml(item.month)} 收入 ${money(item.income)}，支出 ${money(item.expense)}">
        <div class="trend-bar income" data-height="${Math.max(2, (item.income / max) * 100)}"></div>
        <div class="trend-bar expense" data-height="${Math.max(2, (item.expense / max) * 100)}"></div>
      </div>
      <span>${escapeHtml(item.month.slice(5))} 月</span>
    </div>
  `).join('');
  $$('[data-height]').forEach((element) => {
    element.style.height = `${element.dataset.height}%`;
  });
}

function fillSelect(select, items, { includeEmpty = false, emptyLabel = '不指定', selected = '' } = {}) {
  const options = [];
  if (includeEmpty) options.push(`<option value="">${escapeHtml(emptyLabel)}</option>`);
  options.push(...items.map((item) => `
    <option value="${escapeHtml(item.id)}" ${item.id === selected ? 'selected' : ''}>
      ${escapeHtml(item.icon || '')} ${escapeHtml(item.name)}
    </option>
  `));
  select.innerHTML = options.join('');
}

function renderFormOptions() {
  const form = $('#transactionForm');
  fillSelect(form.elements.accountId, state.data.accounts, { selected: form.elements.accountId.value });
  fillSelect(form.elements.toAccountId, state.data.accounts, { selected: form.elements.toAccountId.value });
  fillSelect(form.elements.projectId, state.data.projects, {
    includeEmpty: true, selected: form.elements.projectId.value,
  });
  updateCategoryOptions();

  const accountFilter = $('#accountFilter');
  const selectedAccount = accountFilter.value;
  accountFilter.innerHTML = '<option value="">全部帳戶</option>' + state.data.accounts.map((account) => `
    <option value="${escapeHtml(account.id)}" ${account.id === selectedAccount ? 'selected' : ''}>
      ${escapeHtml(account.icon)} ${escapeHtml(account.name)}
    </option>
  `).join('');

  const projectFilter = $('#projectFilter');
  const selectedProject = projectFilter.value;
  projectFilter.innerHTML = '<option value="">全部專案</option>' + state.data.projects.map((project) => `
    <option value="${escapeHtml(project.id)}" ${project.id === selectedProject ? 'selected' : ''}>
      ${escapeHtml(project.icon)} ${escapeHtml(project.name)}
    </option>
  `).join('');
}

function updateCategoryOptions(selected = '') {
  const form = $('#transactionForm');
  const type = form.elements.type.value;
  const categories = state.data.categories.filter((category) => category.type === type);
  fillSelect(form.elements.categoryId, categories, {
    includeEmpty: true,
    emptyLabel: '未分類',
    selected: selected || form.elements.categoryId.value,
  });
}

function render() {
  if (!state.data || !state.report) return;
  renderCalendar();
  $('#netWorth').textContent = money(state.data.netWorthInTWD);
  $('#monthIncome').textContent = money(state.report.income);
  $('#monthExpense').textContent = money(state.report.expense);
  $('#monthBalance').textContent = money(state.report.balance);
  $('#budgetRemaining').textContent = money(state.report.budgetRemaining);
  $('#budgetText').textContent = state.report.monthlyBudget
    ? `已花 ${money(state.report.expense)} / ${money(state.report.monthlyBudget)}`
    : '尚未設定每月預算';
  $('#budgetPercent').textContent = `${Math.round(state.report.budgetUsedPercent)}%`;
  const progress = $('#budgetProgress');
  progress.style.width = `${Math.min(100, state.report.budgetUsedPercent)}%`;
  progress.classList.toggle('over', state.report.budgetUsedPercent > 100);

  $('#categorySummary').innerHTML = barList(
    state.report.byCategory.slice(0, 5),
    (key) => `${categoryById(key)?.icon || '🧾'} ${categoryById(key)?.name || '未分類'}`,
    (key) => categoryById(key)?.color || '#16a34a',
  );
  $('#categoryList').innerHTML = state.data.categories.map((category) => `
    <span class="chip static-chip">${escapeHtml(category.icon)} ${escapeHtml(category.name)}<small>${category.type === 'income' ? '收入' : '支出'}</small></span>
  `).join('');
  $('#settingsForm').elements.monthlyBudget.value = state.data.settings.monthlyBudget || 0;

  renderFormOptions();
  renderProjects();
  renderAccounts();
  renderReports();
  renderTransactions();
  applyBarWidths();
}

function setTransactionType(type) {
  const form = $('#transactionForm');
  form.elements.type.value = type;
  $$('[data-tx-type]').forEach((button) => {
    button.classList.toggle('active', button.dataset.txType === type);
  });
  const isTransfer = type === 'transfer';
  $('#toAccountField').hidden = !isTransfer;
  $('#toAmountField').hidden = !isTransfer;
  $('#categoryField').hidden = isTransfer;
  $('#accountLabel').textContent = isTransfer ? '轉出帳戶' : '帳戶';
  if (state.data) updateCategoryOptions();
}

function openTransactionDialog(tx = null) {
  const form = $('#transactionForm');
  form.reset();
  const source = tx || {};
  $('#transactionDialogTitle').textContent = tx ? '編輯交易' : '記一筆';
  form.elements.id.value = tx?.id || '';
  form.elements.amount.value = source.amount || '';
  updateAmountCalculation();
  form.elements.date.value = tx?.date || state.selectedDate;
  form.elements.merchant.value = source.merchant || '';
  form.elements.tags.value = (source.tags || []).join(', ');
  form.elements.note.value = source.note || '';
  form.elements.rateToTWD.value = source.rateToTWD || accountById(source.accountId)?.rateToTWD || 1;
  form.elements.toAmount.value = source.toAmount || '';
  renderFormOptions();
  if (source.accountId) form.elements.accountId.value = source.accountId;
  if (source.toAccountId) form.elements.toAccountId.value = source.toAccountId;
  if (source.projectId) form.elements.projectId.value = source.projectId;
  setTransactionType(source.type || 'expense');
  if (source.categoryId) form.elements.categoryId.value = source.categoryId;
  $('#deleteTransactionButton').hidden = !tx;
  $('#transactionDialog').showModal();
  window.setTimeout(() => {
    form.elements.amount.focus();
    form.elements.amount.setSelectionRange(form.elements.amount.value.length, form.elements.amount.value.length);
  }, 50);
}

function openAccountDialog(account = null) {
  const form = $('#accountForm');
  form.reset();
  $('#accountDialogTitle').textContent = account ? '編輯帳戶' : '新增帳戶';
  form.elements.id.value = account?.id || '';
  form.elements.name.value = account?.name || '';
  form.elements.type.value = account?.type || 'cash';
  form.elements.currency.value = account?.currency || 'TWD';
  form.elements.initialBalance.value = account?.initialBalance ?? 0;
  form.elements.initialBalance.disabled = Boolean(account);
  form.elements.currentBalance.value = account?.balance ?? '';
  form.elements.currentBalance.disabled = !account;
  form.elements.currentBalance.required = Boolean(account);
  $('#currentBalanceField').hidden = !account;
  form.elements.rateToTWD.value = account?.rateToTWD ?? 1;
  form.elements.creditLimit.value = account?.creditLimit ?? 0;
  form.elements.icon.value = account?.icon || '💵';
  form.elements.color.value = account?.color || '#22c55e';
  $('#deleteAccountButton').hidden = !account;
  $('#accountDialog').showModal();
}

function openProjectDialog(project = null) {
  const form = $('#projectForm');
  form.reset();
  $('#projectDialogTitle').textContent = project ? '編輯專案' : '新增專案';
  form.elements.id.value = project?.id || '';
  form.elements.name.value = project?.name || '';
  form.elements.budget.value = project?.budget ?? 0;
  form.elements.icon.value = project?.icon || '📌';
  form.elements.color.value = project?.color || '#06b6d4';
  form.elements.startDate.value = project ? project.startDate || '' : today();
  form.elements.endDate.value = project?.endDate || '';
  form.elements.recurring.checked = Boolean(project?.recurring);
  form.elements.period.value = project?.period || 'monthly';
  $('#projectPeriodField').hidden = !form.elements.recurring.checked;
  $('#deleteProjectButton').hidden = !project;
  $('#projectDialog').showModal();
}

function formPayload(form) {
  return Object.fromEntries(new FormData(form).entries());
}

async function handleSubmit(event, action, successMessage) {
  event.preventDefault();
  try {
    await action();
    event.target.closest('dialog')?.close();
    await loadData();
    showToast(successMessage);
  } catch (error) {
    showToast(error.message, true);
  }
}

function bindEvents() {
  $$('.main-nav [data-view]').forEach((button) => {
    button.addEventListener('click', () => setView(button.dataset.view));
  });
  document.addEventListener('click', (event) => {
    const goView = event.target.closest('[data-go-view]');
    if (goView) setView(goView.dataset.goView);

    const add = event.target.closest('[data-add-transaction]');
    if (add) openTransactionDialog();

    const close = event.target.closest('[data-close-dialog]');
    if (close) close.closest('dialog')?.close();

    const txButton = event.target.closest('[data-edit-transaction]');
    if (txButton) {
      const tx = state.data.transactions.find((item) => item.id === txButton.dataset.editTransaction);
      if (tx) openTransactionDialog(tx);
    }

    const accountButton = event.target.closest('[data-edit-account]');
    if (accountButton) openAccountDialog(accountById(accountButton.dataset.editAccount));

    const projectButton = event.target.closest('[data-edit-project]');
    if (projectButton) openProjectDialog(projectById(projectButton.dataset.editProject));
  });

  $('#amountCalculator').addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    const input = $('#transactionForm').elements.amount;
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? input.value.length;
    const action = button.dataset.calculatorAction;

    if (action === 'clear') {
      input.value = '';
      input.setSelectionRange(0, 0);
      input.focus({ preventScroll: true });
    } else if (action === 'backspace') {
      const deleteStart = start === end ? Math.max(0, start - 1) : start;
      input.setRangeText('', deleteStart, end, 'end');
      input.focus({ preventScroll: true });
    } else if (action === 'equals') {
      try {
        const result = calculateAmount(input.value);
        input.value = String(Math.round((result + Number.EPSILON) * 100) / 100);
        input.setSelectionRange(input.value.length, input.value.length);
        input.focus({ preventScroll: true });
      } catch (error) {
        $('#amountCalculationResult').textContent = error.message;
        return;
      }
    } else {
      const key = button.dataset.calculatorKey;
      if (key === '.') {
        const currentNumber = input.value.slice(0, start).split(/[+\-*/×÷−]/).pop();
        if (currentNumber.includes('.')) return;
        input.setRangeText(currentNumber ? '.' : '0.', start, end, 'end');
      } else {
        input.setRangeText(key, start, end, 'end');
      }
      input.focus({ preventScroll: true });
    }
    updateAmountCalculation();
  });
  $('#transactionForm').elements.amount.addEventListener('input', updateAmountCalculation);

  $('#calendarPrevButton').addEventListener('click', () => changeCalendarMonth(-1));
  $('#calendarNextButton').addEventListener('click', () => changeCalendarMonth(1));
  $('#calendarGrid').addEventListener('click', (event) => {
    const dayButton = event.target.closest('[data-calendar-date]');
    if (!dayButton) return;
    state.selectedDate = dayButton.dataset.calendarDate;
    renderCalendar();
    renderTransactions();
  });

  ['searchInput', 'typeFilter', 'accountFilter', 'projectFilter'].forEach((id) => {
    $(`#${id}`).addEventListener('input', renderTransactions);
    $(`#${id}`).addEventListener('change', renderTransactions);
  });

  $('#navAddButton').addEventListener('click', () => openTransactionDialog());
  $('#addAccountButton').addEventListener('click', () => openAccountDialog());
  $('#addProjectButton').addEventListener('click', () => openProjectDialog());
  $('#addCategoryButton').addEventListener('click', () => {
    $('#categoryForm').reset();
    $('#categoryDialog').showModal();
  });
  $('#openBudgetButton').addEventListener('click', () => $('#budgetDialog').showModal());
  $('#importButton').addEventListener('click', () => $('#importInput').click());

  $$('[data-tx-type]').forEach((button) => {
    button.addEventListener('click', () => setTransactionType(button.dataset.txType));
  });

  $('#transactionForm').elements.accountId.addEventListener('change', (event) => {
    const account = accountById(event.target.value);
    if (account) $('#transactionForm').elements.rateToTWD.value = account.rateToTWD || 1;
  });

  $('#transactionForm').addEventListener('submit', (event) => {
    let amount;
    try {
      amount = calculateAmount(event.target.elements.amount.value);
      if (amount <= 0) throw new Error('金額必須大於 0');
    } catch (error) {
      event.preventDefault();
      showToast(error.message, true);
      return;
    }
    const payload = formPayload(event.target);
    const id = payload.id;
    delete payload.id;
    payload.amount = Math.round((amount + Number.EPSILON) * 100) / 100;
    payload.rateToTWD = Number(payload.rateToTWD || 1);
    payload.toAmount = payload.toAmount ? Number(payload.toAmount) : null;
    if (payload.type !== 'transfer') {
      payload.toAccountId = null;
      payload.toAmount = null;
    }
    handleSubmit(event, () => api(id ? `/api/transactions/${encodeURIComponent(id)}` : '/api/transactions', {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    }), id ? '交易已更新' : '已記好一筆');
  });

  $('#deleteTransactionButton').addEventListener('click', async () => {
    const id = $('#transactionForm').elements.id.value;
    if (!id || !window.confirm('確定要刪除這筆交易嗎？')) return;
    try {
      await api(`/api/transactions/${encodeURIComponent(id)}`, { method: 'DELETE' });
      $('#transactionDialog').close();
      await loadData();
      showToast('交易已刪除');
    } catch (error) { showToast(error.message, true); }
  });

  $('#accountForm').addEventListener('submit', (event) => {
    const payload = formPayload(event.target);
    const id = payload.id;
    delete payload.id;
    if (payload.initialBalance !== undefined) {
      payload.initialBalance = Number(payload.initialBalance || 0);
    }
    if (payload.currentBalance !== undefined) {
      payload.currentBalance = Number(payload.currentBalance);
    }
    payload.rateToTWD = Number(payload.rateToTWD || 1);
    payload.creditLimit = Number(payload.creditLimit || 0);
    handleSubmit(event, () => api(id ? `/api/accounts/${encodeURIComponent(id)}` : '/api/accounts', {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    }), id ? '帳戶已更新' : '帳戶已新增');
  });

  $('#deleteAccountButton').addEventListener('click', async () => {
    const id = $('#accountForm').elements.id.value;
    if (!id || !window.confirm('確定要刪除這個帳戶嗎？')) return;
    try {
      await api(`/api/accounts/${encodeURIComponent(id)}`, { method: 'DELETE' });
      $('#accountDialog').close();
      await loadData();
      showToast('帳戶已刪除');
    } catch (error) { showToast(error.message, true); }
  });

  $('#projectForm').addEventListener('submit', (event) => {
    const payload = formPayload(event.target);
    const id = payload.id;
    delete payload.id;
    payload.budget = Number(payload.budget || 0);
    payload.recurring = event.target.elements.recurring.checked;
    handleSubmit(event, () => api(id ? `/api/projects/${encodeURIComponent(id)}` : '/api/projects', {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(payload),
    }), id ? '專案已更新' : '專案已新增');
  });
  $('#projectForm').elements.recurring.addEventListener('change', (event) => {
    $('#projectPeriodField').hidden = !event.target.checked;
  });

  $('#deleteProjectButton').addEventListener('click', async () => {
    const id = $('#projectForm').elements.id.value;
    if (!id || !window.confirm('確定要刪除這個專案嗎？')) return;
    try {
      await api(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
      $('#projectDialog').close();
      await loadData();
      showToast('專案已刪除');
    } catch (error) { showToast(error.message, true); }
  });

  $('#categoryForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const payload = formPayload(event.target);
    payload.icon = payload.icon || '🏷️';
    try {
      await api('/api/categories', { method: 'POST', body: JSON.stringify(payload) });
      event.target.reset();
      await loadData();
      $('#categoryDialog').close();
      showToast('分類已新增');
    } catch (error) { showToast(error.message, true); }
  });

  $('#settingsForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const payload = formPayload(event.target);
    try {
      await api('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ monthlyBudget: Number(payload.monthlyBudget || 0) }),
      });
      await loadData();
      $('#budgetDialog').close();
      showToast('預算已儲存');
    } catch (error) { showToast(error.message, true); }
  });

  $('#importInput').addEventListener('change', async (event) => {
    const [file] = event.target.files;
    if (!file) return;
    if (!window.confirm('匯入會取代目前所有資料，確定要繼續嗎？')) {
      event.target.value = '';
      return;
    }
    try {
      const text = await file.text();
      await api('/api/import.json', { method: 'POST', body: text });
      await loadData();
      showToast('備份已匯入');
    } catch (error) {
      showToast(error.message, true);
    } finally {
      event.target.value = '';
    }
  });

  $('#exportJsonButton').addEventListener('click', async () => {
    try {
      const data = await api('/api/export.json');
      downloadFile('bookkeeping-backup.json', JSON.stringify(data, null, 2), 'application/json');
    } catch (error) {
      showToast(error.message, true);
    }
  });

  $('#exportCsvButton').addEventListener('click', async () => {
    try {
      const csv = await api('/api/export.csv');
      downloadFile('bookkeeping.csv', csv, 'text/csv;charset=utf-8');
    } catch (error) {
      showToast(error.message, true);
    }
  });

  $('#resetDemoButton').addEventListener('click', async () => {
    if (!window.confirm('還原範例資料會取代目前所有資料，確定嗎？')) return;
    try {
      await api('/api/reset', { method: 'POST', body: JSON.stringify({ mode: 'demo' }) });
      await loadData();
      showToast('已還原範例資料');
    } catch (error) { showToast(error.message, true); }
  });

  $('#resetEmptyButton').addEventListener('click', async () => {
    if (!window.confirm('清空後會保留預設帳戶、分類與專案，但交易紀錄會全部消失。確定嗎？')) return;
    try {
      await api('/api/reset', { method: 'POST', body: JSON.stringify({ mode: 'empty' }) });
      await loadData();
      showToast('交易紀錄已清空');
    } catch (error) { showToast(error.message, true); }
  });

  $('#themeButton').addEventListener('click', () => {
    const dark = document.body.classList.toggle('dark');
    localStorage.setItem('bookkeeping-theme', dark ? 'dark' : 'light');
    $('#themeButtonIcon').textContent = dark ? '☀️' : '🌙';
    $('#themeButtonLabel').textContent = dark ? '切換淺色模式' : '切換深色模式';
  });
}

function initTheme() {
  const saved = localStorage.getItem('bookkeeping-theme');
  const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  const dark = saved ? saved === 'dark' : prefersDark;
  document.body.classList.toggle('dark', dark);
  $('#themeButtonIcon').textContent = dark ? '☀️' : '🌙';
  $('#themeButtonLabel').textContent = dark ? '切換淺色模式' : '切換深色模式';
}

function downloadFile(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function initializeApp() {
  initTheme();
  bindEvents();
  bindAuthEvents();
  try {
    const auth = await api('/api/auth/status');
    document.body.classList.remove('auth-checking');
    if (auth.required && !auth.authenticated) {
      showLoginView();
      return;
    }
    showAppView();
    $('#logoutButton').hidden = !auth.required;
    await loadData();
    startCloudSync();
  } catch (error) {
    document.body.classList.remove('auth-checking');
    const banner = $('#connectionBanner');
    banner.textContent = `Firebase 連線失敗：${error.message}`;
    banner.hidden = false;
    showToast(`載入失敗：${error.message}`, true);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initializeApp, { once: true });
} else {
  initializeApp();
}
