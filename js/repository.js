/*
 * Патерн Repository: шар предметних операцій над сутностями.
 *
 * Сторінки (client.js, admin.js) не знають адрес API і не викликають fetch —
 * вони працюють з методами на кшталт getAccounts(), createRequest(),
 * updateRequestStatus(). Репозиторій:
 *   - формує HTTP-запити через HttpClient (GET, POST, PATCH, DELETE);
 *   - перевіряє предметні правила на свіжих даних з сервера
 *     (достатність коштів, пов'язані записи, допустимість зміни статусу);
 *   - узгоджено змінює кілька колекцій і відкочує зміни при збої.
 *
 * Відображення HTML у репозиторії немає.
 *
 * Важливо про JSON Server 0.17.4: при будь-якому DELETE він видаляє записи,
 * поле яких закінчується на «Id» і посилається на неіснуючий запис (зокрема null).
 * Тому:
 *   - рахунок/категорію з пов'язаними записами видаляти заборонено;
 *   - поля accountId, categoryId, requestId, transactionId ніколи не зберігаються як null —
 *     якщо зв'язку немає, поля немає взагалі.
 */
import { query } from "./api.js";
import { DomainError, NotFoundError } from "./errors.js";
import { checkFunds } from "./validation.js";
import { ExpenseRequest, STATUS } from "./request-states.js";
import { escapeRegExp, formatMoney, fromCents, normalizeName, toCents, todayISO } from "./money.js";

const id = (value) => encodeURIComponent(value);

export class FinanceRepository {
  /** @param {import("./api.js").HttpClient} http */
  constructor(http, now = () => new Date()) {
    this.http = http;
    this.now = now;
  }

  // ===================================================================
  // Рахунки («пропозиції» для клієнта)
  // ===================================================================

  getAccounts() {
    return this.http.get("/accounts");
  }

  getAccount(accountId) {
    return this.http.get(`/accounts/${id(accountId)}`);
  }

  createAccount({ name, type, balance, openForRequests }) {
    return this.http.post("/accounts", {
      name: normalizeName(name),
      type,
      balance,
      openForRequests: Boolean(openForRequests),
    });
  }

  /** Баланс тут не змінюється — лише через операції */
  updateAccount(accountId, { name, type, openForRequests }) {
    return this.http.patch(`/accounts/${id(accountId)}`, {
      name: normalizeName(name),
      type,
      openForRequests: Boolean(openForRequests),
    });
  }

  /** Рахунок з операціями чи заявками не видаляється (JSON Server видалив би їх каскадно) */
  async deleteAccount(accountId) {
    const account = await this.getAccount(accountId);
    const [transactions, requests] = await Promise.all([
      this.http.get(`/transactions${query({ accountId })}`),
      this.http.get(`/requests${query({ accountId })}`),
    ]);
    if (transactions.length > 0 || requests.length > 0) {
      throw new DomainError(
        `Неможливо видалити рахунок «${account.name}»: з ним пов'язано операцій — ${transactions.length}, ` +
        `заявок — ${requests.length}. Історію фінансів не можна втрачати.`
      );
    }
    await this.http.delete(`/accounts/${id(accountId)}`);
    return account;
  }

  // ===================================================================
  // Категорії
  // ===================================================================

  getCategories() {
    return this.http.get("/categories");
  }

  createCategory({ name, type }) {
    return this.http.post("/categories", { name: normalizeName(name), type });
  }

  /** Кількість операцій і заявок, у яких використано категорію */
  async countCategoryUsage(categoryId) {
    const [transactions, requests] = await Promise.all([
      this.http.get(`/transactions${query({ categoryId })}`),
      this.http.get(`/requests${query({ categoryId })}`),
    ]);
    return { transactions: transactions.length, requests: requests.length };
  }

  async updateCategory(categoryId, { name, type }) {
    const original = await this.http.get(`/categories/${id(categoryId)}`);
    if (original.type !== type) {
      const usage = await this.countCategoryUsage(categoryId);
      if (usage.transactions + usage.requests > 0) {
        throw new DomainError(`Не можна змінити тип категорії «${original.name}»: її вже використано.`);
      }
    }
    return this.http.patch(`/categories/${id(categoryId)}`, { name: normalizeName(name), type });
  }

  async deleteCategory(categoryId) {
    const category = await this.http.get(`/categories/${id(categoryId)}`);
    const usage = await this.countCategoryUsage(categoryId);
    if (usage.transactions + usage.requests > 0) {
      throw new DomainError(
        `Неможливо видалити категорію «${category.name}»: операцій — ${usage.transactions}, заявок — ${usage.requests}.`
      );
    }
    await this.http.delete(`/categories/${id(categoryId)}`);
    return category;
  }

  // ===================================================================
  // Операції (доходи й витрати)
  // ===================================================================

  getTransactions() {
    return this.http.get("/transactions");
  }

