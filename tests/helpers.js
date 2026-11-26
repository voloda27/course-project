/*
 * Допоміжні функції автотестів: запуск справжнього JSON Server 0.17.4
 * на вільному порту з тимчасовою копією навчальних даних (data/db.seed.json).
 * Робочий db.json тести не змінюють.
 */
import jsonServer from "json-server";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * @param {{ dir?: string }} options  dir — каталог уже існуючого db.json (для перевірки перезапуску)
 */
export async function startServer({ dir: existingDir } = {}) {
  const dir = existingDir || mkdtempSync(join(tmpdir(), "finance-test-"));
  const file = join(dir, "db.json");
  if (!existingDir) copyFileSync(join(root, "data", "db.seed.json"), file);

  const app = jsonServer.create();
  app.use(jsonServer.defaults({ logger: false, static: dir }));
  app.use(jsonServer.router(file));

  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const url = `http://127.0.0.1:${server.address().port}`;

  return {
    url,
    dir,
    /** Вміст db.json на диску — перевірка, що дані справді збережено */
    readDb: () => JSON.parse(readFileSync(file, "utf8")),
    /** keep: true — не видаляти файл даних (щоб запустити сервер знову) */
    stop: async ({ keep = false } = {}) => {
      await new Promise((resolve) => server.close(resolve));
      if (!keep) rmSync(dir, { recursive: true, force: true });
    },
  };
}
