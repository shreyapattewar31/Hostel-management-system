import express, { Request, Response, NextFunction } from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import rateLimit from "express-rate-limit";
import { ZodError } from "zod";
import { env } from "./config/env";
import authRoutes from "./routes/auth";
import adminRoutes from "./routes/admin";
import propertyRoutes from "./routes/property";
import residentsRoutes from "./routes/residents";
import billingRoutes, { razorpayWebhookHandler } from "./routes/billing";
import operationsRoutes from "./routes/operations";
import publicRoutes from "./routes/public";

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

  // IP-based rate limiters (Redis store required for multi-instance production scaling)
  const otpRequestLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many OTP requests. Please try again later." },
  });

  const otpVerifyLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 50,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many OTP verification attempts. Please try again later." },
  });

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many authentication requests. Please try again later." },
  });

  app.get("/api/health", (_req, res) => {
    res.json({
      status: "ok",
      service: "hostel-management-api",
      timestamp: new Date().toISOString(),
    });
  });

  app.use("/api/auth/request-otp", otpRequestLimiter);
  app.use("/api/auth/verify-otp", otpVerifyLimiter);
  app.use("/api/auth/login", authLimiter);
  app.use("/api/auth/signup", authLimiter);
  app.use("/api/auth", authRoutes);
  app.use("/api/admin", adminRoutes);
  app.use("/api/public", publicRoutes);
  // Mount signed payment webhook explicitly before authenticated /api routers
  app.post("/api/payments/razorpay-webhook", razorpayWebhookHandler);
  app.use("/api", propertyRoutes);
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
