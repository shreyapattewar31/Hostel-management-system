import { Router } from "express";
import { z } from "zod";
import { Bed, Hostel, Organisation, Plan, Resident, User } from "../models";
import { requireAuth, requireRoles } from "../middleware/auth";
import { asyncHandler } from "../utils/helpers";
import { logAudit } from "../utils/audit";

const router = Router();

router.use(requireAuth, requireRoles("super_admin"));

/* List all SaaS plans */
router.get(
  "/plans",
  asyncHandler(async (_req, res) => {
    const plans = await Plan.find().sort({ priceMonthlyPaise: 1 }).lean();
    res.json({ plans });
  })
);

/* Create or update a plan */
router.post(
  "/plans",
  asyncHandler(async (req, res) => {
    const schema = z.object({
      code: z.string().min(2),
      name: z.string().min(2),
      priceMonthlyPaise: z.number().int().min(0),
      bedLimit: z.number().int().min(1),
      hostelLimit: z.number().int(),
      features: z.array(z.string()).default([]),
    });
    const data = schema.parse(req.body);
    const plan = await Plan.findOneAndUpdate({ code: data.code }, data, {
      upsert: true,
      new: true,
    });
    res.status(201).json({ plan });
  })
);

/* List all organisations with live usage counts */
router.get(
  "/organisations",
  asyncHandler(async (_req, res) => {
    const orgs = await Organisation.find().populate("planId").sort({ createdAt: -1 }).lean();

    const enriched = await Promise.all(
      orgs.map(async (org) => {
        const [hostelsCount, bedsCount, residentsCount, usersCount] = await Promise.all([
          Hostel.countDocuments({ orgId: org._id, deleted: false }),
          Bed.countDocuments({ orgId: org._id }),
          Resident.countDocuments({ orgId: org._id, status: { $in: ["active", "on_notice"] } }),
          User.countDocuments({ orgId: org._id }),
        ]);
        return {
          ...org,
          usage: { hostelsCount, bedsCount, residentsCount, usersCount },
        };
      })
    );

    res.json({ organisations: enriched });
  })
);

/* ORG-4: Suspend or Reactivate an organisation (read-only when suspended) */
router.patch(
  "/organisations/:id/status",
  asyncHandler(async (req, res) => {
    const schema = z.object({
      subscriptionStatus: z.enum(["trial", "active", "past_due", "read_only", "suspended", "cancelled"]),
      reason: z.string().optional(),
      planId: z.string().optional(),
    });
    const data = schema.parse(req.body);
    const org = await Organisation.findById(req.params.id);
    if (!org) {
      res.status(404).json({ error: "Organisation not found" });
      return;
    }

    const before = { subscriptionStatus: org.subscriptionStatus, planId: org.planId.toString() };
    org.subscriptionStatus = data.subscriptionStatus;
    if (data.reason !== undefined) org.suspendedReason = data.reason;
    if (data.planId) org.planId = data.planId as unknown as typeof org.planId;
    await org.save();

    await logAudit({
      orgId: org._id,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "ORG_STATUS_CHANGED",
      entity: "organisation",
      entityId: org._id.toString(),
      before,
      after: { subscriptionStatus: org.subscriptionStatus, reason: data.reason },
    });

    res.json({ organisation: await Organisation.findById(org._id).populate("planId").lean() });
  })
);

/* Platform summary KPIs */
router.get(
  "/overview",
  asyncHandler(async (_req, res) => {
    const [totalOrgs, activeOrgs, suspendedOrgs, totalHostels, totalBeds, totalResidents] =
      await Promise.all([
        Organisation.countDocuments(),
        Organisation.countDocuments({ subscriptionStatus: { $in: ["active", "trial"] } }),
        Organisation.countDocuments({ subscriptionStatus: "suspended" }),
        Hostel.countDocuments({ deleted: false }),
        Bed.countDocuments(),
        Resident.countDocuments({ status: { $in: ["active", "on_notice"] } }),
      ]);
    res.json({ totalOrgs, activeOrgs, suspendedOrgs, totalHostels, totalBeds, totalResidents });
  })
);

export default router;
