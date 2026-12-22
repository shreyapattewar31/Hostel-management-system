import express, { Request, Response, NextFunction } from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import rateLimit from "express-rate-limit";
import { ZodError } from "zod";
import { env } from "./config/env";
import { connectDB } from "./config/db";
import authRoutes from "./routes/auth";
import adminRoutes from "./routes/admin";
import propertyRoutes from "./routes/property";
import residentsRoutes from "./routes/residents";
import billingRoutes from "./routes/billing";
import operationsRoutes from "./routes/operations";
import publicRoutes from "./routes/public";

const app = express();

app.use(helmet());
app.use(
  cors({
    origin: env.corsOrigin.split(",").map((s) => s.trim()),
    credentials: true,
  })
);
app.use(express.json({ limit: "5mb" }));
app.use(morgan("dev"));

// Rate limiting for OTP endpoints (Page 10 security requirement)
const otpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: { error: "Too many OTP requests. Please try again later." },
});

app.get("/api/health", (_req, res) => {
  res.json({
    status: "ok",
    service: "hostel-management-api",
    timestamp: new Date().toISOString(),
  });
});

app.use("/api/auth/request-otp", otpLimiter);
app.use("/api/auth", authRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/public", publicRoutes);
app.use("/api", propertyRoutes);
app.use("/api", residentsRoutes);
app.use("/api", billingRoutes);
app.use("/api", operationsRoutes);

// Central error handler
app.use((err: Error & { statusCode?: number; code?: number }, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof ZodError) {
    res.status(400).json({
      error: "Validation failed",
      details: err.errors.map((e) => ({ field: e.path.join("."), message: e.message })),
    });
    return;
  }
  if (err.code === 11000) {
    res.status(409).json({ error: "Duplicate record violates a uniqueness constraint (e.g., bed already allotted or duplicate invoice)." });
    return;
  }
  const status = err.statusCode || 500;
  console.error("[api error]", err.message);
  res.status(status).json({ error: err.message || "Internal server error" });
});

async function start() {
  try {
    await connectDB();
    app.listen(env.port, () => {
      console.log(`[api] Hostel Management API listening on http://localhost:${env.port}`);
    });
  } catch (err) {
    console.error("[api] Failed to start:", err);
    process.exit(1);
  }
}

start();
