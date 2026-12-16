-- SQL examples corresponding to the report. $1, $2, etc. are pg parameters:
-- pass values separately in pool.query(sql, [values]), not by string concatenation.

-- INSERT INTO: client card; phone uniqueness is enforced by PostgreSQL.
INSERT INTO clients(full_name, phone, email, address)
VALUES($1, $2, $3, $4)
RETURNING client_id, full_name, phone, created_at;

-- SELECT: paginated client register.
SELECT client_id, full_name, phone, email, address
FROM clients
WHERE NOT archived AND (full_name ILIKE $1 OR phone ILIKE $1)
ORDER BY client_id DESC
LIMIT $2 OFFSET $3;

-- Four related entities. employee_id may be NULL before assignment.
SELECT o.order_id, c.full_name AS client, s.name AS service,
       e.full_name AS master, o.status, o.due_date, o.final_cost
FROM orders o
JOIN clients c USING(client_id)
JOIN services s USING(service_id)
LEFT JOIN employees e USING(employee_id)
WHERE o.client_id = $1
ORDER BY o.created_at DESC;

-- Atomic acceptance: only ONE worker can obtain a previously unassigned order.
-- The API additionally validates employee_services and the authenticated user.
UPDATE orders SET employee_id=$1, status='Принята'
WHERE order_id=$2 AND employee_id IS NULL AND status='Новая'
RETURNING order_id;

-- Completed cost aggregates, independently of current catalogue prices.
SELECT count(*) AS completed, sum(final_cost) AS revenue,
       round(avg(final_cost),2) AS average,
       min(final_cost) AS minimum, max(final_cost) AS maximum
FROM orders WHERE status='Завершена';
