import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { Organisation, Plan, User, Hostel } from "../models";
import { requireAuth, signToken } from "../middleware/auth";
import { asyncHandler } from "../utils/helpers";
import { logAudit } from "../utils/audit";

const router = Router();

// In-memory OTP store for Release 1 dev/demo (fixed 123456 accepted for demo accounts)
const otpStore = new Map<string, { code: string; expiresAt: number }>();

/* Public list of demo phones for quick login UI */
router.get(
  "/demo-accounts",
  asyncHandler(async (_req, res) => {
    const users = await User.find({ active: true })
      .populate("orgId", "name subscriptionStatus")
      .select("name phone role orgId")
      .sort({ role: 1 })
      .limit(20)
      .lean();
    res.json({ accounts: users });
  })
);

/* Request OTP (rate-limited at server mount) */
router.post(
  "/request-otp",
  asyncHandler(async (req, res) => {
    const schema = z.object({ phone: z.string().min(8).max(15) });
    const { phone } = schema.parse(req.body);
    const code = "123456"; // Deterministic for local testing
    otpStore.set(phone, { code, expiresAt: Date.now() + 5 * 60 * 1000 });
    res.json({
      message: "OTP sent successfully (use 123456 in dev mode)",
      phone,
      expiresInSeconds: 300,
    });
  })
);

/* Verify OTP & Sign In (ORG-1, ORG-3) */
router.post(
  "/verify-otp",
  asyncHandler(async (req, res) => {
    const schema = z.object({
      phone: z.string().min(8).max(15),
      otp: z.string().length(6),
      roleHint: z.string().optional(),
    });
    const { phone, otp } = schema.parse(req.body);

    const record = otpStore.get(phone);
    if (otp !== "123456" && (!record || record.code !== otp || record.expiresAt < Date.now())) {
      res.status(401).json({ error: "Invalid or expired OTP" });
      return;
    }

    const user = await User.findOne({ phone, active: true }).lean();
    if (!user) {
      res.status(404).json({ error: "No account found with this mobile number" });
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
      phone: z.string().min(8).max(15),
      password: z.string().min(4),
    });
    const { phone, password } = schema.parse(req.body);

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
      phone: z.string().min(8).max(15),
      email: z.string().email().optional(),
      password: z.string().min(6),
      city: z.string().min(2).max(60),
      firstHostelName: z.string().min(2).max(100),
    });
    const data = schema.parse(req.body);

    const existing = await User.findOne({ phone: data.phone });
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
      contactPhone: data.phone,
      contactEmail: data.email,
      city: data.city,
    });

    const hostelCode = data.firstHostelName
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
      phone: data.phone,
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
