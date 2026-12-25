import { Router } from "express";
import bcrypt from "bcryptjs";
import { Types } from "mongoose";
import { z } from "zod";
import crypto from "crypto";
import { Organisation, User, StaffInvitation } from "../models";
import { requireAuth, requireRoles, validateOrgHostelIds, getOrgFilter } from "../middleware/auth";
import { asyncHandler } from "../utils/helpers";
import { logAudit } from "../utils/audit";
import { createSmsProvider } from "../services/smsProvider";
import { rateLimitMiddleware, extractClientIp } from "../services/rateLimiter";

const router = Router();
const publicRouter = Router();

function hashInviteToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken.trim()).digest("hex");
}

const inviteAcceptLimiter = rateLimitMiddleware(
  (req) => `invite-accept:ip:${extractClientIp(req)}`,
  20,
  15 * 60 * 1000,
  "Too many invitation acceptance attempts. Please try again later."
);

const inviteVerifyLimiter = rateLimitMiddleware(
  (req) => `invite-verify:ip:${extractClientIp(req)}`,
  30,
  15 * 60 * 1000,
  "Too many invitation verification attempts. Please try again later."
);

/* ------------------------------------------------------------------ */
/* Public invitation verification & acceptance — NO AUTH REQUIRED     */
/* ------------------------------------------------------------------ */

publicRouter.get(
  "/staff/invite/verify",
  inviteVerifyLimiter,
  asyncHandler(async (req, res) => {
    const token = typeof req.query.token === "string" ? req.query.token.trim() : "";
    if (!token) {
      res.status(400).json({ error: "Invitation token is required." });
      return;
    }

    const tokenHash = hashInviteToken(token);
    const invitation = await StaffInvitation.findOne({ tokenHash, accepted: false })
      .populate("orgId", "name subscriptionStatus")
      .populate("hostelIds", "name code")
      .lean();

    if (!invitation) {
      res.status(404).json({ error: "Invitation not found or already accepted." });
      return;
    }

    if (invitation.expiresAt < new Date()) {
      res.status(410).json({ error: "Invitation has expired. Please request a new invitation." });
      return;
    }

    const orgDoc = invitation.orgId as unknown as { _id: Types.ObjectId; name: string; subscriptionStatus: string };
    if (!orgDoc || orgDoc.subscriptionStatus === "suspended") {
      res.status(403).json({ error: "Organisation is suspended. Cannot accept invitation." });
      return;
    }

    res.json({
      invitation: {
        name: invitation.name,
        email: invitation.email,
        phone: invitation.phone,
        role: invitation.role,
        organisationName: orgDoc.name,
        hostels: invitation.hostelIds,
        expiresAt: invitation.expiresAt,
      },
    });
  })
);

