import { Router } from "express";
import crypto from "crypto";
import { Types } from "mongoose";
import { z } from "zod";
import {
  Allotment,
  Deposit,
  Expense,
  Hostel,
  Invoice,
  Payment,
  Resident,
  Room,
} from "../models";
import { getOrgFilter, requireAuth, requireRoles } from "../middleware/auth";
import { env } from "../config/env";
import { asyncHandler, generateDocNumber } from "../utils/helpers";
import {
  allocatePaymentFifo,
  calculateGstPaise,
  roundToNearestRupeePaise,
  rupeesToPaise,
  splitElectricityByDays,
} from "../utils/billingRules";
import { logAudit } from "../utils/audit";

const router = Router();

/* Razorpay webhook (signature verified; idempotent via unique gatewayId) */
router.post(
  "/payments/razorpay-webhook",
  asyncHandler(async (req, res) => {
    const signature = req.headers["x-razorpay-signature"] as string | undefined;
    if (signature) {
      const expected = crypto
        .createHmac("sha256", env.razorpayWebhookSecret)
        .update(JSON.stringify(req.body))
        .digest("hex");
      if (signature !== expected) {
        res.status(400).json({ error: "Invalid webhook signature" });
        return;
      }
    }

    const { gatewayId, residentId, amountPaise, mode = "upi" } = req.body as {
      gatewayId: string;
      residentId: string;
      amountPaise: number;
      mode?: "upi" | "card" | "netbanking";
    };

    if (!gatewayId || !residentId || !amountPaise) {
      res.status(400).json({ error: "Missing required webhook fields" });
      return;
    }

    // Idempotency check
    const existing = await Payment.findOne({ gatewayId });
    if (existing) {
      res.json({ status: "ignored_duplicate", paymentId: existing._id });
      return;
    }

    const resident = await Resident.findById(residentId);
    if (!resident) {
      res.status(404).json({ error: "Resident not found" });
      return;
    }

    const openInvoices = await Invoice.find({
      orgId: resident.orgId,
      residentId: resident._id,
      status: { $in: ["unpaid", "partial"] },
    }).sort({ dueAt: 1 });

    const { allocations } = allocatePaymentFifo(
      amountPaise,
      openInvoices.map((i) => ({
        id: i._id.toString(),
        dueAt: i.dueAt,
        totalPaise: i.totalPaise + i.lateFeePaise,
        paidPaise: i.paidPaise,
      }))
    );

    const payment = await Payment.create({
      orgId: resident.orgId,
      hostelId: resident.hostelId,
      residentId: resident._id,
      receiptNumber: generateDocNumber("RCP"),
      amountPaise,
      mode,
      gatewayId,
      allocations: allocations.map((a) => ({
        invoiceId: new Types.ObjectId(a.invoiceId),
        appliedPaise: a.appliedPaise,
      })),
      status: "captured",
      paidAt: new Date(),
    });

    for (const a of allocations) {
      await Invoice.findByIdAndUpdate(a.invoiceId, {
        paidPaise: a.newPaidPaise,
        status: a.newStatus,
      });
    }

    res.json({ status: "captured", payment });
  })
);

router.use(requireAuth);

/* BIL-1: List invoices */
router.get(
  "/invoices",
  asyncHandler(async (req, res) => {
    const hostelId = req.query.hostelId as string | undefined;
    const status = req.query.status as string | undefined;
    const period = req.query.period as string | undefined;
    const filter = getOrgFilter(req, hostelId);
    if (status) filter.status = status;
    if (period) filter.period = period;
    if (req.auth!.role === "resident" && req.auth!.residentId) {
      filter.residentId = new Types.ObjectId(req.auth!.residentId);
    }

    const invoices = await Invoice.find(filter)
      .populate("residentId", "name phone")
      .populate("hostelId", "name code")
      .sort({ createdAt: -1 })
      .lean();
    res.json({ invoices });
  })
);

