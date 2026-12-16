CREATE TABLE roles (
  role_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code varchar(20) NOT NULL UNIQUE CHECK (code IN ('admin','manager','master','client')),
  name varchar(80) NOT NULL
);
CREATE TABLE permissions (
  permission_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code varchar(80) NOT NULL UNIQUE
);
CREATE TABLE role_permissions (
  role_id integer NOT NULL REFERENCES roles ON DELETE RESTRICT,
  permission_id integer NOT NULL REFERENCES permissions ON DELETE RESTRICT,
  PRIMARY KEY (role_id, permission_id)
);
CREATE TABLE clients (
  client_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  full_name varchar(150) NOT NULL,
  phone varchar(20) NOT NULL UNIQUE,
  email varchar(100),
  address varchar(200),
  archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE employees (
  employee_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  full_name varchar(150) NOT NULL,
  position varchar(80) NOT NULL,
  phone varchar(20) NOT NULL,
  archived boolean NOT NULL DEFAULT false
);
CREATE TABLE services (
  service_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name varchar(150) NOT NULL UNIQUE,
  description text NOT NULL DEFAULT '',
  price numeric(10,2) NOT NULL CHECK (price > 0),
  duration integer NOT NULL DEFAULT 60 CHECK (duration > 0),
  archived boolean NOT NULL DEFAULT false
);
CREATE TABLE employee_services (
  employee_id integer NOT NULL REFERENCES employees ON DELETE RESTRICT,
  service_id integer NOT NULL REFERENCES services ON DELETE RESTRICT,
  PRIMARY KEY (employee_id, service_id)
);
CREATE TABLE users (
  user_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  login varchar(100) NOT NULL UNIQUE CHECK (login = lower(trim(login))),
  password_hash text NOT NULL,
  role_id integer NOT NULL REFERENCES roles ON DELETE RESTRICT,
  client_id integer UNIQUE REFERENCES clients ON DELETE RESTRICT,
  employee_id integer UNIQUE REFERENCES employees ON DELETE RESTRICT,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((client_id IS NOT NULL)::int + (employee_id IS NOT NULL)::int = 1)
);
CREATE FUNCTION check_user_profile() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE role_code text;
BEGIN
  SELECT code INTO role_code FROM roles WHERE role_id = NEW.role_id;
  IF (role_code = 'client') <> (NEW.client_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Role and profile mismatch' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER users_profile_check BEFORE INSERT OR UPDATE ON users
FOR EACH ROW EXECUTE FUNCTION check_user_profile();
CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user_idx ON sessions(user_id);
CREATE TABLE password_tokens (
  token_hash text PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE TABLE orders (
  order_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id integer NOT NULL REFERENCES clients ON DELETE RESTRICT,
  employee_id integer REFERENCES employees ON DELETE RESTRICT,
  service_id integer NOT NULL REFERENCES services ON DELETE RESTRICT,
  description text NOT NULL,
  address varchar(200) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  due_date date NOT NULL,
  planned_start timestamptz,
  planned_end timestamptz,
  status varchar(20) NOT NULL DEFAULT 'Новая'
    CHECK (status IN ('Новая','Принята','В работе','Завершена','Отменена')),
  final_cost numeric(10,2) CHECK (final_cost >= 0),
  archived boolean NOT NULL DEFAULT false,
  CHECK (status NOT IN ('Принята','В работе','Завершена') OR employee_id IS NOT NULL),
  CHECK (status <> 'Завершена' OR final_cost IS NOT NULL),
  CHECK (planned_end IS NULL OR planned_start IS NOT NULL AND planned_end > planned_start)
);
CREATE INDEX orders_client_idx ON orders(client_id);
CREATE INDEX orders_employee_idx ON orders(employee_id);
CREATE INDEX orders_status_idx ON orders(status, due_date);
CREATE TABLE order_status_history (
  history_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id integer NOT NULL REFERENCES orders ON DELETE RESTRICT,
  previous_status varchar(20),
  new_status varchar(20) NOT NULL,
  user_id integer NOT NULL REFERENCES users ON DELETE RESTRICT,
  changed_at timestamptz NOT NULL DEFAULT now(),
  comment text NOT NULL DEFAULT ''
);
INSERT INTO roles(code,name) VALUES
('admin','Администратор'),('manager','Менеджер'),('master','Мастер'),('client','Клиент');
INSERT INTO permissions(code) VALUES
('orders.manage'),('orders.own'),('orders.assigned'),('clients.manage'),
('services.manage'),('services.read'),('employees.manage'),('employees.read'),
('statistics.read'),('acts.generate'),('acts.own'),('profile.own');
INSERT INTO role_permissions
SELECT r.role_id,p.permission_id FROM roles r CROSS JOIN permissions p
WHERE r.code = 'admin'
 OR r.code='manager' AND p.code IN
 ('orders.manage','clients.manage','services.read','employees.read','acts.generate','profile.own')
 OR r.code='master' AND p.code IN ('orders.assigned','profile.own')
 OR r.code='client' AND p.code IN ('orders.own','acts.own','profile.own');
