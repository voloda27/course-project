/*
 * Перевірки патерну State (js/request-states.js):
 * дозволені й заборонені переходи статусу заявки.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { ExpenseRequest, STATUS, getState, statusLabel } from "../js/request-states.js";
import { DomainError } from "../js/errors.js";

const NOW = "2026-11-04T10:00:00.000Z";
const make = (status) => new ExpenseRequest({ id: "7", status, amount: 100 }, () => NOW);

test("ST-1 нова заявка: схвалення змінює стан на approved", () => {
  const request = make(STATUS.NEW);
  const changes = request.approve();
  assert.equal(request.status, "approved");
  assert.deepEqual(changes, { status: "approved", updatedAt: NOW, adminComment: "" });
});

test("ST-2 нова заявка: відхилення зберігає причину", () => {
  const request = make(STATUS.NEW);
  const changes = request.reject("  Перевищує   бюджет ");
  assert.equal(request.status, "rejected");
  assert.equal(changes.adminComment, "Перевищує бюджет");
});

test("ST-3 нова заявка: клієнт може скасувати", () => {
  const request = make(STATUS.NEW);
  assert.equal(request.cancel().status, "cancelled");
});

test("ST-4 відхилення без причини заборонено, стан лишається new", () => {
  const request = make(STATUS.NEW);
  assert.throws(() => request.reject(" "), DomainError);
  assert.throws(() => request.reject("ок"), DomainError); // менше 3 символів
  assert.equal(request.status, "new");
  assert.equal(request.changes, null);
});

test("ST-5 кінцеві стани не дозволяють жодного переходу", () => {
  for (const status of [STATUS.APPROVED, STATUS.REJECTED, STATUS.CANCELLED]) {
    for (const action of ["approve", "cancel"]) {
      const request = make(status);
      assert.throws(() => request[action](), DomainError, `${status}.${action}`);
      assert.equal(request.status, status);
    }
    assert.throws(() => make(status).reject("Будь-яка причина"), DomainError);
  }
});

test("ST-6 повторне схвалення вже схваленої заявки — помилка з поясненням", () => {
  const request = make(STATUS.NEW);
  request.approve();
  assert.throws(() => request.approve(), /Схвалена.*не можна схвалити/);
});

test("ST-7 доступні дії залежать від стану", () => {
  assert.deepEqual(getState("new").adminActions, ["approve", "reject"]);
  assert.deepEqual(getState("new").clientActions, ["cancel"]);
  assert.deepEqual(getState("approved").adminActions, []);
  assert.deepEqual(getState("cancelled").clientActions, []);
  assert.equal(statusLabel("rejected"), "Відхилена");
});

test("ST-8 невідомий статус у даних — DomainError", () => {
  assert.throws(() => new ExpenseRequest({ status: "archived" }), DomainError);
});
