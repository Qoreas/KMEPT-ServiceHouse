import {
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import type { FormEvent, ReactElement, ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { trpc } from "./api";

type Row = Record<string, any>;
type User = {
  user_id: number;
  full_name: string;
  login: string;
  role: string;
  client_id: number | null;
  employee_id: number | null;
};
const roleNames: Record<string, string> = {
  admin: "Администратор",
  manager: "Менеджер",
  master: "Мастер",
  client: "Клиент",
};
const statuses = [
  "Новая",
  "Принята",
  "В работе",
  "Завершена",
  "Отменена",
] as const;
type Status = (typeof statuses)[number];
const money = (v: unknown) =>
  v == null
    ? "Не согласована"
    : Number(v).toLocaleString("ru-RU", {
        style: "currency",
        currency: "RUB",
        maximumFractionDigits: 2,
      });
const date = (v: unknown, time = false) =>
  !v
    ? "—"
    : new Date(
        /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? `${v}T12:00:00` : String(v),
      ).toLocaleString(
        "ru-RU",
        time
          ? { dateStyle: "short", timeStyle: "short" }
          : { dateStyle: "medium" },
      );
const inputDate = (v: unknown) => (v ? String(v).slice(0, 10) : "");
const localInputTime = (v: unknown) => {
  if (!v) return "";
  const d = new Date(String(v));
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
};
const today = () => new Date().toISOString().slice(0, 10);
const emptyContact = { full_name: "", phone: "", email: "", address: "" };

function Icon({ name }: { name: string }) {
  const paths: Record<string, ReactNode> = {
    home: (
      <>
        <path d="m3 10 9-7 9 7v10H3z" />
        <path d="M9 20v-7h6v7" />
      </>
    ),
    orders: (
      <>
        <rect x="5" y="4" width="14" height="17" rx="2" />
        <path d="M9 3h6v4H9zM8 11h8M8 15h8" />
      </>
    ),
    clients: (
      <>
        <circle cx="9" cy="8" r="3" />
        <path d="M3 21v-3a6 6 0 0 1 12 0v3M16 5a3 3 0 0 1 0 6M18 15a5 5 0 0 1 3 5" />
      </>
    ),
    services: (
      <>
        <path d="m15 4 5 5-9 10-6-6zM4 20l3-3M16 3l5 5" />
      </>
    ),
    employees: (
      <>
        <rect x="3" y="7" width="18" height="14" rx="2" />
        <path d="M8 7V3h8v4M3 13h18M10 12v4h4v-4" />
      </>
    ),
    statistics: (
      <>
        <path d="M4 3v18h17M8 17v-6M13 17V6M18 17v-9" />
      </>
    ),
    logout: (
      <>
        <path d="M9 4H4v16h5M9 12h12m-5-5 5 5-5 5" />
      </>
    ),
    plus: <path d="M12 5v14M5 12h14" />,
    search: (
      <>
        <circle cx="10" cy="10" r="6" />
        <path d="m15 15 6 6" />
      </>
    ),
    arrow: <path d="m8 5 7 7-7 7" />,
    check: <path d="m4 12 5 5L20 6" />,
  };
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name] || paths.orders}
    </svg>
  );
}
function Badge({ status }: { status: string }) {
  return (
    <span className={`badge status-${statuses.indexOf(status as Status)}`}>
      {status}
    </span>
  );
}
function Alert({ error }: { error: { message: string } | null | undefined }) {
  return error ? (
    <div className="alert" role="alert">
      {error.message}
    </div>
  ) : null;
}
function Loading() {
  return (
    <div className="loading">
      <span className="spinner" />
      Загрузка данных…
    </div>
  );
}
function Empty({
  title = "Здесь пока нет записей",
  text = "Добавьте первую запись или измените параметры поиска.",
}) {
  return (
    <div className="empty">
      <Icon name="orders" />
      <h3>{title}</h3>
      <p>{text}</p>
    </div>
  );
}
function Modal({
  title,
  children,
  close,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => {
      dialog?.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={wide ? "modal wide" : "modal"}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <header className="modal-head">
        <h2>{title}</h2>
        <button className="icon-btn" onClick={close} aria-label="Закрыть">
          ×
        </button>
      </header>
      <div className="modal-body">{children}</div>
    </dialog>
  );
}
function Field({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {isValidElement(children)
        ? cloneElement(children as ReactElement<{ id: string }>, { id })
        : children}
    </div>
  );
}
function Save({
  pending,
  text = "Сохранить",
}: {
  pending: boolean;
  text?: string;
}) {
  return (
    <button className="primary" type="submit" disabled={pending}>
      {pending ? "Подождите…" : text}
    </button>
  );
}
function Pager({
  page,
  total,
  setPage,
}: {
  page: number;
  total: number;
  setPage: (p: number) => void;
}) {
  return (
    <div className="pager">
      <span>Найдено: {total}</span>
      <div>
        <button disabled={page === 1} onClick={() => setPage(page - 1)}>
          ← Назад
        </button>
        <span>Страница {page}</span>
        <button disabled={page * 12 >= total} onClick={() => setPage(page + 1)}>
          Далее →
        </button>
      </div>
    </div>
  );
}
function Search({
  value,
  change,
}: {
  value: string;
  change: (v: string) => void;
}) {
  return (
    <label className="search">
      <Icon name="search" />
      <input
        aria-label="Поиск"
        placeholder="Поиск по записям…"
        value={value}
        onChange={(e) => change(e.target.value)}
      />
    </label>
  );
}

function Auth({ done }: { done: () => Promise<void> }) {
  const initialToken = new URLSearchParams(location.search).get("reset") || "";
  const [mode, setMode] = useState(initialToken ? "reset" : "login");
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [contact, setContact] = useState(emptyContact);
  const [notice, setNotice] = useState("");
  const [localError, setLocalError] = useState("");
  const loginMutation = trpc.auth.login.useMutation({ onSuccess: done });
  const register = trpc.auth.register.useMutation({ onSuccess: done });
  const forgot = trpc.auth.forgot.useMutation({
    onSuccess: (d) => setNotice(d.message),
  });
  const reset = trpc.auth.reset.useMutation({
    onSuccess: () => {
      history.replaceState(null, "", "/");
      setMode("login");
      setPassword("");
      setConfirm("");
      setNotice("Пароль изменён. Войдите с новым паролем.");
    },
  });
  const pending =
    loginMutation.isPending ||
    register.isPending ||
    forgot.isPending ||
    reset.isPending;
  const error =
    loginMutation.error || register.error || forgot.error || reset.error;
  function submit(e: FormEvent) {
    e.preventDefault();
    setLocalError("");
    setNotice("");
    if (["register", "reset"].includes(mode) && password !== confirm) {
      setLocalError("Пароли не совпадают");
      return;
    }
    if (mode === "login") loginMutation.mutate({ login, password });
    if (mode === "register")
      register.mutate({ ...contact, email: login, password });
    if (mode === "forgot") forgot.mutate({ email: login });
    if (mode === "reset") reset.mutate({ token: initialToken, password });
  }
  function switchMode(value: string) {
    if (mode === "reset" && value !== "reset")
      history.replaceState(null, "", "/");
    setMode(value);
    setNotice("");
    setLocalError("");
    loginMutation.reset();
    register.reset();
    forgot.reset();
    reset.reset();
  }
  const titles: Record<string, string> = {
    login: "С возвращением",
    register: "Создайте личный кабинет",
    forgot: "Восстановление доступа",
    reset: "Новый пароль",
  };
  return (
    <div className="auth-page">
      <aside className="auth-brand">
        <div className="brand">
          <span className="brand-icon">
            <Icon name="home" />
          </span>
          СервисДом<span className="brand-dot">.</span>
        </div>
        <div className="auth-pitch">
          <span className="eyebrow">ПРОСТО. ПРОЗРАЧНО. ВОВРЕМЯ.</span>
          <h1>
            Порядок в работе.
            <br />
            <em>Забота о доме.</em>
          </h1>
          <p>
            Единое пространство для клиентов, мастеров и команды ремонтной
            организации.
          </p>
          <div className="auth-feature">
            <Icon name="check" />
            Заявки и сроки под контролем
          </div>
          <div className="auth-feature">
            <Icon name="check" />
            Вся история работ в одном месте
          </div>
          <div className="auth-feature">
            <Icon name="check" />
            Понятная стоимость и документы
          </div>
        </div>
        <span className="auth-foot">
          ServiceHouse · Система управления ремонтными работами
        </span>
      </aside>
      <main className="auth-main">
        <form className="auth-form" onSubmit={submit}>
          <span className="eyebrow">ВАШ РАБОЧИЙ КАБИНЕТ</span>
          <h2>{titles[mode]}</h2>
          <p className="muted">
            {mode === "login"
              ? "Войдите, чтобы продолжить работу"
              : mode === "forgot"
                ? "Укажите e-mail вашей учётной записи"
                : "Заполните данные ниже"}
          </p>
          {mode === "register" && (
            <>
              <Field label="Фамилия, имя, отчество">
                <input
                  required
                  minLength={2}
                  maxLength={150}
                  autoComplete="name"
                  value={contact.full_name}
                  onChange={(e) =>
                    setContact({ ...contact, full_name: e.target.value })
                  }
                />
              </Field>
              <Field label="Телефон">
                <input
                  required
                  placeholder="+7 (999) 123-45-67"
                  autoComplete="tel"
                  value={contact.phone}
                  onChange={(e) =>
                    setContact({ ...contact, phone: e.target.value })
                  }
                />
              </Field>
            </>
          )}
          {mode !== "reset" && (
            <Field label="Электронная почта">
              <input
                type="email"
                required
                autoComplete="username"
                value={login}
                onChange={(e) => setLogin(e.target.value)}
                placeholder="name@example.com"
              />
            </Field>
          )}
          {mode !== "forgot" && (
            <Field label="Пароль">
              <input
                type="password"
                required
                minLength={mode === "login" ? 1 : 12}
                maxLength={128}
                autoComplete={
                  mode === "login" ? "current-password" : "new-password"
                }
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
          )}
          {["register", "reset"].includes(mode) && (
            <Field label="Подтвердите пароль (минимум 12 символов)">
              <input
                type="password"
                required
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
              />
            </Field>
          )}
          <Alert error={localError ? { message: localError } : error} />
          {notice && (
            <div className="notice" role="status">
              {notice}
            </div>
          )}
          <Save
            pending={pending}
            text={
              mode === "login"
                ? "Войти в систему →"
                : mode === "register"
                  ? "Зарегистрироваться"
                  : mode === "forgot"
                    ? "Отправить ссылку"
                    : "Установить пароль"
            }
          />
          {mode === "login" ? (
            <>
              <button
                type="button"
                className="text-button"
                onClick={() => switchMode("forgot")}
              >
                Забыли пароль?
              </button>
              <div className="auth-divider" />
              <p className="muted">
                Первый раз у нас?{" "}
                <button
                  type="button"
                  className="link"
                  onClick={() => switchMode("register")}
                >
                  Создать аккаунт
                </button>
              </p>
            </>
          ) : (
            <button
              type="button"
              className="text-button"
              onClick={() => switchMode("login")}
            >
              ← Вернуться ко входу
            </button>
          )}
          <small className="muted">
            Учётные записи сотрудников создаёт администратор.
          </small>
        </form>
      </main>
    </div>
  );
}

export function App() {
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const clearPrivateCache = () =>
    queryClient.removeQueries({
      predicate: (q) =>
        JSON.stringify(q.queryKey[0]) !== JSON.stringify(["auth", "me"]),
    });
  const me = trpc.auth.me.useQuery(undefined, { refetchInterval: 30000 });
  const [tab, setTab] = useState("orders");
  const [menu, setMenu] = useState(false);
  const [logoutConfirm, setLogoutConfirm] = useState(false);
  const [now] = useState(() => new Date());
  const [emailToken, setEmailToken] = useState(
    () => new URLSearchParams(location.search).get("verifyEmail") || "",
  );
  const emailConfirm = trpc.profile.emailConfirm.useMutation({
    onSuccess: async () => {
      history.replaceState(null, "", "/");
      setEmailToken("");
      utils.auth.me.setData(undefined, null);
      clearPrivateCache();
    },
  });
  const logout = trpc.auth.logout.useMutation({
    onSuccess: async () => {
      utils.auth.me.setData(undefined, null);
      clearPrivateCache();
      setLogoutConfirm(false);
      setTab("orders");
    },
  });
  if (me.isLoading) return <Loading />;
  if (me.error)
    return (
      <div className="connection-error">
        <h1>Нет подключения к серверу</h1>
        <p>Проверьте PostgreSQL, миграции и запуск backend.</p>
        <Alert error={me.error} />
        <button onClick={() => me.refetch()}>Повторить подключение</button>
      </div>
    );
  if (!me.data || new URLSearchParams(location.search).has("reset"))
    return (
      <Auth
        done={async () => {
          setTab("orders");
          clearPrivateCache();
          await utils.auth.me.invalidate();
        }}
      />
    );
  const user: User = me.data;
  const tabs = [
    {
      key: "orders",
      label: user.role === "client" ? "Мои заявки" : "Заявки",
      icon: "orders",
    },
    ...(user.role === "master"
      ? [{ key: "available", label: "Доступные заказы", icon: "services" }]
      : []),
    ...(user.role === "client"
      ? [{ key: "history", label: "История заказов", icon: "orders" }]
      : [
          {
            key: "clients",
            label: user.role === "master" ? "Мои клиенты" : "Клиенты",
            icon: "clients",
          },
        ]),
    {
      key: "services",
      label: user.role === "master" ? "Мои услуги" : "Услуги",
      icon: "services",
    },
    ...(["admin", "manager"].includes(user.role)
      ? [{ key: "employees", label: "Сотрудники", icon: "employees" }]
      : []),
    ...(user.role === "admin"
      ? [{ key: "statistics", label: "Статистика", icon: "statistics" }]
      : []),
    { key: "profile", label: "Мой профиль", icon: "clients" },
  ];
  return (
    <div className="app-shell">
      {menu && (
        <button
          className="mobile-backdrop"
          onClick={() => setMenu(false)}
          aria-label="Закрыть меню"
        />
      )}
      <aside className={`sidebar ${menu ? "open" : ""}`}>
        <div className="brand">
          <span className="brand-icon">
            <Icon name="home" />
          </span>
          СервисДом<span className="brand-dot">.</span>
        </div>
        <div className="workspace-label">РАБОЧЕЕ ПРОСТРАНСТВО</div>
        <nav>
          {tabs.map((item) => (
            <button
              key={item.key}
              className={tab === item.key ? "nav-item active" : "nav-item"}
              onClick={() => {
                setTab(item.key);
                setMenu(false);
              }}
            >
              <Icon name={item.icon} />
              {item.label}
              {tab === item.key && <span className="nav-dot" />}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <span className="role-tag">{roleNames[user.role]}</span>
          <div className="user-info">
            <span className="avatar">
              {user.full_name
                .split(" ")
                .slice(0, 2)
                .map((s) => s[0])
                .join("")}
            </span>
            <div>
              <strong>{user.full_name}</strong>
              <small>{user.login}</small>
            </div>
          </div>
          <button className="logout" onClick={() => setLogoutConfirm(true)}>
            <Icon name="logout" />
            Выйти из системы
          </button>
        </div>
      </aside>
      <div className="workspace">
        <header className="topbar">
          <button
            className="menu-toggle"
            onClick={() => setMenu(true)}
            aria-label="Открыть меню"
          >
            ☰
          </button>
          <span>
            Рабочий кабинет <span className="breadcrumb">/</span>{" "}
            <strong>{tabs.find((t) => t.key === tab)?.label}</strong>
          </span>
          <span className="today">
            {now.toLocaleDateString("ru-RU", {
              day: "numeric",
              month: "long",
              year: "numeric",
            })}
          </span>
        </header>
        <main className="content" key={`${user.user_id}-${tab}`}>
          {emailToken && (
            <div className="notice">
              <p>
                Подтвердите новый e-mail. После подтверждения войдите с новым
                адресом.
              </p>
              <Alert error={emailConfirm.error} />
              <button
                disabled={emailConfirm.isPending}
                onClick={() => emailConfirm.mutate(emailToken)}
              >
                Подтвердить e-mail
              </button>
            </div>
          )}
          {["orders", "history"].includes(tab) && (
            <Orders user={user} historyMode={tab === "history"} />
          )}
          {tab === "available" && <Available />}
          {tab === "clients" && <Clients user={user} />}
          {tab === "services" && <Services user={user} />}
          {tab === "employees" && <Employees user={user} />}
          {tab === "statistics" && <Statistics />}
          {tab === "profile" && <Profile user={user} />}
        </main>
        <footer className="workspace-footer">
          СервисДом — всё для слаженной работы
          <span>ServiceHouse · Учебный проект</span>
        </footer>
      </div>
      {logoutConfirm && (
        <Modal title="Завершить сеанс?" close={() => setLogoutConfirm(false)}>
          <p>Для продолжения работы потребуется снова войти в систему.</p>
          <Alert error={logout.error} />
          <div className="form-actions">
            <button onClick={() => setLogoutConfirm(false)}>Остаться</button>
            <button
              className="primary"
              disabled={logout.isPending}
              onClick={() => logout.mutate()}
            >
              Выйти
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
function Heading({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle: string;
  action?: ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <span className="eyebrow">СЕРВИСДОМ / УПРАВЛЕНИЕ</span>
        <h1>{title}</h1>
        <p>{subtitle}</p>
      </div>
      {action}
    </div>
  );
}

function Orders({ user, historyMode }: { user: User; historyMode: boolean }) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<Status | "">("");
  const [includeArchived, setIncludeArchived] = useState(false);
  const [create, setCreate] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const query = trpc.orders.list.useQuery({
    page,
    search,
    status: status || undefined,
    history: historyMode,
    includeArchived,
  });
  const manage = ["admin", "manager"].includes(user.role);
  const canCreate = manage || user.role === "client";
  const items = query.data?.items || [];
  return (
    <>
      <Heading
        title={
          historyMode
            ? "История заказов"
            : user.role === "client"
              ? "Мои заявки"
              : "Журнал заявок"
        }
        subtitle={
          historyMode
            ? "Завершённые работы, отменённые обращения и документы"
            : "Все обращения, исполнители и сроки — в одном месте"
        }
        action={
          canCreate &&
          !historyMode && (
            <button className="primary" onClick={() => setCreate(true)}>
              <Icon name="plus" />
              Новая заявка
            </button>
          )
        }
      />
      <div className="info-strip">
        <span className="info-icon">
          <Icon name="orders" />
        </span>
        <div>
          <strong>{query.data?.total || 0} заявок в выбранном списке</strong>
          <small>
            {user.role === "master"
              ? "Показаны только закреплённые за вами заказы"
              : user.role === "client"
                ? "Следите за выполнением работ и связывайтесь с мастером"
                : "Откройте заявку, чтобы назначить мастера и согласовать стоимость"}
          </small>
        </div>
        <span className="live-dot" />
        Актуальные данные
      </div>
      <section className="panel">
        <div className="toolbar">
          <Search
            value={search}
            change={(v) => {
              setSearch(v);
              setPage(1);
            }}
          />
          <select
            aria-label="Фильтр по статусу"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as Status | "");
              setPage(1);
            }}
          >
            <option value="">Все статусы</option>
            {statuses.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
          <button onClick={() => query.refetch()} disabled={query.isFetching}>
            ↻ Обновить
          </button>
        </div>
        {manage && (
          <label className="checkbox archive-filter">
            <input
              type="checkbox"
              checked={includeArchived}
              onChange={(e) => {
                setIncludeArchived(e.target.checked);
                setPage(1);
              }}
            />
            Показывать архивные заявки
          </label>
        )}
        <Alert error={query.error} />
        {query.isLoading ? (
          <Loading />
        ) : !items.length ? (
          <Empty />
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Заявка / дата</th>
                  <th>Заказчик</th>
                  <th>Услуга</th>
                  <th>Исполнитель</th>
                  <th>Срок</th>
                  <th>Стоимость</th>
                  <th>Статус</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {items.map((o: Row) => (
                  <tr key={o.order_id}>
                    <td>
                      <button
                        className="order-link"
                        onClick={() => setSelected(o.order_id)}
                      >
                        #{String(o.order_id).padStart(4, "0")}
                      </button>
                      <small>{date(o.created_at)}</small>
                    </td>
                    <td>
                      <strong>{o.client}</strong>
                      <small>{o.phone}</small>
                    </td>
                    <td>{o.service}</td>
                    <td>
                      {o.master || <span className="muted">Не назначен</span>}
                    </td>
                    <td>{date(o.due_date)}</td>
                    <td className="nowrap">{money(o.final_cost)}</td>
                    <td>
                      <Badge status={o.status} />
                    </td>
                    <td>
                      <button
                        className="row-open"
                        aria-label={`Открыть заявку ${o.order_id}`}
                        onClick={() => setSelected(o.order_id)}
                      >
                        <Icon name="arrow" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager page={page} total={query.data?.total || 0} setPage={setPage} />
      </section>
      {create && <OrderCreate user={user} close={() => setCreate(false)} />}
      {selected && (
        <OrderDetail
          id={selected}
          user={user}
          close={() => setSelected(null)}
        />
      )}
    </>
  );
}
function OrderCreate({ user, close }: { user: User; close: () => void }) {
  const utils = trpc.useUtils();
  const manage = ["admin", "manager"].includes(user.role);
  const [form, setForm] = useState({
    client_id: "",
    service_id: "",
    employee_id: "",
    description: "",
    address: "",
    due_date: today(),
    final_cost: "",
  });
  const [clientSearch, setClientSearch] = useState("");
  const clients = trpc.clients.list.useQuery(
    { page: 1, search: clientSearch },
    { enabled: manage },
  );
  const services = trpc.services.list.useQuery();
  const employees = trpc.employees.list.useQuery(undefined, {
    enabled: manage,
  });
  const profile = trpc.profile.get.useQuery(undefined, { enabled: !manage });
  const mutation = trpc.orders.create.useMutation({
    onSuccess: async () => {
      await utils.orders.invalidate();
      close();
    },
  });
  const change = (key: keyof typeof form, value: string) =>
    setForm((old) => ({ ...old, [key]: value }));
  return (
    <Modal title="Новая заявка" close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          mutation.mutate({
            service_id: Number(form.service_id),
            description: form.description,
            address: String(new FormData(e.currentTarget).get("address") || ""),
            due_date: form.due_date,
            ...(manage
              ? {
                  client_id: Number(form.client_id),
                  employee_id: form.employee_id
                    ? Number(form.employee_id)
                    : undefined,
                  final_cost:
                    form.final_cost === ""
                      ? undefined
                      : Number(form.final_cost),
                }
              : {}),
          });
        }}
      >
        {manage && (
          <>
            <Field label="Найти клиента">
              <input
                value={clientSearch}
                onChange={(e) => setClientSearch(e.target.value)}
                placeholder="ФИО, телефон, e-mail"
              />
            </Field>
            <Field label="Клиент">
              <select
                required
                value={form.client_id}
                onChange={(e) => change("client_id", e.target.value)}
              >
                <option value="">Выберите клиента</option>
                {clients.data?.items.map((c: Row) => (
                  <option key={c.client_id} value={c.client_id}>
                    {c.full_name} · {c.phone}
                  </option>
                ))}
              </select>
            </Field>
            <small className="muted">
              Новый клиент добавляется в разделе «Клиенты».
            </small>
          </>
        )}
        <Field label="Услуга">
          <select
            required
            value={form.service_id}
            onChange={(e) => {
              change("service_id", e.target.value);
              change("employee_id", "");
            }}
          >
            <option value="">Выберите услугу</option>
            {services.data?.map((s: Row) => (
              <option key={s.service_id} value={s.service_id}>
                {s.name} — от {money(s.price)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Адрес выполнения работ">
          <input
            key={profile.data?.address || "new"}
            name="address"
            required
            minLength={5}
            maxLength={200}
            defaultValue={profile.data?.address || ""}
          />
        </Field>
        <Field label="Описание работ">
          <textarea
            required
            minLength={5}
            maxLength={4000}
            value={form.description}
            onChange={(e) => change("description", e.target.value)}
            placeholder="Опишите задачу и удобное время связи"
          />
        </Field>
        <Field label="Желаемая дата">
          <input
            required
            type="date"
            min={today()}
            value={form.due_date}
            onChange={(e) => change("due_date", e.target.value)}
          />
        </Field>
        {manage && (
          <div className="form-grid">
            <Field label="Исполнитель">
              <select
                value={form.employee_id}
                onChange={(e) => change("employee_id", e.target.value)}
              >
                <option value="">Пока не назначен</option>
                {employees.data
                  ?.filter(
                    (v: Row) =>
                      v.service_ids.includes(Number(form.service_id)) &&
                      v.is_active !== false,
                  )
                  .map((v: Row) => (
                    <option key={v.employee_id} value={v.employee_id}>
                      {v.full_name}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label="Согласованная стоимость, ₽">
              <input
                type="number"
                min="0"
                max="99999999"
                step=".01"
                value={form.final_cost}
                onChange={(e) => change("final_cost", e.target.value)}
              />
            </Field>
          </div>
        )}
        <Alert error={mutation.error || clients.error || services.error} />
        <div className="form-actions">
          <button type="button" onClick={close}>
            Отмена
          </button>
          <Save pending={mutation.isPending} text="Создать заявку" />
        </div>
      </form>
    </Modal>
  );
}
function OrderDetail({
  id,
  user,
  close,
}: {
  id: number;
  user: User;
  close: () => void;
}) {
  const q = trpc.orders.detail.useQuery(id);
  const utils = trpc.useUtils();
  const [edit, setEdit] = useState(false);
  const [next, setNext] = useState("");
  const [comment, setComment] = useState("");
  const [confirmArchive, setConfirmArchive] = useState(false);
  const status = trpc.orders.status.useMutation({
    onSuccess: async () => {
      setNext("");
      setComment("");
      await utils.orders.invalidate();
    },
  });
  const archive = trpc.orders.archive.useMutation({
    onSuccess: async () => {
      await utils.orders.invalidate();
      close();
    },
  });
  const restore = trpc.orders.restore.useMutation({
    onSuccess: async () => {
      await utils.orders.invalidate();
    },
  });
  const o = q.data;
  const manage = ["admin", "manager"].includes(user.role);
  let transitions: string[] = [];
  if (o) {
    if (user.role === "client" && ["Новая", "Принята"].includes(o.status))
      transitions = ["Отменена"];
    if (user.role === "master")
      transitions =
        o.status === "Принята"
          ? ["В работе"]
          : o.status === "В работе"
            ? ["Завершена"]
            : [];
    if (manage)
      transitions =
        o.status === "Новая"
          ? ["Принята", "Отменена"]
          : o.status === "Принята"
            ? ["В работе", "Отменена"]
            : o.status === "В работе"
              ? ["Завершена", "Отменена"]
              : [];
  }
  return (
    <Modal title={`Заявка #${String(id).padStart(4, "0")}`} close={close} wide>
      <Alert error={q.error} />
      {q.isLoading ? (
        <Loading />
      ) : (
        o && (
          <>
            <div className="detail-top">
              <Badge status={o.status} />
              <span className="muted">Создана {date(o.created_at, true)}</span>
              {manage && !["Завершена", "Отменена"].includes(o.status) && (
                <button onClick={() => setEdit(!edit)}>
                  {edit ? "Закрыть редактирование" : "Редактировать"}
                </button>
              )}
            </div>
            {edit ? (
              <OrderEdit order={o} done={() => setEdit(false)} />
            ) : (
              <>
                <div className="detail-grid">
                  <div>
                    <small>Заказчик</small>
                    <strong>{o.client}</strong>
                    <span>{o.phone}</span>
                    <span>{o.email || "E-mail не указан"}</span>
                  </div>
                  <div>
                    <small>Услуга</small>
                    <strong>{o.service}</strong>
                    <span>Желаемый срок: {date(o.due_date)}</span>
                  </div>
                  <div>
                    <small>Исполнитель</small>
                    <strong>{o.master || "Ожидает назначения"}</strong>
                    <span>{o.master_phone}</span>
                  </div>
                  <div>
                    <small>Итоговая стоимость</small>
                    <strong className="cost">{money(o.final_cost)}</strong>
                    <span>Базовая цена каталога не является итоговой</span>
                  </div>
                </div>
                <div className="description">
                  <small>Адрес</small>
                  <p>{o.address}</p>
                  <small>Описание работ</small>
                  <p>{o.description}</p>
                  {o.planned_start && (
                    <p>
                      План работ: {date(o.planned_start, true)} —{" "}
                      {date(o.planned_end, true)}
                    </p>
                  )}
                </div>
              </>
            )}
            {transitions.length > 0 && (
              <form
                className="status-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  status.mutate({
                    order_id: id,
                    status: next as Status,
                    comment,
                  });
                }}
              >
                <h3>Изменить статус</h3>
                <div className="form-grid">
                  <Field label="Следующий статус">
                    <select
                      required
                      value={next}
                      onChange={(e) => setNext(e.target.value)}
                    >
                      <option value="">Выберите действие</option>
                      {transitions.map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </Field>
                  <Field
                    label={
                      next === "Отменена"
                        ? "Причина отмены (обязательно)"
                        : "Комментарий"
                    }
                  >
                    <input
                      required={next === "Отменена"}
                      maxLength={1000}
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                    />
                  </Field>
                </div>
                <Alert error={status.error} />
                <Save pending={status.isPending} text="Подтвердить изменение" />
              </form>
            )}
            <h3>История заявки</h3>
            <ol className="timeline">
              {o.history.map((h: Row) => (
                <li key={h.history_id}>
                  <span className="timeline-dot" />
                  <strong>
                    {h.previous_status && h.previous_status !== h.new_status
                      ? `${h.previous_status} → `
                      : ""}
                    {h.new_status}
                  </strong>
                  <small>
                    {date(h.changed_at, true)} · {h.author}
                  </small>
                  <p>{h.comment}</p>
                </li>
              ))}
            </ol>
            <div className="form-actions">
              {o.status === "Завершена" &&
                (manage || user.role === "client") && (
                  <a
                    className="button primary"
                    href={`/api/acts/${id}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Открыть акт для печати ↗
                  </a>
                )}
              {manage &&
                ["Завершена", "Отменена"].includes(o.status) &&
                (o.archived ? (
                  <button
                    disabled={restore.isPending}
                    onClick={() => restore.mutate(id)}
                  >
                    Вернуть из архива
                  </button>
                ) : (
                  <button onClick={() => setConfirmArchive(true)}>
                    В архив
                  </button>
                ))}
            </div>
            <Alert error={restore.error} />
            {confirmArchive && (
              <div className="notice">
                <p>Убрать заявку из журнала? История и акт сохранятся.</p>
                <button
                  disabled={archive.isPending}
                  onClick={() => archive.mutate(id)}
                >
                  Подтвердить архивирование
                </button>
                <button onClick={() => setConfirmArchive(false)}>Отмена</button>
              </div>
            )}
            <Alert error={archive.error} />
          </>
        )
      )}
    </Modal>
  );
}
function OrderEdit({ order, done }: { order: Row; done: () => void }) {
  const utils = trpc.useUtils();
  const employees = trpc.employees.list.useQuery();
  const [f, setF] = useState({
    employee_id: String(order.employee_id || ""),
    description: order.description as string,
    address: order.address as string,
    due_date: inputDate(order.due_date),
    final_cost: order.final_cost == null ? "" : String(order.final_cost),
    planned_start: localInputTime(order.planned_start),
    planned_end: localInputTime(order.planned_end),
  });
  const m = trpc.orders.update.useMutation({
    onSuccess: async () => {
      await utils.orders.invalidate();
      done();
    },
  });
  const set = (key: keyof typeof f, value: string) =>
    setF({ ...f, [key]: value });
  return (
    <form
      className="edit-box"
      onSubmit={(e) => {
        e.preventDefault();
        m.mutate({
          order_id: order.order_id,
          ...f,
          employee_id: f.employee_id ? Number(f.employee_id) : null,
          final_cost: f.final_cost === "" ? null : Number(f.final_cost),
          planned_start: f.planned_start
            ? new Date(f.planned_start).toISOString()
            : null,
          planned_end: f.planned_end
            ? new Date(f.planned_end).toISOString()
            : null,
        });
      }}
    >
      <div className="form-grid">
        <Field label="Исполнитель">
          <select
            value={f.employee_id}
            onChange={(e) => set("employee_id", e.target.value)}
          >
            <option value="">Не назначен</option>
            {employees.data
              ?.filter(
                (v: Row) =>
                  v.service_ids.includes(order.service_id) &&
                  v.is_active !== false,
              )
              .map((v: Row) => (
                <option key={v.employee_id} value={v.employee_id}>
                  {v.full_name}
                </option>
              ))}
          </select>
        </Field>
        <Field label="Согласованная стоимость, ₽">
          <input
            type="number"
            min="0"
            step=".01"
            value={f.final_cost}
            onChange={(e) => set("final_cost", e.target.value)}
          />
        </Field>
      </div>
      <Field label="Адрес">
        <input
          required
          minLength={5}
          maxLength={200}
          value={f.address}
          onChange={(e) => set("address", e.target.value)}
        />
      </Field>
      <Field label="Описание">
        <textarea
          required
          minLength={5}
          maxLength={4000}
          value={f.description}
          onChange={(e) => set("description", e.target.value)}
        />
      </Field>
      <Field label="Срок выполнения">
        <input
          required
          type="date"
          value={f.due_date}
          onChange={(e) => set("due_date", e.target.value)}
        />
      </Field>
      <div className="form-grid">
        <Field label="Плановое начало (местное время)">
          <input
            type="datetime-local"
            value={f.planned_start}
            onChange={(e) => set("planned_start", e.target.value)}
          />
        </Field>
        <Field label="Плановое окончание">
          <input
            type="datetime-local"
            value={f.planned_end}
            onChange={(e) => set("planned_end", e.target.value)}
          />
        </Field>
      </div>
      <Alert error={m.error} />
      <div className="form-actions">
        <Save pending={m.isPending} />
      </div>
    </form>
  );
}
function Available() {
  const q = trpc.orders.available.useQuery();
  const utils = trpc.useUtils();
  const m = trpc.orders.accept.useMutation({
    onSuccess: async () => {
      await utils.orders.invalidate();
    },
  });
  const [accept, setAccept] = useState<number | null>(null);
  return (
    <>
      <Heading
        title="Доступные заказы"
        subtitle="Предложения по вашим услугам. Контакты откроются после принятия."
      />
      <Alert error={q.error || m.error} />
      {q.isLoading ? (
        <Loading />
      ) : !q.data?.length ? (
        <section className="panel">
          <Empty
            title="Пока нет доступных заказов"
            text="Новые предложения появятся, когда клиент оформит подходящую заявку."
          />
        </section>
      ) : (
        <div className="cards">
          {q.data.map((o: Row) => (
            <article className="service-card" key={o.order_id}>
              <span className="card-icon">
                <Icon name="services" />
              </span>
              <span className="eyebrow">ЗАКАЗ #{o.order_id}</span>
              <h3>{o.service}</h3>
              <p>Желаемый срок: {date(o.due_date)}</p>
              <p>Базовая цена: {money(o.base_price)}</p>
              <small className="muted">
                Итоговая стоимость согласовывается менеджером
              </small>
              <button
                className="primary"
                disabled={m.isPending}
                onClick={() => setAccept(o.order_id)}
              >
                Принять заказ
              </button>
            </article>
          ))}
        </div>
      )}
      {accept && (
        <Modal title="Принять заказ?" close={() => setAccept(null)}>
          <p>
            Заявка будет закреплена за вами. После принятия станут доступны
            контакты клиента.
          </p>
          <Alert error={m.error} />
          <div className="form-actions">
            <button onClick={() => setAccept(null)}>Отмена</button>
            <button
              className="primary"
              disabled={m.isPending}
              onClick={() =>
                m.mutate(accept, { onSuccess: () => setAccept(null) })
              }
            >
              Принять
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

function Clients({ user }: { user: User }) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [edit, setEdit] = useState<Row | null>(null);
  const [remove, setRemove] = useState<Row | null>(null);
  const [hardDelete, setHardDelete] = useState(false);
  const utils = trpc.useUtils();
  const q = trpc.clients.list.useQuery({ search, page });
  const m = trpc.clients.remove.useMutation({
    onSuccess: async () => {
      await utils.clients.invalidate();
      setRemove(null);
    },
  });
  const manage = user.role !== "master";
  return (
    <>
      <Heading
        title={manage ? "Клиенты" : "Мои клиенты"}
        subtitle={
          manage
            ? "Контакты заказчиков и единая база обращений"
            : "Только клиенты закреплённых за вами заказов"
        }
        action={
          manage && (
            <button className="primary" onClick={() => setEdit({})}>
              <Icon name="plus" />
              Добавить клиента
            </button>
          )
        }
      />
      <section className="panel">
        <div className="toolbar">
          <Search
            value={search}
            change={(s) => {
              setSearch(s);
              setPage(1);
            }}
          />
        </div>
        <Alert error={q.error} />
        {q.isLoading ? (
          <Loading />
        ) : !q.data?.items.length ? (
          <Empty />
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Заказчик</th>
                  <th>Телефон</th>
                  <th>E-mail</th>
                  <th>Адрес</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {q.data.items.map((c: Row) => (
                  <tr key={c.client_id}>
                    <td>
                      <strong>{c.full_name}</strong>
                      <small>Клиент #{c.client_id}</small>
                    </td>
                    <td>{c.phone}</td>
                    <td>{c.email || "—"}</td>
                    <td>{c.address || "—"}</td>
                    <td>
                      {manage && (
                        <div className="table-actions">
                          <button onClick={() => setEdit(c)}>Карточка</button>
                          <button
                            className="danger-text"
                            onClick={() => {
                              setRemove(c);
                              setHardDelete(false);
                              m.reset();
                            }}
                          >
                            Убрать
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager page={page} total={q.data?.total || 0} setPage={setPage} />
      </section>
      {edit && (
        <ClientEditor initial={edit} user={user} close={() => setEdit(null)} />
      )}
      {remove && (
        <Modal title="Убрать клиента из базы?" close={() => setRemove(null)}>
          <p>{remove.full_name}</p>
          <p className="muted">
            Архивирование сохраняет историю, но блокирует вход клиента. Удаление
            возможно только для записи без заказов и учётной записи.
          </p>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={hardDelete}
              onChange={(e) => setHardDelete(e.target.checked)}
            />
            Удалить неиспользуемую запись безвозвратно
          </label>
          <Alert error={m.error} />
          <div className="form-actions">
            <button onClick={() => setRemove(null)}>Отмена</button>
            <button
              className="danger"
              disabled={m.isPending}
              onClick={() =>
                m.mutate({ id: remove.client_id, archive: !hardDelete })
              }
            >
              Подтвердить
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
function ClientEditor({
  initial,
  close,
  user,
}: {
  initial: Row;
  close: () => void;
  user: User;
}) {
  const [f, setF] = useState({ ...emptyContact, ...initial });
  const [selected, setSelected] = useState<number | null>(null);
  const detail = trpc.clients.detail.useQuery(initial.client_id, {
    enabled: !!initial.client_id,
  });
  const utils = trpc.useUtils();
  const m = trpc.clients.save.useMutation({
    onSuccess: async () => {
      await utils.clients.invalidate();
      close();
    },
  });
  return (
    <Modal
      title={initial.client_id ? "Карточка клиента" : "Новый клиент"}
      close={close}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate({
            full_name: f.full_name,
            phone: f.phone,
            email: f.email || "",
            address: f.address || "",
            client_id: initial.client_id,
          });
        }}
      >
        {(["full_name", "phone", "email", "address"] as const).map((key) => (
          <Field
            key={key}
            label={
              {
                full_name: "Фамилия, имя, отчество",
                phone: "Телефон: +7 (XXX) XXX-XX-XX",
                email: "Электронная почта",
                address: "Адрес",
              }[key]
            }
          >
            <input
              required={["full_name", "phone"].includes(key)}
              type={key === "email" ? "email" : "text"}
              value={f[key] || ""}
              maxLength={
                key === "address" ? 200 : key === "full_name" ? 150 : 100
              }
              onChange={(e) => setF({ ...f, [key]: e.target.value })}
            />
          </Field>
        ))}
        <Alert error={m.error} />
        <div className="form-actions">
          <button type="button" onClick={close}>
            Отмена
          </button>
          <Save pending={m.isPending} />
        </div>
      </form>
      {initial.client_id && (
        <section className="client-history">
          <h3>История обращений</h3>
          <Alert error={detail.error} />
          {detail.isLoading ? (
            <Loading />
          ) : !detail.data?.orders.length ? (
            <p className="muted">Обращений пока нет</p>
          ) : (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Заявка</th>
                    <th>Услуга</th>
                    <th>Статус</th>
                    <th>Стоимость</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.data.orders.map((o: Row) => (
                    <tr key={o.order_id}>
                      <td>
                        <button
                          className="order-link"
                          onClick={() => setSelected(o.order_id)}
                        >
                          #{o.order_id}
                        </button>
                        <small>{date(o.created_at)}</small>
                      </td>
                      <td>{o.service}</td>
                      <td>
                        <Badge status={o.status} />
                      </td>
                      <td>{money(o.final_cost)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
      {selected && (
        <OrderDetail
          id={selected}
          user={user}
          close={() => setSelected(null)}
        />
      )}
    </Modal>
  );
}
function Services({ user }: { user: User }) {
  const q = trpc.services.list.useQuery();
  const utils = trpc.useUtils();
  const [edit, setEdit] = useState<Row | null>(null);
  const [remove, setRemove] = useState<Row | null>(null);
  const [hardDelete, setHardDelete] = useState(false);
  const [search, setSearch] = useState("");
  const m = trpc.services.remove.useMutation({
    onSuccess: async () => {
      await utils.services.invalidate();
      setRemove(null);
    },
  });
  const items = q.data?.filter((s: Row) =>
    s.name.toLowerCase().includes(search.toLowerCase()),
  );
  return (
    <>
      <Heading
        title={user.role === "master" ? "Мои услуги" : "Каталог услуг"}
        subtitle="Перечень работ, базовая стоимость и нормативное время"
        action={
          user.role === "admin" && (
            <button className="primary" onClick={() => setEdit({})}>
              <Icon name="plus" />
              Добавить услугу
            </button>
          )
        }
      />
      <div className="standalone-search">
        <Search value={search} change={setSearch} />
      </div>
      <Alert error={q.error} />
      {q.isLoading ? (
        <Loading />
      ) : !items?.length ? (
        <section className="panel">
          <Empty />
        </section>
      ) : (
        <div className="cards">
          {items.map((s: Row) => (
            <article className="service-card" key={s.service_id}>
              <span className="card-icon">
                <Icon name="services" />
              </span>
              <span className="eyebrow">УСЛУГА #{s.service_id}</span>
              <h3>{s.name}</h3>
              <p>{s.description}</p>
              <div className="service-bottom">
                <strong>от {money(s.price)}</strong>
                <span>{s.duration} мин.</span>
              </div>
              <small className="muted">
                Итоговая стоимость согласовывается по заявке
              </small>
              {user.role === "admin" && (
                <div className="table-actions">
                  <button onClick={() => setEdit(s)}>Редактировать</button>
                  <button
                    className="danger-text"
                    onClick={() => {
                      setRemove(s);
                      setHardDelete(false);
                      m.reset();
                    }}
                  >
                    Убрать
                  </button>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
      {edit && <ServiceEditor initial={edit} close={() => setEdit(null)} />}
      {remove && (
        <Modal title="Убрать услугу?" close={() => setRemove(null)}>
          <p>{remove.name}</p>
          <p className="muted">
            Архивная услуга не предлагается в новых заявках. Старые заказы
            сохраняются.
          </p>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={hardDelete}
              onChange={(e) => setHardDelete(e.target.checked)}
            />
            Удалить безвозвратно (если нет связей)
          </label>
          <Alert error={m.error} />
          <div className="form-actions">
            <button onClick={() => setRemove(null)}>Отмена</button>
            <button
              className="danger"
              disabled={m.isPending}
              onClick={() =>
                m.mutate({ id: remove.service_id, archive: !hardDelete })
              }
            >
              Подтвердить
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
function ServiceEditor({
  initial,
  close,
}: {
  initial: Row;
  close: () => void;
}) {
  const [f, setF] = useState({
    name: initial.name || "",
    description: initial.description || "",
    price: initial.price || "",
    duration: initial.duration || 60,
  });
  const utils = trpc.useUtils();
  const m = trpc.services.save.useMutation({
    onSuccess: async () => {
      await utils.services.invalidate();
      close();
    },
  });
  return (
    <Modal
      title={initial.service_id ? "Редактирование услуги" : "Новая услуга"}
      close={close}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate({
            ...f,
            service_id: initial.service_id,
            price: Number(f.price),
            duration: Number(f.duration),
          });
        }}
      >
        <Field label="Название">
          <input
            required
            minLength={2}
            maxLength={150}
            value={f.name}
            onChange={(e) => setF({ ...f, name: e.target.value })}
          />
        </Field>
        <Field label="Описание">
          <textarea
            maxLength={4000}
            value={f.description}
            onChange={(e) => setF({ ...f, description: e.target.value })}
          />
        </Field>
        <div className="form-grid">
          <Field label="Базовая цена, ₽">
            <input
              required
              type="number"
              min=".01"
              max="99999999"
              step=".01"
              value={f.price}
              onChange={(e) => setF({ ...f, price: e.target.value })}
            />
          </Field>
          <Field label="Длительность, мин.">
            <input
              required
              type="number"
              min="1"
              max="100000"
              value={f.duration}
              onChange={(e) => setF({ ...f, duration: e.target.value })}
            />
          </Field>
        </div>
        <Alert error={m.error} />
        <div className="form-actions">
          <button type="button" onClick={close}>
            Отмена
          </button>
          <Save pending={m.isPending} />
        </div>
      </form>
    </Modal>
  );
}
function Employees({ user }: { user: User }) {
  const q = trpc.employees.list.useQuery();
  const utils = trpc.useUtils();
  const [edit, setEdit] = useState<Row | null>(null);
  const [remove, setRemove] = useState<Row | null>(null);
  const [notice, setNotice] = useState("");
  const invite = trpc.employees.invite.useMutation({
    onSuccess: () =>
      setNotice(
        "Ссылка установки пароля отправлена. В режиме разработки без SMTP она находится в консоли сервера.",
      ),
  });
  const archive = trpc.employees.archive.useMutation({
    onSuccess: async () => {
      await utils.employees.invalidate();
      setRemove(null);
    },
  });
  const admin = user.role === "admin";
  return (
    <>
      <Heading
        title="Сотрудники"
        subtitle={
          admin
            ? "Команда, специализация, учётные записи и права доступа"
            : "Специализация и загрузка мастеров для назначения на заказ"
        }
        action={
          admin && (
            <button className="primary" onClick={() => setEdit({})}>
              <Icon name="plus" />
              Добавить сотрудника
            </button>
          )
        }
      />
      {notice && (
        <div className="notice">
          {notice}
          <button className="link" onClick={() => setNotice("")}>
            Закрыть
          </button>
        </div>
      )}
      <Alert error={q.error || invite.error} />
      <section className="panel">
        {q.isLoading ? (
          <Loading />
        ) : !q.data?.length ? (
          <Empty />
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Сотрудник</th>
                  <th>Телефон</th>
                  <th>Активных заказов</th>
                  {admin && (
                    <>
                      <th>Роль</th>
                      <th>Доступ</th>
                    </>
                  )}
                  <th />
                </tr>
              </thead>
              <tbody>
                {q.data.map((e: Row) => (
                  <tr key={e.employee_id}>
                    <td>
                      <strong>{e.full_name}</strong>
                      <small>{e.position}</small>
                      {admin && <small>{e.login}</small>}
                    </td>
                    <td>{e.phone}</td>
                    <td>
                      <span className="count-pill">{e.workload}</span>
                    </td>
                    {admin && (
                      <>
                        <td>{roleNames[e.role] || "Нет учётной записи"}</td>
                        <td>
                          <span
                            className={`access-dot ${e.is_active ? "yes" : ""}`}
                          />
                          {e.is_active ? "Активен" : "Заблокирован"}
                        </td>
                      </>
                    )}
                    <td>
                      {admin && (
                        <div className="table-actions">
                          <button onClick={() => setEdit(e)}>Карточка</button>
                          <button
                            disabled={invite.isPending || !e.is_active}
                            onClick={() => invite.mutate(e.employee_id)}
                          >
                            Пригласить
                          </button>
                          <button
                            className="danger-text"
                            onClick={() => setRemove(e)}
                          >
                            В архив
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {edit && <EmployeeEditor initial={edit} close={() => setEdit(null)} />}
      {remove && (
        <Modal title="Архивировать сотрудника?" close={() => setRemove(null)}>
          <p>{remove.full_name}</p>
          <p>
            Доступ будет заблокирован, сеансы завершены. История работ останется
            в системе.
          </p>
          <Alert error={archive.error} />
          <div className="form-actions">
            <button onClick={() => setRemove(null)}>Отмена</button>
            <button
              className="danger"
              disabled={archive.isPending}
              onClick={() => archive.mutate(remove.employee_id)}
            >
              Подтвердить
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
function EmployeeEditor({
  initial,
  close,
}: {
  initial: Row;
  close: () => void;
}) {
  const [f, setF] = useState({
    full_name: initial.full_name || "",
    phone: initial.phone || "",
    position: initial.position || "",
    email: initial.login || "",
    role: initial.role || "master",
    is_active: initial.is_active ?? true,
    service_ids: (initial.service_ids || []) as number[],
  });
  const services = trpc.services.list.useQuery();
  const utils = trpc.useUtils();
  const m = trpc.employees.save.useMutation({
    onSuccess: async () => {
      await utils.employees.invalidate();
      close();
    },
  });
  return (
    <Modal
      title={initial.employee_id ? "Карточка сотрудника" : "Новый сотрудник"}
      close={close}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate({
            ...f,
            role: f.role as "admin" | "manager" | "master",
            employee_id: initial.employee_id,
          });
        }}
      >
        <Field label="Фамилия, имя, отчество">
          <input
            required
            minLength={2}
            maxLength={150}
            value={f.full_name}
            onChange={(e) => setF({ ...f, full_name: e.target.value })}
          />
        </Field>
        <Field label="Телефон: +7 (XXX) XXX-XX-XX">
          <input
            required
            value={f.phone}
            onChange={(e) => setF({ ...f, phone: e.target.value })}
          />
        </Field>
        <Field label="Должность">
          <input
            required
            minLength={2}
            maxLength={80}
            value={f.position}
            onChange={(e) => setF({ ...f, position: e.target.value })}
          />
        </Field>
        <Field label="E-mail для входа">
          <input
            required
            type="email"
            value={f.email}
            onChange={(e) => setF({ ...f, email: e.target.value })}
          />
        </Field>
        <Field label="Роль">
          <select
            value={f.role}
            onChange={(e) => setF({ ...f, role: e.target.value })}
          >
            {["master", "manager", "admin"].map((r) => (
              <option key={r} value={r}>
                {roleNames[r]}
              </option>
            ))}
          </select>
        </Field>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={f.is_active}
            onChange={(e) => setF({ ...f, is_active: e.target.checked })}
          />
          Доступ разрешён
        </label>
        <fieldset className="service-options">
          <legend>Услуги сотрудника</legend>
          {services.data?.map((s: Row) => (
            <label className="checkbox" key={s.service_id}>
              <input
                type="checkbox"
                checked={f.service_ids.includes(s.service_id)}
                onChange={(e) =>
                  setF({
                    ...f,
                    service_ids: e.target.checked
                      ? [...f.service_ids, s.service_id]
                      : f.service_ids.filter((id) => id !== s.service_id),
                  })
                }
              />
              {s.name}
            </label>
          ))}
        </fieldset>
        <p className="muted">
          Пароль не отображается и не задаётся администратором. Новый сотрудник
          получает ссылку для его установки.
        </p>
        <Alert error={m.error} />
        <div className="form-actions">
          <button type="button" onClick={close}>
            Отмена
          </button>
          <Save pending={m.isPending} />
        </div>
      </form>
    </Modal>
  );
}
function Statistics() {
  const [period, setPeriod] = useState(() => ({
    from: `${new Date().getFullYear()}-01-01`,
    to: today(),
  }));
  const q = trpc.statistics.useQuery(period);
  const data = q.data;
  return (
    <>
      <Heading
        title="Статистика"
        subtitle="Показатели по дате регистрации заявок. Суммы учитывают только завершённые работы."
      />
      <div className="period-filter">
        <Field label="Начало периода">
          <input
            type="date"
            required
            value={period.from}
            onChange={(e) => {
              if (e.target.value)
                setPeriod({ ...period, from: e.target.value });
            }}
          />
        </Field>
        <Field label="Конец периода">
          <input
            type="date"
            required
            value={period.to}
            onChange={(e) => {
              if (e.target.value) setPeriod({ ...period, to: e.target.value });
            }}
          />
        </Field>
      </div>
      <Alert error={q.error} />
      {q.isLoading ? (
        <Loading />
      ) : (
        data && (
          <>
            <div className="metric-grid">
              {[
                ["Всего заявок", data.total, "orders"],
                ["Завершено", data.completed, "check"],
                ["Стоимость работ", money(data.revenue), "statistics"],
                ["Средняя стоимость", money(data.average), "services"],
              ].map(([label, value, icon]) => (
                <article className="metric" key={String(label)}>
                  <span className="metric-icon">
                    <Icon name={String(icon)} />
                  </span>
                  <small>{label}</small>
                  <strong>{value}</strong>
                </article>
              ))}
            </div>
            <div className="stats-grid">
              <section className="panel padded">
                <h2>Заявки по статусам</h2>
                {statuses.map((s) => {
                  const count =
                    data.statuses.find((v: Row) => v.status === s)?.count || 0;
                  return (
                    <div className="chart-row" key={s}>
                      <div>
                        <Badge status={s} />
                        <strong>{count}</strong>
                      </div>
                      <div className="bar-track">
                        <span
                          style={{
                            width: `${data.total ? (count / data.total) * 100 : 0}%`,
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
                <p className="muted">
                  Минимальная стоимость: {money(data.minimum)}
                  <br />
                  Максимальная стоимость: {money(data.maximum)}
                </p>
              </section>
              <section className="panel padded">
                <h2>Завершённые работы по мастерам</h2>
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Сотрудник</th>
                        <th>Заказов</th>
                        <th>Сумма</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.masters.map((v: Row) => (
                        <tr key={v.full_name}>
                          <td>{v.full_name}</td>
                          <td>{v.count}</td>
                          <td>{money(v.revenue)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          </>
        )
      )}
    </>
  );
}
function Profile({ user }: { user: User }) {
  const q = trpc.profile.get.useQuery();
  if (q.isLoading) return <Loading />;
  return (
    <>
      <Heading
        title="Мой профиль"
        subtitle="Ваши контактные данные и настройки безопасности"
      />
      <Alert error={q.error} />
      {q.data && <ProfileEditor initial={q.data} user={user} />}
    </>
  );
}
function ProfileEditor({ initial, user }: { initial: Row; user: User }) {
  const utils = trpc.useUtils();
  const [f, setF] = useState({
    full_name: initial.full_name,
    phone: initial.phone,
    address: initial.address || "",
  });
  const [password, setPassword] = useState({
    current: "",
    password: "",
    confirm: "",
  });
  const [notice, setNotice] = useState("");
  const [localError, setLocalError] = useState("");
  const [email, setEmail] = useState({ email: "", password: "" });
  const emailRequest = trpc.profile.emailRequest.useMutation({
    onSuccess: () =>
      setNotice(
        "Ссылка подтверждения отправлена на новый адрес. Без SMTP ссылка доступна только в консоли сервера разработки.",
      ),
  });
  const m = trpc.profile.update.useMutation({
    onSuccess: async () => {
      setNotice("Контактные данные сохранены");
      await utils.auth.me.invalidate();
      await utils.profile.invalidate();
    },
  });
  const changePassword = trpc.profile.password.useMutation({
    onSuccess: async () => {
      await utils.invalidate();
    },
  });
  return (
    <div className="profile-grid">
      <section className="panel padded">
        <h2>Контактные данные</h2>
        <span className="role-tag light">{roleNames[user.role]}</span>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setNotice("");
            m.mutate(f);
          }}
        >
          <Field label="Фамилия, имя, отчество">
            <input
              required
              minLength={2}
              maxLength={150}
              value={f.full_name}
              onChange={(e) => setF({ ...f, full_name: e.target.value })}
            />
          </Field>
          <Field label="Телефон">
            <input
              required
              value={f.phone}
              onChange={(e) => setF({ ...f, phone: e.target.value })}
            />
          </Field>
          <Field label="E-mail для входа">
            <input type="email" disabled value={initial.email} />
          </Field>
          <small className="muted">
            Для восстановления доступа используется этот e-mail.
          </small>
          {user.role === "client" && (
            <Field label="Адрес">
              <input
                maxLength={200}
                value={f.address}
                onChange={(e) => setF({ ...f, address: e.target.value })}
              />
            </Field>
          )}
          <Alert error={m.error} />
          {notice && <div className="notice">{notice}</div>}
          <div className="form-actions">
            <Save pending={m.isPending} />
          </div>
        </form>
      </section>
      <section className="panel padded">
        <h2>Безопасность</h2>
        <p className="muted">После смены пароля все сеансы завершатся.</p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setLocalError("");
            if (password.password !== password.confirm) {
              setLocalError("Пароли не совпадают");
              return;
            }
            changePassword.mutate({
              current: password.current,
              password: password.password,
            });
          }}
        >
          <Field label="Текущий пароль">
            <input
              required
              type="password"
              autoComplete="current-password"
              value={password.current}
              onChange={(e) =>
                setPassword({ ...password, current: e.target.value })
              }
            />
          </Field>
          <Field label="Новый пароль (минимум 12 символов)">
            <input
              required
              type="password"
              minLength={12}
              maxLength={128}
              autoComplete="new-password"
              value={password.password}
              onChange={(e) =>
                setPassword({ ...password, password: e.target.value })
              }
            />
          </Field>
          <Field label="Подтверждение">
            <input
              required
              type="password"
              autoComplete="new-password"
              value={password.confirm}
              onChange={(e) =>
                setPassword({ ...password, confirm: e.target.value })
              }
            />
          </Field>
          <Alert
            error={localError ? { message: localError } : changePassword.error}
          />
          <div className="form-actions">
            <Save pending={changePassword.isPending} text="Изменить пароль" />
          </div>
        </form>
        <div className="auth-divider" />
        <h3>Изменить e-mail</h3>
        <p className="muted">
          Смена адреса требует подтверждения по ссылке. До этого старый e-mail
          остаётся действующим.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            emailRequest.mutate(email);
          }}
        >
          <Field label="Новый e-mail">
            <input
              required
              type="email"
              value={email.email}
              onChange={(e) => setEmail({ ...email, email: e.target.value })}
            />
          </Field>
          <Field label="Текущий пароль для подтверждения">
            <input
              required
              type="password"
              autoComplete="current-password"
              value={email.password}
              onChange={(e) => setEmail({ ...email, password: e.target.value })}
            />
          </Field>
          <Alert error={emailRequest.error} />
          {emailRequest.isSuccess && (
            <div className="notice">Письмо с подтверждением отправлено</div>
          )}
          <div className="form-actions">
            <Save
              pending={emailRequest.isPending}
              text="Подтвердить новый адрес"
            />
          </div>
        </form>
      </section>
    </div>
  );
}
