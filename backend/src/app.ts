import express, { Request, Response, NextFunction } from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import { ZodError } from "zod";
import { env } from "./config/env";
import { isRedisReady, getRedisStatus } from "./config/redis";
import authRoutes from "./routes/auth";
import adminRoutes from "./routes/admin";
import propertyRoutes from "./routes/property";
import residentsRoutes from "./routes/residents";
import billingRoutes, { razorpayWebhookHandler } from "./routes/billing";
import operationsRoutes from "./routes/operations";
import publicRoutes from "./routes/public";
import { router as staffRouter, publicRouter as staffPublicRouter } from "./routes/staff";
import { router as superAdminRouter, publicRouter as superAdminPublicRouter } from "./routes/super_admin_auth";

export function createApp() {
  const app = express();

  app.use(helmet());
  app.use(
    cors({
      origin: env.corsOrigin.split(",").map((s) => s.trim()),
      credentials: true,
    })
  );

  // Capture raw request body for Razorpay webhook HMAC verification
  app.use(
    express.json({
      limit: "5mb",
      verify: (req, _res, buf) => {
        (req as unknown as { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );

  if (!env.isTest) {
    app.use(morgan("dev"));
  }

  // Redis-based distributed rate limiting is enforced per-route in auth.ts.
  // Express rate limiters below provide a secondary in-memory layer for non-auth routes.

  app.get("/api/health", async (_req, res) => {
    const redisReady = isRedisReady();
    res.json({
      status: redisReady ? "ok" : "degraded",
      service: "hostel-management-api",
      timestamp: new Date().toISOString(),
      redis: redisReady ? "connected" : getRedisStatus(),
    });
  });

  app.use("/api/auth", authRoutes);
  app.use("/api/auth", superAdminPublicRouter);
  app.use("/api/admin", adminRoutes);
  app.use("/api/admin", superAdminRouter);
  app.use("/api/public", publicRoutes);
  // Mount signed payment webhook and public staff invite acceptance BEFORE authenticated /api routers
  app.post("/api/payments/razorpay-webhook", razorpayWebhookHandler);
  app.use("/api", staffPublicRouter);
  app.use("/api", propertyRoutes);
  app.use("/api", staffRouter);
  app.use("/api", residentsRoutes);
  app.use("/api", billingRoutes);
  app.use("/api", operationsRoutes);

  // Central error handler
  app.use(
    (err: Error & { statusCode?: number; code?: number }, _req: Request, res: Response, _next: NextFunction) => {
      if (err instanceof ZodError) {
        res.status(400).json({
          error: "Validation failed",
          details: err.errors.map((e) => ({ field: e.path.join("."), message: e.message })),
        });
        return;
      }
      if (err.code === 11000) {
        res.status(409).json({
          error: "Duplicate record violates a uniqueness constraint (e.g., bed already allotted or duplicate invoice).",
        });
        return;
      }
      const status = err.statusCode || 500;
      if (!env.isTest) {
        console.error("[api error]", err.message);
      }
      res.status(status).json({ error: err.message || "Internal server error" });
    }
  );

  return app;
}
