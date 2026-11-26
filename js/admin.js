/*
 * Сторінка власника бюджету (admin.html):
 *   1. Заявки: перегляд (GET з фільтром статусу), схвалення та відхилення (PATCH);
 *   2. Рахунки — «пропозиції»: перегляд, додавання, редагування, видалення;
 *   3. Операції: проведення, редагування, видалення, пошук, фільтри, сортування;
 *   4. Категорії: перегляд, додавання, редагування, видалення.
 *
 * Доступ до даних — лише через FinanceRepository; тут тільки інтерфейс.
 */
import { API_URL } from "./config.js";
import { HttpClient } from "./api.js";
import { FinanceRepository } from "./repository.js";
import { DomainError } from "./errors.js";
import { getState } from "./request-states.js";
import {
  ACCOUNT_TYPES, LIMITS, TRANSACTION_TYPES,
  validateAccount, validateCategory, validateReason, validateTransaction,
} from "./validation.js";
import {
  formatAmountInput, formatDate, formatDateTime, formatMoney, normalizeName, parseAmount, toCents, todayISO,
} from "./money.js";
import {
  clearGlobalError, clearMessage, escapeHtml, fillSelect, plural, reportError, setBusy,
  showGlobalError, showMessage, stateBlock, stateRow, statusBadge,
} from "./ui.js";

const repository = new FinanceRepository(new HttpClient(API_URL));

// =====================================================================
// Стан сторінки
// =====================================================================

const state = {
  loaded: false,
  accounts: [],
  categories: [],
  transactions: [],
  allRequests: [],     // усі заявки — для перевірки використання категорій і назв
  requests: [],        // заявки, показані в таблиці (з фільтром статусу)
  editingAccountId: null,
  editingCategoryId: null,
  editingTransactionId: null,
  rejectingRequestId: null,
};

const $ = (selector) => document.querySelector(selector);
const el = {
  globalError: $("#global-error"),

  requestsStatus: $("#requests-status"),
  requestsRefresh: $("#requests-refresh"),
  requestsInfo: $("#requests-info"),
  requestsList: $("#requests-list"),
  requestsMessage: $("#requests-message"),
  rejectForm: $("#reject-form"),
  rejectTitle: $("#reject-title"),
  rejectReason: $("#reject-reason"),
  rejectCancel: $("#reject-cancel"),

  accountsList: $("#accounts-list"),
  accountForm: $("#account-form"),
  accountFormTitle: $("#account-form-title"),
  accountName: $("#account-name"),
  accountType: $("#account-type"),
  accountBalance: $("#account-balance"),
  accountOpen: $("#account-open"),
  accountBalanceHint: $("#account-balance-hint"),
  accountSubmit: $("#account-submit"),
  accountCancel: $("#account-cancel"),
  accountMessage: $("#account-message"),

  transactionForm: $("#transaction-form"),
  transactionFormTitle: $("#transaction-form-title"),
  transactionAmount: $("#transaction-amount"),
  transactionDate: $("#transaction-date"),
  transactionAccount: $("#transaction-account"),
  transactionCategory: $("#transaction-category"),
  transactionComment: $("#transaction-comment"),
  transactionSubmit: $("#transaction-submit"),
  transactionCancel: $("#transaction-cancel"),
  transactionMessage: $("#transaction-message"),
  transactionsList: $("#transactions-list"),
  transactionsInfo: $("#transactions-info"),
  transactionsListMessage: $("#transactions-list-message"),

  filterSearch: $("#filter-search"),
  filterType: $("#filter-type"),
  filterAccount: $("#filter-account"),
  filterCategory: $("#filter-category"),
  filterDateFrom: $("#filter-date-from"),
  filterDateTo: $("#filter-date-to"),
  sortOrder: $("#sort-order"),
  filterReset: $("#filter-reset"),

  categoriesExpense: $("#categories-expense"),
  categoriesIncome: $("#categories-income"),
  categoryForm: $("#category-form"),
  categoryFormTitle: $("#category-form-title"),
  categoryName: $("#category-name"),
  categoryType: $("#category-type"),
  categorySubmit: $("#category-submit"),
  categoryCancel: $("#category-cancel"),
  categoryMessage: $("#category-message"),
};

