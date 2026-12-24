import { Router } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import {
  AuditLog,
  Bed,
  Complaint,
  Deposit,
  Expense,
  GateLog,
  Hostel,
  Invoice,
  Leave,
  MealOptOut,
  Notice,
  Payment,
  Resident,
  Visitor,
  WeeklyMenu,
} from "../models";
import { assertHostelAccess, getOrgFilter, requireAuth, requireRoles } from "../middleware/auth";
import { asyncHandler, isPastCurfew, rangesOverlap } from "../utils/helpers";
import { logAudit } from "../utils/audit";

const router = Router();
router.use(requireAuth);

const SLA_HOURS: Record<string, number> = {
  electrical: 12,
  plumbing: 24,
  security: 4,
  wifi: 24,
  cleaning: 24,
  food: 12,
  other: 48,
};

/* OPS-1 & OPS-2: Complaints with SLA & overdue escalation */
router.get(
  "/complaints",
  asyncHandler(async (req, res) => {
    const hostelId = req.query.hostelId as string | undefined;
    const filter = getOrgFilter(req, hostelId);
    if (req.auth!.role === "resident") {
      if (!req.auth!.residentId || !Types.ObjectId.isValid(req.auth!.residentId)) {
        res.status(403).json({ error: "Resident profile is not linked to this account" });
        return;
      }
      filter.residentId = new Types.ObjectId(req.auth!.residentId);
    }

    const complaints = await Complaint.find(filter)
      .populate("residentId", "name phone")
      .populate("hostelId", "name code")
      .sort({ createdAt: -1 })
      .lean();

    const now = Date.now();
    const enriched = complaints.map((c) => ({
      ...c,
      isOverdue: !["resolved", "closed"].includes(c.status) && new Date(c.dueAt).getTime() < now,
    }));
    res.json({ complaints: enriched });
  })
);

router.post(
  "/complaints",
  asyncHandler(async (req, res) => {
    const schema = z.object({
      hostelId: z.string(),
      residentId: z.string().optional(),
      roomNumber: z.string().optional(),
      category: z.enum(["plumbing", "electrical", "wifi", "cleaning", "food", "security", "other"]),
      title: z.string().min(3),
      description: z.string().min(3),
      priority: z.enum(["low", "medium", "high"]).default("medium"),
      photoUrl: z.string().optional(),
    });
    const data = schema.parse(req.body);
    const residentId = req.auth!.role === "resident" ? req.auth!.residentId! : data.residentId;
    if (!residentId) {
      res.status(400).json({ error: "residentId is required" });
      return;
    }

    const slaHours = SLA_HOURS[data.category] ?? 24;
    const dueAt = new Date(Date.now() + slaHours * 3600000);

    const complaint = await Complaint.create({
      orgId: new Types.ObjectId(req.auth!.orgId!),
      hostelId: new Types.ObjectId(data.hostelId),
      residentId: new Types.ObjectId(residentId),
      roomNumber: data.roomNumber,
      category: data.category,
      title: data.title,
      description: data.description,
      priority: data.priority,
      photoUrl: data.photoUrl,
      status: "open",
      dueAt,
      history: [{ status: "open", note: "Complaint raised", byName: req.auth!.name, at: new Date() }],
    });
    res.status(201).json({ complaint });
  })
);

router.patch(
  "/complaints/:id/status",
  requireRoles("owner", "warden"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      status: z.enum(["open", "in_progress", "resolved", "closed"]),
      note: z.string().min(2),
    });
    const { status, note } = schema.parse(req.body);
    const filter = getOrgFilter(req);
    const complaint = await Complaint.findOne({ _id: req.params.id, ...filter });
    if (!complaint) {
      res.status(404).json({ error: "Complaint not found" });
      return;
    }

    complaint.status = status;
    complaint.history.push({ status, note, byName: req.auth!.name, at: new Date() });
    await complaint.save();
    res.json({ complaint });
  })
);

