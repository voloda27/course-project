# Сімейний бюджет («Особисті фінанси»)

Курсовий проєкт з дисципліни «Конструювання програмного забезпечення».

- **Автор:** Цебенко Володимир Володимирович, група ІС-23-01
- **Керівник:** Ковальчук В. Я.
- **Тема:** № 22 «Особисті фінанси»
- **Рівень складності:** ІІІ — достатній (7–9 балів)
- **Версія:** 0.4.0 (етап 4 — функціональні компоненти сторінок)

## Призначення

Вебзастосунок для спільного бюджету родини. Він має дві сторінки, які працюють з одними даними через JSON Server:

- **`client.html` — член родини.** Бачить рахунки, відкриті для заявок, подає заявку на витрату, стежить за її статусом і може скасувати нову заявку.
- **`admin.html` — власник бюджету.** Схвалює або відхиляє заявки, керує рахунками й категоріями, веде журнал доходів і витрат з пошуком, фільтрами та сортуванням.

**Основна операція — схвалення заявки.** Програма перевіряє `сума ≤ баланс рахунку`, списує гроші, створює операцію-витрату й змінює статус заявки на «Схвалена». Якщо коштів не вистачає, нічого не змінюється.

Усі дані — вигадані навчальні. Вхід і ролі не передбачені; дві сторінки не є захистом доступу.

## Технології

