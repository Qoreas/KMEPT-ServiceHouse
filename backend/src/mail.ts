import nodemailer from "nodemailer";

export async function sendPasswordLink(
  login: string,
  token: string,
  emailChange = false,
) {
  if (process.env.NODE_ENV === "test") return;
  const url = `${process.env.APP_ORIGIN || "http://localhost:5173"}/?${emailChange ? "verifyEmail" : "reset"}=${token}`;
  if (!process.env.SMTP_HOST) {
    if (process.env.NODE_ENV === "production")
      throw new Error("SMTP is not configured");
    // Local development only: never return recovery links through public API.
    console.info(`[DEV MAIL] ${login}: ${url}`);
    return;
  }
  const transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_PORT === "465",
    auth: process.env.SMTP_USER
      ? {
          user: process.env.SMTP_USER,
          pass: process.env.SMTP_PASSWORD,
        }
      : undefined,
  });
  await transport.sendMail({
    from: process.env.SMTP_FROM,
    to: login,
    subject: emailChange
      ? "СервисДом — подтверждение e-mail"
      : "СервисДом — установка пароля",
    text: `Для ${emailChange ? "подтверждения e-mail" : "установки пароля"} перейдите по ссылке (действует 30 минут): ${url}\nЕсли вы не запрашивали изменение, проигнорируйте письмо.`,
  });
}
