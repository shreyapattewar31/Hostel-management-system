import { Router } from "express";
import bcrypt from "bcryptjs";
import { Types } from "mongoose";
import { z } from "zod";
import { Allotment, Bed, Hostel, Organisation, Plan, Resident, Room, User } from "../models";
import { getOrgFilter, requireAuth, requireRoles } from "../middleware/auth";
import { asyncHandler } from "../utils/helpers";
import { logAudit } from "../utils/audit";
import { rupeesToPaise } from "../utils/billingRules";

const router = Router();
router.use(requireAuth);

/* Helper to check SaaS plan bed limit (Page 8: warn at 90%, block at 100%) */
async function checkBedLimit(orgId: string, additionalBeds: number) {
  const org = await Organisation.findById(orgId).populate("planId").lean();
  const plan = org?.planId as unknown as { bedLimit: number; name: string } | undefined;
  const currentBeds = await Bed.countDocuments({ orgId: new Types.ObjectId(orgId) });
  const limit = plan?.bedLimit ?? 50;
  const after = currentBeds + additionalBeds;
  return {
    currentBeds,
    limit,
    planName: plan?.name ?? "Trial",
    percentUsed: Math.round((currentBeds / limit) * 100),
    allowed: after <= limit,
    warning: after / limit >= 0.9,
  };
}

/* Hostels list */
router.get(
  "/hostels",
  asyncHandler(async (req, res) => {
    const filter = getOrgFilter(req);
    const query: Record<string, unknown> = { orgId: filter.orgId, deleted: false };
    if (filter.hostelId) {
      query._id = filter.hostelId;
    }
    const hostels = await Hostel.find(query).sort({ createdAt: 1 }).lean();

    const enriched = await Promise.all(
      hostels.map(async (h) => {
        const [totalBeds, occupied, onNotice, reserved, vacant, maintenance] = await Promise.all([
          Bed.countDocuments({ hostelId: h._id }),
          Bed.countDocuments({ hostelId: h._id, status: "occupied" }),
          Bed.countDocuments({ hostelId: h._id, status: "on_notice" }),
          Bed.countDocuments({ hostelId: h._id, status: "reserved" }),
          Bed.countDocuments({ hostelId: h._id, status: "vacant" }),
          Bed.countDocuments({ hostelId: h._id, status: "maintenance" }),
        ]);
        return {
          ...h,
          bedStats: { totalBeds, occupied, onNotice, reserved, vacant, maintenance },
        };
      })
    );

    const orgId = req.auth!.orgId;
    const planUsage = orgId ? await checkBedLimit(orgId, 0) : null;

    res.json({ hostels: enriched, planUsage });
  })
);

/* ORG-2: Create hostel (Owner only) */
router.post(
  "/hostels",
  requireRoles("owner"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      name: z.string().min(2),
      code: z.string().min(2).max(8),
      address: z.string().min(2),
      city: z.string().min(2),
      type: z.enum(["boys", "girls", "coed"]).default("coed"),
      curfewTime: z.string().default("22:30"),
    });
    const data = schema.parse(req.body);
    const orgId = new Types.ObjectId(req.auth!.orgId!);

    const org = await Organisation.findById(orgId).populate("planId").lean();
    const plan = org?.planId as unknown as { hostelLimit: number; name: string } | undefined;
    const currentCount = await Hostel.countDocuments({ orgId, deleted: false });
    if (plan && plan.hostelLimit !== -1 && currentCount >= plan.hostelLimit) {
      res.status(403).json({
        error: `Plan limit reached: ${plan.name} allows up to ${plan.hostelLimit} hostel(s). Please upgrade.`,
      });
      return;
    }

    const hostel = await Hostel.create({
      orgId,
      ...data,
      code: data.code.toUpperCase(),
    });

    await logAudit({
      orgId,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "HOSTEL_CREATED",
      entity: "hostel",
      entityId: hostel._id.toString(),
      after: { name: hostel.name, code: hostel.code },
    });

    res.status(201).json({ hostel });
  })
);

/* Update hostel billing settings */
router.patch(
  "/hostels/:id",
  requireRoles("owner"),
  asyncHandler(async (req, res) => {
    const filter = getOrgFilter(req);
    const hostel = await Hostel.findOneAndUpdate(
      { _id: req.params.id, orgId: filter.orgId },
      { $set: req.body },
      { new: true }
    );
    if (!hostel) {
      res.status(404).json({ error: "Hostel not found" });
      return;
    }
    res.json({ hostel });
  })
);