publicRouter.post(
  "/staff/invite/accept",
  inviteAcceptLimiter,
  asyncHandler(async (req, res) => {
    const schema = z.object({
      token: z.string().trim().min(1),
      password: z.string().min(8, "Password must be at least 8 characters"),
    });
    const { token, password } = schema.parse(req.body);

    const tokenHash = hashInviteToken(token);
    const invitation = await StaffInvitation.findOne({
      tokenHash,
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

    // Check org exists and is not suspended (extract _id properly from populated doc)
    const orgDoc = invitation.orgId as unknown as { _id: Types.ObjectId; subscriptionStatus: string; name: string };
    if (!orgDoc || !orgDoc._id) {
      res.status(404).json({ error: "Organisation not found." });
      return;
    }
    if (orgDoc.subscriptionStatus === "suspended" || orgDoc.subscriptionStatus === "read_only") {
      res.status(403).json({ error: "Organisation is suspended. Cannot accept invitation." });
      return;
    }

    // Check phone not already registered in this organisation
    const existingUser = await User.findOne({
      orgId: orgDoc._id,
      phone: invitation.phone,
    });
    if (existingUser) {
      res.status(409).json({ error: "An account with this phone number already exists in this organisation." });
      return;
    }

    const passwordHash = await bcrypt.hash(password, 10);

    // Atomically mark invitation as accepted (single-use) before creating user
    const claimed = await StaffInvitation.findOneAndUpdate(
      { _id: invitation._id, accepted: false },
      { $set: { accepted: true, usedAt: new Date() } },
      { new: true }
    );
    if (!claimed) {
      res.status(404).json({ error: "Invitation not found or already accepted." });
      return;
    }

    let user;
    try {
      user = await User.create({
        orgId: orgDoc._id,
        name: invitation.name,
        phone: invitation.phone,
        email: invitation.email,
        passwordHash,
        role: invitation.role,
        hostelIds: invitation.hostelIds,
        active: true,
        tokenVersion: 0,
      });
    } catch (err) {
      // Roll back claimed flag if user creation fails
      await StaffInvitation.findByIdAndUpdate(invitation._id, {
        $set: { accepted: false },
        $unset: { usedAt: "" },
      });
      throw err;
    }

    await logAudit({
      orgId: orgDoc._id,
      userId: user._id.toString(),
      userName: user.name,
      action: "STAFF_INVITE_ACCEPTED",
      entity: "user",
      entityId: user._id.toString(),
      after: {
        name: user.name,
        role: user.role,
        phone: user.phone,
        hostelIds: invitation.hostelIds.map(String),
      },
    });

    res.status(201).json({
      message: "Account activated successfully.",
      user: {
        id: user._id,
        name: user.name,
        phone: user.phone,
        email: user.email,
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

/* Invite staff (Owner only) — stores SHA-256 hashed single-use token */
router.post(
  "/staff/invite",
  requireRoles("owner"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      name: z.string().trim().min(2).max(100),
      email: z.string().trim().email(),
      phone: z.string().trim().regex(/^\+?[0-9]{10,15}$/, "Enter a valid mobile number"),
      role: z.enum(["warden", "accountant", "guard"]),
      hostelIds: z.array(z.string()).min(1),
    });
    const data = schema.parse(req.body);
    const orgIdStr = req.auth!.orgId!;
    const orgObjId = new Types.ObjectId(orgIdStr);
    const normalizedEmail = data.email.toLowerCase();
    const validatedHostelIds = await validateOrgHostelIds(orgIdStr, data.hostelIds);

    // Check for existing pending non-expired invitation for same email+org
    const existing = await StaffInvitation.findOne({
      orgId: orgObjId,
      email: normalizedEmail,
      accepted: false,
    });
    if (existing) {
      if (existing.expiresAt > new Date()) {
        res.status(409).json({ error: "A pending invitation already exists for this email." });
        return;
      }
      // Clean up expired invite so owner can re-invite
      await StaffInvitation.findByIdAndDelete(existing._id);
    }

    // Prevent inviting an already-registered user in this org
    const existingUser = await User.findOne({
      orgId: orgObjId,
      phone: data.phone,
    });
    if (existingUser) {
      res.status(409).json({ error: "An account with this phone already exists in this organisation." });
      return;
    }

    const rawToken = crypto.randomBytes(32).toString("hex");
    const tokenHash = hashInviteToken(rawToken);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60000); // 7 days

    const invitation = await StaffInvitation.create({
      orgId: orgObjId,
      hostelIds: validatedHostelIds,
      email: normalizedEmail,
      phone: data.phone,
      name: data.name,
      role: data.role,
      tokenHash,
      accepted: false,
      expiresAt,
      invitedBy: new Types.ObjectId(req.auth!.userId),
    });

    // Send invitation via SMS provider (mock in dev/test; MSG91 stays inactive until approved)
    const sms = createSmsProvider();
    let smsDelivered = false;
    try {
      await sms.sendOtp(data.phone, rawToken, "invitation");
      smsDelivered = true;
    } catch (err) {
      // Do not fail invitation creation if SMS fails; admin can resend
      console.error("[staff:invite] SMS delivery failed:", err instanceof Error ? err.message : err);
    }

    await logAudit({
      orgId: orgObjId,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "STAFF_INVITED",
      entity: "staffInvitation",
      entityId: invitation._id.toString(),
      after: {
        name: invitation.name,
        email: invitation.email,
        role: invitation.role,
        hostelIds: validatedHostelIds.map(String),
      },
    });

    res.status(201).json({
      invitation: {
        id: invitation._id,
        name: invitation.name,
        email: invitation.email,
        phone: invitation.phone,
        role: invitation.role,
        expiresAt: invitation.expiresAt,
        status: "pending",
      },
      message: smsDelivered
        ? `Invitation created and queued via ${sms.name} SMS provider.`
        : "Invitation created, but SMS delivery failed. You can resend it.",
    });
  })
);

/* List pending invitations (Owner only) — never exposes token or tokenHash */
router.get(
  "/staff/invitations",
  requireRoles("owner"),
  asyncHandler(async (req, res) => {
    const orgIdStr = req.auth!.orgId!;
    const invitations = await StaffInvitation.find({
      orgId: new Types.ObjectId(orgIdStr),
      accepted: false,
    })
      .select("-tokenHash")
      .populate("hostelIds", "name code")
      .sort({ createdAt: -1 })
      .lean();

    const now = Date.now();
    res.json({
      invitations: invitations.map((inv) => ({
        ...inv,
        isExpired: new Date(inv.expiresAt).getTime() < now,
      })),
    });
  })
);

/* Resend invitation (Owner only) — rotates token & extends expiry */
router.post(
  "/staff/invitations/:invitationId/resend",
  requireRoles("owner"),
  asyncHandler(async (req, res) => {
    const invitationId = String(req.params.invitationId);
    if (!Types.ObjectId.isValid(invitationId)) {
      res.status(400).json({ error: "Invalid invitation id." });
      return;
    }
    const orgIdStr = req.auth!.orgId!;

    const invitation = await StaffInvitation.findOne({
      _id: invitationId,
      orgId: new Types.ObjectId(orgIdStr),
      accepted: false,
    });
    if (!invitation) {
      res.status(404).json({ error: "Invitation not found or already accepted." });
      return;
    }

    // Rotate token so previously leaked/expired tokens stop working
    const freshToken = crypto.randomBytes(32).toString("hex");
    invitation.tokenHash = hashInviteToken(freshToken);
    invitation.expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60000);
    await invitation.save();

    const sms = createSmsProvider();
    try {
      await sms.sendOtp(invitation.phone, freshToken, "invitation");
    } catch {
      res.status(502).json({
        error: "Invitation extended and rotated, but SMS delivery failed. Please try resending.",
      });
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
    const invitationId = String(req.params.invitationId);
    if (!Types.ObjectId.isValid(invitationId)) {
      res.status(400).json({ error: "Invalid invitation id." });
      return;
    }
    const orgIdStr = req.auth!.orgId!;

    const invitation = await StaffInvitation.findOneAndDelete({
      _id: invitationId,
      orgId: new Types.ObjectId(orgIdStr),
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

/* List staff (Owner sees all org staff; Warden/Accountant see only staff in assigned hostels) */
router.get(
  "/staff",
  requireRoles("owner", "warden", "accountant"),
  asyncHandler(async (req, res) => {
    const filter = getOrgFilter(req);
    const query: Record<string, unknown> = {
      orgId: filter.orgId,
      role: { $ne: "resident" },
    };

    if (req.auth!.role !== "owner" && filter.hostelId) {
      query.hostelIds = filter.hostelId;
    }

    const staff = await User.find(query)
      .populate("hostelIds", "name code")
      .select("-passwordHash -tokenVersion")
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
    const schema = z
      .object({
        name: z.string().trim().min(2).max(100).optional(),
        email: z.string().trim().email().optional(),
        role: z.enum(["warden", "accountant", "guard"]).optional(),
        hostelIds: z.array(z.string()).min(1).optional(),
        active: z.boolean().optional(),
      })
      .strict();

    const data = schema.parse(req.body);
    const orgIdStr = req.auth!.orgId!;
    const staffId = String(req.params.staffId);

    if (!Types.ObjectId.isValid(staffId)) {
      res.status(400).json({ error: "Invalid staff id" });
      return;
    }

    const staff = await User.findOne({
      _id: staffId,
      orgId: new Types.ObjectId(orgIdStr),
      role: { $ne: "resident" },
    });
    if (!staff) {
      res.status(404).json({ error: "Staff member not found" });
      return;
    }

    // Prevent deactivating or demoting the last active owner
    if (staff.role === "owner" && (data.active === false || data.role !== undefined)) {
      const ownerCount = await User.countDocuments({
        orgId: new Types.ObjectId(orgIdStr),
        role: "owner",
        active: true,
      });
      if (ownerCount <= 1) {
        res.status(403).json({ error: "Cannot deactivate or demote the only owner account." });
        return;
      }
    }

    let revokeSessions = false;

    if (data.hostelIds !== undefined) {
      const validatedHostelIds = await validateOrgHostelIds(orgIdStr, data.hostelIds);
      staff.hostelIds = validatedHostelIds;
      revokeSessions = true;
    }

    if (data.name !== undefined) staff.name = data.name;
    if (data.email !== undefined) staff.email = data.email.toLowerCase();
    if (data.role !== undefined && data.role !== staff.role) {
      staff.role = data.role;
      revokeSessions = true;
    }
    if (data.active !== undefined && data.active !== staff.active) {
      staff.active = data.active;
      staff.deactivatedAt = data.active ? undefined : new Date();
      revokeSessions = true;
    }

    if (revokeSessions) {
      staff.tokenVersion = (staff.tokenVersion ?? 0) + 1;
    }

    await staff.save();
    await staff.populate("hostelIds", "name code");

    await logAudit({
      orgId: orgIdStr,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "STAFF_UPDATED",
      entity: "user",
      entityId: staff._id.toString(),
      after: {
        name: staff.name,
        role: staff.role,
        active: staff.active,
        sessionsRevoked: revokeSessions,
        hostelIds: staff.hostelIds.map((h) => String((h as unknown as { _id?: Types.ObjectId })._id ?? h)),
      },
    });

    res.json({
      staff: {
        _id: staff._id,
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

/* Deactivate staff (Owner only) — revokes all existing sessions immediately */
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

    const staff = await User.findOne({
      _id: staffId,
      orgId: new Types.ObjectId(orgIdStr),
      role: { $ne: "resident" },
    });
    if (!staff) {
      res.status(404).json({ error: "Staff member not found" });
      return;
    }

    if (staff.role === "owner") {
      const ownerCount = await User.countDocuments({
        orgId: new Types.ObjectId(orgIdStr),
        role: "owner",
        active: true,
      });
      if (ownerCount <= 1) {
        res.status(403).json({ error: "Cannot deactivate the only owner account." });
        return;
      }
    }

    staff.active = false;
    staff.deactivatedAt = new Date();
    staff.tokenVersion = (staff.tokenVersion ?? 0) + 1;
    await staff.save();

    await logAudit({
      orgId: orgIdStr,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "STAFF_DEACTIVATED",
      entity: "user",
      entityId: staff._id.toString(),
      after: { active: false, sessionsRevoked: true },
    });

    res.json({ message: "Staff member deactivated and active sessions revoked." });
  })
);

/* Reactivate staff (Owner only) — keeps tokenVersion incremented so old tokens stay invalid */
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

    const staff = await User.findOne({
      _id: staffId,
      orgId: new Types.ObjectId(orgIdStr),
      role: { $ne: "resident" },
    });
    if (!staff) {
      res.status(404).json({ error: "Staff member not found" });
      return;
    }

    staff.active = true;
    staff.deactivatedAt = undefined;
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

    res.json({ message: "Staff member reactivated. They will need to sign in again." });
  })
);

export { router, publicRouter, hashInviteToken };
