# СервисДом / ServiceHouse

Веб-приложение ремонтной организации по отчёту УП.01.01:
клиенты, заявки, услуги, мастера, ролевые кабинеты, акты и статистика.

**Стек:** TypeScript, React 19, React DOM, Vite 8, TanStack Query, tRPC 11,
Node.js, Express 5, PostgreSQL, node-postgres (`pg`), Zod, dotenv,
Nodemailer, Helmet, express-rate-limit, scrypt (Node crypto), pnpm.
Средства разработки: TypeScript Compiler, tsx, Oxlint. Точные версии — в корневом `pnpm-lock.yaml`.

## Быстрый запуск на этом компьютере (Windows)

Требуются Node.js ≥22.12, pnpm 10 и установленный PostgreSQL 18.
Если проект уже подготовлен, начните с `pnpm db:local` и `pnpm dev`.

```powershell
cd C:\Users\buyfr\Desktop\KMEPT-ServiceHouse
pnpm install
pnpm db:local
pnpm db:migrate
pnpm demo:seed
pnpm dev
```

Открыть **http://localhost:5173**. Backend — `http://localhost:3000`, проверка — `/api/health`.
Остановить серверы — Ctrl+C. Остановить локальную БД: `pnpm db:stop`.

`db:local` создаёт отдельный кластер в `.local/postgres` на **127.0.0.1:55432** с SCRAM-аутентификацией,
случайным паролем и базой `repair_db`. Существующую службу PostgreSQL на 5432 и её базы он не меняет.
Реквизиты записываются в игнорируемый `backend/.env`; существующий файл не перезаписывается.
Повторный `db:local` запускает уже созданный кластер. Не удаляйте `.local`, если нужно сохранить свои записи.

`demo:seed` работает **только на базе без пользователей** и создаёт случайный пароль для демонстрации.
Логины и пароль находятся в **`.local/demo-access.txt`** (не отслеживается Git).
Если пользователи уже созданы, команда откажется без изменения их данных.

| Кабинет       | Демонстрационный логин      |
| ------------- | --------------------------- |
| Администратор | `admin@servicehouse.test`   |
| Менеджер      | `manager@servicehouse.test` |
| Мастер        | `master@servicehouse.test`  |
| Второй мастер | `master2@servicehouse.test` |
| Клиент        | `client@servicehouse.test`  |

Это синтетические данные для защиты. Не публикуйте файл паролей и смените демонстрационные пароли перед реальной работой.

## Свой PostgreSQL / Linux / WSL

Создайте отдельную базу и учётную запись в PostgreSQL. Скопируйте `backend/.env.example` в `backend/.env`
и задайте `DATABASE_URL`, `APP_ORIGIN` и при необходимости SMTP. Если .env уже создан,
не копируйте шаблон поверх него. Запустите `pnpm db:migrate`, затем `pnpm demo:seed` или
явное первоначальное заполнение:

```powershell
$env:SEED_PASSWORD = "ваш-случайный-пароль-не-короче-12-символов"
$env:ADMIN_EMAIL = "admin@example.com"
pnpm db:seed
Remove-Item Env:\SEED_PASSWORD
```

Для bash: `SEED_PASSWORD='...' ADMIN_EMAIL='...' pnpm db:seed`.
Команды запускают пакеты из их каталогов, поэтому dotenv читает `backend/.env`.
Корневой workspace/lock-файл используется вместо старых отдельных lock-файлов шаблона.

## Сборка и проверки

```powershell
pnpm build
pnpm --filter @servicehouse/webapp lint
pnpm test
pnpm test:integration
pnpm test:e2e
```

Интеграционный тест создаёт/удаляет только собственную временную БД и использует реальный PostgreSQL и HTTP.
Браузерные тесты Playwright проверяют четыре роли на desktop/mobile, используют синтетические
демо-аккаунты из `.local/demo-access.txt` и не изменяют рабочие записи. На Windows используется
установленный Edge в отдельном временном профиле, на Linux: `pnpm exec playwright install chromium`.
Если тесты запускаются не на начальных демонстрационных данных, настройте отдельный тестовый стенд.
Подробнее: [критерии приёмки](docs/acceptance.md), [ER-диаграмма](docs/database.mmd),
[SQL-запросы](backend/queries.sql).

Для просмотра собранной версии: `pnpm build`, затем `pnpm start`, открыть http://localhost:3000.
Для входа задайте в `backend/.env` **APP_ORIGIN=http://localhost:3000**, если работаете
без Vite. После изменения `.env` перезапустите сервер.

## Структура

```text
backend/
  migrations/          SQL-миграции и начальные роли/разрешения
  queries.sql          Примеры INSERT, SELECT, UPDATE и агрегатов
  src/db.ts            Пул PostgreSQL и транзакции
  src/auth.ts          Серверные сеансы, роли и разрешения
  src/router.ts        Типизированные tRPC-процедуры
  src/orders.ts        Фильтры владения, история, акты
  src/security.ts      Валидация и хеширование паролей
  src/mail.ts          Восстановление и приглашения
  src/seed.ts          Безопасное начальное заполнение
  test/                Модульные и HTTP-интеграционные тесты
webapp/
  src/App.tsx          Кабинеты, страницы, формы и диалоги
  src/api.ts           Типизированный tRPC-клиент
  src/main.tsx         tRPC/TanStack Query providers
  src/style.css        Единый адаптивный интерфейс
scripts/               Отдельный локальный PostgreSQL и тестовая база
docs/                  Физическая модель и сценарии приёмки
```

## Безопасность и почта

- Пароли: scrypt + индивидуальная случайная соль; открытых паролей в БД нет.
- Случайные токены сеансов и восстановления: в БД только SHA-256-хеш.
- Cookie: HttpOnly, SameSite=Strict; Secure в production; сеанс 12 часов.
- При блокировке, смене роли/пароля/e-mail серверные сеансы отзываются.
- Права и принадлежность записей проверяются сервером, а не только меню React.
- Принятие мастером атомарно; история статусов пишется в той же транзакции.
- Параметризованный SQL, ограничения БД, защита от cross-origin мутаций, ограничение частоты запросов.
- Нельзя саморегистрацией получить административную роль или присоединить чужой клиентский профиль.
- Восстановление возвращает нейтральное сообщение. В production настройте SMTP.
- Без SMTP **только в development** ссылка выводится как `[DEV MAIL]` в консоль backend.
- Для смены e-mail нужен текущий пароль и подтверждение по ссылке на новый адрес.

Для публичного развёртывания: `NODE_ENV=production`, HTTPS `APP_ORIGIN`, TLS до удалённой БД,
SMTP, реальные `ORGANIZATION_NAME/ORGANIZATION_DETAILS`, резервное копирование.
Backend по умолчанию слушает loopback; используйте HTTPS reverse proxy. За прокси настройте
доверие к конкретному прокси и общую защиту от перебора, не отключая rate limit.
Миграции выполняйте отдельной привилегированной учётной записью, приложению выдайте только
нужные DML-права. Локальная учётная запись bootstrap предназначена для учебного компьютера.
