import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { Organisation, Plan, User, Hostel } from "../models";
import { requireAuth, signToken } from "../middleware/auth";
import { env } from "../config/env";
import { asyncHandler } from "../utils/helpers";
import { logAudit } from "../utils/audit";
import {
  checkOtpRequestRateLimit,
  checkOtpVerifyRateLimit,
  createOtpChallenge,
  normalizePhone,
  verifyOtpChallenge,
} from "../utils/otp";

const router = Router();

const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+?[0-9]{10,15}$/, "Enter a valid mobile number (10-15 digits)");

const purposeSchema = z.enum(["login", "signup", "password_reset"]).default("login");

/* Disabled in production and unless ENABLE_DEMO_AUTH=true in dev/test */
router.get(
  "/demo-accounts",
  asyncHandler(async (_req, res) => {
    if (!env.enableDemoAuth) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    const users = await User.find({ active: true })
      .populate("orgId", "name subscriptionStatus")
      .select("name phone role orgId")
      .sort({ role: 1 })
      .limit(20)
      .lean();
    res.json({ accounts: users });
  })
);

/* Request OTP (IP rate-limited at app mount + per-phone rate-limited here) */
router.post(
  "/request-otp",
  asyncHandler(async (req, res) => {
    const schema = z.object({
      phone: phoneSchema,
      purpose: purposeSchema,
    });
    const { phone: rawPhone, purpose } = schema.parse(req.body);
    const phone = normalizePhone(rawPhone);

    if (!checkOtpRequestRateLimit(phone)) {
      res.status(429).json({
        error: "Too many OTP requests for this mobile number. Please wait before trying again.",
      });
      return;
    }

    const { expiresInSeconds } = createOtpChallenge(phone, purpose);
    res.json({
      message: "OTP challenge created. SMS/WhatsApp delivery requires provider configuration.",
      phone,
      purpose,
      expiresInSeconds,
    });
  })
);

/* Verify OTP & Sign In (ORG-1, ORG-3) — strictly no hardcoded OTP bypass */
router.post(
  "/verify-otp",
  asyncHandler(async (req, res) => {
    const schema = z.object({
      phone: phoneSchema,
      otp: z.string().regex(/^[0-9]{6}$/, "OTP must be a 6-digit code"),
      purpose: purposeSchema,
    });
    const { phone: rawPhone, otp, purpose } = schema.parse(req.body);
    const phone = normalizePhone(rawPhone);

    if (!checkOtpVerifyRateLimit(phone)) {
      res.status(429).json({
        error: "Too many OTP verification attempts for this mobile number. Please wait.",
      });
      return;
    }

    const verification = verifyOtpChallenge(phone, purpose, otp);
    if (!verification.ok) {
      const status = verification.code === "MAX_ATTEMPTS_EXCEEDED" ? 429 : 401;
      res.status(status).json({ error: verification.error, code: verification.code });
      return;
    }

    const user = await User.findOne({ phone, active: true }).lean();
    if (!user) {
      res.status(404).json({ error: "No active account found with this mobile number" });
      return;
    }

    const token = signToken({
      userId: user._id.toString(),
      orgId: user.orgId?.toString(),
      role: user.role,
      name: user.name,
      phone: user.phone,
      hostelIds: user.hostelIds.map((id) => id.toString()),
      residentId: user.residentId?.toString(),
    });

    const org = user.orgId
      ? await Organisation.findById(user.orgId).populate("planId").lean()
      : null;

    res.json({
      token,
      user: {
        id: user._id,
        name: user.name,
        phone: user.phone,
        email: user.email,
        role: user.role,
        orgId: user.orgId,
        hostelIds: user.hostelIds,
        residentId: user.residentId,
      },
      organisation: org,
    });
  })
);

