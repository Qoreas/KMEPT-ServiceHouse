import {
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
  createHash,
} from "node:crypto";
import { promisify } from "node:util";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

const scrypt = promisify(scryptCallback);
export const emailSchema = z.string().trim().toLowerCase().email().max(100);
export const passwordSchema = z
  .string()
  .min(12, "Пароль: минимум 12 символов")
  .max(128);
export const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+7 \(\d{3}\) \d{3}-\d{2}-\d{2}$/, "Телефон: +7 (XXX) XXX-XX-XX");
export const nameSchema = z.string().trim().min(2, "Укажите ФИО").max(150);
export const idSchema = z.number().int().positive();
export const roleSchema = z.enum(["admin", "manager", "master", "client"]);
export type Role = z.infer<typeof roleSchema>;
export const statuses = [
  "Новая",
  "Принята",
  "В работе",
  "Завершена",
  "Отменена",
] as const;
export const statusSchema = z.enum(statuses);

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const hash = (await scrypt(password, salt, 64)) as Buffer;
  return `scrypt:${salt}:${hash.toString("hex")}`;
}
export async function verifyPassword(
  password: string,
  encoded: string,
): Promise<boolean> {
  const [algorithm, salt, hex] = encoded.split(":");
  if (algorithm !== "scrypt" || !salt || !hex) return false;
  const expected = Buffer.from(hex, "hex");
  const actual = (await scrypt(password, salt, 64)) as Buffer;
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
export const newToken = () => randomBytes(32).toString("hex");
export const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");
export function fail(
  message: string,
  code: "BAD_REQUEST" | "FORBIDDEN" | "NOT_FOUND" | "CONFLICT" = "BAD_REQUEST",
): never {
  throw new TRPCError({ code, message });
}
export function canTransition(
  role: Role,
  current: string,
  next: string,
): boolean {
  if (role === "client")
    return ["Новая", "Принята"].includes(current) && next === "Отменена";
  if (role === "master")
    return (
      (current === "Принята" && next === "В работе") ||
      (current === "В работе" && next === "Завершена")
    );
  return (
    (current === "Новая" && ["Принята", "Отменена"].includes(next)) ||
    (current === "Принята" && ["В работе", "Отменена"].includes(next)) ||
    (current === "В работе" && ["Завершена", "Отменена"].includes(next))
  );
}
export const escapeHtml = (value: unknown) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ]!,
  );