/* ORG-2: Staff list & invite */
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

router.post(
  "/staff",
  requireRoles("owner"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      name: z.string().min(2),
      phone: z.string().min(8).max(15),
      email: z.string().email().optional(),
      role: z.enum(["warden", "accountant", "guard"]),
      hostelIds: z.array(z.string()).min(1),
      password: z.string().min(6).default("Staff@123"),
    });
    const data = schema.parse(req.body);
    const passwordHash = await bcrypt.hash(data.password, 10);

    const user = await User.create({
      orgId: new Types.ObjectId(req.auth!.orgId!),
      name: data.name,
      phone: data.phone,
      email: data.email,
      passwordHash,
      role: data.role,
      hostelIds: data.hostelIds.map((id) => new Types.ObjectId(id)),
    });

    await logAudit({
      orgId: req.auth!.orgId,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "STAFF_INVITED",
      entity: "user",
      entityId: user._id.toString(),
      after: { name: user.name, role: user.role, phone: user.phone },
    });

    res.status(201).json({
      staff: {
        _id: user._id,
        name: user.name,
        phone: user.phone,
        role: user.role,
        hostelIds: user.hostelIds,
      },
    });
  })
);

/* BED-2: Colour-coded Bed Map (grouped by floor -> room -> beds) */
router.get(
  "/bed-map",
  asyncHandler(async (req, res) => {
    const hostelId = req.query.hostelId as string | undefined;
    const filter = getOrgFilter(req, hostelId);

    const rooms = await Room.find(filter).sort({ floor: 1, number: 1 }).lean();
    const beds = await Bed.find(filter)
      .populate("currentResidentId", "name phone status intendedMoveOutAt")
      .sort({ label: 1 })
      .lean();

    const bedsByRoom = new Map<string, typeof beds>();
    for (const b of beds) {
      const key = b.roomId.toString();
      const arr = bedsByRoom.get(key) || [];
      arr.push(b);
      bedsByRoom.set(key, arr);
    }

    const floorMap = new Map<number, Array<Record<string, unknown>>>();
    for (const r of rooms) {
      const floorRooms = floorMap.get(r.floor) || [];
      floorRooms.push({ ...r, beds: bedsByRoom.get(r._id.toString()) || [] });
      floorMap.set(r.floor, floorRooms);
    }

    const floors = Array.from(floorMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([floor, floorRooms]) => ({ floor, rooms: floorRooms }));

    const stats = {
      total: beds.length,
      vacant: beds.filter((b) => b.status === "vacant").length,
      reserved: beds.filter((b) => b.status === "reserved").length,
      occupied: beds.filter((b) => b.status === "occupied").length,
      on_notice: beds.filter((b) => b.status === "on_notice").length,
      maintenance: beds.filter((b) => b.status === "maintenance").length,
    };

    const planUsage = req.auth!.orgId ? await checkBedLimit(req.auth!.orgId, 0) : null;
    res.json({ floors, stats, planUsage });
  })
);

/* BED-1: Bulk create rooms and beds */
router.post(
  "/rooms/bulk",
  requireRoles("owner", "warden"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      hostelId: z.string(),
      rooms: z
        .array(
          z.object({
            floor: z.number().int(),
            number: z.string().min(1),
            sharing: z.number().int().min(1).max(12),
            baseRentRupees: z.number().positive(),
            hasAc: z.boolean().default(false),
            amenities: z.array(z.string()).default(["WiFi"]),
          })
        )
        .min(1),
    });
    const data = schema.parse(req.body);
    const totalNewBeds = data.rooms.reduce((s, r) => s + r.sharing, 0);
    const limitCheck = await checkBedLimit(req.auth!.orgId!, totalNewBeds);
    if (!limitCheck.allowed) {
      res.status(403).json({
        error: `Bed limit exceeded! Plan "${limitCheck.planName}" allows ${limitCheck.limit} beds (currently ${limitCheck.currentBeds}).`,
      });
      return;
    }

    const orgId = new Types.ObjectId(req.auth!.orgId!);
    const hostelId = new Types.ObjectId(data.hostelId);
    const labels = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L"];
    const created: Array<{ roomNumber: string; bedsCreated: number }> = [];

    for (const r of data.rooms) {
      const room = await Room.create({
        orgId,
        hostelId,
        floor: r.floor,
        number: r.number,
        sharing: r.sharing,
        baseRentPaise: rupeesToPaise(r.baseRentRupees),
        hasAc: r.hasAc,
        amenities: r.amenities,
      });

      await Bed.insertMany(
        labels.slice(0, r.sharing).map((label) => ({
          orgId,
          hostelId,
          roomId: room._id,
          label,
          status: "vacant",
        }))
      );
      created.push({ roomNumber: room.number, bedsCreated: r.sharing });
    }

    await logAudit({
      orgId,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "ROOMS_BULK_CREATED",
      entity: "room",
      after: { count: created.length, totalNewBeds },
    });

    res.status(201).json({ created, warning: limitCheck.warning ? "Approaching 90% of bed limit" : undefined });
  })
);