  /**
   * Проведення операції: для витрати перевіряє amount ≤ balance,
   * змінює баланс і зберігає операцію. Повертає { transaction, account, newBalance }.
   */
  async conductTransaction(data) {
    const account = await this.getAccount(data.accountId);
    if (data.type === "expense") {
      const problem = checkFunds(account, data.amount);
      if (problem) throw new DomainError(`${problem} Операцію не проведено.`);
    }
    const newBalance = fromCents(toCents(account.balance) + effectCents(data));
    const applied = await this.applyBalances([{ account, newBalance }]);

    try {
      const transaction = await this.http.post("/transactions", withoutEmptyLinks(data));
      return { transaction, account, newBalance };
    } catch (error) {
      await this.rollbackBalances(applied);
      throw error;
    }
  }

  /** Редагування: скасовує вплив старої версії й застосовує нову; баланс не може стати від'ємним */
  async editTransaction(transactionId, data) {
    const old = await this.http.get(`/transactions/${id(transactionId)}`);
    assertNotFromRequest(old, "змінити");

    const deltas = balanceDeltas(old, data);
    const updates = await this.prepareBalances(deltas, (account, newCents) =>
      `Недостатньо коштів на рахунку «${account.name}»: після зміни баланс став би ` +
      `${formatMoney(fromCents(newCents))}. Зміни не збережено.`
    );
    const applied = await this.applyBalances(updates);
    try {
      return await this.http.patch(`/transactions/${id(transactionId)}`, data);
    } catch (error) {
      await this.rollbackBalances(applied);
      throw error;
    }
  }

  /** Видалення: витрату повертає на рахунок, дохід знімає (якщо гроші ще не витрачено) */
  async deleteTransaction(transactionId) {
    const transaction = await this.http.get(`/transactions/${id(transactionId)}`);
    assertNotFromRequest(transaction, "видалити");

    const updates = await this.prepareBalances(balanceDeltas(transaction, null), (account) =>
      `Неможливо видалити дохід ${formatMoney(transaction.amount)}: на рахунку «${account.name}» ` +
      `лише ${formatMoney(account.balance)}, частину цих коштів уже витрачено.`
    );
    const applied = await this.applyBalances(updates);
    try {
      await this.http.delete(`/transactions/${id(transactionId)}`);
      return transaction;
    } catch (error) {
      await this.rollbackBalances(applied);
      throw error;
    }
  }

  // ===================================================================
  // Заявки на витрату
  // ===================================================================

  /** Усі заявки (новіші спочатку); status — необов'язковий фільтр */
  getRequests({ status } = {}) {
    return this.http.get(`/requests${query({ status, _sort: "createdAt", _order: "desc" })}`);
  }

  getRequest(requestId) {
    return this.http.get(`/requests/${id(requestId)}`);
  }

  /** Заявки однієї людини (ім'я без урахування регістру, точний збіг) */
  findRequestsByRequester(name) {
    const pattern = `^${escapeRegExp(normalizeName(name))}$`;
    return this.http.get(`/requests${query({ requesterName_like: pattern, _sort: "createdAt", _order: "desc" })}`);
  }

  /**
   * Створення заявки клієнтом. Перевіряє на свіжих даних:
   * рахунок існує й відкритий для заявок, категорія — витрата,
   * сума не перевищує поточний баланс рахунку.
   */
  async createRequest({ requesterName, accountId, categoryId, amount, purpose }) {
    const [account, category] = await Promise.all([
      this.getAccount(accountId),
      this.http.get(`/categories/${id(categoryId)}`),
    ]);
    if (!account.openForRequests) {
      throw new DomainError(`Рахунок «${account.name}» закритий для заявок. Оберіть інший рахунок.`);
    }
    if (category.type !== "expense") {
      throw new DomainError("Для заявки потрібна категорія витрат.");
    }
    const problem = checkFunds(account, amount);
    if (problem) throw new DomainError(`${problem} Заявку не створено.`);

    const time = this.now().toISOString();
    return this.http.post("/requests", {
      requesterName: normalizeName(requesterName),
      accountId,
      categoryId,
      amount,
      purpose: normalizeName(purpose),
      status: STATUS.NEW,
      createdAt: time,
      updatedAt: time,
      adminComment: "",
    });
  }

  /**
   * Зміна статусу заявки. action: "approve" | "reject" | "cancel".
   * Допустимість переходу перевіряє об'єкт стану (патерн State) на свіжій версії заявки.
   */
  async updateRequestStatus(requestId, action, { reason } = {}) {
    const request = new ExpenseRequest(await this.getRequest(requestId), () => this.now().toISOString());

    if (action === "approve") return this.approveRequest(request);
    if (action === "reject") return this.http.patch(`/requests/${id(requestId)}`, request.reject(reason));
    if (action === "cancel") return this.http.patch(`/requests/${id(requestId)}`, request.cancel());
    throw new DomainError(`Невідома дія із заявкою: «${action}».`);
  }