/* Password login (convenient for web console) */
router.post(
  "/login",
  asyncHandler(async (req, res) => {
    const schema = z.object({
      phone: phoneSchema,
      password: z.string().min(4),
    });
    const { phone: rawPhone, password } = schema.parse(req.body);
    const phone = normalizePhone(rawPhone);

    const user = await User.findOne({ phone, active: true });
    if (!user || !user.passwordHash) {
      res.status(401).json({ error: "Invalid credentials" });
      return;
    }

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
      res.status(401).json({ error: "Invalid credentials" });
      return;
    }

    const token = signToken({
      userId: user._id.toString(),
      orgId: user.orgId?.toString(),
      role: user.role,
      name: user.name,
      phone: user.phone,
      hostelIds: user.hostelIds.map((id) => id.toString()),
      residentId: user.residentId?.toString(),
    });

    const org = user.orgId
      ? await Organisation.findById(user.orgId).populate("planId").lean()
      : null;

    res.json({
      token,
      user: {
        id: user._id,
        name: user.name,
        phone: user.phone,
        email: user.email,
        role: user.role,
        orgId: user.orgId,
        hostelIds: user.hostelIds,
        residentId: user.residentId,
      },
      organisation: org,
    });
  })
);

/* ORG-1: Self-serve Owner Sign-up & Free Trial */
router.post(
  "/signup",
  asyncHandler(async (req, res) => {
    const schema = z.object({
      orgName: z.string().min(2).max(100),
      ownerName: z.string().min(2).max(100),
      phone: phoneSchema,
      email: z.string().email().optional(),
      password: z.string().min(6),
      city: z.string().min(2).max(60),
      firstHostelName: z.string().min(2).max(100),
    });
    const data = schema.parse(req.body);
    const phone = normalizePhone(data.phone);

    const existing = await User.findOne({ phone });
    if (existing) {
      res.status(409).json({ error: "Phone number is already registered" });
      return;
    }

    const trialPlan = await Plan.findOne({ code: "trial" });
    if (!trialPlan) {
      res.status(500).json({ error: "Trial plan not configured" });
      return;
    }

    const slug = `${data.orgName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${Date.now().toString(36)}`;
    const renewsAt = new Date(Date.now() + 14 * 86400000);

    const org = await Organisation.create({
      name: data.orgName,
      slug,
      planId: trialPlan._id,
      subscriptionStatus: "trial",
      renewsAt,
      contactPhone: phone,
      contactEmail: data.email,
      city: data.city,
    });

    const hostelCode =
      data.firstHostelName
        .replace(/[^a-zA-Z0-9]/g, "")
        .slice(0, 3)
        .toUpperCase() || "HST";

    const hostel = await Hostel.create({
      orgId: org._id,
      name: data.firstHostelName,
      code: hostelCode,
      address: `${data.city}`,
      city: data.city,
      type: "coed",
    });

    const passwordHash = await bcrypt.hash(data.password, 10);
    const owner = await User.create({
      orgId: org._id,
      name: data.ownerName,
      phone,
      email: data.email,
      passwordHash,
      role: "owner",
      hostelIds: [hostel._id],
    });

    await logAudit({
      orgId: org._id,
      userId: owner._id,
      userName: owner.name,
      action: "ORG_SIGNUP_TRIAL",
      entity: "organisation",
      entityId: org._id.toString(),
      after: { name: org.name, plan: "trial" },
    });

    const token = signToken({
      userId: owner._id.toString(),
      orgId: org._id.toString(),
      role: "owner",
      name: owner.name,
      phone: owner.phone,
      hostelIds: [hostel._id.toString()],
    });

    res.status(201).json({
      token,
      user: {
        id: owner._id,
        name: owner.name,
        phone: owner.phone,
        role: owner.role,
        orgId: org._id,
        hostelIds: [hostel._id],
      },
      organisation: await Organisation.findById(org._id).populate("planId").lean(),
    });
  })
);

/* Current User Profile */
router.get(
  "/me",
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.auth!.userId).select("-passwordHash").lean();
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }
    const org = user.orgId
      ? await Organisation.findById(user.orgId).populate("planId").lean()
      : null;
    res.json({ user, organisation: org });
  })
);

export default router;
