"use client";

import { useEffect, useRef, useState } from "react";
import { AlertCircle, Bell, Calendar, CreditCard, QrCode, Utensils } from "lucide-react";
import { apiFetch, formatDate, formatINR, formatDateTime, AuthUser } from "@/lib/api";

declare global {
  interface Window {
    Razorpay?: any;
  }
}

interface Receipt {
  _id: string;
  receiptNumber: string;
  amountPaise: number;
  mode: string;
  paidAt: string;
  razorpayPaymentId?: string;
  razorpayOrderId?: string;
  status: string;
  allocations: Array<{ invoice?: { invoiceNumber: string; period: string; totalPaise: number; paidPaise: number; status: string } | null }>;
}

export function ResidentPortalView({ user }: { user: AuthUser }) {
  const [profile, setProfile] = useState<Record<string, unknown> | null>(null);
  const [invoices, setInvoices] = useState<Array<{ _id: string; invoiceNumber: string; period: string; totalPaise: number; paidPaise: number; status: string }>>([]);
  const [complaints, setComplaints] = useState<Array<{ _id: string; title: string; category: string; status: string }>>([]);
  const [leaves, setLeaves] = useState<Array<{ _id: string; from: string; to: string; reason: string; status: string }>>([]);
  const [notices, setNotices] = useState<Array<{ _id: string; title: string; body: string; createdAt: string }>>([]);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [msg, setMsg] = useState("");
  const [compTitle, setCompTitle] = useState("");
  const [compCat, setCompCat] = useState("wifi");
  const [leaveForm, setLeaveForm] = useState({ from: "", to: "", reason: "" });
  const [payingId, setPayingId] = useState<string | null>(null);
  const [paymentBusy, setPaymentBusy] = useState(false);
  const scriptPromise = useRef<Promise<void> | null>(null);

  const load = () => {
    Promise.all([
      apiFetch<{ residents: Array<Record<string, unknown>> }>("/residents"),
      apiFetch<{ invoices: typeof invoices }>("/invoices"),
      apiFetch<{ payments: Receipt[] }>("/payments"),
      apiFetch<{ complaints: typeof complaints }>("/complaints"),
      apiFetch<{ leaves: typeof leaves }>("/leaves"),
      apiFetch<{ notices: typeof notices }>("/notices"),
    ])
      .then(([r, i, p, c, l, n]) => {
        setProfile(r.residents?.[0] || null);
        setInvoices(i.invoices || []);
        setReceipts(p.payments || []);
        setComplaints(c.complaints || []);
        setLeaves(l.leaves || []);
        setNotices(n.notices || []);
      })
      .catch(console.error);
  };

  useEffect(() => {
    load();
  }, []);

  const hostelId = (profile?.hostelId as { _id?: string })?._id || user.hostelIds?.[0] || "";

  const loadRazorpayScript = () => {
    if (typeof window === "undefined") return Promise.reject(new Error("Razorpay Checkout requires a browser"));
    if (window.Razorpay) return Promise.resolve();
    if (!scriptPromise.current) {
      scriptPromise.current = new Promise((resolve, reject) => {
        const existing = document.querySelector<HTMLScriptElement>(
          'script[src="https://checkout.razorpay.com/v1/checkout.js"]'
        );
        if (existing) {
          existing.addEventListener("load", () => resolve(), { once: true });
          existing.addEventListener("error", () => reject(new Error("Could not load Razorpay Checkout")), { once: true });
          return;
        }
        const script = document.createElement("script");
        script.src = "https://checkout.razorpay.com/v1/checkout.js";
        script.async = true;
        script.onload = () => resolve();
        script.onerror = () => reject(new Error("Could not load Razorpay Checkout"));
        document.body.appendChild(script);
      });
    }
    return scriptPromise.current;
  };

  const payNow = async (inv: { _id: string; totalPaise: number; paidPaise: number }) => {
    if (paymentBusy) return;
    setPayingId(inv._id);
    setPaymentBusy(true);
    setMsg("Opening Razorpay Checkout...");
    try {
      await loadRazorpayScript();
      if (!window.Razorpay) throw new Error("Razorpay Checkout is unavailable");

      const order = await apiFetch<{
        orderId: string;
        amountPaise: number;
        currency: string;
        keyId: string;
        description: string;
        prefill: { name: string; contact: string; email?: string };
      }>("/payments/create-order", {
        method: "POST",
        body: JSON.stringify({ invoiceId: inv._id }),
      });

      const rzp = new window.Razorpay({
        key: order.keyId,
        order_id: order.orderId,
        amount: order.amountPaise,
        currency: order.currency,
        name: "Hostel Management",
        description: order.description,
        prefill: order.prefill,
        notes: { invoiceId: inv._id },
        theme: { color: "#4f46e5" },
        modal: {
          ondismiss: () => {
            setMsg("Payment cancelled or closed. No balance was updated.");
            setPayingId(null);
            setPaymentBusy(false);
          },
        },
        handler: async (response: any) => {
          setMsg("Verifying payment with server...");
          setPaymentBusy(true);
          try {
            const result = await apiFetch<{ receiptNumber: string }>("/payments/verify", {
              method: "POST",
              body: JSON.stringify({
                razorpay_order_id: response.razorpay_order_id,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature,
              }),
            });
            setMsg(`Payment successful. Receipt ${result.receiptNumber} issued.`);
            await load();
          } catch (err) {
            setMsg(err instanceof Error ? err.message : "Payment verification failed");
          } finally {
            setPayingId(null);
            setPaymentBusy(false);
          }
        },
      });

      rzp.on("payment.failed", () => {
        setMsg("Payment failed. No balance was updated.");
        setPayingId(null);
        setPaymentBusy(false);
      });
      rzp.open();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Could not start payment");
      setPayingId(null);
      setPaymentBusy(false);
    }
  };

  const raiseComplaint = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch("/complaints", {
        method: "POST",
        body: JSON.stringify({
          hostelId,
          title: compTitle,
          description: compTitle,
          category: compCat,
        }),
      });
      setCompTitle("");
      setMsg("Complaint raised successfully!");
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed");
    }
  };

  const requestLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch("/leaves", {
        method: "POST",
        body: JSON.stringify({ hostelId, ...leaveForm }),
      });
      setLeaveForm({ from: "", to: "", reason: "" });
      setMsg("Leave request submitted for warden approval.");
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed");
    }
  };

  const optOutMeal = async (meal: string) => {
    const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    try {
      await apiFetch("/menu/opt-out", {
        method: "POST",
        body: JSON.stringify({ hostelId, date: tomorrow, meal }),
      });
      setMsg(`Opted out of tomorrow's ${meal}.`);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Opt-out failed");
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      {msg && <div className="p-3 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-xl text-sm">{msg}</div>}

      {/* Digital QR Gate Pass */}
      <div className="bg-gradient-to-r from-indigo-600 to-indigo-800 rounded-2xl p-6 text-white flex flex-col sm:flex-row items-center justify-between gap-4 shadow-md">
        <div>
          <div className="text-indigo-200 text-xs uppercase font-semibold tracking-wider">Resident Gate Pass</div>
          <h2 className="text-2xl font-bold mt-1">{user.name}</h2>
          <p className="text-indigo-100 text-sm mt-1">
            Room {(profile?.currentRoomId as { number?: string })?.number || "—"} · Bed{" "}
            {(profile?.currentBedId as { label?: string })?.label || "—"}
          </p>
        </div>
        <div className="bg-white text-slate-900 rounded-xl px-5 py-4 text-center shadow">
          <QrCode className="w-14 h-14 mx-auto text-indigo-700" />
          <div className="font-mono text-xs font-bold mt-1">{String(profile?.qrCode || "RES-PASS")}</div>
        </div>
      </div>

      {/* Dues & Rent */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
        <h3 className="font-bold text-slate-900 text-sm mb-3 flex items-center gap-2">
          <CreditCard className="w-4 h-4 text-indigo-600" /> My Rent Invoices
        </h3>
        <div className="divide-y divide-slate-100">
          {invoices.map((inv) => {
            const due = inv.totalPaise - inv.paidPaise;
            return (
              <div key={inv._id} className="py-3 flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold">{inv.invoiceNumber} ({inv.period})</div>
                  <div className="text-xs text-slate-500">
                    Total {formatINR(inv.totalPaise)} · Paid {formatINR(inv.paidPaise)}
                  </div>
                </div>
                {due > 0 ? (
                  <button
                    onClick={() => payNow(inv)}
                    disabled={payingId === inv._id || paymentBusy}
                    className="px-3.5 py-1.5 bg-indigo-600 text-white text-xs font-semibold rounded-lg disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {payingId === inv._id || paymentBusy ? "Processing..." : `Pay ${formatINR(due)}`}
                  </button>
                ) : (
                  <span className="px-2.5 py-1 bg-emerald-50 text-emerald-700 text-xs font-semibold rounded-full">Paid</span>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Payment Receipts */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
        <h3 className="font-bold text-slate-900 text-sm mb-3 flex items-center gap-2">
          <Calendar className="w-4 h-4 text-indigo-600" /> Payment Receipts
        </h3>
        {receipts.length === 0 ? (
          <p className="text-xs text-slate-500">No payments received yet.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {receipts.map((receipt) => (
              <div key={receipt._id} className="py-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold">{receipt.receiptNumber}</div>
                    <div className="text-xs text-slate-500">
                      {formatDateTime(receipt.paidAt)} · {formatINR(receipt.amountPaise)} · {receipt.mode.toUpperCase()}
                    </div>
                  </div>
                  <span className="px-2.5 py-1 bg-emerald-50 text-emerald-700 text-xs font-semibold rounded-full">
                    {receipt.status}
                  </span>
                </div>
                <div className="mt-1 text-xs text-slate-600">
                  {receipt.allocations
                    .map((allocation) => allocation.invoice?.invoiceNumber)
                    .filter(Boolean)
                    .join(", ")}
                  {receipt.razorpayPaymentId && (
                    <span className="ml-2 font-mono text-slate-500">{receipt.razorpayPaymentId}</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Meal Opt-out */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
        <h3 className="font-bold text-slate-900 text-sm mb-2 flex items-center gap-2">
          <Utensils className="w-4 h-4 text-indigo-600" /> Quick Meal Opt-out (Tomorrow)
        </h3>
        <p className="text-xs text-slate-500 mb-3">Opt out before the evening cut-off time so the mess reduces waste.</p>
        <div className="flex flex-wrap gap-2">
          {["breakfast", "lunch", "dinner"].map((m) => (
            <button key={m} onClick={() => optOutMeal(m)} className="px-3 py-1.5 border border-slate-300 hover:border-indigo-500 rounded-lg text-xs font-medium capitalize">
              Skip {m}
            </button>
          ))}
        </div>
      </div>

      {/* Complaints & Leave Forms */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
          <h3 className="font-bold text-slate-900 text-sm mb-3 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-500" /> Raise Complaint
          </h3>
          <form onSubmit={raiseComplaint} className="space-y-2.5">
            <select className="w-full px-3 py-2 border rounded-lg text-sm" value={compCat} onChange={(e) => setCompCat(e.target.value)}>
              <option value="wifi">WiFi</option>
              <option value="plumbing">Plumbing</option>
              <option value="electrical">Electrical</option>
              <option value="cleaning">Cleaning</option>
              <option value="food">Food</option>
            </select>
            <input required placeholder="Describe the issue..." className="w-full px-3 py-2 border rounded-lg text-sm" value={compTitle} onChange={(e) => setCompTitle(e.target.value)} />
            <button type="submit" className="w-full py-2 bg-slate-900 text-white text-xs font-semibold rounded-lg">Submit Complaint</button>
          </form>
          <div className="mt-4 space-y-2">
            {complaints.slice(0, 3).map((c) => (
              <div key={c._id} className="text-xs flex justify-between border-t pt-2">
                <span className="truncate">{c.title}</span>
                <span className="font-semibold capitalize text-indigo-600">{c.status}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
          <h3 className="font-bold text-slate-900 text-sm mb-3 flex items-center gap-2">
            <Calendar className="w-4 h-4 text-indigo-600" /> Request Leave
          </h3>
          <form onSubmit={requestLeave} className="space-y-2.5">
            <div className="grid grid-cols-2 gap-2">
              <input type="date" required className="px-2 py-2 border rounded-lg text-xs" value={leaveForm.from} onChange={(e) => setLeaveForm({ ...leaveForm, from: e.target.value })} />
              <input type="date" required className="px-2 py-2 border rounded-lg text-xs" value={leaveForm.to} onChange={(e) => setLeaveForm({ ...leaveForm, to: e.target.value })} />
            </div>
            <input required placeholder="Reason for leave" className="w-full px-3 py-2 border rounded-lg text-sm" value={leaveForm.reason} onChange={(e) => setLeaveForm({ ...leaveForm, reason: e.target.value })} />
            <button type="submit" className="w-full py-2 bg-indigo-600 text-white text-xs font-semibold rounded-lg">Send Request</button>
          </form>
          <div className="mt-4 space-y-2">
            {leaves.slice(0, 3).map((l) => (
              <div key={l._id} className="text-xs flex justify-between border-t pt-2">
                <span>{formatDate(l.from)} → {formatDate(l.to)}</span>
                <span className="font-semibold capitalize text-indigo-600">{l.status}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Notices */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
        <h3 className="font-bold text-slate-900 text-sm mb-3 flex items-center gap-2">
          <Bell className="w-4 h-4 text-amber-500" /> Hostel Notices
        </h3>
        <div className="space-y-3">
          {notices.map((n) => (
            <div key={n._id} className="p-3 bg-slate-50 rounded-lg border border-slate-100">
              <div className="font-semibold text-sm text-slate-900">{n.title}</div>
              <p className="text-xs text-slate-600 mt-1">{n.body}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
