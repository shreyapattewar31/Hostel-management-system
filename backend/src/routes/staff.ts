import { Router } from "express";
import bcrypt from "bcryptjs";
import { Types } from "mongoose";
import { z } from "zod";
import crypto from "crypto";
import { Organisation, User, Hostel, StaffInvitation } from "../models";
import { requireAuth, requireRoles, validateOrgHostelIds, assertHostelAccess, getOrgFilter } from "../middleware/auth";
import { asyncHandler } from "../utils/helpers";
import { logAudit } from "../utils/audit";
import { createSmsProvider } from "../services/smsProvider";

const router = Router();
const publicRouter = Router();

/* ------------------------------------------------------------------ */
/* Public invitation acceptance — NO AUTH REQUIRED                    */
/* ------------------------------------------------------------------ */

publicRouter.post(
  "/staff/invite/accept",
  asyncHandler(async (req, res) => {
    const schema = z.object({
      token: z.string().min(1),
      password: z.string().min(8),
    });
    const { token, password } = schema.parse(req.body);

    const invitation = await StaffInvitation.findOne({
      token,
      accepted: false,
    }).populate("orgId", "name subscriptionStatus");

    if (!invitation) {
      res.status(404).json({ error: "Invitation not found or already accepted." });
      return;
    }

    if (invitation.expiresAt < new Date()) {
      res.status(410).json({ error: "Invitation has expired. Please request a new invitation." });
      return;
    }

    // Check org is not suspended
    const org = invitation.orgId as unknown as { subscriptionStatus: string; name: string };
    if (org.subscriptionStatus === "suspended") {
      res.status(403).json({ error: "Organisation is suspended. Cannot accept invitation." });
      return;
    }

    // Check phone not already registered as staff in this org
    const existingUser = await User.findOne({
      orgId: invitation.orgId,
      phone: invitation.phone,
      role: { $ne: "resident" },
    });
    if (existingUser) {
      res.status(409).json({ error: "A staff account with this phone already exists." });
      return;
    }

    const passwordHash = await bcrypt.hash(password, 10);

    // Create the staff user account
    const user = await User.create({
      orgId: invitation.orgId,
      name: invitation.name,
      phone: invitation.phone,
      email: invitation.email,
      passwordHash,
      role: invitation.role,
      hostelIds: invitation.hostelIds,
      active: true,
    });

    // Mark invitation as accepted (single-use)
    invitation.accepted = true;
    invitation.usedAt = new Date();
    await invitation.save();

    await logAudit({
      orgId: invitation.orgId.toString(),
      userId: user._id.toString(),
      userName: user.name,
      action: "STAFF_INVITE_ACCEPTED",
      entity: "user",
      entityId: user._id.toString(),
      after: { name: user.name, role: user.role, phone: user.phone, hostelIds: invitation.hostelIds.map(String) },
    });

    res.status(201).json({
      message: "Account activated successfully.",
      user: {
        id: user._id,
        name: user.name,
        phone: user.phone,
        role: user.role,
        orgId: user.orgId,
        hostelIds: user.hostelIds,
      },
    });
  })
);

/* ------------------------------------------------------------------ */
/* Authenticated staff routes                                         */
/* ------------------------------------------------------------------ */

router.use(requireAuth);

/* Invite staff (Owner only) — creates a single-use invitation token  */

