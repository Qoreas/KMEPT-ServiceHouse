import type { Request, Response } from "express";
import { TRPCError } from "@trpc/server";
import { pool } from "./db";
import { digest, newToken, type Role } from "./security";

export interface User {
  user_id: number;
  login: string;
  role: Role;
  full_name: string;
  client_id: number | null;
  employee_id: number | null;
  permissions: string[];
}
export const cookieName = "servicehouse_session";
export function sessionToken(req: Request): string {
  const raw = req.headers.cookie
    ?.split(";")
    .map((s) => s.trim())
    .find((s) => s.startsWith(`${cookieName}=`))
    ?.slice(cookieName.length + 1);
  return raw && /^[a-f0-9]{64}$/.test(raw) ? raw : "";
}
export async function currentUser(req: Request): Promise<User | null> {
  const token = sessionToken(req);
  if (!token) return null;
  const result = await pool.query<User>(
    `
    SELECT u.user_id,u.login,u.client_id,u.employee_id,r.code AS role,
      COALESCE(c.full_name,e.full_name) AS full_name,
      ARRAY(SELECT p.code FROM role_permissions rp
        JOIN permissions p ON p.permission_id=rp.permission_id
        WHERE rp.role_id=r.role_id) AS permissions
    FROM sessions s JOIN users u ON u.user_id=s.user_id
    JOIN roles r ON r.role_id=u.role_id
    LEFT JOIN clients c ON c.client_id=u.client_id
    LEFT JOIN employees e ON e.employee_id=u.employee_id
    WHERE s.token_hash=$1 AND s.expires_at>now() AND u.is_active`,
    [digest(token)],
  );
  return result.rows[0] ?? null;
}
const cookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "strict" as const,
  path: "/",
});
export async function openSession(userId: number, req: Request, res: Response) {
  const token = newToken();
  await pool.query(
    "DELETE FROM sessions WHERE token_hash=$1 OR expires_at<now()",
    [digest(sessionToken(req))],
  );
  await pool.query(
    `INSERT INTO sessions(token_hash,user_id,expires_at)
    VALUES($1,$2,now()+interval '12 hours')`,
    [digest(token), userId],
  );
  res.cookie(cookieName, token, {
    ...cookieOptions(),
    maxAge: 12 * 60 * 60 * 1000,
  });
}
export async function closeSession(req: Request, res: Response) {
  await pool.query("DELETE FROM sessions WHERE token_hash=$1", [
    digest(sessionToken(req)),
  ]);
  res.clearCookie(cookieName, cookieOptions());
}
export interface Context {
  req: Request;
  res: Response;
  user: User | null;
}
export async function createContext({
  req,
  res,
}: {
  req: Request;
  res: Response;
}): Promise<Context> {
  return { req, res, user: await currentUser(req) };
}
export function requireUser(user: User | null): User {
  if (!user)
    throw new TRPCError({ code: "UNAUTHORIZED", message: "Войдите в систему" });
  return user;
}
export function permit(user: User, permission: string) {
  if (!user.permissions.includes(permission)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Недостаточно прав для этого действия",
    });
  }
}
