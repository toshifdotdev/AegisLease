import cors from "cors";
import express from "express";
import { env } from "./config/env";
import { errorHandler } from "./middlewares/error-handler";
import { authRouter } from "./modules/auth/auth.routes";
import { leaseRouter } from "./modules/leases/lease.routes";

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
  app.use("/api", leaseRouter);

  app.use(errorHandler);
  return app;
}
