/*
 * Правила перевірки введених даних (docs/task.md, розділ 5).
 * Кожна функція повертає масив текстів помилок: порожній — дані коректні.
 * Функції чисті: дані для перевірки унікальності передаються параметрами.
 */
import { formatMoney, isValidISODate, normalizeName, parseAmount, todayISO, toCents, fromCents } from "./money.js";

export const ACCOUNT_TYPES = { cash: "Готівка", card: "Картка", savings: "Заощадження" };
export const TRANSACTION_TYPES = { income: "Дохід", expense: "Витрата" };

export const LIMITS = {
  nameMin: 2,
  accountNameMax: 40,
  categoryNameMax: 30,
  requesterNameMax: 40,
  accountBalanceMax: 10000000,
  amountMax: 1000000,
  commentMax: 100,
  purposeMin: 3,
  purposeMax: 100,
  reasonMin: 3,
  reasonMax: 100,
  minDate: "2000-01-01",
};

// Ім'я: літери, пробіл, апостроф, дефіс; починається з літери
const PERSON_NAME = /^\p{L}[\p{L}'ʼ’\- ]*$/u;

/** Рахунок. Баланс перевіряється лише під час створення — далі він змінюється операціями. */
export function validateAccount(input, accounts, editingId = null) {
  const errors = [];
  const name = normalizeName(input.name);

  if (name.length < LIMITS.nameMin || name.length > LIMITS.accountNameMax) {
    errors.push(`Назва рахунку має містити від ${LIMITS.nameMin} до ${LIMITS.accountNameMax} символів.`);
  } else if (accounts.some((a) => a.id !== editingId && a.name.toLowerCase() === name.toLowerCase())) {
    errors.push(`Рахунок із назвою «${name}» уже існує.`);
  }

  if (!ACCOUNT_TYPES[input.type]) errors.push("Оберіть тип рахунку.");

  if (!editingId) {
    const raw = String(input.balanceText ?? "").trim();
    const parsed = raw === "" ? { value: 0 } : parseAmount(raw);
    if (parsed.error) {
      errors.push("Початковий баланс має бути невід'ємним числом з не більше ніж двома знаками після коми (напр., 1500,50).");
    } else if (parsed.value > LIMITS.accountBalanceMax) {
      errors.push(`Початковий баланс не може перевищувати ${formatMoney(LIMITS.accountBalanceMax)}.`);
    }
  }
  return errors;
}

/**
 * Категорія. usedCount — кількість операцій і заявок за цією категорією:
 * тип категорії, яку вже використано, змінювати не можна.
 */
export function validateCategory(input, categories, editingId = null, usedCount = 0) {
  const errors = [];
  const name = normalizeName(input.name);

  if (!TRANSACTION_TYPES[input.type]) errors.push("Оберіть тип категорії.");

  if (name.length < LIMITS.nameMin || name.length > LIMITS.categoryNameMax) {
    errors.push(`Назва категорії має містити від ${LIMITS.nameMin} до ${LIMITS.categoryNameMax} символів.`);
  } else if (categories.some((c) => c.id !== editingId && c.type === input.type && c.name.toLowerCase() === name.toLowerCase())) {
    errors.push(`Категорія «${name}» серед ${input.type === "income" ? "доходів" : "витрат"} уже існує.`);
  }

  if (editingId) {
    const original = categories.find((c) => c.id === editingId);
    if (original && original.type !== input.type && usedCount > 0) {
      errors.push(`Не можна змінити тип категорії «${original.name}»: її вже використано в операціях або заявках.`);
    }
  }
  return errors;
}

/** Спільна перевірка суми (операції та заявки) */
function amountErrors(amountText, what) {
  const parsed = parseAmount(amountText);
  if (parsed.error === "empty") return [`Вкажіть суму ${what}.`];
  if (parsed.error) return ["Сума має бути додатним числом з не більше ніж двома знаками після коми (напр., 120,50)."];
  if (parsed.value <= 0) return ["Сума має бути більшою за 0."];
  if (parsed.value > LIMITS.amountMax) return [`Сума не може перевищувати ${formatMoney(LIMITS.amountMax)}.`];
  return [];
}

/** Операція доходу чи витрати (без перевірки балансу — вона в Repository). */
export function validateTransaction(input, accounts, categories, today = todayISO()) {
  const errors = [];

  if (!TRANSACTION_TYPES[input.type]) errors.push("Оберіть тип операції.");
  errors.push(...amountErrors(input.amountText, "операції"));

  if (!input.date) {
    errors.push("Вкажіть дату операції.");
  } else if (!isValidISODate(input.date)) {
    errors.push("Дата має бути реальною датою у форматі ДД.ММ.РРРР.");
  } else if (input.date < LIMITS.minDate) {
    errors.push("Дата не може бути раніше за 01.01.2000.");
  } else if (input.date > today) {
    errors.push("Дата не може бути в майбутньому.");
  }

  if (!input.accountId) errors.push("Оберіть рахунок.");
  else if (!accounts.some((a) => a.id === input.accountId)) errors.push("Обраного рахунку не існує. Оновіть сторінку.");

  const category = categories.find((c) => c.id === input.categoryId);
  if (!input.categoryId) errors.push("Оберіть категорію.");
  else if (!category) errors.push("Обраної категорії не існує. Оновіть сторінку.");
  else if (category.type !== input.type) errors.push(`Категорія «${category.name}» не відповідає типу операції.`);

  if (String(input.comment ?? "").trim().length > LIMITS.commentMax) {
    errors.push(`Коментар не може бути довшим за ${LIMITS.commentMax} символів.`);
  }
  return errors;
}

/** Ім'я члена родини, який подає заявку */
export function validatePersonName(text) {
  const name = normalizeName(text);
  if (name.length < LIMITS.nameMin || name.length > LIMITS.requesterNameMax) {
    return [`Ім'я має містити від ${LIMITS.nameMin} до ${LIMITS.requesterNameMax} символів.`];
  }
  if (!PERSON_NAME.test(name)) {
    return ["Ім'я може містити лише літери, пробіл, апостроф і дефіс."];
  }
  return [];
}

/** Заявка на витрату від члена родини */
export function validateRequest(input, accounts, categories) {
  const errors = [...validatePersonName(input.requesterName)];

  const account = accounts.find((a) => a.id === input.accountId);
  if (!input.accountId) errors.push("Оберіть рахунок.");
  else if (!account) errors.push("Обраного рахунку не існує. Оновіть сторінку.");
  else if (!account.openForRequests) errors.push(`Рахунок «${account.name}» закритий для заявок.`);

  const category = categories.find((c) => c.id === input.categoryId);
  if (!input.categoryId) errors.push("Оберіть категорію витрати.");
  else if (!category) errors.push("Обраної категорії не існує. Оновіть сторінку.");
  else if (category.type !== "expense") errors.push("Для заявки потрібна категорія витрат.");

  errors.push(...amountErrors(input.amountText, "заявки"));

  const purpose = normalizeName(input.purpose);
  if (purpose.length < LIMITS.purposeMin || purpose.length > LIMITS.purposeMax) {
    errors.push(`Опишіть призначення витрати: від ${LIMITS.purposeMin} до ${LIMITS.purposeMax} символів.`);
  }
  return errors;
}

/** Причина відхилення заявки (обов'язкова) */
export function validateReason(text) {
  const reason = normalizeName(text);
  if (reason.length < LIMITS.reasonMin || reason.length > LIMITS.reasonMax) {
    return [`Вкажіть причину відхилення: від ${LIMITS.reasonMin} до ${LIMITS.reasonMax} символів.`];
  }
  return [];
}

/**
 * ГОЛОВНЕ ПРАВИЛО: витрату можна провести, лише якщо її сума
 * не перевищує поточний баланс рахунку (amount ≤ balance).
 * Повертає текст помилки або null.
 */
export function checkFunds(account, amount) {
  const amountCents = toCents(amount);
  const balanceCents = toCents(account.balance);
  if (amountCents > balanceCents) {
    return `Недостатньо коштів на рахунку «${account.name}»: доступно ${formatMoney(fromCents(balanceCents))}, ` +
      `потрібно ${formatMoney(fromCents(amountCents))}.`;
  }
  return null;
}