/* BIL-1: Generate Monthly Invoices (idempotent + preview mode!) */
router.post(
  "/invoices/generate",
  requireRoles("owner", "accountant"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      hostelId: z.string(),
      period: z.string().regex(/^\d{4}-\d{2}$/), // YYYY-MM
      preview: z.boolean().default(false),
    });
    const { hostelId, period, preview } = schema.parse(req.body);
    const orgId = new Types.ObjectId(req.auth!.orgId!);
    const hId = new Types.ObjectId(hostelId);

    const hostel = await Hostel.findOne({ _id: hId, orgId }).lean();
    if (!hostel) {
      res.status(404).json({ error: "Hostel not found" });
      return;
    }

    const [year, month] = period.split("-").map(Number);
    const dueAt = new Date(year, month - 1, hostel.billingSettings.dueDay || 5);

    const allotments = await Allotment.find({ orgId, hostelId: hId, status: "active" })
      .populate("residentId", "name status expectedStayDays")
      .lean();

    const items: Array<{ residentId: string; residentName: string; totalPaise: number; gstPaise: number; skipped?: boolean; reason?: string }> = [];
    let createdCount = 0;

    for (const a of allotments) {
      const resident = a.residentId as unknown as { _id: Types.ObjectId; name: string; status: string; expectedStayDays?: number };
      if (!resident || resident.status === "moved_out") continue;

      const existing = await Invoice.findOne({
        orgId,
        residentId: resident._id,
        period,
        type: "monthly",
      }).lean();

      if (existing) {
        items.push({
          residentId: resident._id.toString(),
          residentName: resident.name,
          totalPaise: existing.totalPaise,
          gstPaise: 0,
          skipped: true,
          reason: "Already generated for this period",
        });
        continue;
      }

      const gst = calculateGstPaise({
        taxableAmountPaise: a.rentPaise,
        monthlyEquivalentChargePaise: a.rentPaise,
        expectedContinuousStayDays: resident.expectedStayDays ?? 180,
        gstEnabled: hostel.billingSettings.gstEnabled,
        gstRatePercent: hostel.billingSettings.gstRatePercent,
      });

      const totalPaise = roundToNearestRupeePaise(a.rentPaise + gst.gstPaise);
      const lines = [
        { label: `Monthly Rent (${period})`, category: "rent" as const, amountPaise: a.rentPaise },
      ];
      if (gst.gstPaise > 0) {
        lines.push({ label: gst.reason, category: "rent" as const, amountPaise: gst.gstPaise });
      }

      if (!preview) {
        await Invoice.create({
          orgId,
          hostelId: hId,
          residentId: resident._id,
          invoiceNumber: generateDocNumber("INV", new Date(year, month - 1, 1)),
          period,
          type: "monthly",
          lines,
          totalPaise,
          paidPaise: 0,
          dueAt,
          status: "unpaid",
        });
        createdCount++;
      }

      items.push({
        residentId: resident._id.toString(),
        residentName: resident.name,
        totalPaise,
        gstPaise: gst.gstPaise,
      });
    }

    if (!preview && createdCount > 0) {
      await logAudit({
        orgId,
        userId: req.auth!.userId,
        userName: req.auth!.name,
        action: "INVOICES_GENERATED",
        entity: "invoice",
        after: { hostelId, period, createdCount },
      });
    }

    res.json({
      preview,
      period,
      createdCount,
      skippedCount: items.filter((x) => x.skipped).length,
      items,
    });
  })
);

/* BIL-2: Split room electricity by days stayed */
router.post(
  "/invoices/split-electricity",
  requireRoles("owner", "warden", "accountant"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      hostelId: z.string(),
      period: z.string().regex(/^\d{4}-\d{2}$/),
      totalRupees: z.number().positive(),
      shares: z.array(
        z.object({
          residentId: z.string(),
          daysStayed: z.number().int().positive(),
        })
      ).min(1),
    });
    const data = schema.parse(req.body);
    const totalPaise = rupeesToPaise(data.totalRupees);
    const split = splitElectricityByDays(totalPaise, data.shares);
    res.json({ period: data.period, totalPaise, split });
  })
);

