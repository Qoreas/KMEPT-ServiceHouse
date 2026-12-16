import { initTRPC, TRPCError } from "@trpc/server";
import { z } from "zod";
import { pool, transaction } from "./db";
import {
  type Context,
  requireUser,
  permit,
  openSession,
  closeSession,
} from "./auth";
import {
  emailSchema,
  passwordSchema,
  phoneSchema,
  nameSchema,
  idSchema,
  roleSchema,
  statusSchema,
  hashPassword,
  verifyPassword,
  newToken,
  digest,
  fail,
  canTransition,
} from "./security";
import { sendPasswordLink } from "./mail";
import {
  orderScope,
  visibleOrder,
  history,
  validateMaster,
  actHtml,
} from "./orders";

const t = initTRPC.context<Context>().create({
  errorFormatter({ shape, error }) {
    return {
      ...shape,
      message:
        error.cause instanceof z.ZodError
          ? error.cause.issues.map((i) => i.message).join(". ")
          : error.code === "INTERNAL_SERVER_ERROR"
            ? "Не удалось выполнить операцию. Проверьте подключение к серверу"
            : shape.message,
    };
  },
});
const handled = t.procedure.use(async ({ next }) => {
  const result = await next();
  if (!result.ok && result.error.code === "INTERNAL_SERVER_ERROR") {
    const cause = result.error.cause as { code?: string } | undefined;
    if (cause?.code === "23505")
      throw new TRPCError({
        code: "CONFLICT",
        message: "Такая запись уже существует (телефон, e-mail или название)",
      });
    if (cause?.code === "23503" || cause?.code === "23001")
      throw new TRPCError({
        code: "CONFLICT",
        message:
          "Запись связана с другими данными. Проверьте справочники или используйте архивирование",
      });
    if (cause?.code === "23514")
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Данные нарушают ограничения базы",
      });
    console.error("API request failed", cause?.code || "internal");
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Не удалось выполнить операцию. Попробуйте позже",
    });
  }
  return result;
});
const protectedProcedure = handled.use(({ ctx, next }) =>
  next({ ctx: { ...ctx, user: requireUser(ctx.user) } }),
);
const permission = (code: string) =>
  protectedProcedure.use(({ ctx, next }) => {
    permit(ctx.user, code);
    return next();
  });
const clientInput = z.object({
  full_name: nameSchema,
  phone: phoneSchema,
  email: z.union([emailSchema, z.literal("")]).default(""),
  address: z.string().trim().max(200).default(""),
});
const dateSchema = z.iso.date();
const money = z
  .number()
  .min(0)
  .max(99999999.99)
  .multipleOf(0.01, "Стоимость: не более двух знаков после запятой");
const paging = z.object({
  page: z.number().int().min(1).default(1),
  search: z.string().max(100).default(""),
});
const take = 12;

async function passwordToken(userId: number) {
  const token = newToken();
  await transaction(async (db) => {
    await db.query(
      "DELETE FROM password_tokens WHERE user_id=$1 OR expires_at<now()",
      [userId],
    );
    await db.query(
      "INSERT INTO password_tokens VALUES($1,$2,now()+interval '30 minutes')",
      [digest(token), userId],
    );
  });
  return token;
}