| Засіб | Версія | Для чого |
| --- | --- | --- |
| HTML, CSS, JavaScript | ES-модулі, без фреймворків | Сторінки й логіка |
| Node.js | LTS | Запуск JSON Server |
| [JSON Server](https://github.com/typicode/json-server/tree/v0.17.4) | **0.17.4** (`devDependencies`, зафіксовано в `package-lock.json`) | REST API над `db.json` |
| Live Server (VS Code, Ritwick Dey) | — | HTTP-сервер для сторінок |
| Git | — | Історія змін |

## Запуск

Команди виконуються в терміналі VS Code, відкритому **в папці `course-project`**.

1. Встановіть залежності (один раз):
   ```
   npm install
   ```
2. Запустіть JSON Server і не закривайте цей термінал:
   ```
   npm run server
   ```
   Це те саме, що `npx json-server --watch db.json --port 5000`. Має з'явитися список `Resources`.
3. Клацніть правою кнопкою по `index.html` → **Open with Live Server** і оберіть сторінку.

### Адреси

| Що | Адреса |
| --- | --- |
| Головна сторінка | `http://127.0.0.1:5500/index.html` |
| Сторінка члена родини | `http://127.0.0.1:5500/client.html` |
| Сторінка власника бюджету | `http://127.0.0.1:5500/admin.html` |
| API (JSON Server) | `http://localhost:5000` — `/accounts`, `/categories`, `/transactions`, `/requests` |

Адресу API змінюють лише в `js/config.js`. Сторінки треба відкривати через Live Server, а не подвійним кліком: ES-модулі й `fetch` не працюють з адресою `file://`.

Щоб Live Server не перезавантажував сторінку після кожного запису в `db.json`, у файлі `.vscode/settings.json` має бути:

```json
{ "liveServer.settings.ignoreFiles": [".vscode/**", "db.json", "package.json", "package-lock.json", "node_modules/**", "docs/**", "**/*.md"] }
```

### Повернення початкових даних

Після демонстрації `db.json` змінюється. Щоб повернути навчальні дані з останнього комміту, зупиніть JSON Server (Ctrl+C) і виконайте:
```
git checkout -- db.json
```

## Демонстраційний сценарій

1. **`client.html`:** ім'я «Олена», рахунок «Готівка», категорія «Продукти», сума 250, призначення «Овочі на тиждень» → «Надіслати заявку». З'являється підтвердження й статус «Нова».
2. **`admin.html`:** «Оновити» → у заявки «Схвалити» → OK. Баланс «Готівки» стає 1 017,60 ₴, у журналі з'являється витрата «за заявкою».
3. **`client.html`:** «Оновити» в «Мої заявки» — статус «Схвалена».
4. **Негативна перевірка:** заявка на 10 ₴ з «Дорожньої картки» (баланс 0) → «Недостатньо коштів… Заявку не створено».
5. **Збереження:** зупиніть JSON Server (Ctrl+C), запустіть знову (`npm run server`), оновіть сторінки — дані на місці.
6. **Помилка сервера:** при зупиненому JSON Server обидві сторінки показують червоний банер «Перевірте, чи запущений JSON Server».

У DevTools → Network видно запити `GET`, `POST /requests`, `PATCH /requests/:id`, `PATCH /accounts/:id`, `POST /transactions`.

**Керування рахунками (пропозиціями) через API** на `admin.html`:
- додати рахунок — `POST /accounts`;
- змінити назву або «Відкритий для заявок» — `PATCH /accounts/:id`;
- видалити рахунок без операцій і заявок — `DELETE /accounts/:id` після підтвердження.

Рахунок, з яким пов'язані операції чи заявки, видалити не можна: програма пояснює, скільки записів пов'язано (погоджене правило, `docs/task.md`, розділ 5.5).

## Докази етапу 4

| Скриншот | Що показано |
| --- | --- |
| [03-client-request-created.png](docs/screenshots/03-client-request-created.png) | Клієнт створив заявку (POST), підтвердження після відповіді сервера |
| [04-admin-new-request.png](docs/screenshots/04-admin-new-request.png) | Нова заявка в адміністратора після «Оновити» |
| [05-client-status-approved.png](docs/screenshots/05-client-status-approved.png) | Клієнт бачить статус «Схвалена» після оновлення |
| [01-client.png](docs/screenshots/01-client.png), [02-admin.png](docs/screenshots/02-admin.png) | Обидві сторінки |
| [08-client-server-down.png](docs/screenshots/08-client-server-down.png), [09-admin-server-down.png](docs/screenshots/09-admin-server-down.png) | JSON Server зупинено |

## Структура

```
course-project/
├── index.html            — головна: вибір сторінки
├── client.html           — сторінка члена родини
├── admin.html            — сторінка власника бюджету
├── css/styles.css        — спільні стилі
├── js/
│   ├── config.js         — API_URL (єдине місце)
│   ├── api.js            — HttpClient: fetch, перевірка response.ok
│   ├── errors.js         — ConnectionError, NotFoundError, HttpError, DomainError
│   ├── repository.js     — патерн Repository (FinanceRepository)
│   ├── request-states.js — патерн State (ExpenseRequest і стани заявки)
│   ├── validation.js     — перевірка введення, головне правило checkFunds
│   ├── money.js          — гроші в копійках, формати
│   ├── ui.js             — повідомлення, стани списків
│   ├── client.js         — логіка client.html
│   └── admin.js          — логіка admin.html
├── db.json               — дані JSON Server: accounts, categories, transactions, requests
├── docs/
│   ├── task.md           — постановка завдання, вимоги ФВ/НФВ
│   ├── design.md         — архітектура, макети, обґрунтування патернів
│   ├── uml/              — UML: прецеденти, класи (дані, структура), стани
│   └── screenshots/      — скриншоти сторінок і сценаріїв
├── package.json, package-lock.json
└── .gitignore
```

## Патерни

| Патерн | Файл | Учасники | Задача |
| --- | --- | --- | --- |
| Repository | `js/repository.js` | `FinanceRepository` ← `client.js`, `admin.js`; → `HttpClient` | Предметні операції (`createRequest`, `updateRequestStatus`, `deleteAccount` …) в одному місці; сторінки не знають адрес API |
| State (GoF) | `js/request-states.js` | Context `ExpenseRequest`; State `RequestState`; ConcreteState `NewState`, `ApprovedState`, `RejectedState`, `CancelledState` | Допустимі переходи статусу заявки; кнопки дій залежать від стану |

Детальніше — у [docs/design.md](docs/design.md).
