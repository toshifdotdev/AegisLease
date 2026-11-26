import cors from "cors";
import express from "express";
import { env } from "./config/env";
import { errorHandler } from "./middlewares/error-handler";
import { auditRouter } from "./modules/audit/audit.routes";
import { authRouter } from "./modules/auth/auth.routes";
import { burnRouter } from "./modules/burn/burn.routes";
import { leaseRouter } from "./modules/leases/lease.routes";
import { proxyRouter } from "./modules/proxy/proxy.routes";
import { sandboxRouter } from "./modules/sandbox/sandbox.routes";
import { vaultRouter } from "./modules/vault/vault.routes";

export function createApp() {
  const app = express();

  app.use(
    cors({
      origin: env.CORS_ORIGIN,
      credentials: true,
    })
  );
  app.use(express.json({ limit: "256kb" }));

  app.get("/api/health", (_req, res) => {
    res.json({
      status: "ok",
      service: "aegislease-api",
      timestamp: new Date().toISOString(),
    });
  });

  app.use("/api", authRouter);
  app.use("/api", burnRouter);
  app.use("/api", sandboxRouter);
  app.use("/api", proxyRouter);
  app.use("/api", auditRouter);
  app.use("/api", vaultRouter);
  app.use("/api", leaseRouter);

  app.use(errorHandler);
  return app;
}