/* OPS-3: Leave requests (no overlapping approved leave; guardian alert flag) */
router.get(
  "/leaves",
  asyncHandler(async (req, res) => {
    const hostelId = req.query.hostelId as string | undefined;
    const filter = getOrgFilter(req, hostelId);
    if (req.auth!.role === "resident") {
      if (!req.auth!.residentId || !Types.ObjectId.isValid(req.auth!.residentId)) {
        res.status(403).json({ error: "Resident profile is not linked to this account" });
        return;
      }
      filter.residentId = new Types.ObjectId(req.auth!.residentId);
    }

    const leaves = await Leave.find(filter)
      .populate("residentId", "name phone guardian")
      .populate("hostelId", "name code")
      .sort({ createdAt: -1 })
      .lean();
    res.json({ leaves });
  })
);

router.post(
  "/leaves",
  asyncHandler(async (req, res) => {
    const schema = z.object({
      hostelId: z.string(),
      residentId: z.string().optional(),
      from: z.string(),
      to: z.string(),
      reason: z.string().min(2),
      destination: z.string().optional(),
    });
    const data = schema.parse(req.body);
    const residentId = req.auth!.role === "resident" ? req.auth!.residentId! : data.residentId;
    if (!residentId) {
      res.status(400).json({ error: "residentId is required" });
      return;
    }

    const from = new Date(data.from);
    const to = new Date(data.to);
    if (to < from) {
      res.status(400).json({ error: "End date must be on or after start date" });
      return;
    }

    // Check overlap with existing approved leaves
    const existingApproved = await Leave.find({
      orgId: new Types.ObjectId(req.auth!.orgId!),
      residentId: new Types.ObjectId(residentId),
      status: "approved",
    }).lean();
    const overlaps = existingApproved.some((l) => rangesOverlap(from, to, new Date(l.from), new Date(l.to)));
    if (overlaps) {
      res.status(409).json({ error: "Overlaps with an existing approved leave" });
      return;
    }

    const leave = await Leave.create({
      orgId: new Types.ObjectId(req.auth!.orgId!),
      hostelId: new Types.ObjectId(data.hostelId),
      residentId: new Types.ObjectId(residentId),
      from,
      to,
      reason: data.reason,
      destination: data.destination,
      status: "pending",
    });
    res.status(201).json({ leave });
  })
);

router.patch(
  "/leaves/:id/decision",
  requireRoles("owner", "warden"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      status: z.enum(["approved", "rejected"]),
      rejectionReason: z.string().optional(),
    });
    const { status, rejectionReason } = schema.parse(req.body);
    const filter = getOrgFilter(req);
    const leave = await Leave.findOne({ _id: req.params.id, ...filter });
    if (!leave) {
      res.status(404).json({ error: "Leave request not found" });
      return;
    }

    leave.status = status;
    leave.approvedBy = new Types.ObjectId(req.auth!.userId);
    leave.guardianNotified = true;
    leave.guardianNotifiedAt = new Date();
    if (rejectionReason) leave.rejectionReason = rejectionReason;
    await leave.save();

    res.json({
      leave,
      guardianAlert: `SMS/WhatsApp alert queued for guardian (${status}).`,
    });
  })
);

/* OPS-4, OPS-5, OPS-7: Gate Logs & Offline Batch Sync */
router.get(
  "/gate-logs",
  requireRoles("owner", "warden", "guard"),
  asyncHandler(async (req, res) => {
    const hostelId = req.query.hostelId as string | undefined;
    const filter = getOrgFilter(req, hostelId);
    const logs = await GateLog.find(filter)
      .populate("residentId", "name phone qrCode guardian")
      .populate("hostelId", "name curfewTime")
      .sort({ at: -1 })
      .limit(100)
      .lean();

    // Compute late list: residents whose latest log is "exit"
    const latestByResident = new Map<string, typeof logs[number]>();
    for (const log of logs) {
      const rid = (log.residentId as unknown as { _id: Types.ObjectId })?._id?.toString();
      if (rid && !latestByResident.has(rid)) {
        latestByResident.set(rid, log);
      }
    }
    const currentlyOut = Array.from(latestByResident.values()).filter((l) => l.direction === "exit");

    res.json({ logs, currentlyOut });
  })
);

