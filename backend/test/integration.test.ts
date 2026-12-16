import { test } from "node:test";
import assert from "node:assert/strict";
import { createTRPCClient, httpLink } from "@trpc/client";
import type { AppRouter } from "../src/router";
import type { AddressInfo } from "node:net";

const testUrl = process.env.TEST_DATABASE_URL;
test(
  "PostgreSQL / HTTP / tRPC integration",
  { skip: !testUrl },
  async (suite) => {
    assert.match(
      new URL(testUrl!).pathname,
      /^\/servicehouse_test_\d+$/,
      "Only isolated servicehouse_test_<digits> databases are allowed",
    );
    process.env.DATABASE_URL = testUrl!;
    process.env.APP_ORIGIN = "http://localhost:5173";
    process.env.NODE_ENV = "test";
    const { pool } = await import("../src/db");
    const { migrate } = await import("../src/migrate");
    const { seed } = await import("../src/seed");
    const { createApp } = await import("../src/index");
    const { digest } = await import("../src/security");
    await migrate();
    await migrate(); // migrations must be repeatable without re-applying DDL
    const fixture = await seed("Integration-password-123");
    const server = createApp().listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    function client() {
      let cookie = "";
      const api = createTRPCClient<AppRouter>({
        links: [
          httpLink({
            url: `${base}/trpc`,
            fetch: async (url, opts) => {
              const headers = new Headers(opts?.headers);
              headers.set("origin", "http://localhost:5173");
              if (cookie) headers.set("cookie", cookie);
              const response = await fetch(url, { ...opts, headers });
              const set = response.headers.get("set-cookie");
              if (set) cookie = set.split(";")[0];
              return response;
            },
          }),
        ],
      });
      return { api, cookie: () => cookie };
    }
    const admin = client(),
      manager = client(),
      master = client(),
      master2 = client(),
      customer = client(),
      anonymous = client();
    const login = async (c: ReturnType<typeof client>, name: string) =>
      c.api.auth.login.mutate({
        login: `${name}@servicehouse.test`,
        password: "Integration-password-123",
      });
    let newOrder = 0;
    try {
      await suite.test("anonymous and invalid login are denied", async () => {
        assert.equal(await anonymous.api.auth.me.query(), null);
        await assert.rejects(
          anonymous.api.orders.list.query({
            page: 1,
            search: "",
            history: false,
          }),
          /Войдите/,
        );
        await assert.rejects(
          anonymous.api.auth.login.mutate({
            login: "admin@servicehouse.test",
            password: "bad",
          }),
          /Неверный/,
        );
      });
      await suite.test(
        "sessions, all four roles and cookie flags",
        async () => {
          await login(admin, "admin");
          await login(manager, "manager");
          await login(master, "master");
          await login(master2, "master2");
          await login(customer, "client");
          assert.equal((await admin.api.auth.me.query())?.role, "admin");
          assert.equal((await master.api.auth.me.query())?.role, "master");
          assert.equal((await customer.api.auth.me.query())?.role, "client");
          assert.ok(admin.cookie().startsWith("servicehouse_session="));
        },
      );
      await suite.test(
        "client validation, INSERT, SELECT, UNIQUE and SQL injection safety",
        async () => {
          await assert.rejects(
            manager.api.clients.save.mutate({
              full_name: "Тест",
              phone: "12345",
              email: "",
              address: "",
            }),
            /Телефон/,
          );
          const person = await manager.api.clients.save.mutate({
            full_name: "O'Brien <script>alert(1)</script>",
            phone: "+7 (999) 999-00-01",
            email: "",
            address: "Тестовый адрес",
          });
          assert.ok(person.client_id);
          const list = await manager.api.clients.list.query({
            page: 1,
            search: "O'Brien",
          });
          assert.equal(list.items.length, 1);
          await assert.rejects(
            manager.api.clients.save.mutate({
              full_name: "Повтор",
              phone: "+7 (999) 999-00-01",
              email: "",
              address: "",
            }),
            /уже существует/,
          );
          assert.equal(
            (
              await pool.query("SELECT count(*) FROM clients WHERE phone=$1", [
                "+7 (999) 999-00-01",
              ])
            ).rows[0].count,
            "1",
          );
        },
      );
      await suite.test(
        "manager cannot mutate services, staff, permissions or statistics",
        async () => {
          await assert.rejects(
            manager.api.services.save.mutate({
              name: "Подмена",
              description: "",
              price: 100,
              duration: 10,
            }),
            /Недостаточно/,
          );
          await assert.rejects(
            manager.api.employees.archive.mutate(fixture.employees[2]),
            /Недостаточно/,
          );
          await assert.rejects(
            manager.api.statistics.query({
              from: "2020-01-01",
              to: "2099-12-31",
            }),
            /Недостаточно/,
          );
        },
      );
      await suite.test(
        "client creates own order without specifying foreign ownership or price",
        async () => {
          const input = {
            service_id: fixture.services[0],
            description: "Нужно заменить смеситель",
            address: "Тестовый адрес, д. 10",
            due_date: "2099-12-01",
          };
          await assert.rejects(
            customer.api.orders.create.mutate({
              ...input,
              client_id: fixture.clients[1],
            }),
            /Клиент не/,
          );
          const created = await customer.api.orders.create.mutate(input);
          newOrder = created.order_id;
          const o = await customer.api.orders.detail.query(newOrder);
          assert.equal(o.client_id, fixture.clients[0]);
          assert.equal(o.employee_id, null);
          await assert.rejects(
            customer.api.orders.create.mutate({ ...input, service_id: 999999 }),
            /недоступны/,
          );
        },
      );
      await suite.test(
        "row ownership and anonymized pool are enforced by the server",
        async () => {
          const other = (
            await pool.query(
              "SELECT order_id FROM orders WHERE client_id=$1 LIMIT 1",
              [fixture.clients[1]],
            )
          ).rows[0].order_id;
          await assert.rejects(
            customer.api.orders.detail.query(other),
            /не найдена/,
          );
          await assert.rejects(
            master.api.orders.detail.query(newOrder),
            /не найдена/,
          );
          const offer = (await master.api.orders.available.query()).find(
            (o: any) => o.order_id === newOrder,
          );
          assert.ok(offer);
          for (const key of [
            "client",
            "phone",
            "address",
            "description",
            "email",
          ])
            assert.equal(key in offer, false);
          await assert.rejects(
            customer.api.clients.list.query({ page: 1, search: "" }),
            /Нет доступа/,
          );
        },
      );
      await suite.test(
        "only one of two concurrent masters can accept an order",
        async () => {
          const result = await Promise.allSettled([
            master.api.orders.accept.mutate(newOrder),
            master2.api.orders.accept.mutate(newOrder),
          ]);
          assert.equal(
            result.filter((r) => r.status === "fulfilled").length,
            1,
          );
          assert.equal(
            (
              await pool.query(
                "SELECT count(*) FROM order_status_history WHERE order_id=$1 AND new_status='Принята'",
                [newOrder],
              )
            ).rows[0].count,
            "1",
          );
          const o = (
            await pool.query("SELECT * FROM orders WHERE order_id=$1", [
              newOrder,
            ])
          ).rows[0];
          const assigned =
            o.employee_id === fixture.employees[2] ? master : master2;
          const otherMaster = assigned === master ? master2 : master;
          await assert.rejects(
            otherMaster.api.orders.detail.query(newOrder),
            /не найдена/,
          );
          await assert.rejects(
            assigned.api.orders.act.query(newOrder),
            /Нет права/,
          );
        },
      );
      await suite.test(
        "price, status history, completion and act use saved database values",
        async () => {
          await manager.api.orders.update.mutate({
            order_id: newOrder,
            employee_id: fixture.employees[2],
            description: "<script>alert(1)</script> Ремонт выполнен",
            address: "Тестовый адрес",
            due_date: "2099-12-01",
            final_cost: null,
            planned_start: null,
            planned_end: null,
          });
          await master.api.orders.status.mutate({
            order_id: newOrder,
            status: "В работе",
            comment: "Начало",
          });
          await assert.rejects(
            master.api.orders.status.mutate({
              order_id: newOrder,
              status: "Завершена",
              comment: "",
            }),
            /стоимость/,
          );
          await manager.api.orders.update.mutate({
            order_id: newOrder,
            employee_id: fixture.employees[2],
            description: "<script>alert(1)</script> Ремонт выполнен",
            address: "Тестовый адрес",
            due_date: "2099-12-01",
            final_cost: 6500,
            planned_start: null,
            planned_end: null,
          });
          await master.api.orders.status.mutate({
            order_id: newOrder,
            status: "Завершена",
            comment: "Готово",
          });
          const html = await customer.api.orders.act.query(newOrder);
          assert.ok(html.includes("6500.00"));
          assert.ok(html.includes("&lt;script&gt;"));
          assert.ok(!html.includes("<script>"));
          const printed = await fetch(`${base}/api/acts/${newOrder}`, {
            headers: { cookie: customer.cookie() },
          });
          assert.equal(printed.status, 200);
          await assert.rejects(
            customer.api.orders.status.mutate({
              order_id: newOrder,
              status: "Отменена",
              comment: "Поздно",
            }),
            /недопустим/,
          );
          const stats = await admin.api.statistics.query({
            from: "2020-01-01",
            to: "2099-12-31",
          });
          assert.equal(stats.completed, 3);
          assert.equal(Number(stats.revenue), 25000);
        },
      );
      await suite.test(
        "registration always assigns client and transactions roll back duplicates",
        async () => {
          const c = client();
          await c.api.auth.register.mutate({
            full_name: "Новый клиент",
            phone: "+7 (999) 900-00-01",
            email: "new@example.com",
            address: "",
            password: "Registration-password-123",
          });
          assert.equal((await c.api.auth.me.query())?.role, "client");
          const count = (await pool.query("SELECT count(*) FROM clients"))
            .rows[0].count;
          await assert.rejects(
            client().api.auth.register.mutate({
              full_name: "Повтор",
              phone: "+7 (999) 900-00-02",
              email: "new@example.com",
              address: "",
              password: "Registration-password-123",
            }),
            /уже существует/,
          );
          assert.equal(
            (await pool.query("SELECT count(*) FROM clients")).rows[0].count,
            count,
          );
        },
      );
      await suite.test(
        "archiving preserves customer history and acts; restoration is restricted",
        async () => {
          await manager.api.orders.archive.mutate(newOrder);
          const active = await manager.api.orders.list.query({
            page: 1,
            search: String(newOrder),
            history: false,
          });
          assert.equal(active.items.length, 0);
          const archived = await manager.api.orders.list.query({
            page: 1,
            search: String(newOrder),
            history: false,
            includeArchived: true,
          });
          assert.equal(archived.items.length, 1);
          const ownHistory = await customer.api.orders.list.query({
            page: 1,
            search: String(newOrder),
            history: true,
          });
          assert.equal(ownHistory.items.length, 1);
          assert.ok(
            (await customer.api.orders.act.query(newOrder)).includes("6500.00"),
          );
          await assert.rejects(
            customer.api.orders.restore.mutate(newOrder),
            /Недостаточно/,
          );
          await manager.api.orders.restore.mutate(newOrder);
        },
      );
      await suite.test(
        "database enforces foreign keys and role/profile consistency",
        async () => {
          await assert.rejects(
            pool.query(
              `INSERT INTO orders(client_id,service_id,description,address,due_date)
        VALUES(999999,$1,'Проверка FK','Тестовый адрес','2099-12-01')`,
              [fixture.services[0]],
            ),
            (e: any) => e.code === "23503",
          );
          await assert.rejects(
            pool.query(
              `UPDATE users SET role_id=(SELECT role_id FROM roles WHERE code='admin')
        WHERE user_id=$1`,
              [fixture.clientUserId],
            ),
            (e: any) => e.code === "23514",
          );
          await assert.rejects(
            pool.query("DELETE FROM services WHERE service_id=$1", [
              fixture.services[0],
            ]),
            (e: any) => ["23503", "23001"].includes(e.code),
          );
        },
      );
      await suite.test(
        "administrator CRUD, staff invitation and archive validation",
        async () => {
          const service = await admin.api.services.save.mutate({
            name: "Тестовая услуга",
            description: "Создано интеграционным тестом",
            price: 1800,
            duration: 90,
          });
          await admin.api.services.save.mutate({
            service_id: service.service_id,
            name: "Тестовая услуга",
            description: "Изменено",
            price: 2000,
            duration: 100,
          });
          assert.equal(
            Number(
              (await admin.api.services.list.query()).find(
                (s: any) => s.service_id === service.service_id,
              ).price,
            ),
            2000,
          );
          const employee = await admin.api.employees.save.mutate({
            full_name: "Тестовый сотрудник",
            phone: "+7 (999) 888-00-01",
            email: "worker@example.com",
            position: "Мастер",
            role: "master",
            is_active: true,
            service_ids: [service.service_id],
          });
          assert.equal(employee.created, true);
          assert.equal(
            (await admin.api.employees.list.query()).find(
              (e: any) => e.employee_id === employee.employee_id,
            ).role,
            "master",
          );
          await admin.api.employees.invite.mutate(employee.employee_id);
          await admin.api.employees.archive.mutate(employee.employee_id);
          assert.equal(
            (await admin.api.employees.list.query()).some(
              (e: any) => e.employee_id === employee.employee_id,
            ),
            false,
          );
          await admin.api.services.remove.mutate({
            id: service.service_id,
            archive: true,
          });
          assert.equal(
            (await admin.api.services.list.query()).some(
              (s: any) => s.service_id === service.service_id,
            ),
            false,
          );
          const unused = await admin.api.services.save.mutate({
            name: "Без связей",
            description: "",
            price: 100,
            duration: 10,
          });
          await admin.api.services.remove.mutate({
            id: unused.service_id,
            archive: false,
          });
          const person = await admin.api.clients.save.mutate({
            full_name: "Без заказов",
            phone: "+7 (999) 888-00-02",
            email: "",
            address: "",
          });
          await admin.api.clients.remove.mutate({
            id: person.client_id,
            archive: false,
          });
          await assert.rejects(
            admin.api.clients.remove.mutate({
              id: fixture.clients[0],
              archive: true,
            }),
            /активные заявки/,
          );
          await assert.rejects(
            admin.api.employees.archive.mutate(fixture.employees[2]),
            /активные заказы/,
          );
        },
      );
      await suite.test(
        "one-time password tokens, expiration, session revocation",
        async () => {
          const token = "f".repeat(64);
          await pool.query(
            "INSERT INTO password_tokens VALUES($1,$2,now()+interval '10 minutes')",
            [digest(token), fixture.clientUserId],
          );
          await anonymous.api.auth.reset.mutate({
            token,
            password: "Updated-password-123",
          });
          assert.equal(await customer.api.auth.me.query(), null);
          await assert.rejects(
            anonymous.api.auth.reset.mutate({
              token,
              password: "Updated-password-456",
            }),
            /недействительна/,
          );
          const expired = "e".repeat(64);
          await pool.query(
            "INSERT INTO password_tokens VALUES($1,$2,now()-interval '1 minute')",
            [digest(expired), fixture.clientUserId],
          );
          await assert.rejects(
            anonymous.api.auth.reset.mutate({
              token: expired,
              password: "Updated-password-456",
            }),
            /истекла/,
          );
        },
      );
      await suite.test(
        "email changes require password, matching user and one-time confirmation",
        async () => {
          await customer.api.auth.login.mutate({
            login: "client@servicehouse.test",
            password: "Updated-password-123",
          });
          await assert.rejects(
            customer.api.profile.emailRequest.mutate({
              email: "changed@example.com",
              password: "wrong",
            }),
            /неверен/,
          );
          await customer.api.profile.emailRequest.mutate({
            email: "changed@example.com",
            password: "Updated-password-123",
          });
          assert.equal(
            (await customer.api.auth.me.query())?.login,
            "client@servicehouse.test",
          );
          const token = "a".repeat(64);
          await pool.query(
            "INSERT INTO email_change_tokens VALUES($1,$2,'changed@example.com',now()+interval '10 minutes')",
            [digest(token), fixture.clientUserId],
          );
          await assert.rejects(
            manager.api.profile.emailConfirm.mutate(token),
            /недействительна/,
          );
          await customer.api.profile.emailConfirm.mutate(token);
          assert.equal(await customer.api.auth.me.query(), null);
          await customer.api.auth.login.mutate({
            login: "changed@example.com",
            password: "Updated-password-123",
          });
          await assert.rejects(
            customer.api.profile.emailConfirm.mutate(token),
            /недействительна/,
          );
          assert.equal(
            (
              await pool.query("SELECT email FROM clients WHERE client_id=$1", [
                fixture.clients[0],
              ])
            ).rows[0].email,
            "changed@example.com",
          );
        },
      );
      await suite.test(
        "blocking staff revokes sessions immediately and self-block is denied",
        async () => {
          await admin.api.employees.save.mutate({
            employee_id: fixture.employees[2],
            full_name: "Дмитрий Морозов",
            phone: "+7 (999) 100-00-02",
            position: "Мастер",
            email: "master@servicehouse.test",
            role: "master",
            is_active: false,
            service_ids: fixture.services,
          });
          assert.equal(await master.api.auth.me.query(), null);
          await assert.rejects(
            master.api.orders.list.query({
              page: 1,
              search: "",
              history: false,
            }),
            /Войдите/,
          );
          await assert.rejects(
            admin.api.employees.save.mutate({
              employee_id: fixture.employees[0],
              full_name: "Администратор",
              phone: "+7 (999) 100-00-00",
              position: "Администратор",
              email: "admin@servicehouse.test",
              role: "admin",
              is_active: false,
              service_ids: [],
            }),
            /Нельзя заблокировать/,
          );
        },
      );
      await suite.test(
        "CSRF protection, security headers and logout",
        async () => {
          const response = await fetch(`${base}/trpc/auth.logout`, {
            method: "POST",
            headers: {
              origin: "https://evil.example",
              cookie: admin.cookie(),
              "content-type": "application/json",
            },
            body: "{}",
          });
          assert.equal(response.status, 403);
          const health = await fetch(`${base}/api/health`);
          assert.equal(health.status, 200);
          assert.ok(health.headers.get("x-content-type-options"));
          await admin.api.auth.logout.mutate();
          assert.equal(await admin.api.auth.me.query(), null);
        },
      );
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await pool.end();
    }
  },
);
