"use client";

import { useEffect, useState } from "react";
import { AlertCircle, Bell, Calendar, CreditCard, QrCode, Utensils } from "lucide-react";
import { apiFetch, formatDate, formatINR, AuthUser } from "@/lib/api";

export function ResidentPortalView({ user }: { user: AuthUser }) {
  const [profile, setProfile] = useState<Record<string, unknown> | null>(null);
  const [invoices, setInvoices] = useState<Array<{ _id: string; invoiceNumber: string; period: string; totalPaise: number; paidPaise: number; status: string }>>([]);
  const [complaints, setComplaints] = useState<Array<{ _id: string; title: string; category: string; status: string }>>([]);
  const [leaves, setLeaves] = useState<Array<{ _id: string; from: string; to: string; reason: string; status: string }>>([]);
  const [notices, setNotices] = useState<Array<{ _id: string; title: string; body: string; createdAt: string }>>([]);
  const [msg, setMsg] = useState("");
  const [compTitle, setCompTitle] = useState("");
  const [compCat, setCompCat] = useState("wifi");
  const [leaveForm, setLeaveForm] = useState({ from: "", to: "", reason: "" });

  const load = () => {
    Promise.all([
      apiFetch<{ residents: Array<Record<string, unknown>> }>("/residents"),
      apiFetch<{ invoices: typeof invoices }>("/invoices"),
      apiFetch<{ complaints: typeof complaints }>("/complaints"),
      apiFetch<{ leaves: typeof leaves }>("/leaves"),
      apiFetch<{ notices: typeof notices }>("/notices"),
    ])
      .then(([r, i, c, l, n]) => {
        setProfile(r.residents?.[0] || null);
        setInvoices(i.invoices || []);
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

  const payNow = async (inv: { totalPaise: number; paidPaise: number }) => {
    const due = (inv.totalPaise - inv.paidPaise) / 100;
    try {
      await apiFetch("/payments", {
        method: "POST",
        body: JSON.stringify({
          residentId: user.residentId,
          amountRupees: due,
          mode: "upi",
          reference: `UPI-APP-${Date.now().toString(36).toUpperCase()}`,
        }),
      });
      setMsg("Payment successful! Receipt issued.");
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Payment failed");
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
                  <button onClick={() => payNow(inv)} className="px-3.5 py-1.5 bg-indigo-600 text-white text-xs font-semibold rounded-lg">
                    Pay {formatINR(due)}
                  </button>
                ) : (
                  <span className="px-2.5 py-1 bg-emerald-50 text-emerald-700 text-xs font-semibold rounded-full">Paid</span>
                )}
              </div>
            );
          })}
        </div>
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
