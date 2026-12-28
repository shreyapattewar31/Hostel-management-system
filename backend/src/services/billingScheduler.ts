import { Types } from "mongoose";
import {
  Hostel,
  Organisation,
  Invoice,
  Allotment,
  Resident,
  Reminder,
} from "../models";
import { generateMonthlyInvoices } from "./invoiceGenerator";
import { createEmailService } from "../services/emailService";
import { createWhatsAppService } from "../services/whatsappService";

interface SchedulerResult {
  generatedInvoices: number;
  remindersSent: number;
  remindersFailed: number;
  remindersSkipped: number;
}

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function addDays(d: Date, days: number): Date {
  const copy = new Date(d);
  copy.setDate(copy.getDate() + days);
  return copy;
}

export async function runBillingScheduler(now: Date = new Date()): Promise<SchedulerResult> {
  const result: SchedulerResult = {
    generatedInvoices: 0,
    remindersSent: 0,
    remindersFailed: 0,
    remindersSkipped: 0,
  };

  const period = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;

  const hostels = await Hostel.find({ deleted: false }).lean();
  const orgIds = [...new Set(hostels.map((h) => h.orgId.toString()))];
  const orgs = await Organisation.find({ _id: { $in: orgIds } }).lean();
  const orgMap = new Map(orgs.map((o) => [o._id.toString(), o]));

  for (const hostel of hostels) {
    const org = orgMap.get(hostel.orgId.toString());
    if (!org) continue;
    if (["suspended", "cancelled"].includes(org.subscriptionStatus)) continue;
    const invoiceDay = hostel.billingSettings.invoiceDay || 1;
    if (now.getDate() < invoiceDay) continue;

    try {
      const r = await generateMonthlyInvoices({
        orgId: hostel.orgId,
        hostelId: hostel._id,
        period,
        preview: false,
        actor: null,
      });
      result.generatedInvoices += r.createdCount;
    } catch (err) {
      console.error("[billingScheduler] invoice generation failed", hostel._id.toString(), err);
    }
  }

  const invoices = await Invoice.find({ status: { $in: ["unpaid", "partial"] } })
    .populate("residentId", "name phone email")
    .populate("hostelId", "billingSettings name")
    .lean();

  const emailService = createEmailService();
  const whatsappService = createWhatsAppService();

  for (const invoice of invoices) {
    const resident = invoice.residentId as unknown as { _id: Types.ObjectId; name: string; phone: string; email?: string };
    const hostel = invoice.hostelId as unknown as { _id: Types.ObjectId; billingSettings: { reminderDaysBefore: number[]; reminderDaysAfter: number[] } };
    if (!resident || !hostel?.billingSettings) continue;

    const dueAt = new Date(invoice.dueAt);
    const beforeDays = hostel.billingSettings.reminderDaysBefore || [];
    const afterDays = hostel.billingSettings.reminderDaysAfter || [];

    const reminderJobs: Array<{ type: "before" | "on_due" | "after"; day: number; date: Date }> = [];
    for (const d of beforeDays) {
      const scheduled = addDays(dueAt, -d);
      if (startOfDay(scheduled) <= startOfDay(now) && startOfDay(now) < startOfDay(dueAt)) {
        reminderJobs.push({ type: "before", day: d, date: scheduled });
      }
    }
    if (startOfDay(now) === startOfDay(dueAt)) {
      reminderJobs.push({ type: "on_due", day: 0, date: dueAt });
    }
    for (const d of afterDays) {
      const scheduled = addDays(dueAt, d);
      if (startOfDay(scheduled) <= startOfDay(now)) {
        reminderJobs.push({ type: "after", day: d, date: scheduled });
      }
    }

    for (const job of reminderJobs) {
      const key = `${invoice._id.toString()}-${job.type}-${job.day}`;
      const existing = await Reminder.findOne({ key }).lean();
      if (existing) continue;

      const channel = resident.email ? "email" : resident.phone ? "whatsapp" : "sms";
      const subject = `Rent reminder: invoice ${invoice.invoiceNumber}`;
      const text = `Hi ${resident.name}, your hostel rent invoice ${invoice.invoiceNumber} for ${invoice.period} is due on ${dueAt.toLocaleDateString("en-IN")}. Amount due: ₹${(Math.max(0, invoice.totalPaise + (invoice.lateFeePaise || 0) - (invoice.paidPaise || 0)) / 100).toFixed(2)}.`;

      let delivery: { success: boolean; messageId?: string; error?: string } = { success: false, error: "No contact channel" };
      if (channel === "email" && resident.email) {
        delivery = await emailService.sendReminder({
          email: resident.email,
          name: resident.name,
          subject,
          text,
        });
      } else if (resident.phone) {
        delivery = await whatsappService.sendTextMessage({ phone: resident.phone, text });
      }

      try {
        await Reminder.create({
          orgId: invoice.orgId,
          hostelId: invoice.hostelId,
          residentId: resident._id,
          invoiceId: invoice._id,
          reminderType: job.type,
          scheduledFor: job.date,
          sentAt: delivery.success ? new Date() : undefined,
          status: channel === "email" || resident.phone ? (delivery.success ? "sent" : "failed") : "skipped",
          channel,
          messageId: delivery.messageId,
          error: delivery.error,
          key,
        });
        if (delivery.success) result.remindersSent++;
        else if (channel === "email" || resident.phone) result.remindersFailed++;
        else result.remindersSkipped++;
      } catch (err: unknown) {
        if ((err as { code?: number })?.code === 11000) continue;
        console.error("[billingScheduler] reminder create failed", key, err);
      }
    }
  }

  return result;
}

export function startBillingScheduler(): void {
  if (process.env.NODE_ENV === "test") return;
  const run = () => {
    runBillingScheduler(new Date())
      .then((r) => {
        if (r.generatedInvoices || r.remindersSent || r.remindersFailed) {
          console.log("[billingScheduler]", r);
        }
      })
      .catch((err) => console.error("[billingScheduler] run failed", err));
  };
  run();
  setInterval(run, 60 * 60 * 1000);
}