router.post(
  "/gate-logs",
  requireRoles("owner", "warden", "guard"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      hostelId: z.string(),
      residentId: z.string().optional(),
      qrCode: z.string().optional(),
      direction: z.enum(["exit", "entry"]),
      at: z.string().optional(),
      clientId: z.string(),
      method: z.enum(["qr", "search", "offline_sync"]).default("qr"),
      note: z.string().optional(),
    });
    const data = schema.parse(req.body);
    const orgId = new Types.ObjectId(req.auth!.orgId!);
    const hostelId = await assertHostelAccess(req, data.hostelId);

    // Idempotency check via clientId (OPS-7)
    const dup = await GateLog.findOne({ clientId: data.clientId }).lean();
    if (dup) {
      res.json({ log: dup, deduplicated: true });
      return;
    }

    const resident = data.qrCode
      ? await Resident.findOne({ orgId, hostelId, qrCode: data.qrCode.trim().toUpperCase() }).lean()
      : await Resident.findOne({ _id: data.residentId, orgId, hostelId }).lean();
    if (!resident) {
      res.status(404).json({ error: "Resident not found for provided QR or ID" });
      return;
    }

    const hostel = await Hostel.findById(data.hostelId).lean();
    const at = data.at ? new Date(data.at) : new Date();
    const isLateReturn = data.direction === "entry" && isPastCurfew(at, hostel?.curfewTime || "22:30");

    const log = await GateLog.create({
      orgId,
      hostelId: new Types.ObjectId(data.hostelId),
      residentId: resident._id,
      direction: data.direction,
      at,
      guardId: new Types.ObjectId(req.auth!.userId),
      clientId: data.clientId,
      method: data.method,
      note: data.note,
      isLateReturn,
    });

    res.status(201).json({ log, isLateReturn });
  })
);

/* OPS-7: Batch sync offline gate logs */
router.post(
  "/gate-logs/sync",
  requireRoles("owner", "warden", "guard"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      entries: z.array(
        z.object({
          hostelId: z.string(),
          residentId: z.string(),
          direction: z.enum(["exit", "entry"]),
          at: z.string(),
          clientId: z.string(),
          note: z.string().optional(),
        })
      ),
    });
    const { entries } = schema.parse(req.body);
    const orgId = new Types.ObjectId(req.auth!.orgId!);
    let synced = 0;
    let deduplicated = 0;

    for (const e of entries) {
      const exists = await GateLog.findOne({ clientId: e.clientId }).lean();
      if (exists) {
        deduplicated++;
        continue;
      }
      await GateLog.create({
        orgId,
        hostelId: new Types.ObjectId(e.hostelId),
        residentId: new Types.ObjectId(e.residentId),
        direction: e.direction,
        at: new Date(e.at),
        guardId: new Types.ObjectId(req.auth!.userId),
        clientId: e.clientId,
        method: "offline_sync",
        note: e.note,
        isLateReturn: false,
      });
      synced++;
    }

    res.json({ synced, deduplicated, total: entries.length });
  })
);

/* OPS-6: Visitors */
router.get(
  "/visitors",
  requireRoles("owner", "warden", "guard"),
  asyncHandler(async (req, res) => {
    const hostelId = req.query.hostelId as string | undefined;
    const filter = getOrgFilter(req, hostelId);
    const visitors = await Visitor.find(filter)
      .populate("residentId", "name phone")
      .sort({ inAt: -1 })
      .limit(100)
      .lean();
    res.json({ visitors });
  })
);

router.post(
  "/visitors",
  requireRoles("owner", "warden", "guard"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      hostelId: z.string(),
      residentId: z.string(),
      name: z.string().min(2),
      phone: z.string().min(8),
      purpose: z.string().optional(),
    });
    const data = schema.parse(req.body);
    const hId = await assertHostelAccess(req, data.hostelId);
    const visitor = await Visitor.create({
      orgId: new Types.ObjectId(req.auth!.orgId!),
      hostelId: hId,
      residentId: new Types.ObjectId(data.residentId),
      name: data.name,
      phone: data.phone,
      purpose: data.purpose,
      inAt: new Date(),
      guardId: new Types.ObjectId(req.auth!.userId),
    });
    res.status(201).json({ visitor });
  })
);