export const appRouter = t.router({
  auth: t.router({
    me: handled.query(({ ctx }) => ctx.user),
    login: handled
      .input(
        z.object({ login: emailSchema, password: z.string().min(1).max(128) }),
      )
      .mutation(async ({ input, ctx }) => {
        const { rows } = await pool.query(
          "SELECT user_id,password_hash,is_active FROM users WHERE login=$1",
          [input.login],
        );
        const user = rows[0];
        // Always execute the expensive check, including unknown accounts.
        const fallback =
          "scrypt:00000000000000000000000000000000:" + "00".repeat(64);
        const correct = await verifyPassword(
          input.password,
          user?.password_hash || fallback,
        );
        if (!user?.is_active || !correct)
          throw new TRPCError({
            code: "UNAUTHORIZED",
            message: "Неверный e-mail или пароль",
          });
        await openSession(user.user_id, ctx.req, ctx.res);
        return { success: true };
      }),
    register: handled
      .input(
        clientInput.extend({ email: emailSchema, password: passwordSchema }),
      )
      .mutation(async ({ input, ctx }) => {
        const encoded = await hashPassword(input.password);
        const userId = await transaction(async (db) => {
          const c = await db.query(
            `INSERT INTO clients(full_name,phone,email,address)
            VALUES($1,$2,$3,$4) RETURNING client_id`,
            [input.full_name, input.phone, input.email, input.address],
          );
          const u = await db.query(
            `INSERT INTO users(login,password_hash,role_id,client_id)
            SELECT $1,$2,role_id,$3 FROM roles WHERE code='client' RETURNING user_id`,
            [input.email, encoded, c.rows[0].client_id],
          );
          return u.rows[0].user_id as number;
        });
        await openSession(userId, ctx.req, ctx.res);
        return { success: true };
      }),
    logout: handled.mutation(async ({ ctx }) => {
      await closeSession(ctx.req, ctx.res);
      return { success: true };
    }),
    forgot: handled
      .input(z.object({ email: emailSchema }))
      .mutation(async ({ input }) => {
        const { rows } = await pool.query(
          "SELECT user_id FROM users WHERE login=$1 AND is_active",
          [input.email],
        );
        if (rows[0]) {
          const token = await passwordToken(rows[0].user_id);
          try {
            await sendPasswordLink(input.email, token);
          } catch {
            console.error("Password recovery: mail delivery failed");
          }
        }
        return {
          message:
            "Если учётная запись существует, ссылка отправлена на её e-mail",
        };
      }),
    reset: handled
      .input(
        z.object({
          token: z.string().regex(/^[a-f0-9]{64}$/),
          password: passwordSchema,
        }),
      )
      .mutation(async ({ input }) => {
        const encoded = await hashPassword(input.password);
        await transaction(async (db) => {
          const { rows } = await db.query(
            `DELETE FROM password_tokens
            WHERE token_hash=$1 AND expires_at>now() RETURNING user_id`,
            [digest(input.token)],
          );
          if (!rows[0])
            fail("Ссылка недействительна или истекла. Запросите новую");
          const changed = await db.query(
            "UPDATE users SET password_hash=$1 WHERE user_id=$2 AND is_active RETURNING user_id",
            [encoded, rows[0].user_id],
          );
          if (!changed.rowCount) fail("Учётная запись недоступна");
          await db.query("DELETE FROM sessions WHERE user_id=$1", [
            rows[0].user_id,
          ]);
          await db.query("DELETE FROM password_tokens WHERE user_id=$1", [
            rows[0].user_id,
          ]);
          await db.query("DELETE FROM email_change_tokens WHERE user_id=$1", [
            rows[0].user_id,
          ]);
        });
        return { success: true };
      }),
  }),
  profile: t.router({
    get: protectedProcedure.query(async ({ ctx }) => {
      const u = ctx.user;
      const { rows } = u.client_id
        ? await pool.query(
            "SELECT full_name,phone,email,address FROM clients WHERE client_id=$1",
            [u.client_id],
          )
        : await pool.query(
            "SELECT full_name,phone FROM employees WHERE employee_id=$1",
            [u.employee_id],
          );
      return { ...rows[0], email: u.login };
    }),
    update: protectedProcedure
      .input(
        z.object({
          full_name: nameSchema,
          phone: phoneSchema,
          address: z.string().trim().max(200).default(""),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        if (ctx.user.client_id)
          await pool.query(
            "UPDATE clients SET full_name=$1,phone=$2,address=$3 WHERE client_id=$4",
            [input.full_name, input.phone, input.address, ctx.user.client_id],
          );
        else
          await pool.query(
            "UPDATE employees SET full_name=$1,phone=$2 WHERE employee_id=$3",
            [input.full_name, input.phone, ctx.user.employee_id],
          );
        return { success: true };
      }),
    password: protectedProcedure
      .input(
        z.object({ current: z.string().max(128), password: passwordSchema }),
      )
      .mutation(async ({ ctx, input }) => {
        const { rows } = await pool.query(
          "SELECT password_hash FROM users WHERE user_id=$1",
          [ctx.user.user_id],
        );
        if (!(await verifyPassword(input.current, rows[0].password_hash)))
          fail("Текущий пароль неверен");
        const encoded = await hashPassword(input.password);
        await transaction(async (db) => {
          await db.query("UPDATE users SET password_hash=$1 WHERE user_id=$2", [
            encoded,
            ctx.user.user_id,
          ]);
          await db.query("DELETE FROM sessions WHERE user_id=$1", [
            ctx.user.user_id,
          ]);
          await db.query("DELETE FROM password_tokens WHERE user_id=$1", [
            ctx.user.user_id,
          ]);
          await db.query("DELETE FROM email_change_tokens WHERE user_id=$1", [
            ctx.user.user_id,
          ]);
        });
        await closeSession(ctx.req, ctx.res);
        return { success: true };
      }),
    emailRequest: protectedProcedure
      .input(
        z.object({ email: emailSchema, password: z.string().min(1).max(128) }),
      )
      .mutation(async ({ ctx, input }) => {
        const u = await pool.query(
          "SELECT password_hash FROM users WHERE user_id=$1",
          [ctx.user.user_id],
        );
        if (!(await verifyPassword(input.password, u.rows[0].password_hash)))
          fail("Текущий пароль неверен");
        if (input.email === ctx.user.login)
          fail("Этот e-mail уже используется вашей учётной записью");
        if (
          (
            await pool.query("SELECT 1 FROM users WHERE login=$1", [
              input.email,
            ])
          ).rowCount
        )
          fail("Этот e-mail недоступен", "CONFLICT");
        const token = newToken();
        await transaction(async (db) => {
          await db.query(
            "DELETE FROM email_change_tokens WHERE user_id=$1 OR expires_at<now()",
            [ctx.user.user_id],
          );
          await db.query(
            "INSERT INTO email_change_tokens VALUES($1,$2,$3,now()+interval '30 minutes')",
            [digest(token), ctx.user.user_id, input.email],
          );
        });
        await sendPasswordLink(input.email, token, true);
        return { success: true };
      }),
    emailConfirm: protectedProcedure
      .input(z.string().regex(/^[a-f0-9]{64}$/))
      .mutation(async ({ ctx, input }) => {
        await transaction(async (db) => {
          const r = await db.query(
            `DELETE FROM email_change_tokens WHERE token_hash=$1
            AND user_id=$2 AND expires_at>now() RETURNING new_login`,
            [digest(input), ctx.user.user_id],
          );
          if (!r.rows[0]) fail("Ссылка недействительна или истекла");
          await db.query("UPDATE users SET login=$1 WHERE user_id=$2", [
            r.rows[0].new_login,
            ctx.user.user_id,
          ]);
          if (ctx.user.client_id)
            await db.query("UPDATE clients SET email=$1 WHERE client_id=$2", [
              r.rows[0].new_login,
              ctx.user.client_id,
            ]);
          await db.query("DELETE FROM sessions WHERE user_id=$1", [
            ctx.user.user_id,
          ]);
          await db.query("DELETE FROM password_tokens WHERE user_id=$1", [
            ctx.user.user_id,
          ]);
        });
        await closeSession(ctx.req, ctx.res);
        return { success: true };
      }),
  }),
  clients: t.router({
    detail: protectedProcedure.input(idSchema).query(async ({ ctx, input }) => {
      if (ctx.user.role === "client" && ctx.user.client_id !== input)
        fail("Клиент не найден", "NOT_FOUND");
      if (ctx.user.role === "master") {
        const allowed = await pool.query(
          "SELECT 1 FROM orders WHERE client_id=$1 AND employee_id=$2 LIMIT 1",
          [input, ctx.user.employee_id],
        );
        if (!allowed.rowCount) fail("Клиент не найден", "NOT_FOUND");
      }
      const person = await pool.query(
        "SELECT * FROM clients WHERE client_id=$1",
        [input],
      );
      if (!person.rows[0]) fail("Клиент не найден", "NOT_FOUND");
      const scope = orderScope(ctx.user);
      const orders = await pool.query(
        `SELECT o.order_id,o.created_at,o.status,o.final_cost,s.name AS service
        FROM orders o JOIN services s USING(service_id)
        WHERE ${scope.sql} AND o.client_id=$${scope.args.length + 1} ORDER BY o.created_at DESC,o.order_id DESC`,
        [...scope.args, input],
      );
      return { ...person.rows[0], orders: orders.rows };
    }),
    list: protectedProcedure.input(paging).query(async ({ ctx, input }) => {
      if (!["admin", "manager", "master"].includes(ctx.user.role))
        fail("Нет доступа к базе клиентов", "FORBIDDEN");
      const values: unknown[] = [`%${input.search}%`];
      let where = `NOT c.archived AND (c.full_name ILIKE $1 OR c.phone ILIKE $1 OR c.email ILIKE $1)`;
      if (ctx.user.role === "master") {
        values.push(ctx.user.employee_id);
        where +=
          " AND EXISTS(SELECT 1 FROM orders o WHERE o.client_id=c.client_id AND o.employee_id=$2)";
      } else permit(ctx.user, "clients.manage");
      const count = await pool.query(
        `SELECT count(*)::int AS total FROM clients c WHERE ${where}`,
        values,
      );
      const { rows } = await pool.query(
        `SELECT c.*
        FROM clients c WHERE ${where} ORDER BY c.client_id DESC LIMIT 12 OFFSET $${values.length + 1}`,
        [...values, (input.page - 1) * take],
      );
      return { items: rows, total: count.rows[0].total as number };
    }),
    save: permission("clients.manage")
      .input(clientInput.extend({ client_id: idSchema.optional() }))
      .mutation(async ({ input }) => {
        const args = [
          input.full_name,
          input.phone,
          input.email || null,
          input.address,
        ];
        const result = input.client_id
          ? await pool.query(
              `UPDATE clients SET full_name=$1,phone=$2,email=$3,address=$4
            WHERE client_id=$5 AND NOT archived RETURNING client_id`,
              [...args, input.client_id],
            )
          : await pool.query(
              `INSERT INTO clients(full_name,phone,email,address)
            VALUES($1,$2,$3,$4) RETURNING client_id`,
              args,
            );
        if (!result.rowCount) fail("Клиент не найден", "NOT_FOUND");
        return result.rows[0];
      }),
    remove: permission("clients.manage")
      .input(z.object({ id: idSchema, archive: z.boolean().default(true) }))
      .mutation(async ({ input }) => {
        await transaction(async (db) => {
          if (input.archive) {
            const active = await db.query(
              `SELECT 1 FROM orders WHERE client_id=$1
              AND status NOT IN ('Завершена','Отменена')`,
              [input.id],
            );
            if (active.rowCount) fail("У клиента есть активные заявки");
            await db.query(
              "UPDATE clients SET archived=true WHERE client_id=$1",
              [input.id],
            );
            await db.query(
              "UPDATE users SET is_active=false WHERE client_id=$1",
              [input.id],
            );
            await db.query(
              "DELETE FROM sessions WHERE user_id IN (SELECT user_id FROM users WHERE client_id=$1)",
              [input.id],
            );
          } else
            await db.query("DELETE FROM clients WHERE client_id=$1", [
              input.id,
            ]);
        });
        return { success: true };
      }),
  }),
  services: t.router({
    list: protectedProcedure.query(async ({ ctx }) => {
      const args: unknown[] = [];
      let filter = "NOT s.archived";
      if (ctx.user.role === "master") {
        args.push(ctx.user.employee_id);
        filter +=
          " AND EXISTS(SELECT 1 FROM employee_services es WHERE es.service_id=s.service_id AND es.employee_id=$1)";
      }
      const { rows } = await pool.query(
        `SELECT s.*,
        ARRAY(SELECT employee_id FROM employee_services es WHERE es.service_id=s.service_id) AS employee_ids
        FROM services s WHERE ${filter} ORDER BY s.name`,
        args,
      );
      return rows;
    }),
    save: permission("services.manage")
      .input(
        z.object({
          service_id: idSchema.optional(),
          name: z.string().trim().min(2).max(150),
          description: z.string().trim().max(4000),
          price: money.gt(0),
          duration: z.number().int().min(1).max(100000),
        }),
      )
      .mutation(async ({ input: i }) => {
        const args = [i.name, i.description, i.price, i.duration];
        const r = i.service_id
          ? await pool.query(
              `UPDATE services SET name=$1,description=$2,price=$3,duration=$4
          WHERE service_id=$5 AND NOT archived RETURNING service_id`,
              [...args, i.service_id],
            )
          : await pool.query(
              `INSERT INTO services(name,description,price,duration)
          VALUES($1,$2,$3,$4) RETURNING service_id`,
              args,
            );
        if (!r.rowCount) fail("Услуга не найдена", "NOT_FOUND");
        return r.rows[0];
      }),
    remove: permission("services.manage")
      .input(z.object({ id: idSchema, archive: z.boolean().default(true) }))
      .mutation(async ({ input }) => {
        await pool.query(
          input.archive
            ? "UPDATE services SET archived=true WHERE service_id=$1"
            : "DELETE FROM services WHERE service_id=$1",
          [input.id],
        );
        return { success: true };
      }),
  }),
  employees: t.router({
    list: permission("employees.read").query(async ({ ctx }) => {
      const admin = ctx.user.role === "admin";
      const { rows } = await pool.query(`SELECT e.*,
        ${admin ? "u.login,u.is_active,r.code AS role,u.user_id," : ""}
        ARRAY(SELECT service_id FROM employee_services es WHERE es.employee_id=e.employee_id) AS service_ids,
        (SELECT count(*)::int FROM orders o WHERE o.employee_id=e.employee_id
          AND o.status IN ('Принята','В работе')) AS workload
        FROM employees e LEFT JOIN users u USING(employee_id) LEFT JOIN roles r USING(role_id)
        WHERE NOT e.archived ORDER BY e.full_name`);
      return rows;
    }),
    save: permission("employees.manage")
      .input(
        z.object({
          employee_id: idSchema.optional(),
          full_name: nameSchema,
          phone: phoneSchema,
          position: z.string().trim().min(2).max(80),
          email: emailSchema,
          role: roleSchema.exclude(["client"]),
          is_active: z.boolean(),
          service_ids: z.array(idSchema).max(100),
        }),
      )
      .mutation(async ({ input: i, ctx }) => {
        if (
          i.employee_id === ctx.user.employee_id &&
          (i.role !== "admin" || !i.is_active)
        ) {
          fail(
            "Нельзя заблокировать себя или изменить собственную административную роль",
          );
        }
        const placeholder = await hashPassword(newToken());
        const result = await transaction(async (db) => {
          let employeeId = i.employee_id;
          if (employeeId) {
            const updated = await db.query(
              `UPDATE employees SET full_name=$1,phone=$2,position=$3
            WHERE employee_id=$4 AND NOT archived RETURNING employee_id`,
              [i.full_name, i.phone, i.position, employeeId],
            );
            if (!updated.rowCount) fail("Сотрудник не найден", "NOT_FOUND");
          } else {
            const r = await db.query(
              `INSERT INTO employees(full_name,phone,position) VALUES($1,$2,$3) RETURNING employee_id`,
              [i.full_name, i.phone, i.position],
            );
            employeeId = r.rows[0].employee_id;
          }
          // Do not silently detach a master from work already accepted.
          const pending = await db.query(
            `SELECT 1 FROM orders WHERE employee_id=$1
          AND status IN ('Принята','В работе') AND (NOT(service_id=ANY($2::int[])) OR $3 <> 'master')`,
            [employeeId, i.service_ids, i.role],
          );
          if (pending.rowCount)
            fail("Сначала переназначьте активные заказы сотрудника");
          const u = await db.query(
            `INSERT INTO users(login,password_hash,role_id,employee_id,is_active)
          SELECT $1,$2,role_id,$3,$4 FROM roles WHERE code=$5
          ON CONFLICT(employee_id) DO UPDATE SET login=EXCLUDED.login,
          role_id=EXCLUDED.role_id,is_active=EXCLUDED.is_active RETURNING user_id`,
            [i.email, placeholder, employeeId, i.is_active, i.role],
          );
          await db.query("DELETE FROM employee_services WHERE employee_id=$1", [
            employeeId,
          ]);
          for (const serviceId of new Set(i.service_ids)) {
            const service = await db.query(
              "SELECT 1 FROM services WHERE service_id=$1 AND NOT archived",
              [serviceId],
            );
            if (!service.rowCount) fail("Выбрана недоступная услуга");
            await db.query("INSERT INTO employee_services VALUES($1,$2)", [
              employeeId,
              serviceId,
            ]);
          }
          await db.query("DELETE FROM sessions WHERE user_id=$1", [
            u.rows[0].user_id,
          ]);
          await db.query("DELETE FROM password_tokens WHERE user_id=$1", [
            u.rows[0].user_id,
          ]);
          await db.query("DELETE FROM email_change_tokens WHERE user_id=$1", [
            u.rows[0].user_id,
          ]);
          return {
            employee_id: employeeId,
            user_id: u.rows[0].user_id as number,
            created: !i.employee_id,
          };
        });
        let invitationSent = false;
        if (result.created && i.is_active) {
          try {
            await sendPasswordLink(
              i.email,
              await passwordToken(result.user_id),
            );
            invitationSent = true;
          } catch {
            console.error("Staff invitation delivery failed");
          }
        }
        return { ...result, invitationSent };
      }),
    invite: permission("employees.manage")
      .input(idSchema)
      .mutation(async ({ input }) => {
        const { rows } = await pool.query(
          "SELECT user_id,login FROM users WHERE employee_id=$1 AND is_active",
          [input],
        );
        if (!rows[0]) fail("Активная учётная запись не найдена");
        await sendPasswordLink(
          rows[0].login,
          await passwordToken(rows[0].user_id),
        );
        return { success: true };
      }),
    archive: permission("employees.manage")
      .input(idSchema)
      .mutation(async ({ input, ctx }) => {
        if (input === ctx.user.employee_id) fail("Нельзя архивировать себя");
        await transaction(async (db) => {
          const pending = await db.query(
            "SELECT 1 FROM orders WHERE employee_id=$1 AND status IN ('Принята','В работе')",
            [input],
          );
          if (pending.rowCount) fail("Сначала переназначьте активные заказы");
          await db.query(
            "UPDATE employees SET archived=true WHERE employee_id=$1",
            [input],
          );
          await db.query(
            "UPDATE users SET is_active=false WHERE employee_id=$1",
            [input],
          );
          await db.query(
            "DELETE FROM sessions WHERE user_id IN (SELECT user_id FROM users WHERE employee_id=$1)",
            [input],
          );
        });
        return { success: true };
      }),
  }),
  orders: t.router({
    list: protectedProcedure
      .input(
        paging.extend({
          status: statusSchema.optional(),
          history: z.boolean().default(false),
          includeArchived: z.boolean().default(false),
        }),
      )
      .query(async ({ input, ctx }) => {
        const scope = orderScope(ctx.user);
        const args: unknown[] = [...scope.args, `%${input.search}%`];
        let where = `${scope.sql} AND
        ${(input.includeArchived && ctx.user.permissions.includes("orders.manage")) || (ctx.user.role === "client" && input.history) ? "TRUE" : "NOT o.archived"} AND
        (c.full_name ILIKE $${args.length} OR o.order_id::text ILIKE $${args.length}
          OR s.name ILIKE $${args.length})`;
        if (input.status) {
          args.push(input.status);
          where += ` AND o.status=$${args.length}`;
        }
        if (ctx.user.role === "client")
          where += input.history
            ? " AND o.status IN ('Завершена','Отменена')"
            : " AND o.status NOT IN ('Завершена','Отменена')";
        const count = await pool.query(
          `SELECT count(*)::int AS total FROM orders o
        JOIN clients c USING(client_id) JOIN services s USING(service_id) WHERE ${where}`,
          args,
        );
        const { rows } = await pool.query(
          `SELECT o.*, c.full_name AS client,c.phone,
        s.name AS service,e.full_name AS master,e.phone AS master_phone,count(*) OVER()::int AS total
        FROM orders o JOIN clients c USING(client_id) JOIN services s USING(service_id)
        LEFT JOIN employees e USING(employee_id)
        WHERE ${where} ORDER BY o.created_at DESC,o.order_id DESC LIMIT 12 OFFSET $${args.length + 1}`,
          [...args, (input.page - 1) * take],
        );
        return { items: rows, total: count.rows[0].total as number };
      }),
    available: protectedProcedure.query(async ({ ctx }) => {
      if (ctx.user.role !== "master")
        fail("Раздел доступен только мастерам", "FORBIDDEN");
      // Intentionally do not select ANY customer contacts, address or free text.
      const { rows } = await pool.query(
        `SELECT o.order_id,s.name AS service,o.due_date,s.price AS base_price
        FROM orders o JOIN services s USING(service_id)
        JOIN employee_services es ON es.service_id=o.service_id
        WHERE es.employee_id=$1 AND o.employee_id IS NULL AND o.status='Новая'
          AND NOT o.archived AND NOT s.archived
        ORDER BY o.due_date LIMIT 100`,
        [ctx.user.employee_id],
      );
      return rows;
    }),
    detail: protectedProcedure.input(idSchema).query(async ({ ctx, input }) => {
      await visibleOrder(ctx.user, input);
      const { rows } = await pool.query(
        `SELECT o.*,c.full_name AS client,c.phone,c.email,
        s.name AS service,e.full_name AS master,e.phone AS master_phone
        FROM orders o JOIN clients c USING(client_id) JOIN services s USING(service_id)
        LEFT JOIN employees e USING(employee_id) WHERE order_id=$1`,
        [input],
      );
      const h = await pool.query(
        `SELECT h.*, COALESCE(c.full_name,e.full_name) AS author
        FROM order_status_history h JOIN users u USING(user_id)
        LEFT JOIN clients c ON c.client_id=u.client_id
        LEFT JOIN employees e ON e.employee_id=u.employee_id
        WHERE h.order_id=$1 ORDER BY h.history_id`,
        [input],
      );
      return { ...rows[0], history: h.rows };
    }),
    create: protectedProcedure
      .input(
        z.object({
          client_id: idSchema.optional(),
          employee_id: idSchema.optional(),
          service_id: idSchema,
          description: z.string().trim().min(5).max(4000),
          address: z.string().trim().min(5).max(200),
          due_date: dateSchema,
          final_cost: money.optional(),
        }),
      )
      .mutation(async ({ ctx, input: i }) => {
        if (ctx.user.role !== "client") permit(ctx.user, "orders.manage");
        if (
          ctx.user.role === "client" &&
          (i.client_id || i.employee_id || i.final_cost !== undefined)
        )
          fail("Клиент не назначает исполнителя и стоимость", "FORBIDDEN");
        const clientId =
          ctx.user.role === "client" ? ctx.user.client_id : i.client_id;
        if (!clientId) fail("Выберите клиента");
        if (i.due_date < new Date().toISOString().slice(0, 10))
          fail("Дата выполнения не может быть в прошлом");
        return transaction(async (db) => {
          const c = await db.query(
            "SELECT 1 FROM clients WHERE client_id=$1 AND NOT archived",
            [clientId],
          );
          const s = await db.query(
            "SELECT 1 FROM services WHERE service_id=$1 AND NOT archived",
            [i.service_id],
          );
          if (!c.rowCount || !s.rowCount) fail("Клиент или услуга недоступны");
          if (i.employee_id)
            await validateMaster(db, i.employee_id, i.service_id);
          const status = i.employee_id ? "Принята" : "Новая";
          const { rows } = await db.query(
            `INSERT INTO orders
          (client_id,employee_id,service_id,description,address,due_date,final_cost,status)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING order_id`,
            [
              clientId,
              i.employee_id || null,
              i.service_id,
              i.description,
              i.address,
              i.due_date,
              i.final_cost ?? null,
              status,
            ],
          );
          await history(
            db,
            rows[0].order_id,
            ctx.user.user_id,
            null,
            status,
            "Заявка создана",
          );
          return rows[0];
        });
      }),
    update: permission("orders.manage")
      .input(
        z.object({
          order_id: idSchema,
          employee_id: idSchema.nullable(),
          description: z.string().trim().min(5).max(4000),
          address: z.string().trim().min(5).max(200),
          due_date: dateSchema,
          final_cost: money.nullable(),
          planned_start: z.iso.datetime({ offset: true }).nullable(),
          planned_end: z.iso.datetime({ offset: true }).nullable(),
        }),
      )
      .mutation(async ({ ctx, input: i }) =>
        transaction(async (db) => {
          const o = await visibleOrder(ctx.user, i.order_id, db, true);
          if (["Завершена", "Отменена"].includes(o.status))
            fail("Завершённые и отменённые заявки неизменяемы");
          if (
            i.planned_end &&
            (!i.planned_start ||
              new Date(i.planned_end).getTime() <=
                new Date(i.planned_start).getTime())
          )
            fail("Окончание должно быть позже начала");
          if (i.employee_id)
            await validateMaster(db, i.employee_id, o.service_id);
          if (!i.employee_id && o.status !== "Новая")
            fail("У принятой заявки должен быть исполнитель");
          const next =
            o.status === "Новая" && i.employee_id ? "Принята" : o.status;
          await db.query(
            `UPDATE orders SET employee_id=$1,description=$2,address=$3,due_date=$4,
        final_cost=$5,planned_start=$6,planned_end=$7,status=$8 WHERE order_id=$9`,
            [
              i.employee_id,
              i.description,
              i.address,
              i.due_date,
              i.final_cost,
              i.planned_start,
              i.planned_end,
              next,
              i.order_id,
            ],
          );
          await history(
            db,
            i.order_id,
            ctx.user.user_id,
            o.status,
            next,
            "Обновлены данные / назначение / стоимость",
          );
          return { success: true };
        }),
      ),
    accept: protectedProcedure
      .input(idSchema)
      .mutation(async ({ ctx, input }) => {
        if (ctx.user.role !== "master")
          fail("Принять заказ может только мастер", "FORBIDDEN");
        return transaction(async (db) => {
          const o = await db.query(
            "SELECT service_id FROM orders WHERE order_id=$1 AND NOT archived",
            [input],
          );
          if (!o.rows[0]) fail("Заявка недоступна", "NOT_FOUND");
          await validateMaster(db, ctx.user.employee_id!, o.rows[0].service_id);
          const r = await db.query(
            `UPDATE orders SET employee_id=$1,status='Принята'
          WHERE order_id=$2 AND employee_id IS NULL AND status='Новая' AND NOT archived RETURNING order_id`,
            [ctx.user.employee_id, input],
          );
          if (!r.rowCount)
            fail("Заказ уже принят другим сотрудником", "CONFLICT");
          await history(
            db,
            input,
            ctx.user.user_id,
            "Новая",
            "Принята",
            "Мастер принял заказ",
          );
          return r.rows[0];
        });
      }),
    status: protectedProcedure
      .input(
        z.object({
          order_id: idSchema,
          status: statusSchema,
          comment: z.string().trim().max(1000).default(""),
        }),
      )
      .mutation(async ({ ctx, input: i }) =>
        transaction(async (db) => {
          const o = await visibleOrder(ctx.user, i.order_id, db, true);
          if (!canTransition(ctx.user.role, o.status, i.status))
            fail("Такой переход статуса недопустим", "FORBIDDEN");
          if (i.status === "Отменена" && !i.comment)
            fail("Укажите причину отмены");
          if (i.status === "Завершена" && o.final_cost == null)
            fail("Менеджер должен согласовать итоговую стоимость");
          if (
            ["Принята", "В работе", "Завершена"].includes(i.status) &&
            !o.employee_id
          )
            fail("Сначала назначьте исполнителя");
          await db.query("UPDATE orders SET status=$1 WHERE order_id=$2", [
            i.status,
            i.order_id,
          ]);
          await history(
            db,
            i.order_id,
            ctx.user.user_id,
            o.status,
            i.status,
            i.comment,
          );
          return { success: true };
        }),
      ),
    archive: permission("orders.manage")
      .input(idSchema)
      .mutation(async ({ input }) => {
        const r = await pool.query(
          `UPDATE orders SET archived=true
        WHERE order_id=$1 AND status IN ('Завершена','Отменена') RETURNING order_id`,
          [input],
        );
        if (!r.rowCount)
          fail("Архивировать можно только завершённый или отменённый заказ");
        return { success: true };
      }),
    restore: permission("orders.manage")
      .input(idSchema)
      .mutation(async ({ input }) => {
        await pool.query("UPDATE orders SET archived=false WHERE order_id=$1", [
          input,
        ]);
        return { success: true };
      }),
    act: protectedProcedure
      .input(idSchema)
      .query(({ ctx, input }) => actHtml(ctx.user, input)),
  }),
  statistics: permission("statistics.read")
    .input(z.object({ from: dateSchema, to: dateSchema }))
    .query(async ({ input }) => {
      if (input.from > input.to) fail("Начало периода позже окончания");
      const args = [input.from, input.to];
      const summary = await pool.query(
        `SELECT count(*)::int AS total,
        count(*) FILTER(WHERE status='Завершена')::int AS completed,
        coalesce(sum(final_cost) FILTER(WHERE status='Завершена'),0)::text AS revenue,
        coalesce(round(avg(final_cost) FILTER(WHERE status='Завершена'),2),0)::text AS average,
        coalesce(min(final_cost) FILTER(WHERE status='Завершена'),0)::text AS minimum,
        coalesce(max(final_cost) FILTER(WHERE status='Завершена'),0)::text AS maximum
        FROM orders WHERE created_at >= $1::date AND created_at < $2::date + interval '1 day'`,
        args,
      );
      const groups = await pool.query(
        `SELECT status,count(*)::int AS count FROM orders
        WHERE created_at >= $1::date AND created_at < $2::date + interval '1 day' GROUP BY status`,
        args,
      );
      const masters = await pool.query(
        `SELECT e.full_name,count(o.order_id)::int AS count,
        coalesce(sum(o.final_cost),0)::text AS revenue
        FROM employees e LEFT JOIN orders o ON o.employee_id=e.employee_id
          AND o.status='Завершена' AND o.created_at >= $1::date AND o.created_at < $2::date + interval '1 day'
        GROUP BY e.employee_id ORDER BY sum(o.final_cost) DESC NULLS LAST`,
        args,
      );
      return {
        ...summary.rows[0],
        statuses: groups.rows,
        masters: masters.rows,
      };
    }),
});
export type AppRouter = typeof appRouter;
