import { Router } from "express";
import { z } from "zod";
import { Types } from "mongoose";
import { Bed, Hostel, Organisation, Plan, Resident, User, Invoice, Payment } from "../models";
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

/* List all organisations with live usage counts, search & filter */
router.get(
  "/organisations",
  asyncHandler(async (req, res) => {
    const { search, status, planCode, limit = "50", offset = "0" } = req.query;
    const pageSize = Math.min(parseInt(String(limit)) || 50, 200);
    const pageOffset = parseInt(String(offset)) || 0;

    const filter: Record<string, unknown> = {};
    if (status) {
      filter.subscriptionStatus = status;
    }

    if (search) {
      filter.$or = [
        { name: { $regex: search, $options: "i" } },
        { slug: { $regex: search, $options: "i" } },
        { contactPhone: search },
        { contactEmail: { $regex: search, $options: "i" } },
      ];
    }

    if (planCode) {
      const plan = await Plan.findOne({ code: planCode });
      if (plan) filter.planId = plan._id;
    }

    const [total, orgs] = await Promise.all([
      Organisation.countDocuments(filter),
      Organisation.find(filter)
        .populate("planId")
        .sort({ createdAt: -1 })
        .skip(pageOffset)
        .limit(pageSize)
        .lean(),
    ]);

    const enriched = await Promise.all(
      orgs.map(async (org) => {
        const [hostelsCount, bedsCount, residentsCount, usersCount, monthlyRevenueInvoiced] =
          await Promise.all([
            Hostel.countDocuments({ orgId: org._id, deleted: false }),
            Bed.countDocuments({ orgId: org._id }),
            Resident.countDocuments({ orgId: org._id, status: { $in: ["active", "on_notice"] } }),
            User.countDocuments({ orgId: org._id }),
            // Calculate monthly revenue from paid invoices in current month
            Invoice.aggregate([
              {
                $match: {
                  orgId: new Types.ObjectId(org._id),
                  status: "paid",
                  paidAt: {
                    $gte: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
                    $lt: new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1),
                  },
                },
              },
              { $group: { _id: null, total: { $sum: "$balancePaise" } } },
            ]).then((r) => r[0]?.total ?? 0),
          ]);

        const planDoc = org.planId as unknown as { name?: string; priceMonthlyPaise?: number };
        return {
          ...org,
          planName: planDoc?.name,
          planMonthlyPrice: planDoc?.priceMonthlyPaise,
          usage: { hostelsCount, bedsCount, residentsCount, usersCount },
          monthlyRevenueInvoiced,
          isExpired: org.renewsAt < new Date(),
          daysToExpiry: Math.ceil((org.renewsAt.getTime() - Date.now()) / 86400000),
        };
      })
    );

    res.json({
      organisations: enriched,
      pagination: { total, pageSize, offset: pageOffset, pages: Math.ceil(total / pageSize) },
    });
  })
);

/* Get single organisation details with plan enforcement info */
router.get(
  "/organisations/:id",
  asyncHandler(async (req, res) => {
    const org = await Organisation.findById(req.params.id).populate("planId").lean();
    if (!org) {
      res.status(404).json({ error: "Organisation not found" });
      return;
    }

    const [hostelsCount, bedsCount, residentsCount, usersCount] = await Promise.all([
      Hostel.countDocuments({ orgId: org._id, deleted: false }),
      Bed.countDocuments({ orgId: org._id }),
      Resident.countDocuments({ orgId: org._id, status: { $in: ["active", "on_notice"] } }),
      User.countDocuments({ orgId: org._id }),
    ]);

    const planDoc = org.planId as unknown as { bedLimit?: number; hostelLimit?: number };
    const enforcementViolations = [];
    if (bedsCount > (planDoc?.bedLimit ?? 0)) {
      enforcementViolations.push(`Bed limit exceeded: ${bedsCount} / ${planDoc?.bedLimit}`);
    }
    if ((planDoc?.hostelLimit ?? 0) >= 0 && hostelsCount > (planDoc?.hostelLimit ?? 0)) {
      enforcementViolations.push(
        `Hostel limit exceeded: ${hostelsCount} / ${planDoc?.hostelLimit}`
      );
    }

    res.json({
      organisation: org,
      usage: { hostelsCount, bedsCount, residentsCount, usersCount },
      enforcementViolations,
      isExpired: org.renewsAt < new Date(),
      daysToExpiry: Math.ceil((org.renewsAt.getTime() - Date.now()) / 86400000),
    });
  })
);