router.patch(
  "/visitors/:id/checkout",
  requireRoles("owner", "warden", "guard"),
  asyncHandler(async (req, res) => {
    const filter = getOrgFilter(req);
    const visitor = await Visitor.findOneAndUpdate(
      { _id: req.params.id, ...filter },
      { outAt: new Date() },
      { new: true }
    );
    res.json({ visitor });
  })
);

/* COM-1: Notices & Read Receipts */
router.get(
  "/notices",
  asyncHandler(async (req, res) => {
    const hostelId = req.query.hostelId as string | undefined;
    const filter = getOrgFilter(req, hostelId);
    const notices = await Notice.find(filter).sort({ pinned: -1, createdAt: -1 }).lean();
    res.json({ notices });
  })
);

router.post(
  "/notices",
  requireRoles("owner", "warden"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      hostelId: z.string(),
      title: z.string().min(2),
      body: z.string().min(2),
      audienceType: z.enum(["hostel", "floor", "room"]).default("hostel"),
      audienceValue: z.string().optional(),
      pinned: z.boolean().default(false),
    });
    const data = schema.parse(req.body);
    const hId = await assertHostelAccess(req, data.hostelId);
    const notice = await Notice.create({
      orgId: new Types.ObjectId(req.auth!.orgId!),
      hostelId: hId,
      title: data.title,
      body: data.body,
      audienceType: data.audienceType,
      audienceValue: data.audienceValue,
      pinned: data.pinned,
      postedBy: new Types.ObjectId(req.auth!.userId),
    });
    res.status(201).json({ notice });
  })
);

router.post(
  "/notices/:id/read",
  asyncHandler(async (req, res) => {
    const filter = getOrgFilter(req);
    const notice = await Notice.findOne({ _id: req.params.id, ...filter });
    if (!notice) {
      res.status(404).json({ error: "Notice not found" });
      return;
    }
    const rid = req.auth!.residentId || req.auth!.userId;
    const already = notice.readBy.some((r) => r.residentId?.toString() === rid);
    if (!already) {
      notice.readBy.push({
        residentId: new Types.ObjectId(rid),
        name: req.auth!.name,
        at: new Date(),
      });
      await notice.save();
    }
    res.json({ notice });
  })
);

/* COM-2: Weekly Menu & Meal Opt-Outs */
router.get(
  "/menu",
  asyncHandler(async (req, res) => {
    const hostelId = req.query.hostelId as string | undefined;
    const filter = getOrgFilter(req, hostelId);
    const menus = await WeeklyMenu.find(filter).sort({ weekStart: -1 }).limit(2).lean();
    const optOuts = await MealOptOut.find(filter).sort({ date: -1 }).limit(100).lean();
    res.json({ menu: menus[0] || null, optOuts });
  })
);

router.post(
  "/menu",
  requireRoles("owner", "warden"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      hostelId: z.string(),
      weekStart: z.string(),
      days: z.array(
        z.object({
          day: z.string(),
          breakfast: z.string(),
          lunch: z.string(),
          dinner: z.string(),
        })
      ),
    });
    const data = schema.parse(req.body);
    const menu = await WeeklyMenu.findOneAndUpdate(
      { hostelId: new Types.ObjectId(data.hostelId), weekStart: data.weekStart },
      {
        orgId: new Types.ObjectId(req.auth!.orgId!),
        hostelId: new Types.ObjectId(data.hostelId),
        weekStart: data.weekStart,
        days: data.days,
      },
      { upsert: true, new: true }
    );
    res.json({ menu });
  })
);

router.post(
  "/menu/opt-out",
  asyncHandler(async (req, res) => {
    const schema = z.object({
      hostelId: z.string(),
      date: z.string(),
      meal: z.enum(["breakfast", "lunch", "dinner"]),
    });
    const data = schema.parse(req.body);
    const residentId = req.auth!.residentId || req.auth!.userId;
    const optOut = await MealOptOut.findOneAndUpdate(
      {
        residentId: new Types.ObjectId(residentId),
        date: data.date,
        meal: data.meal,
      },
      {
        orgId: new Types.ObjectId(req.auth!.orgId!),
        hostelId: new Types.ObjectId(data.hostelId),
        residentId: new Types.ObjectId(residentId),
        date: data.date,
        meal: data.meal,
      },
      { upsert: true, new: true }
    );
    res.status(201).json({ optOut });
  })
);