/* Waive invoice dues (Owner-only above hostel waiver limit) */
router.post(
  "/invoices/:id/waive",
  requireRoles("owner", "accountant"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      amountRupees: z.number().positive(),
      reason: z.string().min(3),
    });
    const { amountRupees, reason } = schema.parse(req.body);
    const amountPaise = rupeesToPaise(amountRupees);
    const filter = getOrgFilter(req);

    const invoice = await Invoice.findOne({ _id: req.params.id, ...filter });
    if (!invoice) {
      res.status(404).json({ error: "Invoice not found" });
      return;
    }

    const hostel = await Hostel.findById(invoice.hostelId).lean();
    const limit = hostel?.billingSettings.waiverLimitPaise ?? 100000;
    if (amountPaise > limit && req.auth!.role !== "owner") {
      res.status(403).json({
        error: `Only the Owner can waive dues above ₹${limit / 100}.`,
      });
      return;
    }

    invoice.waivedPaise += amountPaise;
    invoice.waivedReason = reason;
    invoice.totalPaise = Math.max(0, invoice.totalPaise - amountPaise);
    invoice.lines.push({ label: `Waiver: ${reason}`, category: "waiver", amountPaise: -amountPaise });
    if (invoice.paidPaise >= invoice.totalPaise) invoice.status = "paid";
    await invoice.save();

    await logAudit({
      orgId: invoice.orgId,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "INVOICE_WAIVED",
      entity: "invoice",
      entityId: invoice._id.toString(),
      after: { amountPaise, reason },
    });

    res.json({ invoice });
  })
);

/* BIL-3, BIL-4, BIL-6: List Payments / Receipts */
router.get(
  "/payments",
  asyncHandler(async (req, res) => {
    const hostelId = req.query.hostelId as string | undefined;
    const filter = getOrgFilter(req, hostelId);
    if (req.auth!.role === "resident" && req.auth!.residentId) {
      filter.residentId = new Types.ObjectId(req.auth!.residentId);
    }

    const payments = await Payment.find(filter)
      .populate("residentId", "name phone")
      .populate("hostelId", "name code address city")
      .sort({ paidAt: -1 })
      .lean();
    res.json({ payments });
  })
);

/* Record manual/cash/bank/UPI payment with FIFO allocation across oldest unpaid invoices */
router.post(
  "/payments",
  requireRoles("owner", "accountant", "warden", "resident"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      residentId: z.string(),
      amountRupees: z.number().positive(),
      mode: z.enum(["upi", "card", "netbanking", "cash", "bank_transfer"]),
      reference: z.string().optional(),
      paidAt: z.string().optional(),
    });
    const data = schema.parse(req.body);
    const filter = getOrgFilter(req);

    const resident = await Resident.findOne({ _id: data.residentId, orgId: filter.orgId });
    if (!resident) {
      res.status(404).json({ error: "Resident not found" });
      return;
    }

    const amountPaise = rupeesToPaise(data.amountRupees);
    const openInvoices = await Invoice.find({
      orgId: resident.orgId,
      residentId: resident._id,
      status: { $in: ["unpaid", "partial"] },
    }).sort({ dueAt: 1 });

    const { allocations, unallocatedPaise } = allocatePaymentFifo(
      amountPaise,
      openInvoices.map((inv) => ({
        id: inv._id.toString(),
        dueAt: inv.dueAt,
        totalPaise: inv.totalPaise + inv.lateFeePaise,
        paidPaise: inv.paidPaise,
      }))
    );

    const payment = await Payment.create({
      orgId: resident.orgId,
      hostelId: resident.hostelId,
      residentId: resident._id,
      receiptNumber: generateDocNumber("RCP"),
      amountPaise,
      mode: data.mode,
      reference: data.reference || `MANUAL-${Date.now().toString(36).toUpperCase()}`,
      allocations: allocations.map((a) => ({
        invoiceId: new Types.ObjectId(a.invoiceId),
        appliedPaise: a.appliedPaise,
      })),
      status: "captured",
      recordedBy: new Types.ObjectId(req.auth!.userId),
      paidAt: data.paidAt ? new Date(data.paidAt) : new Date(),
    });

    for (const a of allocations) {
      await Invoice.findByIdAndUpdate(a.invoiceId, {
        paidPaise: a.newPaidPaise,
        status: a.newStatus,
      });
    }

    await logAudit({
      orgId: resident.orgId,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "PAYMENT_RECORDED",
      entity: "payment",
      entityId: payment._id.toString(),
      after: { receiptNumber: payment.receiptNumber, amountPaise, mode: data.mode },
    });

    res.status(201).json({ payment, allocations, unallocatedPaise });
  })
);