router.post(
  "/staff/invite",
  requireRoles("owner"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      name: z.string().min(2).max(100),
      email: z.string().email(),
      phone: z.string().trim().regex(/^\+?[0-9]{10,15}$/, "Enter a valid mobile number"),
      role: z.enum(["warden", "accountant", "guard"]),
      hostelIds: z.array(z.string()).min(1),
    });
    const data = schema.parse(req.body);
    const orgIdStr = req.auth!.orgId!;
    const validatedHostelIds = await validateOrgHostelIds(orgIdStr, data.hostelIds);

    // Prevent duplicate pending invitations for same email+org
    const existing = await StaffInvitation.findOne({
      orgId: orgIdStr,
      email: data.email.toLowerCase(),
      accepted: false,
    });
    if (existing) {
      res.status(409).json({ error: "A pending invitation already exists for this email." });
      return;
    }

    // Prevent inviting an already-registered user in this org
    const existingUser = await User.findOne({
      orgId: orgIdStr,
      phone: data.phone,
      role: { $ne: "resident" },
    });
    if (existingUser) {
      res.status(409).json({ error: "A staff account with this phone already exists in this organisation." });
      return;
    }

    const token = crypto.randomBytes(32).toString("hex");
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60000); // 7 days

    const invitation = await StaffInvitation.create({
      orgId: orgIdStr,
      hostelIds: validatedHostelIds,
      email: data.email.toLowerCase(),
      phone: data.phone,
      name: data.name,
      role: data.role,
      token,
      accepted: false,
      expiresAt,
    });

    // Send invitation via SMS (mock in dev, MSG91 in prod)
    const sms = createSmsProvider();
    try {
      await sms.sendOtp(data.phone, token, "invitation");
    } catch (err) {
      // Do not fail invitation creation if SMS fails; admin can resend
      console.error("[staff:invite] SMS delivery failed:", err instanceof Error ? err.message : err);
    }

    await logAudit({
      orgId: orgIdStr,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "STAFF_INVITED",
      entity: "staffInvitation",
      entityId: invitation._id.toString(),
      after: { email: invitation.email, role: invitation.role, hostelIds: validatedHostelIds.map(String) },
    });

    res.status(201).json({
      invitation: {
        id: invitation._id,
        email: invitation.email,
        role: invitation.role,
        expiresAt: invitation.expiresAt,
        status: "pending",
      },
      message: "Invitation sent via SMS.",
    });
  })
);

/* List pending invitations (Owner only) */

router.get(
  "/staff/invitations",
  requireRoles("owner"),
  asyncHandler(async (req, res) => {
    const orgIdStr = req.auth!.orgId!;
    const invitations = await StaffInvitation.find({
      orgId: orgIdStr,
      accepted: false,
    })
      .populate("hostelIds", "name code")
      .sort({ createdAt: -1 })
      .lean();
    res.json({ invitations });
  })
);

/* Resend invitation SMS (Owner only) */

router.post(
  "/staff/invitations/:invitationId/resend",
  requireRoles("owner"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      invitationId: z.string(),
    });
    const { invitationId } = schema.parse(req.params);
    const orgIdStr = req.auth!.orgId!;

    const invitation = await StaffInvitation.findOne({
      _id: invitationId,
      orgId: orgIdStr,
      accepted: false,
    });
    if (!invitation) {
      res.status(404).json({ error: "Invitation not found or already accepted." });
      return;
    }

    // Extend expiry
    invitation.expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60000);
    await invitation.save();

    const sms = createSmsProvider();
    try {
      await sms.sendOtp(invitation.phone, invitation.token, "invitation");
    } catch (err) {
      res.status(502).json({ error: "Invitation extended but SMS delivery failed. Ask the user to retry or contact support." });
      return;
    }

    await logAudit({
      orgId: orgIdStr,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "STAFF_INVITE_RESENT",
      entity: "staffInvitation",
      entityId: invitation._id.toString(),
      after: { email: invitation.email, expiresAt: invitation.expiresAt },
    });

    res.json({ message: "Invitation re-sent via SMS.", expiresAt: invitation.expiresAt });
  })
);

/* Revoke/cancel invitation (Owner only) */

router.delete(
  "/staff/invitations/:invitationId",
  requireRoles("owner"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      invitationId: z.string(),
    });
    const { invitationId } = schema.parse(req.params);
    const orgIdStr = req.auth!.orgId!;

    const invitation = await StaffInvitation.findOneAndDelete({
      _id: invitationId,
      orgId: orgIdStr,
      accepted: false,
    });
    if (!invitation) {
      res.status(404).json({ error: "Invitation not found or already accepted." });
      return;
    }

    await logAudit({
      orgId: orgIdStr,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "STAFF_INVITE_REVOKED",
      entity: "staffInvitation",
      entityId: invitation._id.toString(),
      after: { email: invitation.email },
    });

    res.json({ message: "Invitation revoked." });
  })
);

/* List staff (Owner, Warden, Accountant) */

router.get(
  "/staff",
  requireRoles("owner", "warden", "accountant"),
  asyncHandler(async (req, res) => {
    const filter = getOrgFilter(req);
    const staff = await User.find({ orgId: filter.orgId, role: { $ne: "resident" } })
      .populate("hostelIds", "name code")
      .select("-passwordHash")
      .sort({ createdAt: 1 })
      .lean();
    res.json({ staff });
  })
);

