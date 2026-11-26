/*
 * Патерн State (GoF) для статусу заявки на витрату.
 *
 * Учасники:
 *   Context        — ExpenseRequest: зберігає дані заявки й поточний стан,
 *                    делегує йому дії approve / reject / cancel;
 *   State          — RequestState: спільний інтерфейс; за замовчуванням дія заборонена;
 *   ConcreteState  — NewState, ApprovedState, RejectedState, CancelledState.
 *
 * Дозволені переходи:
 *   new → approved (адміністратор схвалює)
 *   new → rejected (адміністратор відхиляє з причиною)
 *   new → cancelled (клієнт скасовує власну заявку)
 *   approved, rejected, cancelled — кінцеві стани.
 *
 * Додати новий статус = додати один клас стану, не змінюючи if/switch по коду.
 */
import { DomainError } from "./errors.js";
import { normalizeName } from "./money.js";
import { validateReason } from "./validation.js";

export const STATUS = Object.freeze({
  NEW: "new",
  APPROVED: "approved",
  REJECTED: "rejected",
  CANCELLED: "cancelled",
});

// Назви дій для повідомлень про заборонений перехід
const ACTION_NAMES = { approve: "схвалити", reject: "відхилити", cancel: "скасувати" };

/** State — базовий клас: у кінцевому стані жодна дія не дозволена. */
class RequestState {
  constructor(code, label) {
    this.code = code;
    this.label = label;
  }

  get isFinal() {
    return true;
  }

  /** Дії адміністратора, доступні в цьому стані */
  get adminActions() {
    return [];
  }

  /** Дії клієнта, доступні в цьому стані */
  get clientActions() {
    return [];
  }

  approve() {
    this.deny("approve");
  }

  reject() {
    this.deny("reject");
  }

  cancel() {
    this.deny("cancel");
  }

  deny(action) {
    throw new DomainError(
      `Заявку у статусі «${this.label}» не можна ${ACTION_NAMES[action]}: змінювати можна лише нові заявки.`
    );
  }
}

/** ConcreteState: нова заявка — єдиний стан, з якого можливі переходи. */
class NewState extends RequestState {
  constructor() {
    super(STATUS.NEW, "Нова");
  }

  get isFinal() {
    return false;
  }

  get adminActions() {
    return ["approve", "reject"];
  }

  get clientActions() {
    return ["cancel"];
  }

  approve(request) {
    request.changeState(STATUS.APPROVED, { adminComment: "" });
  }

  reject(request, reason) {
    const errors = validateReason(reason);
    if (errors.length > 0) throw new DomainError(errors[0]);
    request.changeState(STATUS.REJECTED, { adminComment: normalizeName(reason) });
  }

  cancel(request) {
    request.changeState(STATUS.CANCELLED);
  }
}

class ApprovedState extends RequestState {
  constructor() {
    super(STATUS.APPROVED, "Схвалена");
  }
}

class RejectedState extends RequestState {
  constructor() {
    super(STATUS.REJECTED, "Відхилена");
  }
}

class CancelledState extends RequestState {
  constructor() {
    super(STATUS.CANCELLED, "Скасована");
  }
}

// Стани не мають власних даних, тому достатньо одного екземпляра кожного
const STATES = Object.freeze({
  [STATUS.NEW]: new NewState(),
  [STATUS.APPROVED]: new ApprovedState(),
  [STATUS.REJECTED]: new RejectedState(),
  [STATUS.CANCELLED]: new CancelledState(),
});

/** Повертає об'єкт стану за кодом із db.json */
export function getState(code) {
  const state = STATES[code];
  if (!state) throw new DomainError(`Невідомий статус заявки «${code}».`);
  return state;
}

/** Українська назва статусу для відображення */
export function statusLabel(code) {
  return STATES[code] ? STATES[code].label : code;
}

/** Context — заявка, поведінка якої залежить від поточного стану. */
export class ExpenseRequest {
  constructor(data, now = () => new Date().toISOString()) {
    this.data = { ...data };
    this.state = getState(data.status);
    this.now = now;
    this.changes = null; // поля, які потрібно зберегти на сервері (PATCH)
  }

  get status() {
    return this.state.code;
  }

  /** Повертає зміни для PATCH або кидає DomainError */
  approve() {
    this.state.approve(this);
    return this.changes;
  }

  reject(reason) {
    this.state.reject(this, reason);
    return this.changes;
  }

  cancel() {
    this.state.cancel(this);
    return this.changes;
  }

  /** Викликають лише об'єкти станів: перемикає стан і запам'ятовує зміни */
  changeState(newStatus, extra = {}) {
    this.state = getState(newStatus);
    this.changes = { status: newStatus, updatedAt: this.now(), ...extra };
    Object.assign(this.data, this.changes);
  }
}
