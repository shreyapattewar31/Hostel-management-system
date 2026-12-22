import { Router } from "express";
import { z } from "zod";
import { Bed, Enquiry, Hostel } from "../models";
import { asyncHandler } from "../utils/helpers";
import { rupeesToPaise } from "../utils/billingRules";

const router = Router();

/* Public hostel info for shareable enquiry form (RES-1) */
router.get(
  "/hostels/:hostelId",
  asyncHandler(async (req, res) => {
    const hostel = await Hostel.findOne({ _id: req.params.hostelId, deleted: false })
      .select("name code address city type")
      .lean();
    if (!hostel) {
      res.status(404).json({ error: "Hostel not found" });
      return;
    }
    const vacantBeds = await Bed.countDocuments({ hostelId: hostel._id, status: "vacant" });
    res.json({ hostel, vacantBeds });
  })
);

/* Public enquiry submission from shareable link (no auth required) */
router.post(
  "/enquiries/:hostelId",
  asyncHandler(async (req, res) => {
    const schema = z.object({
      name: z.string().min(2),
      phone: z.string().min(8),
      email: z.string().email().optional().or(z.literal("")),
      preferredSharing: z.number().int().min(1).max(8).optional(),
      budgetRupees: z.number().optional(),
      notes: z.string().optional(),
    });
    const data = schema.parse(req.body);
    const hostel = await Hostel.findOne({ _id: req.params.hostelId, deleted: false }).lean();
    if (!hostel) {
      res.status(404).json({ error: "Hostel not found" });
      return;
    }

    const vacantBeds = await Bed.countDocuments({ hostelId: hostel._id, status: "vacant" });
    const enquiry = await Enquiry.create({
      orgId: hostel.orgId,
      hostelId: hostel._id,
      name: data.name,
      phone: data.phone,
      email: data.email || undefined,
      source: "shareable_form",
      preferredSharing: data.preferredSharing,
      budgetPaise: data.budgetRupees ? rupeesToPaise(data.budgetRupees) : undefined,
      status: vacantBeds > 0 ? "new" : "waitlisted",
      notes: data.notes,
    });

    res.status(201).json({
      enquiryId: enquiry._id,
      status: enquiry.status,
      message:
        vacantBeds > 0
          ? "Thank you! Our warden will contact you shortly."
          : "All beds are currently full. You have been added to our waiting list.",
    });
  })
);

export default router;