const OPERATIONS = ["операція", "операції", "операцій"];
const REQUESTS = ["заявка", "заявки", "заявок"];

const findById = (list, id) => list.find((item) => item.id === id);
const nameOf = (list, id) => (findById(list, id) || {}).name || "—";

// =====================================================================
// Завантаження даних
// =====================================================================

/** Усі колекції для рахунків, операцій і категорій */
async function loadAll() {
  try {
    const [accounts, categories, transactions, allRequests] = await Promise.all([
      repository.getAccounts(),
      repository.getCategories(),
      repository.getTransactions(),
      repository.getRequests(),
    ]);
    Object.assign(state, { accounts, categories, transactions, allRequests, loaded: true });
    clearGlobalError(el.globalError);
  } catch (error) {
    showGlobalError(el.globalError, error.message);
  }
  resetMissingEditing();
  renderAccounts();
  renderCategories();
  renderSelectOptions();
  renderTransactions();
}

/** Заявки для таблиці: GET /requests з фільтром статусу на сервері */
async function loadRequests() {
  el.requestsList.innerHTML = stateRow("loading", "Завантаження заявок…", 9);
  el.requestsInfo.textContent = "";
  try {
    state.requests = await repository.getRequests({ status: el.requestsStatus.value });
    renderRequests();
  } catch (error) {
    state.requests = [];
    el.requestsList.innerHTML = stateRow("error", `Не вдалося завантажити заявки. ${error.message}`, 9);
    showGlobalError(el.globalError, error.message);
  }
}

/**
 * Спершу довідники (рахунки, категорії), потім заявки: таблиця заявок
 * показує назви рахунків і категорій, тому малюється після них.
 */
async function reloadEverything() {
  await loadAll();
  await loadRequests();
}

function resetMissingEditing() {
  if (state.editingAccountId && !findById(state.accounts, state.editingAccountId)) resetAccountForm();
  if (state.editingCategoryId && !findById(state.categories, state.editingCategoryId)) resetCategoryForm();
  if (state.editingTransactionId && !findById(state.transactions, state.editingTransactionId)) resetTransactionForm();
}

const emptyText = (text) => (state.loaded ? text : "Дані не завантажено: сервер недоступний.");

// =====================================================================
// Рендер: заявки
// =====================================================================

function renderRequests() {
  const filterLabel = el.requestsStatus.selectedOptions[0].textContent.toLowerCase();
  const count = state.requests.length;
  el.requestsInfo.textContent = `Показано ${count} ${plural(count, REQUESTS)} (${filterLabel}).`;

  if (count === 0) {
    el.requestsList.innerHTML = stateRow("empty", "Заявок із таким статусом немає.", 9);
    return;
  }

  el.requestsList.innerHTML = state.requests
    .map((r) => {
      const account = findById(state.accounts, r.accountId);
      const actions = getState(r.status).adminActions; // які дії дозволяє стан заявки
      const buttons = [
        actions.includes("approve") &&
          `<button type="button" class="btn-approve btn-small" data-action="approve" data-id="${escapeHtml(r.id)}">Схвалити</button>`,
        actions.includes("reject") &&
          `<button type="button" class="btn-danger btn-small" data-action="reject" data-id="${escapeHtml(r.id)}">Відхилити</button>`,
      ].filter(Boolean).join(" ");
      const editing = r.id === state.rejectingRequestId ? ' class="editing"' : "";
      return `
        <tr${editing}>
          <td class="nowrap">${formatDateTime(r.createdAt)}</td>
          <td>${escapeHtml(r.requesterName)}</td>
          <td>${account ? `${escapeHtml(account.name)}<br><span class="muted">${formatMoney(account.balance)}</span>` : "—"}</td>
          <td>${escapeHtml(nameOf(state.categories, r.categoryId))}</td>
          <td>${escapeHtml(r.purpose)}</td>
          <td class="amount">${formatMoney(r.amount)}</td>
          <td>${statusBadge(r.status)}</td>
          <td class="muted">${escapeHtml(r.adminComment || "—")}</td>
          <td class="actions">${buttons}</td>
        </tr>`;
    })
    .join("");
}

