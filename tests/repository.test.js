/*
 * Перевірки патерну Repository (js/repository.js) на справжньому JSON Server 0.17.4.
 * Кожен тест отримує власний сервер із чистою копією навчальних даних,
 * тому тести не залежать один від одного.
 */
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { startServer } from "./helpers.js";
import { HttpClient } from "../js/api.js";
import { FinanceRepository } from "../js/repository.js";
import { ConnectionError, DomainError, NotFoundError } from "../js/errors.js";

const FIXED_NOW = () => new Date("2026-11-04T12:00:00");
let server;
let repo;

beforeEach(async () => {
  server = await startServer();
  repo = new FinanceRepository(new HttpClient(server.url), FIXED_NOW);
});

afterEach(async () => {
  await server.stop();
});

const newRequest = (overrides = {}) => ({
  requesterName: "Андрій",
  accountId: "1",
  categoryId: "2",
  amount: 100,
  purpose: "Проїзд",
  ...overrides,
});

test("RP-1 читання даних через API (GET)", async () => {
  assert.equal((await repo.getAccounts()).length, 4);
  assert.equal((await repo.getRequests()).length, 5);
  const fresh = await repo.getRequests({ status: "new" });
  assert.deepEqual(fresh.map((r) => r.id), ["5", "4"]); // новіші спочатку
});

test("RP-2 створення заявки (POST) зберігається в db.json зі статусом new", async () => {
  const created = await repo.createRequest(newRequest({ requesterName: "  Андрій  ", purpose: " Проїзд   у метро " }));
  assert.equal(created.status, "new");
  assert.equal(created.requesterName, "Андрій");
  assert.equal(created.purpose, "Проїзд у метро");
  const saved = server.readDb().requests.find((r) => r.id === created.id);
  assert.equal(saved.amount, 100);
  assert.equal(saved.transactionId, undefined); // без порожнього посилання
});

test("RP-3 заявка більша за баланс не створюється (негативна)", async () => {
  await assert.rejects(repo.createRequest(newRequest({ amount: 1267.61 })), /Недостатньо коштів.*Заявку не створено/);
  await assert.rejects(repo.createRequest(newRequest({ accountId: "4", amount: 1 })), DomainError); // баланс 0
  assert.equal(server.readDb().requests.length, 5);
});

test("RP-4 заявка на закритий рахунок не створюється (негативна)", async () => {
  await assert.rejects(repo.createRequest(newRequest({ accountId: "3" })), /закритий для заявок/);
});

test("RP-5 схвалення: списання, операція-витрата, статус approved", async () => {
  const result = await repo.updateRequestStatus("4", "approve"); // 150 ₴ з Готівки (1267,60)
  assert.equal(result.newBalance, 1117.6);
  const db = server.readDb();
  assert.equal(db.accounts.find((a) => a.id === "1").balance, 1117.6);
  const request = db.requests.find((r) => r.id === "4");
  assert.equal(request.status, "approved");
  const tx = db.transactions.find((t) => t.id === request.transactionId);
  assert.equal(tx.requestId, "4");
  assert.equal(tx.type, "expense");
  assert.equal(tx.amount, 150);
  assert.equal(tx.date, "2026-11-04");
});

test("RP-6 схвалення при нестачі коштів: відмова, дані не змінено (негативна)", async () => {
  const created = await repo.createRequest(newRequest({ amount: 1267.6 })); // увесь баланс
  await repo.conductTransaction({ type: "expense", amount: 0.01, date: "2026-11-04", accountId: "1", categoryId: "1", comment: "" });
  const before = server.readDb();
  await assert.rejects(repo.updateRequestStatus(created.id, "approve"), /Недостатньо коштів.*лишається новою/);
  const after = server.readDb();
  assert.deepEqual(after, before);
  assert.equal(after.requests.find((r) => r.id === created.id).status, "new");
});

test("RP-7 повторне схвалення та скасування розглянутої заявки заборонені (State)", async () => {
  await repo.updateRequestStatus("4", "approve");
  await assert.rejects(repo.updateRequestStatus("4", "approve"), DomainError);
  await assert.rejects(repo.updateRequestStatus("2", "cancel"), /Відхилена.*не можна скасувати/);
  assert.equal(server.readDb().transactions.length, 10); // одна нова операція, не дві
});

test("RP-8 відхилення: без причини — відмова, з причиною — rejected", async () => {
  await assert.rejects(repo.updateRequestStatus("5", "reject", { reason: "" }), DomainError);
  assert.equal(server.readDb().requests.find((r) => r.id === "5").status, "new");
  await repo.updateRequestStatus("5", "reject", { reason: "Купимо разом у суботу" });
  const saved = server.readDb().requests.find((r) => r.id === "5");
  assert.equal(saved.status, "rejected");
  assert.equal(saved.adminComment, "Купимо разом у суботу");
});

test("RP-9 скасування клієнтом нової заявки", async () => {
  await repo.updateRequestStatus("4", "cancel");
  assert.equal(server.readDb().requests.find((r) => r.id === "4").status, "cancelled");
});

test("RP-10 пошук заявок за ім'ям без урахування регістру", async () => {
  const found = await repo.findRequestsByRequester("  олена ");
  assert.deepEqual(found.map((r) => r.id), ["5", "1"]);
  assert.deepEqual(await repo.findRequestsByRequester("Оле"), []); // лише точний збіг імені
});

test("RP-11 рахунок і категорію з пов'язаними записами не видалено", async () => {
  await assert.rejects(repo.deleteAccount("1"), /Неможливо видалити рахунок/);
  await assert.rejects(repo.deleteCategory("2"), /Неможливо видалити категорію/);
  const db = server.readDb();
  assert.equal(db.accounts.length, 4);
  assert.equal(db.requests.length, 5);
  assert.equal(db.transactions.length, 9);
});

test("RP-12 видалення невикористаної категорії не зачіпає заявки (каскад JSON Server)", async () => {
  await repo.deleteCategory("6"); // «Одяг»
  const db = server.readDb();
  assert.equal(db.categories.some((c) => c.id === "6"), false);
  assert.equal(db.requests.length, 5);
  assert.equal(db.transactions.length, 9);
});

test("RP-13 операцію, створену за заявкою, не можна видалити чи змінити", async () => {
  await assert.rejects(repo.deleteTransaction("8"), /створено за схваленою заявкою/);
  await assert.rejects(repo.editTransaction("8", { type: "expense", amount: 1, date: "2026-10-20", accountId: "2", categoryId: "5", comment: "" }), DomainError);
});

test("RP-14 відсутній запис — NotFoundError", async () => {
  await assert.rejects(repo.getRequest("nope"), NotFoundError);
  await assert.rejects(repo.updateRequestStatus("nope", "approve"), NotFoundError);
});

test("RP-15 сервер недоступний — ConnectionError", async () => {
  const offline = new FinanceRepository(new HttpClient(server.url));
  await server.stop();
  server = { stop: async () => {} };
  await assert.rejects(offline.getAccounts(), ConnectionError);
});

test("RP-16 дані зберігаються після перезапуску сервера", async () => {
  const created = await repo.createRequest(newRequest());
  await repo.updateRequestStatus(created.id, "approve");

  // Зупиняємо сервер і запускаємо новий з тим самим файлом db.json
  const { dir } = server;
  await server.stop({ keep: true });
  server = await startServer({ dir });
  const restarted = new FinanceRepository(new HttpClient(server.url));

  const request = await restarted.getRequest(created.id);
  assert.equal(request.status, "approved");
  assert.equal((await restarted.getAccount("1")).balance, 1167.6);
});