/* REP-1: Owner / Staff Dashboard KPIs */
router.get(
  "/dashboard",
  asyncHandler(async (req, res) => {
    const hostelId = req.query.hostelId as string | undefined;
    const filter = getOrgFilter(req, hostelId);

    const [
      beds,
      invoices,
      payments,
      expenses,
      deposits,
      openComplaints,
      overdueComplaints,
      pendingLeaves,
      recentPayments,
      recentLogs,
    ] = await Promise.all([
      Bed.find(filter).select("status").lean(),
      Invoice.find({ ...filter, status: { $ne: "reversed" } })
        .select("totalPaise paidPaise lateFeePaise status period")
        .lean(),
      Payment.find({ ...filter, status: "captured" }).select("amountPaise paidAt mode").lean(),
      Expense.find({ ...filter, status: "recorded" }).select("amountPaise category").lean(),
      Deposit.find({ ...filter, status: "held" }).select("heldPaise").lean(),
      Complaint.countDocuments({ ...filter, status: { $in: ["open", "in_progress"] } }),
      Complaint.countDocuments({
        ...filter,
        status: { $in: ["open", "in_progress"] },
        dueAt: { $lt: new Date() },
      }),
      Leave.countDocuments({ ...filter, status: "pending" }),
      Payment.find({ ...filter, status: "captured" })
        .populate("residentId", "name")
        .sort({ paidAt: -1 })
        .limit(5)
        .lean(),
      GateLog.find(filter)
        .populate("residentId", "name")
        .sort({ at: -1 })
        .limit(5)
        .lean(),
    ]);

    const totalBeds = beds.length;
    const occupiedBeds = beds.filter((b) => b.status === "occupied" || b.status === "on_notice").length;
    const vacantBeds = beds.filter((b) => b.status === "vacant").length;
    const onNoticeBeds = beds.filter((b) => b.status === "on_notice").length;
    const reservedBeds = beds.filter((b) => b.status === "reserved").length;
    const occupancyRate = totalBeds > 0 ? Math.round((occupiedBeds / totalBeds) * 100) : 0;

    const totalBilledPaise = invoices.reduce((s, i) => s + i.totalPaise + i.lateFeePaise, 0);
    const totalCollectedPaise = payments.reduce((s, p) => s + p.amountPaise, 0);
    const totalDuesPaise = invoices.reduce(
      (s, i) => s + Math.max(0, i.totalPaise + i.lateFeePaise - i.paidPaise),
      0
    );
    const totalExpensesPaise = expenses.reduce((s, e) => s + e.amountPaise, 0);
    const totalDepositsHeldPaise = deposits.reduce((s, d) => s + d.heldPaise, 0);

    const expensesByCategory: Record<string, number> = {};
    for (const e of expenses) {
      expensesByCategory[e.category] = (expensesByCategory[e.category] || 0) + e.amountPaise;
    }

    res.json({
      occupancy: { totalBeds, occupiedBeds, vacantBeds, onNoticeBeds, reservedBeds, occupancyRate },
      finance: {
        totalBilledPaise,
        totalCollectedPaise,
        totalDuesPaise,
        totalExpensesPaise,
        totalDepositsHeldPaise,
        netOperatingPaise: totalCollectedPaise - totalExpensesPaise,
        collectionRate: totalBilledPaise > 0 ? Math.round((totalCollectedPaise / totalBilledPaise) * 100) : 0,
      },
      operations: { openComplaints, overdueComplaints, pendingLeaves },
      expensesByCategory,
      recentPayments,
      recentLogs,
    });
  })
);

/* Audit Log Viewer */
router.get(
  "/audit-logs",
  requireRoles("owner", "super_admin"),
  asyncHandler(async (req, res) => {
    const filter = req.auth!.role === "super_admin" ? {} : { orgId: new Types.ObjectId(req.auth!.orgId!) };
    const logs = await AuditLog.find(filter).sort({ at: -1 }).limit(100).lean();
    res.json({ logs });
  })
);

export default router;
