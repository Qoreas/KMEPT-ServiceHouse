import express from "express";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import path from "node:path";
import { pool } from "./db";
import { appRouter } from "./router";
import { createContext, currentUser } from "./auth";
import { actHtml } from "./orders";
import { TRPCError } from "@trpc/server";
import { existsSync } from "node:fs";

export function createApp(): express.Express {
  const app = express();
  app.disable("x-powered-by");
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          "default-src": ["'self'"],
          "script-src": ["'self'"],
          "style-src": ["'self'", "'unsafe-inline'"],
          "img-src": ["'self'", "data:"],
          "upgrade-insecure-requests":
            process.env.NODE_ENV === "production" ? [] : null,
        },
      },
    }),
  );
  app.use((req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    // Same-origin cookie auth: block cross-site mutations, including login CSRF.
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
      const origin = req.headers.origin;
      const expected = process.env.APP_ORIGIN || "http://localhost:5173";
      if (
        (origin && origin !== expected) ||
        req.headers["sec-fetch-site"] === "cross-site"
      ) {
        res.status(403).json({ message: "Недопустимый источник запроса" });
        return;
      }
    }
    next();
  });
  app.get("/ping", (_req, res) => res.send("pong"));
  app.get("/api/health", async (_req, res) => {
    try {
      await pool.query("SELECT 1");
      res.json({ status: "ok", database: "connected" });
    } catch {
      res.status(503).json({ status: "unavailable" });
    }
  });
  app.use(
    "/trpc",
    rateLimit({
      windowMs: 60_000,
      limit: 300,
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
  );
  const authLimit = rateLimit({
    windowMs: 15 * 60_000,
    limit: 30,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { message: "Слишком много попыток. Повторите через 15 минут" },
  });
  app.use("/trpc", (req, res, next) => {
    if (
      ["auth.login", "auth.register", "auth.forgot", "auth.reset"].some((p) =>
        req.path.includes(p),
      )
    ) {
      return authLimit(req, res, next);
    }
    next();
  });
  // Let tRPC parse its own JSON. Pre-parsing string inputs with express.json
  // would cause a second JSON.parse in the Node HTTP adapter.
  app.use(
    "/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
      maxBodySize: 64 * 1024,
    }),
  );
  app.get("/api/acts/:id", async (req, res) => {
    try {
      const user = await currentUser(req);
      if (!user) {
        res.status(401).send("Войдите в систему");
        return;
      }
      const id = Number(req.params.id);
      if (!Number.isSafeInteger(id) || id < 1) {
        res.status(400).send("Некорректный номер");
        return;
      }
      res.type("html").send(await actHtml(user, id));
    } catch (e) {
      const code = e instanceof TRPCError ? e.code : "";
      res
        .status(code === "NOT_FOUND" ? 404 : code === "FORBIDDEN" ? 403 : 400)
        .send(
          e instanceof TRPCError ? e.message : "Не удалось сформировать акт",
        );
    }
  });
  const frontend = path.resolve(__dirname, "../../webapp/dist");
  if (existsSync(frontend)) {
    app.use(express.static(frontend));
    app.get("/{*path}", (_req, res) =>
      res.sendFile(path.join(frontend, "index.html")),
    );
  }
  app.use(
    (
      error: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      res.status(400).json({ message: "Некорректный запрос" });
    },
  );
  return app;
}

if (require.main === module) {
  (async () => {
    if (!process.env.DATABASE_URL && !process.env.PGDATABASE)
      throw new Error(
        "Скопируйте backend/.env.example в .env и задайте PostgreSQL",
      );
    if (
      process.env.NODE_ENV === "production" &&
      !process.env.APP_ORIGIN?.startsWith("https://")
    ) {
      throw new Error("Production requires HTTPS APP_ORIGIN");
    }
    await pool.query("SELECT 1 FROM schema_migrations LIMIT 1");
    const server = createApp().listen(
      Number(process.env.PORT || 3000),
      "127.0.0.1",
      () =>
        console.log(
          "ServiceHouse: http://localhost:" + (process.env.PORT || 3000),
        ),
    );
    let stopping = false;
    const stop = () => {
      if (stopping) return;
      stopping = true;
      const timer = setTimeout(() => process.exit(1), 15000).unref();
      server.close(() => {
        void pool.end().then(() => {
          clearTimeout(timer);
          process.exitCode = 0;
        });
      });
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  })().catch(async (e) => {
    console.error(e.message);
    process.exitCode = 1;
    await pool.end();
  });
}
