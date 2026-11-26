/*
 * Сторінка члена родини (client.html):
 *   - перелік рахунків, відкритих для заявок («пропозиції»);
 *   - форма заявки на витрату → POST /requests;
 *   - перегляд статусу своїх заявок (повторний GET) і скасування нової заявки.
 *
 * Доступ до даних — лише через FinanceRepository; тут тільки інтерфейс.
 */
import { API_URL } from "./config.js";
import { HttpClient } from "./api.js";
import { FinanceRepository } from "./repository.js";
import { DomainError, NotFoundError } from "./errors.js";
import { getState } from "./request-states.js";
import { validatePersonName, validateRequest, ACCOUNT_TYPES } from "./validation.js";
import { formatDateTime, formatMoney, normalizeName, parseAmount, toCents } from "./money.js";
import {
  clearGlobalError, clearMessage, escapeHtml, fillSelect, reportError, setBusy,
  showGlobalError, showMessage, stateBlock, stateRow, statusBadge,
} from "./ui.js";

const repository = new FinanceRepository(new HttpClient(API_URL));

// Дані з сервера та стан сторінки
const state = {
  accounts: [],     // усі рахунки (для назв у таблиці заявок)
  categories: [],   // усі категорії
  selectedAccountId: "",
  lookupName: "",   // ім'я, для якого показано заявки
  highlightId: "",  // щойно створена заявка
};

const el = {
  globalError: document.querySelector("#global-error"),
  accountsList: document.querySelector("#accounts-list"),
  accountsRefresh: document.querySelector("#accounts-refresh"),

  form: document.querySelector("#request-form"),
  name: document.querySelector("#request-name"),
  account: document.querySelector("#request-account"),
  category: document.querySelector("#request-category"),
  amount: document.querySelector("#request-amount"),
  purpose: document.querySelector("#request-purpose"),
  message: document.querySelector("#request-message"),

  lookupForm: document.querySelector("#lookup-form"),
  lookupName: document.querySelector("#lookup-name"),
  myRequests: document.querySelector("#my-requests"),
  lookupMessage: document.querySelector("#lookup-message"),
};

const COLUMNS = 8;

// =====================================================================
// Завантаження даних
// =====================================================================

/** GET /accounts і GET /categories — рахунки й категорії для форми */
async function loadReferenceData() {
  el.accountsList.innerHTML = stateBlock("loading", "Завантаження рахунків…");
  try {
    const [accounts, categories] = await Promise.all([repository.getAccounts(), repository.getCategories()]);
    state.accounts = accounts;
    state.categories = categories;
    // Якщо обраний рахунок видалили або закрили — знімаємо вибір
    if (!openAccounts().some((a) => a.id === state.selectedAccountId)) state.selectedAccountId = "";
    clearGlobalError(el.globalError);
    renderAccounts();
    renderSelects();
  } catch (error) {
    showGlobalError(el.globalError, error.message);
    el.accountsList.innerHTML = stateBlock("error", `Не вдалося завантажити рахунки. ${error.message}`);
    renderSelects();
  }
}

/** Повторний GET заявок за ім'ям — показує актуальні статуси */
async function loadMyRequests() {
  if (!state.lookupName) return;
  el.myRequests.innerHTML = stateRow("loading", "Завантаження заявок…", COLUMNS);
  try {
    const requests = await repository.findRequestsByRequester(state.lookupName);
    clearGlobalError(el.globalError);
    renderMyRequests(requests);
  } catch (error) {
    el.myRequests.innerHTML = stateRow("error", `Не вдалося отримати заявки. ${error.message}`, COLUMNS);
    reportError(error, el.lookupMessage, el.globalError);
  }
}

// =====================================================================
// Рендер
// =====================================================================

const openAccounts = () => state.accounts.filter((a) => a.openForRequests);
const nameOf = (list, id) => (list.find((item) => item.id === id) || {}).name || "—";

function renderAccounts() {
  const accounts = openAccounts();
  if (accounts.length === 0) {
    el.accountsList.innerHTML = stateBlock("empty", "Зараз немає рахунків, відкритих для заявок.");
    return;
  }
  el.accountsList.innerHTML = accounts
    .map((a) => `
      <article class="account-card${a.id === state.selectedAccountId ? " selected" : ""}">
        <span class="type">${escapeHtml(ACCOUNT_TYPES[a.type] || a.type)}</span>
        <span class="name">${escapeHtml(a.name)}</span>
        <span class="balance${toCents(a.balance) === 0 ? " zero" : ""}">${formatMoney(a.balance)}</span>
        <div class="card-actions">
          <button type="button" class="btn-secondary btn-small" data-action="choose" data-id="${escapeHtml(a.id)}">Обрати для заявки</button>
        </div>
      </article>`)
    .join("");
}

function renderSelects() {
  fillSelect(
    el.account,
    '<option value="">— оберіть рахунок —</option>' +
      openAccounts()
        .map((a) => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.name)} — ${formatMoney(a.balance)}</option>`)
        .join("")
  );
  if (state.selectedAccountId) el.account.value = state.selectedAccountId;

  fillSelect(
    el.category,
    '<option value="">— оберіть категорію —</option>' +
      state.categories
        .filter((c) => c.type === "expense")
        .sort((a, b) => a.name.localeCompare(b.name, "uk"))
        .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`)
        .join("")
  );
}