// =====================================================================
// Рендер: рахунки, категорії, операції
// =====================================================================

function renderAccounts() {
  if (state.accounts.length === 0) {
    el.accountsList.innerHTML = stateBlock(state.loaded ? "empty" : "error",
      emptyText("Рахунків ще немає. Додайте перший рахунок нижче."));
    return;
  }
  el.accountsList.innerHTML = state.accounts
    .map((a) => `
      <article class="account-card${a.id === state.editingAccountId ? " editing" : ""}">
        <span class="type">${escapeHtml(ACCOUNT_TYPES[a.type] || a.type)}</span>
        <span class="name">${escapeHtml(a.name)}</span>
        <span class="balance${toCents(a.balance) === 0 ? " zero" : ""}">${formatMoney(a.balance)}</span>
        <span>${a.openForRequests
          ? '<span class="badge open">Відкритий для заявок</span>'
          : '<span class="badge closed">Закритий для заявок</span>'}</span>
        <div class="card-actions">
          <button type="button" class="btn-secondary btn-small" data-action="edit-account" data-id="${escapeHtml(a.id)}">Редагувати</button>
          <button type="button" class="btn-danger btn-small" data-action="delete-account" data-id="${escapeHtml(a.id)}">Видалити</button>
        </div>
      </article>`)
    .join("");
}

function categoryUsage(categoryId) {
  return state.transactions.filter((t) => t.categoryId === categoryId).length +
    state.allRequests.filter((r) => r.categoryId === categoryId).length;
}

function renderCategories() {
  const renderList = (type) => {
    const items = state.categories
      .filter((c) => c.type === type)
      .sort((a, b) => a.name.localeCompare(b.name, "uk"));
    if (items.length === 0) return `<li>${stateBlock(state.loaded ? "empty" : "error", emptyText("Немає категорій"))}</li>`;

    return items
      .map((c) => {
        const ops = state.transactions.filter((t) => t.categoryId === c.id).length;
        const reqs = state.allRequests.filter((r) => r.categoryId === c.id).length;
        const usage = reqs > 0 ? `${ops} ${plural(ops, OPERATIONS)}, ${reqs} ${plural(reqs, REQUESTS)}` : `${ops} ${plural(ops, OPERATIONS)}`;
        return `
          <li${c.id === state.editingCategoryId ? ' class="editing"' : ""}>
            <span>${escapeHtml(c.name)} <span class="count">· ${usage}</span></span>
            <span class="card-actions">
              <button type="button" class="btn-secondary btn-small" data-action="edit-category" data-id="${escapeHtml(c.id)}">Змінити</button>
              <button type="button" class="btn-danger btn-small" data-action="delete-category" data-id="${escapeHtml(c.id)}">Видалити</button>
            </span>
          </li>`;
      })
      .join("");
  };
  el.categoriesExpense.innerHTML = renderList("expense");
  el.categoriesIncome.innerHTML = renderList("income");
}

