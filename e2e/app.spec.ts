import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const access = path.resolve(".local/demo-access.txt");
const password =
  process.env.E2E_PASSWORD ||
  (fs.existsSync(access)
    ? fs
        .readFileSync(access, "utf8")
        .match(/Password \(all demo accounts\): (.+)/)?.[1]
    : "");
test.skip(
  !password,
  "Run pnpm demo:seed or supply E2E_PASSWORD for synthetic demo accounts",
);

async function login(page: Page, role: string) {
  await page.goto("/");
  await page
    .getByLabel("Электронная почта", { exact: true })
    .fill(`${role}@servicehouse.test`);
  await page.getByLabel("Пароль", { exact: true }).fill(password!);
  await page
    .getByRole("button", { name: "Войти в систему →", exact: true })
    .click();
  await expect(
    page.getByRole("heading", {
      name: role === "client" ? "Мои заявки" : "Журнал заявок",
      exact: true,
    }),
  ).toBeVisible();
}
async function navigate(page: Page, name: string) {
  const toggle = page.getByRole("button", {
    name: "Открыть меню",
    exact: true,
  });
  if (await toggle.isVisible()) await toggle.click();
  await page
    .getByRole("navigation")
    .getByRole("button", { name, exact: true })
    .click();
}

test("administrator: cards, validation, history, statistics and responsive layout", async ({
  page,
}, info) => {
  await login(page, "admin");
  await navigate(page, "Клиенты");
  await expect(page.getByText("Анна Петрова", { exact: true })).toBeVisible();
  await page
    .getByRole("row")
    .filter({ hasText: "Анна Петрова" })
    .getByRole("button", { name: "Карточка" })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Карточка клиента",
    exact: true,
  });
  await expect(
    dialog.getByRole("heading", { name: "История обращений" }),
  ).toBeVisible();
  await dialog
    .getByLabel("Телефон: +7 (XXX) XXX-XX-XX", { exact: true })
    .fill("12345");
  await dialog.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("Телефон");
  await dialog.getByRole("button", { name: "Закрыть", exact: true }).click();
  await navigate(page, "Статистика");
  await expect(
    page.getByText("18 500,00 ₽", { exact: true }).first(),
  ).toBeVisible();
  await expect(page.getByText("9 250,00 ₽", { exact: true })).toBeVisible();
  await page.screenshot({
    path: info.outputPath("statistics.png"),
    fullPage: true,
  });
  await navigate(page, "Заявки");
  await page.getByRole("button", { name: "Новая заявка", exact: true }).click();
  await expect(
    page
      .getByRole("dialog", { name: "Новая заявка" })
      .getByLabel("Клиент", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Отмена", exact: true })
    .click();
});

test("manager: read-only catalogue, no statistics, editable order", async ({
  page,
}) => {
  await login(page, "manager");
  await navigate(page, "Услуги");
  await expect(
    page.getByRole("heading", { name: "Каталог услуг" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Добавить услугу" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Редактировать", exact: true }),
  ).toHaveCount(0);
  const toggle = page.getByRole("button", {
    name: "Открыть меню",
    exact: true,
  });
  if (await toggle.isVisible()) await toggle.click();
  await expect(
    page.getByRole("navigation").getByRole("button", { name: "Статистика" }),
  ).toHaveCount(0);
  if (await toggle.isVisible())
    await page
      .getByRole("button", { name: "Закрыть меню", exact: true })
      .click();
  await navigate(page, "Заявки");
  const displayedDate = await page
    .getByRole("row")
    .filter({ has: page.getByRole("button", { name: "#0002", exact: true }) })
    .getByRole("cell")
    .nth(4)
    .innerText();
  await page.getByRole("button", { name: "#0002", exact: true }).click();
  await page
    .getByRole("button", { name: "Редактировать", exact: true })
    .click();
  const dateInput = await page
    .getByLabel("Срок выполнения", { exact: true })
    .inputValue();
  expect(
    new Date(`${dateInput}T12:00:00`).toLocaleDateString("ru-RU", {
      dateStyle: "medium",
    }),
  ).toBe(displayedDate);
});

test("master: only own work and anonymous offers", async ({ page }, info) => {
  await login(page, "master");
  await navigate(page, "Доступные заказы");
  await expect(
    page.getByRole("heading", { name: "Доступные заказы", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "Предложения по вашим услугам. Контакты откроются после принятия.",
    ),
  ).toBeVisible();
  await expect(
    page.getByText("+7 (999) 200-00-00", { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Принять заказ", exact: true }).first(),
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath("master-pool.png"),
    fullPage: true,
  });
  await navigate(page, "Мои услуги");
  await expect(
    page.getByRole("heading", { name: "Мои услуги", exact: true }),
  ).toBeVisible();
});

test("client: own history, printable act and logout", async ({
  page,
}, info) => {
  await login(page, "client");
  await navigate(page, "История заказов");
  await page.getByRole("button", { name: "#0004", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("6 500,00 ₽", { exact: true })).toBeVisible();
  const link = dialog.getByRole("link", {
    name: "Открыть акт для печати ↗",
    exact: true,
  });
  const response = await page.request.get((await link.getAttribute("href"))!);
  expect(response.status()).toBe(200);
  expect(await response.text()).toContain("6500.00");
  await page.screenshot({
    path: info.outputPath("client-order.png"),
    fullPage: true,
  });
  await dialog.getByRole("button", { name: "Закрыть", exact: true }).click();
  const toggle = page.getByRole("button", {
    name: "Открыть меню",
    exact: true,
  });
  if (await toggle.isVisible()) await toggle.click();
  await page
    .getByRole("button", { name: "Выйти из системы", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Завершить сеанс?" })
    .getByRole("button", { name: "Выйти", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "С возвращением", exact: true }),
  ).toBeVisible();
});
