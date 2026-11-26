/*
 * Перевірки правил введення й головного правила (js/validation.js, js/money.js).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkFunds, validatePersonName, validateRequest, validateTransaction } from "../js/validation.js";
import { parseAmount, toCents, fromCents } from "../js/money.js";

const accounts = [
  { id: "1", name: "Готівка", balance: 1267.6, openForRequests: true },
  { id: "3", name: "Скарбничка", balance: 6000, openForRequests: false },
];
const categories = [
  { id: "1", name: "Продукти", type: "expense" },
  { id: "7", name: "Стипендія", type: "income" },
];
const validRequest = { requesterName: "Олена", accountId: "1", categoryId: "1", amountText: "120,50", purpose: "Продукти" };

test("VA-1 розбір суми: кома, крапка, пробіли", () => {
  assert.deepEqual(parseAmount("1 267,60"), { value: 1267.6 });
  assert.deepEqual(parseAmount("0.5"), { value: 0.5 });
  assert.equal(parseAmount("").error, "empty");
  assert.equal(parseAmount("12,345").error, "format");
  assert.equal(parseAmount("-5").error, "format");
  assert.equal(parseAmount("abc").error, "format");
});

test("VA-2 гроші в копійках без похибки дробових чисел", () => {
  assert.equal(fromCents(toCents(0.1) + toCents(0.2)), 0.3);
  assert.equal(toCents(1267.6), 126760);
});

test("VA-3 коректна заявка проходить перевірку", () => {
  assert.deepEqual(validateRequest(validRequest, accounts, categories), []);
});

test("VA-4 заявка: порожні обов'язкові поля", () => {
  const errors = validateRequest({ requesterName: "", accountId: "", categoryId: "", amountText: "", purpose: "" }, accounts, categories);
  assert.equal(errors.length, 5);
});

test("VA-5 заявка: закритий рахунок, категорія доходу, нульова сума", () => {
  const errors = validateRequest({ ...validRequest, accountId: "3", categoryId: "7", amountText: "0" }, accounts, categories);
  assert.ok(errors.some((e) => e.includes("закритий для заявок")));
  assert.ok(errors.some((e) => e.includes("категорія витрат")));
  assert.ok(errors.some((e) => e.includes("більшою за 0")));
});

test("VA-6 ім'я: лише літери, пробіл, апостроф, дефіс", () => {
  assert.deepEqual(validatePersonName("Анна-Марія"), []);
  assert.deepEqual(validatePersonName("Мар'яна"), []);
  assert.equal(validatePersonName("<b>").length, 1);
  assert.equal(validatePersonName("О").length, 1);
});

test("VA-7 головне правило: межа amount = balance дозволена, +0,01 — ні", () => {
  assert.equal(checkFunds(accounts[0], 1267.6), null);
  assert.match(checkFunds(accounts[0], 1267.61), /Недостатньо коштів.*1\s267,60/);
});

test("VA-8 операція: дата в майбутньому і нереальна дата", () => {
  const base = { type: "expense", amountText: "10", accountId: "1", categoryId: "1", comment: "" };
  assert.ok(validateTransaction({ ...base, date: "2026-11-05" }, accounts, categories, "2026-11-04")
    .some((e) => e.includes("майбутньому")));
  assert.ok(validateTransaction({ ...base, date: "2026-02-31" }, accounts, categories, "2026-11-04")
    .some((e) => e.includes("реальною датою")));
  assert.deepEqual(validateTransaction({ ...base, date: "2026-11-04" }, accounts, categories, "2026-11-04"), []);
});
