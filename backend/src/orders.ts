import type { PoolClient } from "pg";
import { pool } from "./db";
import type { User } from "./auth";
import { fail, escapeHtml } from "./security";

export function orderScope(
  user: User,
  alias = "o",
): { sql: string; args: unknown[] } {
  if (user.permissions.includes("orders.manage"))
    return { sql: "TRUE", args: [] };
  if (user.role === "client")
    return { sql: `${alias}.client_id=$1`, args: [user.client_id] };
  if (user.role === "master")
    return { sql: `${alias}.employee_id=$1`, args: [user.employee_id] };
  return { sql: "FALSE", args: [] };
}
export async function visibleOrder(
  user: User,
  id: number,
  db = pool as Pick<PoolClient, "query">,
  lock = false,
) {
  const scope = orderScope(user);
  const result = await db.query(
    `SELECT o.* FROM orders o
    WHERE ${scope.sql} AND o.order_id=$${scope.args.length + 1}
    ${lock ? "FOR UPDATE" : ""}`,
    [...scope.args, id],
  );
  return result.rows[0] ?? fail("Заявка не найдена", "NOT_FOUND");
}
export async function history(
  db: PoolClient,
  orderId: number,
  userId: number,
  previous: string | null,
  next: string,
  comment = "",
) {
  await db.query(
    `INSERT INTO order_status_history
    (order_id,user_id,previous_status,new_status,comment) VALUES($1,$2,$3,$4,$5)`,
    [orderId, userId, previous, next, comment],
  );
}
export async function validateMaster(
  db: PoolClient,
  employeeId: number,
  serviceId: number,
) {
  const result = await db.query(
    `SELECT 1 FROM employee_services es
    JOIN employees e USING(employee_id) JOIN users u USING(employee_id)
    JOIN roles r USING(role_id)
    WHERE es.employee_id=$1 AND es.service_id=$2 AND NOT e.archived
      AND u.is_active AND r.code='master'`,
    [employeeId, serviceId],
  );
  if (!result.rowCount)
    fail("Выбранный мастер недоступен или не выполняет эту услугу");
}
export async function actHtml(user: User, orderId: number) {
  if (
    !user.permissions.some((p) => ["acts.generate", "acts.own"].includes(p))
  ) {
    fail("Нет права просмотра акта", "FORBIDDEN");
  }
  await visibleOrder(user, orderId);
  const { rows } = await pool.query(
    `SELECT o.*,c.full_name AS client,c.phone,c.email,
    s.name AS service,e.full_name AS master
    FROM orders o JOIN clients c USING(client_id)
    JOIN services s USING(service_id)
    JOIN employees e USING(employee_id) WHERE order_id=$1`,
    [orderId],
  );
  const order = rows[0];
  if (!order || order.status !== "Завершена" || order.final_cost == null) {
    fail(
      "Акт доступен только для завершённой заявки с согласованной стоимостью",
    );
  }
  const html = escapeHtml;
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8">
  <title>Акт №${order.order_id}</title>
  <style>body{font:14pt 'Times New Roman';max-width:180mm;margin:20mm auto;color:#000}
  h1{text-align:center;font-size:20pt}table{border-collapse:collapse;width:100%;margin:24px 0}
  td,th{border:1px solid;padding:12px}footer{margin-top:60px;display:flex;justify-content:space-between}
  @page{size:A4;margin:20mm}@media print{body{margin:0}}</style></head>
  <body><h1>Акт выполненных работ №${order.order_id}</h1>
  <p>Дата составления: ${html(new Date().toLocaleDateString("ru-RU"))}</p>
  <p>Исполнитель: ${html(process.env.ORGANIZATION_NAME || "СервисДом")}</p>
  <p>${html(process.env.ORGANIZATION_DETAILS || "Учебный проект. Реквизиты организации не заполнены.")}</p>
  <p>Заказчик: ${html(order.client)}; телефон: ${html(order.phone)}</p>
  <p>Адрес работ: ${html(order.address)}</p><p>Ответственный мастер: ${html(order.master)}</p>
  <table><thead><tr><th>Услуга</th><th>Выполненные работы</th><th>Стоимость, руб.</th></tr></thead>
  <tbody><tr><td>${html(order.service)}</td><td>${html(order.description)}</td>
  <td>${html(order.final_cost)}</td></tr></tbody></table>
  <p>Итого: ${html(order.final_cost)} руб.</p>
  <p>Работы выполнены. Подписание документа производится сторонами после проверки результата.</p>
  <footer><span>Заказчик _____________</span><span>Исполнитель _____________</span></footer>
  </body></html>`;
}
