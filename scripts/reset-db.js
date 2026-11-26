/*
 * Відновлює початкові навчальні дані: копіює data/db.seed.json → db.json.
 * Запуск: npm run reset (JSON Server бажано попередньо зупинити — Ctrl+C).
 */
import { copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
copyFileSync(join(root, "data", "db.seed.json"), join(root, "db.json"));
console.log("db.json відновлено з data/db.seed.json");