/* ORG-4: Suspend or Reactivate an organisation (read-only when suspended) */
router.patch(
  "/organisations/:id/status",
  asyncHandler(async (req, res) => {
    const schema = z.object({
      subscriptionStatus: z.enum([
        "trial",
        "active",
        "past_due",
        "read_only",
        "suspended",
        "cancelled",
      ]),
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
    if (data.planId) org.planId = new Types.ObjectId(data.planId);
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

/* Upgrade or Downgrade subscription plan */
router.patch(
  "/organisations/:id/plan",
  asyncHandler(async (req, res) => {
    const schema = z.object({
      newPlanCode: z.string().min(1),
      effectiveFrom: z.string().datetime().optional(),
    });
    const { newPlanCode, effectiveFrom } = schema.parse(req.body);

    const org = await Organisation.findById(req.params.id).populate("planId");
    if (!org) {
      res.status(404).json({ error: "Organisation not found" });
      return;
    }

    const newPlan = await Plan.findOne({ code: newPlanCode });
    if (!newPlan) {
      res.status(404).json({ error: "Plan not found" });
      return;
    }

    const oldPlanId = org.planId;
    org.planId = newPlan._id;

    // If upgrade, charge prorated amount; if downgrade, credit prorated amount
    // For now, just log and defer billing to billing service
    await org.save();

    await logAudit({
      orgId: org._id,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "ORG_PLAN_CHANGED",
      entity: "organisation",
      entityId: org._id.toString(),
      before: { planId: oldPlanId.toString(), planCode: (oldPlanId as any).code },
      after: { planId: newPlan._id.toString(), planCode: newPlan.code },
    });

    res.json({
      message: "Plan updated successfully. Billing will be adjusted at next renewal.",
      organisation: await Organisation.findById(org._id).populate("planId").lean(),
    });
  })
);

/* Trigger manual subscription renewal */
router.post(
  "/organisations/:id/renew",
  asyncHandler(async (req, res) => {
    const org = await Organisation.findById(req.params.id).populate("planId");
    if (!org) {
      res.status(404).json({ error: "Organisation not found" });
      return;
    }

    const oldRenewsAt = org.renewsAt;
    // Extend by 30 days (assumed monthly billing)
    org.renewsAt = new Date(Date.now() + 30 * 86400000);
    org.subscriptionStatus = "active";
    await org.save();

    await logAudit({
      orgId: org._id,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "ORG_SUBSCRIPTION_RENEWED",
      entity: "organisation",
      entityId: org._id.toString(),
      after: { renewsAt: org.renewsAt, subscriptionStatus: "active" },
    });

    res.json({
      message: "Subscription renewed manually.",
      organisation: org,
      renewedUntil: org.renewsAt,
    });
  })
);

/* Cancel subscription (move to cancelled state, disallow new operations) */
router.post(
  "/organisations/:id/cancel",
  asyncHandler(async (req, res) => {
    const schema = z.object({
      reason: z.string().min(1),
    });
    const { reason } = schema.parse(req.body);

    const org = await Organisation.findById(req.params.id);
    if (!org) {
      res.status(404).json({ error: "Organisation not found" });
      return;
    }

    org.subscriptionStatus = "cancelled";
    org.suspendedReason = reason;
    await org.save();

    await logAudit({
      orgId: org._id,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "ORG_SUBSCRIPTION_CANCELLED",
      entity: "organisation",
      entityId: org._id.toString(),
      after: { subscriptionStatus: "cancelled", reason },
    });

    res.json({
      message: "Subscription cancelled.",
      organisation: org,
    });
  })
);

/* Platform summary KPIs */
router.get(
  "/overview",
  asyncHandler(async (_req, res) => {
    const now = new Date();
    const thisMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);

    const [
      totalOrgs,
      activeOrgs,
      trialOrgs,
      suspendedOrgs,
      expiredOrgs,
      totalHostels,
      totalBeds,
      totalResidents,
      monthlyRevenue,
    ] = await Promise.all([
      Organisation.countDocuments(),
      Organisation.countDocuments({ subscriptionStatus: "active" }),
      Organisation.countDocuments({ subscriptionStatus: "trial" }),
      Organisation.countDocuments({ subscriptionStatus: "suspended" }),
      Organisation.countDocuments({ renewsAt: { $lt: now } }),
      Hostel.countDocuments({ deleted: false }),
      Bed.countDocuments(),
      Resident.countDocuments({ status: { $in: ["active", "on_notice"] } }),
      Invoice.aggregate([
        {
          $match: {
            status: "paid",
            paidAt: { $gte: thisMonth, $lt: nextMonth },
          },
        },
        { $group: { _id: null, total: { $sum: "$balancePaise" } } },
      ]).then((r) => r[0]?.total ?? 0),
    ]);

    res.json({
      platform: {
        organisations: {
          total: totalOrgs,
          active: activeOrgs,
          trial: trialOrgs,
          suspended: suspendedOrgs,
          expired: expiredOrgs,
        },
        infrastructure: {
          hostels: totalHostels,
          beds: totalBeds,
          residents: totalResidents,
        },
        billing: {
          monthlyRevenueInvoiced: monthlyRevenue,
          currency: "INR",
        },
      },
    });
  })
);

export default router;