/* Update staff role / hostels / active status (Owner only) */

router.patch(
  "/staff/:staffId",
  requireRoles("owner"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      name: z.string().min(2).max(100).optional(),
      email: z.string().email().optional(),
      role: z.enum(["warden", "accountant", "guard"]).optional(),
      hostelIds: z.array(z.string()).min(1).optional(),
      active: z.boolean().optional(),
    });
    const data = schema.parse(req.body);
    const orgIdStr = req.auth!.orgId!;
    const staffId = String(req.params.staffId);

    if (!Types.ObjectId.isValid(staffId)) {
      res.status(400).json({ error: "Invalid staff id" });
      return;
    }

    const staff = await User.findOne({ _id: staffId, orgId: orgIdStr });
    if (!staff) {
      res.status(404).json({ error: "Staff member not found" });
      return;
    }

    // Prevent deactivating the last owner
    if (data.active === false && staff.role === "owner") {
      const ownerCount = await User.countDocuments({ orgId: orgIdStr, role: "owner", active: true });
      if (ownerCount <= 1) {
        res.status(403).json({ error: "Cannot deactivate the only owner account." });
        return;
      }
    }

    if (data.hostelIds !== undefined) {
      const validatedHostelIds = await validateOrgHostelIds(orgIdStr, data.hostelIds);
      staff.hostelIds = validatedHostelIds;
    }

    if (data.name !== undefined) staff.name = data.name;
    if (data.email !== undefined) staff.email = data.email;
    if (data.role !== undefined) staff.role = data.role;
    if (data.active !== undefined) staff.active = data.active;

    await staff.save();
    await staff.populate("hostelIds", "name code");

    await logAudit({
      orgId: orgIdStr,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "STAFF_UPDATED",
      entity: "user",
      entityId: staff._id.toString(),
      after: { name: staff.name, role: staff.role, active: staff.active, hostelIds: staff.hostelIds.map(String) },
    });

    res.json({
      staff: {
        id: staff._id,
        name: staff.name,
        phone: staff.phone,
        email: staff.email,
        role: staff.role,
        active: staff.active,
        hostelIds: staff.hostelIds,
      },
    });
  })
);

/* Deactivate staff (Owner only) */

router.post(
  "/staff/:staffId/deactivate",
  requireRoles("owner"),
  asyncHandler(async (req, res) => {
    const orgIdStr = req.auth!.orgId!;
    const staffId = String(req.params.staffId);

    if (!Types.ObjectId.isValid(staffId)) {
      res.status(400).json({ error: "Invalid staff id" });
      return;
    }

    const staff = await User.findOne({ _id: staffId, orgId: orgIdStr });
    if (!staff) {
      res.status(404).json({ error: "Staff member not found" });
      return;
    }

    if (staff.role === "owner") {
      const ownerCount = await User.countDocuments({ orgId: orgIdStr, role: "owner", active: true });
      if (ownerCount <= 1) {
        res.status(403).json({ error: "Cannot deactivate the only owner account." });
        return;
      }
    }

    staff.active = false;
    await staff.save();

    await logAudit({
      orgId: orgIdStr,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "STAFF_DEACTIVATED",
      entity: "user",
      entityId: staff._id.toString(),
      after: { active: false },
    });

    res.json({ message: "Staff member deactivated." });
  })
);

/* Reactivate staff (Owner only) */

router.post(
  "/staff/:staffId/reactivate",
  requireRoles("owner"),
  asyncHandler(async (req, res) => {
    const orgIdStr = req.auth!.orgId!;
    const staffId = String(req.params.staffId);

    if (!Types.ObjectId.isValid(staffId)) {
      res.status(400).json({ error: "Invalid staff id" });
      return;
    }

    const staff = await User.findOne({ _id: staffId, orgId: orgIdStr });
    if (!staff) {
      res.status(404).json({ error: "Staff member not found" });
      return;
    }

    staff.active = true;
    await staff.save();

    await logAudit({
      orgId: orgIdStr,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "STAFF_REACTIVATED",
      entity: "user",
      entityId: staff._id.toString(),
      after: { active: true },
    });

    res.json({ message: "Staff member reactivated." });
  })
);

export { router, publicRouter };