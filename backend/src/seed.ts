import { pool, transaction } from "./db";
import { hashPassword, passwordSchema, newToken } from "./security";

export async function seed(password: string) {
  passwordSchema.parse(password);
  const hash = await hashPassword(password);
  return transaction(async (db) => {
    // Explicit, non-destructive bootstrap; never replace an existing user's password.
    await db.query("SELECT pg_advisory_xact_lock(931242)");
    if ((await db.query("SELECT 1 FROM users LIMIT 1")).rowCount) {
      throw new Error(
        "База уже содержит пользователей. Заполнение отменено без изменений",
      );
    }
    const people = [
      [
        "admin",
        process.env.ADMIN_EMAIL || "admin@servicehouse.test",
        "Алексей Волков",
        "Руководитель",
      ],
      ["manager", "manager@servicehouse.test", "Мария Соколова", "Менеджер"],
      [
        "master",
        "master@servicehouse.test",
        "Дмитрий Морозов",
        "Мастер-универсал",
      ],
      [
        "master",
        "master2@servicehouse.test",
        "Сергей Кузнецов",
        "Мастер-универсал",
      ],
    ];
    const employees: number[] = [];
    const users: number[] = [];
    for (const [index, [role, login, name, position]] of people.entries()) {
      const e = await db.query(
        `INSERT INTO employees(full_name,phone,position) VALUES($1,$2,$3) RETURNING employee_id`,
        [name, `+7 (999) 100-00-0${index}`, position],
      );
      employees.push(e.rows[0].employee_id);
      const u = await db.query(
        `INSERT INTO users(login,password_hash,role_id,employee_id)
        SELECT $1,$2,role_id,$3 FROM roles WHERE code=$4 RETURNING user_id`,
        [login, hash, e.rows[0].employee_id, role],
      );
      users.push(u.rows[0].user_id);
    }
    const services: number[] = [];
    for (const [name, description, price, duration] of [
      [
        "Сантехнические работы",
        "Замена смесителей, устранение протечек и подключение сантехники",
        2500,
        120,
      ],
      [
        "Электромонтаж",
        "Розетки, светильники и диагностика электропроводки",
        3500,
        180,
      ],
      [
        "Ремонт и отделка",
        "Подготовка поверхностей и отделочные работы",
        6500,
        480,
      ],
      ["Сборка мебели", "Сборка и установка корпусной мебели", 2000, 180],
    ]) {
      const s = await db.query(
        `INSERT INTO services(name,description,price,duration)
        VALUES($1,$2,$3,$4) RETURNING service_id`,
        [name, description, price, duration],
      );
      services.push(s.rows[0].service_id);
    }
    for (const employee of employees.slice(2))
      for (const service of services) {
        await db.query("INSERT INTO employee_services VALUES($1,$2)", [
          employee,
          service,
        ]);
      }
    const clients: number[] = [];
    for (const [i, name] of [
      "Анна Петрова",
      "Михаил Орлов",
      "Елена Смирнова",
    ].entries()) {
      const c = await db.query(
        `INSERT INTO clients(full_name,phone,email,address)
        VALUES($1,$2,$3,$4) RETURNING client_id`,
        [
          name,
          `+7 (999) 200-00-0${i}`,
          i === 0 ? "client@servicehouse.test" : `client${i}@servicehouse.test`,
          `Москва, Тестовая улица, д. ${i + 1}`,
        ],
      );
      clients.push(c.rows[0].client_id);
    }
    const cu = await db.query(
      `INSERT INTO users(login,password_hash,role_id,client_id)
      SELECT 'client@servicehouse.test',$1,role_id,$2 FROM roles WHERE code='client' RETURNING user_id`,
      [hash, clients[0]],
    );
    for (let i = 0; i < 7; i++) {
      const status = [
        "Новая",
        "Принята",
        "В работе",
        "Завершена",
        "Завершена",
        "Отменена",
        "Новая",
      ][i];
      const employeeId = ["Новая", "Отменена"].includes(status)
        ? null
        : employees[2];
      const cost = [null, 2500, 3500, 6500, 12000, null, null][i];
      const r = await db.query(
        `INSERT INTO orders(client_id,employee_id,service_id,description,
        address,due_date,status,final_cost) VALUES($1,$2,$3,$4,$5,CURRENT_DATE+7,$6,$7) RETURNING order_id`,
        [
          clients[i % 3],
          employeeId,
          services[i % 4],
          "Демонстрационная заявка: уточнить объём работ",
          `Москва, Тестовая улица, д. ${(i % 3) + 1}`,
          status,
          cost,
        ],
      );
      await db.query(
        `INSERT INTO order_status_history(order_id,new_status,user_id,comment)
        VALUES($1,$2,$3,'Начальные демонстрационные данные')`,
        [r.rows[0].order_id, status, users[0]],
      );
    }
    return {
      employees,
      users,
      clients,
      services,
      clientUserId: cu.rows[0].user_id as number,
    };
  });
}
if (require.main === module) {
  const password = process.env.SEED_PASSWORD;
  if (!password) {
    console.error(
      "Задайте SEED_PASSWORD (минимум 12 символов). Пример случайного пароля:",
      newToken().slice(0, 24),
    );
    process.exitCode = 1;
    void pool.end();
  } else {
    seed(password)
      .then(() =>
        console.log(
          "Демонстрационные данные созданы. Пароль не записан в репозиторий.",
        ),
      )
      .catch((e) => {
        console.error(e.message);
        process.exitCode = 1;
      })
      .finally(() => pool.end());
  }
}