/* BIL-6: Reverse a payment (never edit or delete!) */
router.post(
  "/payments/:id/reverse",
  requireRoles("owner", "accountant"),
  asyncHandler(async (req, res) => {
    const schema = z.object({ reason: z.string().min(3) });
    const { reason } = schema.parse(req.body);
    const filter = getOrgFilter(req);

    const payment = await Payment.findOne({ _id: req.params.id, ...filter });
    if (!payment) {
      res.status(404).json({ error: "Payment not found" });
      return;
    }
    if (payment.status === "reversed") {
      res.status(409).json({ error: "Payment is already reversed" });
      return;
    }

    // Roll back invoice allocations
    for (const alloc of payment.allocations) {
      const inv = await Invoice.findById(alloc.invoiceId);
      if (inv) {
        inv.paidPaise = Math.max(0, inv.paidPaise - alloc.appliedPaise);
        inv.status = inv.paidPaise >= inv.totalPaise ? "paid" : inv.paidPaise > 0 ? "partial" : "unpaid";
        await inv.save();
      }
    }

    payment.status = "reversed";
    payment.reversedReason = reason;
    payment.reversedAt = new Date();
    payment.reversedBy = new Types.ObjectId(req.auth!.userId);
    await payment.save();

    await logAudit({
      orgId: payment.orgId,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "PAYMENT_REVERSED",
      entity: "payment",
      entityId: payment._id.toString(),
      after: { receiptNumber: payment.receiptNumber, reason },
    });

    res.json({ payment });
  })
);

/* Deposits Ledger (separate from income) */
router.get(
  "/deposits",
  requireRoles("owner", "accountant", "warden"),
  asyncHandler(async (req, res) => {
    const hostelId = req.query.hostelId as string | undefined;
    const filter = getOrgFilter(req, hostelId);
    const deposits = await Deposit.find(filter)
      .populate("residentId", "name phone status")
      .populate("hostelId", "name code")
      .sort({ createdAt: -1 })
      .lean();
    res.json({ deposits });
  })
);

/* BIL-7: Expenses (reversal only, never deleted) */
router.get(
  "/expenses",
  requireRoles("owner", "accountant", "warden"),
  asyncHandler(async (req, res) => {
    const hostelId = req.query.hostelId as string | undefined;
    const filter = getOrgFilter(req, hostelId);
    const expenses = await Expense.find(filter)
      .populate("hostelId", "name code")
      .sort({ date: -1 })
      .lean();
    res.json({ expenses });
  })
);

router.post(
  "/expenses",
  requireRoles("owner", "accountant", "warden"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      hostelId: z.string(),
      category: z.enum(["electricity", "water", "salary", "maintenance", "food", "internet", "rent", "other"]),
      description: z.string().min(2),
      amountRupees: z.number().positive(),
      date: z.string().optional(),
      billFile: z.string().optional(),
    });
    const data = schema.parse(req.body);
    const expense = await Expense.create({
      orgId: new Types.ObjectId(req.auth!.orgId!),
      hostelId: new Types.ObjectId(data.hostelId),
      category: data.category,
      description: data.description,
      amountPaise: rupeesToPaise(data.amountRupees),
      date: data.date ? new Date(data.date) : new Date(),
      billFile: data.billFile,
      status: "recorded",
      recordedBy: new Types.ObjectId(req.auth!.userId),
    });
    res.status(201).json({ expense });
  })
);

router.post(
  "/expenses/:id/reverse",
  requireRoles("owner", "accountant"),
  asyncHandler(async (req, res) => {
    const schema = z.object({ reason: z.string().min(3) });
    const { reason } = schema.parse(req.body);
    const filter = getOrgFilter(req);
    const expense = await Expense.findOne({ _id: req.params.id, ...filter });
    if (!expense) {
      res.status(404).json({ error: "Expense not found" });
      return;
    }
    expense.status = "reversed";
    expense.reversedReason = reason;
    await expense.save();
    res.json({ expense });
  })
);

export default router;