function categoryOptions(categories) {
  return categories
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name, "uk"))
    .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`)
    .join("");
}

function renderSelectOptions() {
  fillSelect(
    el.transactionAccount,
    '<option value="">— оберіть рахунок —</option>' +
      state.accounts.map((a) => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.name)} — ${formatMoney(a.balance)}</option>`).join("")
  );
  renderTransactionCategoryOptions();
  fillSelect(
    el.filterAccount,
    '<option value="">Усі</option>' +
      state.accounts.map((a) => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.name)}</option>`).join("")
  );
  fillSelect(
    el.filterCategory,
    '<option value="">Усі</option>' +
      `<optgroup label="Витрати">${categoryOptions(state.categories.filter((c) => c.type === "expense"))}</optgroup>` +
      `<optgroup label="Доходи">${categoryOptions(state.categories.filter((c) => c.type === "income"))}</optgroup>`
  );
}

function getSelectedTransactionType() {
  const checked = el.transactionForm.querySelector('input[name="transaction-type"]:checked');
  return checked ? checked.value : "";
}

/** У формі операції — лише категорії обраного типу */
function renderTransactionCategoryOptions() {
  const type = getSelectedTransactionType();
  fillSelect(
    el.transactionCategory,
    '<option value="">— оберіть категорію —</option>' + categoryOptions(state.categories.filter((c) => c.type === type))
  );
}

/** Пошук, фільтрування та сортування журналу (на вже завантажених даних) */
function getVisibleTransactions() {
  const search = el.filterSearch.value.trim().toLowerCase();
  const type = el.filterType.value;
  const accountId = el.filterAccount.value;
  const categoryId = el.filterCategory.value;
  const dateFrom = el.filterDateFrom.value;
  const dateTo = el.filterDateTo.value;

  const result = state.transactions.filter((t) => {
    if (type && t.type !== type) return false;
    if (accountId && t.accountId !== accountId) return false;
    if (categoryId && t.categoryId !== categoryId) return false;
    if (dateFrom && t.date < dateFrom) return false;
    if (dateTo && t.date > dateTo) return false;
    if (search) {
      const text = `${t.comment || ""} ${nameOf(state.categories, t.categoryId)}`.toLowerCase();
      if (!text.includes(search)) return false;
    }
    return true;
  });

  const [field, direction] = el.sortOrder.value.split("-");
  const sign = direction === "asc" ? 1 : -1;
  result.sort((a, b) => {
    const byDate = a.date.localeCompare(b.date);
    const byAmount = toCents(a.amount) - toCents(b.amount);
    return sign * (field === "amount" ? byAmount || byDate : byDate || byAmount);
  });
  return result;
}

function renderTransactions() {
  const visible = getVisibleTransactions();
  const total = state.transactions.length;

  let info = `Показано ${visible.length} з ${total} ${plural(total, OPERATIONS)}.`;
  if (el.filterDateFrom.value && el.filterDateTo.value && el.filterDateFrom.value > el.filterDateTo.value) {
    info += " Увага: дата «від» пізніша за дату «до».";
  }
  el.transactionsInfo.textContent = info;

  if (visible.length === 0) {
    const text = total === 0 ? emptyText("Операцій ще немає.") : "Немає операцій, що відповідають умовам пошуку.";
    el.transactionsList.innerHTML = stateRow(state.loaded ? "empty" : "error", text, 7);
    return;
  }

  el.transactionsList.innerHTML = visible
    .map((t) => {
      const sign = t.type === "income" ? "+" : "−";
      const actions = t.requestId
        ? '<span class="badge link" title="Створено під час схвалення заявки">за заявкою</span>'
        : `<button type="button" class="btn-secondary btn-small" data-action="edit-transaction" data-id="${escapeHtml(t.id)}">Змінити</button>
           <button type="button" class="btn-danger btn-small" data-action="delete-transaction" data-id="${escapeHtml(t.id)}">Видалити</button>`;
      return `
        <tr${t.id === state.editingTransactionId ? ' class="editing"' : ""}>
          <td class="nowrap">${formatDate(t.date)}</td>
          <td><span class="badge ${t.type}">${TRANSACTION_TYPES[t.type]}</span></td>
          <td>${escapeHtml(nameOf(state.categories, t.categoryId))}</td>
          <td>${escapeHtml(nameOf(state.accounts, t.accountId))}</td>
          <td class="muted">${escapeHtml(t.comment || "")}</td>
          <td class="amount ${t.type}">${sign}${formatMoney(t.amount)}</td>
          <td class="actions">${actions}</td>
        </tr>`;
    })
    .join("");
}

// ---------- Форми: режим додавання / редагування ----------

function resetAccountForm() {
  state.editingAccountId = null;
  el.accountForm.reset();
  el.accountBalance.disabled = false;
  el.accountBalanceHint.hidden = true;
  el.accountFormTitle.textContent = "Новий рахунок";
  el.accountSubmit.textContent = "Додати рахунок";
  el.accountCancel.hidden = true;
}

function resetCategoryForm() {
  state.editingCategoryId = null;
  el.categoryForm.reset();
  el.categoryFormTitle.textContent = "Нова категорія";
  el.categorySubmit.textContent = "Додати категорію";
  el.categoryCancel.hidden = true;
}

function resetTransactionForm() {
  state.editingTransactionId = null;
  el.transactionForm.reset();
  el.transactionDate.value = todayISO();
  el.transactionFormTitle.textContent = "Нова операція";
  el.transactionSubmit.textContent = "Провести операцію";
  el.transactionCancel.hidden = true;
  renderTransactionCategoryOptions();
}

function closeRejectForm() {
  state.rejectingRequestId = null;
  el.rejectForm.hidden = true;
  el.rejectReason.value = "";
}

/** Спільна обгортка для дій: блокування, повідомлення, перезавантаження */
async function runAction(container, messageElement, action) {
  clearMessage(messageElement);
  if (container) setBusy(container, true);
  try {
    const successText = await action();
    if (successText) showMessage(messageElement, successText, "success");
    await reloadEverything();
  } catch (error) {
    reportError(error, messageElement, el.globalError);
    if (error instanceof DomainError || error.status === 404) await reloadEverything();
  } finally {
    if (container) setBusy(container, false);
  }
}

// =====================================================================
// Обробники подій: заявки
// =====================================================================

el.requestsStatus.addEventListener("change", () => {
  closeRejectForm();
  clearMessage(el.requestsMessage);
  loadRequests();
});

el.requestsRefresh.addEventListener("click", () => {
  clearMessage(el.requestsMessage);
  reloadEverything();
});

el.requestsList.addEventListener("click", async (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const request = findById(state.requests, button.dataset.id);
  if (!request) return;
  const account = findById(state.accounts, request.accountId);

  if (button.dataset.action === "approve") {
    closeRejectForm();
    const question =
      `Схвалити заявку «${request.purpose}» від ${request.requesterName}?\n` +
      `З рахунку «${account ? account.name : "—"}» буде списано ${formatMoney(request.amount)}.`;
    if (!confirm(question)) return;

    await runAction(el.requestsList, el.requestsMessage, async () => {
      const result = await repository.updateRequestStatus(request.id, "approve");
      return `Заявку схвалено. Витрату ${formatMoney(request.amount)} проведено, ` +
        `баланс «${result.account.name}»: ${formatMoney(result.newBalance)}.`;
    });
  }

  if (button.dataset.action === "reject") {
    state.rejectingRequestId = request.id;
    el.rejectTitle.textContent = `Відхилення заявки «${request.purpose}» від ${request.requesterName} (${formatMoney(request.amount)})`;
    el.rejectForm.hidden = false;
    clearMessage(el.requestsMessage);
    renderRequests();
    el.rejectReason.focus();
  }
});

el.rejectForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearMessage(el.requestsMessage);
  const errors = validateReason(el.rejectReason.value);
  if (errors.length > 0) {
    showMessage(el.requestsMessage, errors.join("\n"));
    return;
  }
  const requestId = state.rejectingRequestId;
  const reason = el.rejectReason.value;
  await runAction(el.rejectForm, el.requestsMessage, async () => {
    await repository.updateRequestStatus(requestId, "reject", { reason });
    closeRejectForm();
    return "Заявку відхилено. Член родини побачить причину після оновлення своєї сторінки.";
  });
});

el.rejectCancel.addEventListener("click", () => {
  closeRejectForm();
  clearMessage(el.requestsMessage);
  renderRequests();
});

// =====================================================================
// Обробники подій: рахунки
// =====================================================================

el.accountForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearMessage(el.accountMessage);
  const input = {
    name: el.accountName.value,
    type: el.accountType.value,
    balanceText: el.accountBalance.value,
    openForRequests: el.accountOpen.checked,
  };
  const editingId = state.editingAccountId;
  const errors = validateAccount(input, state.accounts, editingId);
  if (errors.length > 0) {
    showMessage(el.accountMessage, errors.join("\n"));
    return;
  }
  const name = normalizeName(input.name);

  await runAction(el.accountForm, el.accountMessage, async () => {
    if (editingId) {
      await repository.updateAccount(editingId, input);
      resetAccountForm();
      return `Рахунок «${name}» оновлено.`;
    }
    const balance = input.balanceText.trim() === "" ? 0 : parseAmount(input.balanceText).value;
    await repository.createAccount({ ...input, balance });
    resetAccountForm();
    return `Рахунок «${name}» додано.`;
  });
});

el.accountCancel.addEventListener("click", () => {
  resetAccountForm();
  clearMessage(el.accountMessage);
  renderAccounts();
});

el.accountsList.addEventListener("click", async (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const account = findById(state.accounts, button.dataset.id);
  if (!account) return;

  if (button.dataset.action === "edit-account") {
    state.editingAccountId = account.id;
    el.accountName.value = account.name;
    el.accountType.value = account.type;
    el.accountBalance.value = formatAmountInput(account.balance);
    el.accountBalance.disabled = true;
    el.accountOpen.checked = Boolean(account.openForRequests);
    el.accountBalanceHint.hidden = false;
    el.accountFormTitle.textContent = `Редагування рахунку «${account.name}»`;
    el.accountSubmit.textContent = "Зберегти зміни";
    el.accountCancel.hidden = false;
    clearMessage(el.accountMessage);
    renderAccounts();
    el.accountName.focus();
  }

  if (button.dataset.action === "delete-account") {
    // Підтвердження запитуємо лише для рахунку без зв'язків (інакше видалення однаково заборонене)
    const linkedOps = state.transactions.filter((t) => t.accountId === account.id).length;
    const linkedReqs = state.allRequests.filter((r) => r.accountId === account.id).length;
    const needConfirm = linkedOps + linkedReqs === 0;
    if (needConfirm && !confirm(`Видалити рахунок «${account.name}»?`)) return;

    await runAction(null, el.accountMessage, async () => {
      await repository.deleteAccount(account.id); // повторно перевіряє зв'язки на сервері
      if (state.editingAccountId === account.id) resetAccountForm();
      return `Рахунок «${account.name}» видалено.`;
    });
  }
});

// =====================================================================
// Обробники подій: операції
// =====================================================================

el.transactionForm.querySelectorAll('input[name="transaction-type"]').forEach((radio) => {
  radio.addEventListener("change", renderTransactionCategoryOptions);
});

el.transactionForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearMessage(el.transactionMessage);
  const input = {
    type: getSelectedTransactionType(),
    amountText: el.transactionAmount.value,
    date: el.transactionDate.value,
    accountId: el.transactionAccount.value,
    categoryId: el.transactionCategory.value,
    comment: el.transactionComment.value,
  };
  const errors = validateTransaction(input, state.accounts, state.categories);
  if (errors.length > 0) {
    showMessage(el.transactionMessage, errors.join("\n"));
    return;
  }
  const data = {
    type: input.type,
    amount: parseAmount(input.amountText).value,
    date: input.date,
    accountId: input.accountId,
    categoryId: input.categoryId,
    comment: input.comment.trim(),
  };
  const editingId = state.editingTransactionId;

  await runAction(el.transactionForm, el.transactionMessage, async () => {
    if (editingId) {
      await repository.editTransaction(editingId, data);
      resetTransactionForm();
      return "Операцію змінено, баланси рахунків перераховано.";
    }
    const { account, newBalance } = await repository.conductTransaction(data);
    resetTransactionForm();
    return `${data.type === "income" ? "Дохід" : "Витрату"} ${formatMoney(data.amount)} проведено. ` +
      `Баланс «${account.name}»: ${formatMoney(newBalance)}.`;
  });
});

el.transactionCancel.addEventListener("click", () => {
  resetTransactionForm();
  clearMessage(el.transactionMessage);
  renderTransactions();
});

el.transactionsList.addEventListener("click", async (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const t = findById(state.transactions, button.dataset.id);
  if (!t) return;

  if (button.dataset.action === "edit-transaction") {
    state.editingTransactionId = t.id;
    el.transactionForm.querySelector(`input[value="${t.type}"]`).checked = true;
    renderTransactionCategoryOptions();
    el.transactionAmount.value = formatAmountInput(t.amount);
    el.transactionDate.value = t.date;
    el.transactionAccount.value = t.accountId;
    el.transactionCategory.value = t.categoryId;
    el.transactionComment.value = t.comment || "";
    el.transactionFormTitle.textContent = `Редагування операції від ${formatDate(t.date)}`;
    el.transactionSubmit.textContent = "Зберегти зміни";
    el.transactionCancel.hidden = false;
    clearMessage(el.transactionMessage);
    renderTransactions();
    el.transactionAmount.focus();
  }

  if (button.dataset.action === "delete-transaction") {
    const effect = t.type === "income" ? "знято з рахунку" : "повернено на рахунок";
    const question =
      `Видалити операцію «${TRANSACTION_TYPES[t.type].toLowerCase()}» ${formatMoney(t.amount)} від ${formatDate(t.date)}?\n` +
      `Суму буде ${effect} «${nameOf(state.accounts, t.accountId)}».`;
    if (!confirm(question)) return;

    await runAction(null, el.transactionsListMessage, async () => {
      await repository.deleteTransaction(t.id);
      if (state.editingTransactionId === t.id) resetTransactionForm();
      return "Операцію видалено, баланс рахунку скориговано.";
    });
  }
});

[el.filterSearch, el.filterType, el.filterAccount, el.filterCategory, el.filterDateFrom, el.filterDateTo, el.sortOrder]
  .forEach((control) => control.addEventListener("input", renderTransactions));

el.filterReset.addEventListener("click", () => {
  el.filterSearch.value = "";
  el.filterType.value = "";
  el.filterAccount.value = "";
  el.filterCategory.value = "";
  el.filterDateFrom.value = "";
  el.filterDateTo.value = "";
  el.sortOrder.value = "date-desc";
  renderTransactions();
});

// =====================================================================
// Обробники подій: категорії
// =====================================================================

el.categoryForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearMessage(el.categoryMessage);
  const input = { name: el.categoryName.value, type: el.categoryType.value };
  const editingId = state.editingCategoryId;
  const errors = validateCategory(input, state.categories, editingId, editingId ? categoryUsage(editingId) : 0);
  if (errors.length > 0) {
    showMessage(el.categoryMessage, errors.join("\n"));
    return;
  }
  const name = normalizeName(input.name);

  await runAction(el.categoryForm, el.categoryMessage, async () => {
    if (editingId) {
      await repository.updateCategory(editingId, input);
      resetCategoryForm();
      return `Категорію «${name}» оновлено.`;
    }
    await repository.createCategory(input);
    resetCategoryForm();
    return `Категорію «${name}» додано.`;
  });
});

el.categoryCancel.addEventListener("click", () => {
  resetCategoryForm();
  clearMessage(el.categoryMessage);
  renderCategories();
});

async function onCategoryListClick(event) {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const category = findById(state.categories, button.dataset.id);
  if (!category) return;

  if (button.dataset.action === "edit-category") {
    state.editingCategoryId = category.id;
    el.categoryName.value = category.name;
    el.categoryType.value = category.type;
    el.categoryFormTitle.textContent = `Редагування категорії «${category.name}»`;
    el.categorySubmit.textContent = "Зберегти зміни";
    el.categoryCancel.hidden = false;
    clearMessage(el.categoryMessage);
    renderCategories();
    el.categoryName.focus();
  }

  if (button.dataset.action === "delete-category") {
    if (categoryUsage(category.id) === 0 && !confirm(`Видалити категорію «${category.name}»?`)) return;
    await runAction(null, el.categoryMessage, async () => {
      await repository.deleteCategory(category.id);
      if (state.editingCategoryId === category.id) resetCategoryForm();
      return `Категорію «${category.name}» видалено.`;
    });
  }
}

el.categoriesExpense.addEventListener("click", onCategoryListClick);
el.categoriesIncome.addEventListener("click", onCategoryListClick);

// =====================================================================
// Запуск
// =====================================================================

el.transactionDate.value = todayISO();
el.transactionDate.max = todayISO();
el.transactionDate.min = LIMITS.minDate;
renderTransactionCategoryOptions();
reloadEverything();