function renderMyRequests(requests) {
  if (requests.length === 0) {
    el.myRequests.innerHTML = stateRow("empty", `Заявок від «${state.lookupName}» не знайдено.`, COLUMNS);
    return;
  }
  el.myRequests.innerHTML = requests
    .map((r) => {
      const canCancel = getState(r.status).clientActions.includes("cancel");
      return `
        <tr${r.id === state.highlightId ? ' class="highlight"' : ""}>
          <td class="nowrap">${formatDateTime(r.createdAt)}</td>
          <td>${escapeHtml(nameOf(state.accounts, r.accountId))}</td>
          <td>${escapeHtml(nameOf(state.categories, r.categoryId))}</td>
          <td>${escapeHtml(r.purpose)}</td>
          <td class="amount">${formatMoney(r.amount)}</td>
          <td>${statusBadge(r.status)}</td>
          <td class="muted">${escapeHtml(r.adminComment || "—")}</td>
          <td class="actions">${canCancel
            ? `<button type="button" class="btn-danger btn-small" data-action="cancel" data-id="${escapeHtml(r.id)}">Скасувати</button>`
            : ""}</td>
        </tr>`;
    })
    .join("");
}

function selectAccount(accountId) {
  state.selectedAccountId = accountId;
  el.account.value = accountId;
  renderAccounts();
}

// =====================================================================
// Обробники подій
// =====================================================================

el.accountsList.addEventListener("click", (event) => {
  const button = event.target.closest('button[data-action="choose"]');
  if (!button) return;
  selectAccount(button.dataset.id);
  el.amount.focus();
});

el.account.addEventListener("change", () => selectAccount(el.account.value));

el.accountsRefresh.addEventListener("click", loadReferenceData);

// Створення заявки: POST лише після перевірки; підтвердження — лише після відповіді сервера
el.form.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearMessage(el.message);

  const input = {
    requesterName: el.name.value,
    accountId: el.account.value,
    categoryId: el.category.value,
    amountText: el.amount.value,
    purpose: el.purpose.value,
  };
  const errors = validateRequest(input, state.accounts, state.categories);
  if (errors.length > 0) {
    showMessage(el.message, errors.join("\n"));
    return;
  }

  setBusy(el.form, true);
  try {
    const created = await repository.createRequest({
      requesterName: input.requesterName,
      accountId: input.accountId,
      categoryId: input.categoryId,
      amount: parseAmount(input.amountText).value,
      purpose: input.purpose,
    });
    showMessage(
      el.message,
      `Заявку на ${formatMoney(created.amount)} надіслано (№ ${created.id}). Статус: «Нова». ` +
        "Стежте за рішенням у блоці «Мої заявки».",
      "success"
    );
    el.amount.value = "";
    el.purpose.value = "";
    // Показуємо заявки цієї людини, щойно створену — виділено
    state.lookupName = created.requesterName;
    state.highlightId = created.id;
    el.lookupName.value = created.requesterName;
    clearMessage(el.lookupMessage);
    await loadMyRequests();
  } catch (error) {
    reportError(error, el.message, el.globalError);
    if (error instanceof NotFoundError) {
      showMessage(el.message, "Обраний рахунок або категорію вже видалено. Список оновлено — оберіть інший.");
    }
    // Після відмови показуємо свіжі баланси й актуальний перелік рахунків
    if (error instanceof DomainError || error instanceof NotFoundError) await loadReferenceData();
  } finally {
    setBusy(el.form, false);
  }
});

// Перегляд статусу: повторний GET за ім'ям
el.lookupForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearMessage(el.lookupMessage);
  const errors = validatePersonName(el.lookupName.value);
  if (errors.length > 0) {
    showMessage(el.lookupMessage, errors.join("\n"));
    return;
  }
  state.lookupName = normalizeName(el.lookupName.value);
  state.highlightId = "";
  setBusy(el.lookupForm, true);
  // Баланси й назви рахунків теж оновлюємо — їх міг змінити власник бюджету
  await loadReferenceData();
  await loadMyRequests();
  setBusy(el.lookupForm, false);
});

// Скасування власної нової заявки (перехід new → cancelled, перевіряє State)
el.myRequests.addEventListener("click", async (event) => {
  const button = event.target.closest('button[data-action="cancel"]');
  if (!button) return;
  if (!confirm("Скасувати цю заявку? Відновити її буде неможливо.")) return;

  clearMessage(el.lookupMessage);
  button.disabled = true;
  try {
    await repository.updateRequestStatus(button.dataset.id, "cancel");
    showMessage(el.lookupMessage, "Заявку скасовано.", "success");
  } catch (error) {
    reportError(error, el.lookupMessage, el.globalError);
  }
  await loadMyRequests();
});

// =====================================================================
// Запуск
// =====================================================================

loadReferenceData();