  /**
   * ОСНОВНА ОПЕРАЦІЯ: схвалення заявки.
   * 1) State перевіряє, що заявка нова; 2) перевірка amount ≤ balance на свіжому балансі;
   * 3) списання з рахунку; 4) створення операції-витрати; 5) статус «Схвалена».
   * Якщо крок 4 або 5 не вдався — попередні зміни відкочуються.
   */
  async approveRequest(request) {
    const changes = request.approve(); // кидає DomainError, якщо заявка не нова
    const data = request.data;

    let account;
    try {
      account = await this.getAccount(data.accountId);
    } catch (error) {
      if (error instanceof NotFoundError) throw new DomainError("Рахунок заявки вже не існує. Відхиліть заявку.");
      throw error;
    }
    const problem = checkFunds(account, data.amount);
    if (problem) throw new DomainError(`${problem} Заявку не схвалено — вона лишається новою.`);

    const newBalance = fromCents(toCents(account.balance) - toCents(data.amount));
    const applied = await this.applyBalances([{ account, newBalance }]);

    let transaction;
    try {
      transaction = await this.http.post("/transactions", {
        type: "expense",
        amount: data.amount,
        date: todayISO(this.now()),
        accountId: data.accountId,
        categoryId: data.categoryId,
        comment: `За заявкою: ${data.purpose} (${data.requesterName})`.slice(0, 100),
        requestId: data.id,
      });
    } catch (error) {
      await this.rollbackBalances(applied);
      throw error;
    }

    try {
      const saved = await this.http.patch(`/requests/${id(data.id)}`, { ...changes, transactionId: transaction.id });
      return { request: saved, transaction, account, newBalance };
    } catch (error) {
      await this.safe(() => this.http.delete(`/transactions/${id(transaction.id)}`));
      await this.rollbackBalances(applied);
      throw error;
    }
  }

  // ===================================================================
  // Внутрішні допоміжні методи для балансів
  // ===================================================================

  /** Бере свіжі баланси й перевіряє, що жоден рахунок не піде в мінус */
  async prepareBalances(deltas, describeProblem) {
    const updates = [];
    for (const [accountId, deltaCents] of Object.entries(deltas)) {
      const account = await this.getAccount(accountId);
      const newCents = toCents(account.balance) + deltaCents;
      if (newCents < 0) throw new DomainError(describeProblem(account, newCents));
      updates.push({ account, newBalance: fromCents(newCents) });
    }
    return updates;
  }

  /** Записує нові баланси; при збої повертає вже змінені рахунки */
  async applyBalances(updates) {
    const applied = [];
    try {
      for (const { account, newBalance } of updates) {
        await this.http.patch(`/accounts/${id(account.id)}`, { balance: newBalance });
        applied.push(account);
      }
    } catch (error) {
      await this.rollbackBalances(applied);
      throw error;
    }
    return applied;
  }

  async rollbackBalances(accounts) {
    for (const account of accounts) {
      await this.safe(() => this.http.patch(`/accounts/${id(account.id)}`, { balance: account.balance }));
    }
  }

  /** Відкат — найкраща спроба: якщо сервер недоступний, помилку відкату ігноруємо */
  async safe(action) {
    try {
      await action();
    } catch (ignored) {
      // нічого: основна помилка вже буде показана користувачу
    }
  }
}

// ---------------------------------------------------------------------
// Чисті функції розрахунку балансу
// ---------------------------------------------------------------------

/** Вплив операції на баланс у копійках: дохід додає, витрата віднімає */
export function effectCents(transaction) {
  const cents = toCents(transaction.amount);
  return transaction.type === "income" ? cents : -cents;
}

/** Зміни балансів (у копійках) при заміні операції oldT на newT; будь-яка може бути null */
export function balanceDeltas(oldT, newT) {
  const deltas = {};
  if (oldT) deltas[oldT.accountId] = (deltas[oldT.accountId] || 0) - effectCents(oldT);
  if (newT) deltas[newT.accountId] = (deltas[newT.accountId] || 0) + effectCents(newT);
  Object.keys(deltas).forEach((key) => {
    if (deltas[key] === 0) delete deltas[key];
  });
  return deltas;
}

function assertNotFromRequest(transaction, verb) {
  if (transaction.requestId) {
    throw new DomainError(
      `Операцію створено за схваленою заявкою, її не можна ${verb}: інакше заявка й баланс розійдуться.`
    );
  }
}

/** Прибирає порожні посилання, щоб JSON Server не видалив запис каскадно */
function withoutEmptyLinks(data) {
  const copy = { ...data };
  Object.keys(copy).forEach((key) => {
    if (key.endsWith("Id") && (copy[key] === null || copy[key] === undefined || copy[key] === "")) delete copy[key];
  });
  return copy;
}