/* Update bed status (e.g., toggle maintenance) */
router.patch(
  "/beds/:id/status",
  requireRoles("owner", "warden"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      status: z.enum(["vacant", "maintenance"]),
    });
    const { status } = schema.parse(req.body);
    const filter = getOrgFilter(req);
    const bed = await Bed.findOne({ _id: req.params.id, ...filter });
    if (!bed) {
      res.status(404).json({ error: "Bed not found" });
      return;
    }
    if (bed.status === "occupied" || bed.status === "on_notice") {
      res.status(409).json({ error: "Cannot change status of an occupied bed directly. Use transfer or move-out." });
      return;
    }
    bed.status = status;
    await bed.save();
    res.json({ bed });
  })
);

/* BED-4: Transfer resident to another bed (keeps allotment history & adjusts rent) */
router.post(
  "/beds/transfer",
  requireRoles("owner", "warden"),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      residentId: z.string(),
      targetBedId: z.string(),
      reason: z.string().default("Room change request"),
    });
    const data = schema.parse(req.body);
    const filter = getOrgFilter(req);

    const resident = await Resident.findOne({ _id: data.residentId, orgId: filter.orgId });
    const targetBed = await Bed.findOne({ _id: data.targetBedId, orgId: filter.orgId });
    if (!resident || !targetBed) {
      res.status(404).json({ error: "Resident or target bed not found" });
      return;
    }
    if (targetBed.status !== "vacant") {
      res.status(409).json({ error: "Target bed is not vacant" });
      return;
    }

    const targetRoom = await Room.findById(targetBed.roomId).lean();
    if (!targetRoom) {
      res.status(404).json({ error: "Target room not found" });
      return;
    }

    const now = new Date();
    const oldBedId = resident.currentBedId;

    // Close existing active allotment
    await Allotment.updateMany(
      { residentId: resident._id, status: "active" },
      { $set: { status: "transferred", to: now, transferReason: data.reason } }
    );

    if (oldBedId) {
      await Bed.findByIdAndUpdate(oldBedId, {
        status: "vacant",
        $unset: { currentResidentId: "" },
      });
    }

    // Create new active allotment (enforced unique on bedId while active)
    const newAllotment = await Allotment.create({
      orgId: resident.orgId,
      hostelId: targetBed.hostelId,
      residentId: resident._id,
      bedId: targetBed._id,
      roomId: targetRoom._id,
      rentPaise: targetBed.rentOverridePaise ?? targetRoom.baseRentPaise,
      from: now,
      status: "active",
    });

    await Bed.findByIdAndUpdate(targetBed._id, {
      status: resident.status === "on_notice" ? "on_notice" : "occupied",
      currentResidentId: resident._id,
    });

    resident.currentBedId = targetBed._id;
    resident.currentRoomId = targetRoom._id;
    resident.hostelId = targetBed.hostelId;
    await resident.save();

    await logAudit({
      orgId: req.auth!.orgId,
      userId: req.auth!.userId,
      userName: req.auth!.name,
      action: "BED_TRANSFERRED",
      entity: "allotment",
      entityId: newAllotment._id.toString(),
      before: { bedId: oldBedId?.toString() },
      after: { bedId: targetBed._id.toString(), room: targetRoom.number, rentPaise: newAllotment.rentPaise },
    });

    res.json({ allotment: newAllotment, message: "Resident transferred successfully" });
  })
);

/* Available plans for owner subscription view */
router.get(
  "/plans",
  asyncHandler(async (_req, res) => {
    const plans = await Plan.find({ active: true }).sort({ priceMonthlyPaise: 1 }).lean();
    res.json({ plans });
  })
);

export default router;
