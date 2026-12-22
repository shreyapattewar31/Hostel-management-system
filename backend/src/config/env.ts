import dotenv from "dotenv";
dotenv.config();

export const env = {
  port: Number(process.env.PORT || 5000),
  mongodbUri: process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/hostel_saas",
  jwtSecret: process.env.JWT_SECRET || "dev-hostel-saas-jwt-secret-change-in-production",
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || "7d",
  corsOrigin: process.env.CORS_ORIGIN || "http://localhost:3000",
  razorpayWebhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET || "dev-razorpay-webhook-secret",
};
