"use client";

import { useEffect, useState } from "react";
import { Bell, Download, Printer, Utensils, Users } from "lucide-react";
import { apiFetch, exportToCsv, formatDateTime, formatINR } from "@/lib/api";

export function CommunityView({ hostelId, canEdit }: { hostelId: string; canEdit: boolean }) {
  const [subTab, setSubTab] = useState<"notices" | "menu" | "reports" | "staff">("notices");
  const [notices, setNotices] = useState<Array<{ _id: string; title: string; body: string; audienceType: string; audienceValue?: string; readBy: Array<unknown>; createdAt: string }>>([]);
  const [menu, setMenu] = useState<{ weekStart: string; days: Array<{ day: string; breakfast: string; lunch: string; dinner: string }> } | null>(null);
  const [staff, setStaff] = useState<Array<{ _id: string; name: string; phone: string; role: string; hostelIds: Array<{ name: string }> }>>([]);
  const [noticeForm, setNoticeForm] = useState({ title: "", body: "", audienceType: "hostel", audienceValue: "" });
  const [msg, setMsg] = useState("");

  const load = () => {
    const q = hostelId ? `?hostelId=${hostelId}` : "";
    apiFetch<{ notices: typeof notices }>(`/notices${q}`).then((d) => setNotices(d.notices || [])).catch(() => {});
    apiFetch<{ menu: typeof menu }>(`/menu${q}`).then((d) => setMenu(d.menu || null)).catch(() => {});
    apiFetch<{ staff: typeof staff }>(`/staff`).then((d) => setStaff(d.staff || [])).catch(() => {});
  };

  useEffect(() => {
    load();
  }, [hostelId]);

  const postNotice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hostelId) return setMsg("Select a hostel first.");
    await apiFetch("/notices", { method: "POST", body: JSON.stringify({ hostelId, ...noticeForm }) });
    setNoticeForm({ title: "", body: "", audienceType: "hostel", audienceValue: "" });
    setMsg("Notice published!");
    load();
  };

  const exportResidentsCsv = async () => {
    const q = hostelId ? `?hostelId=${hostelId}` : "";
    const d = await apiFetch<{ residents: Array<{ name: string; phone: string; status: string; depositHeldPaise: number; openDuesPaise: number }> }>(`/residents${q}`);
    exportToCsv(
      "hostel-residents-report.csv",
      ["Name", "Phone", "Status", "Deposit Held (INR)", "Open Dues (INR)"],
      d.residents.map((r) => [r.name, r.phone, r.status, r.depositHeldPaise / 100, r.openDuesPaise / 100])
    );
  };

  const exportInvoicesCsv = async () => {
    const q = hostelId ? `?hostelId=${hostelId}` : "";
    const d = await apiFetch<{ invoices: Array<{ invoiceNumber: string; period: string; totalPaise: number; paidPaise: number; status: string; residentId?: { name: string } }> }>(`/invoices${q}`);
    exportToCsv(
      "hostel-invoices-report.csv",
      ["Invoice #", "Resident", "Period", "Total (INR)", "Paid (INR)", "Status"],
      d.invoices.map((i) => [i.invoiceNumber, i.residentId?.name || "", i.period, i.totalPaise / 100, i.paidPaise / 100, i.status])
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex gap-1 bg-white p-1 rounded-lg border border-slate-200 w-fit">
        {(["notices", "menu", "reports", "staff"] as const).map((t) => (
          <button
            key={t}
            onClick={() => setSubTab(t)}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md capitalize ${subTab === t ? "bg-indigo-600 text-white" : "text-slate-600"}`}
          >
            {t}
          </button>
        ))}
      </div>

      {msg && <div className="p-3 bg-indigo-50 text-indigo-800 border border-indigo-200 rounded-lg text-sm">{msg}</div>}

      {subTab === "notices" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {canEdit && (
            <form onSubmit={postNotice} className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3 h-fit">
              <h3 className="font-bold text-sm flex items-center gap-2"><Bell className="w-4 h-4 text-amber-500" /> Post Notice (COM-1)</h3>
              <input required placeholder="Title" className="w-full px-3 py-2 border rounded-lg text-sm" value={noticeForm.title} onChange={(e) => setNoticeForm({ ...noticeForm, title: e.target.value })} />
              <textarea required rows={3} placeholder="Message..." className="w-full px-3 py-2 border rounded-lg text-sm" value={noticeForm.body} onChange={(e) => setNoticeForm({ ...noticeForm, body: e.target.value })} />
              <div className="grid grid-cols-2 gap-2">
                <select className="px-2 py-2 border rounded-lg text-xs" value={noticeForm.audienceType} onChange={(e) => setNoticeForm({ ...noticeForm, audienceType: e.target.value })}>
                  <option value="hostel">Entire Hostel</option>
                  <option value="floor">Specific Floor</option>
                  <option value="room">Specific Room</option>
                </select>
                {noticeForm.audienceType !== "hostel" && (
                  <input placeholder="e.g. 1 or 101" className="px-2 py-2 border rounded-lg text-xs" value={noticeForm.audienceValue} onChange={(e) => setNoticeForm({ ...noticeForm, audienceValue: e.target.value })} />
                )}
              </div>
              <button type="submit" className="w-full py-2 bg-indigo-600 text-white text-xs font-semibold rounded-lg">Publish Notice</button>
            </form>
          )}
          <div className="space-y-3 lg:col-span-2">
            {notices.map((n) => (
              <div key={n._id} className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
                <div className="flex justify-between items-start gap-2">
                  <div className="font-bold text-slate-900">{n.title}</div>
                  <span className="text-[10px] font-semibold uppercase px-2 py-0.5 bg-slate-100 rounded-full text-slate-600">
                    {n.audienceType} {n.audienceValue || ""}
                  </span>
                </div>
                <p className="text-sm text-slate-600 mt-1">{n.body}</p>
                <div className="text-xs text-slate-400 mt-2">
                  {formatDateTime(n.createdAt)} · Read by {n.readBy?.length || 0} resident(s)
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {subTab === "menu" && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center gap-2 font-bold text-sm">
            <Utensils className="w-4 h-4 text-indigo-600" /> Weekly Mess Menu (Week of {menu?.weekStart || "—"}) — COM-2
          </div>
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="text-left px-4 py-3">Day</th>
                <th className="text-left px-4 py-3">Breakfast</th>
                <th className="text-left px-4 py-3">Lunch</th>
                <th className="text-left px-4 py-3">Dinner</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(menu?.days || []).map((d) => (
                <tr key={d.day}>
                  <td className="px-4 py-3 font-bold text-indigo-700">{d.day}</td>
                  <td className="px-4 py-3 text-xs">{d.breakfast}</td>
                  <td className="px-4 py-3 text-xs">{d.lunch}</td>
                  <td className="px-4 py-3 text-xs">{d.dinner}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {subTab === "reports" && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
            <h3 className="font-bold text-slate-900">Resident & Deposit Report (REP-2)</h3>
            <p className="text-xs text-slate-500 mt-1 mb-4">Exports active/on-notice residents, deposits held, and pending dues to Excel-compatible CSV.</p>
            <button onClick={exportResidentsCsv} className="inline-flex items-center gap-1.5 px-4 py-2 bg-indigo-600 text-white text-xs font-semibold rounded-lg">
              <Download className="w-3.5 h-3.5" /> Export CSV (Excel)
            </button>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
            <h3 className="font-bold text-slate-900">Billing & Collection Report (REP-2)</h3>
            <p className="text-xs text-slate-500 mt-1 mb-4">Exports monthly invoices, collected amounts, and payment status for the selected hostel.</p>
            <div className="flex gap-2">
              <button onClick={exportInvoicesCsv} className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 text-white text-xs font-semibold rounded-lg">
                <Download className="w-3.5 h-3.5" /> Export CSV
              </button>
              <button onClick={() => window.print()} className="inline-flex items-center gap-1.5 px-4 py-2 border border-slate-300 text-xs font-semibold rounded-lg">
                <Printer className="w-3.5 h-3.5" /> Print / PDF
              </button>
            </div>
          </div>
        </div>
      )}

      {subTab === "staff" && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center gap-2 font-bold text-sm">
            <Users className="w-4 h-4 text-indigo-600" /> Staff & Assigned Hostels (ORG-2)
          </div>
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="text-left px-4 py-3">Name</th>
                <th className="text-left px-4 py-3">Role</th>
                <th className="text-left px-4 py-3">Phone</th>
                <th className="text-left px-4 py-3">Assigned Hostels</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {staff.map((s) => (
                <tr key={s._id}>
                  <td className="px-4 py-3 font-semibold">{s.name}</td>
                  <td className="px-4 py-3"><span className="px-2 py-0.5 text-xs font-semibold uppercase bg-indigo-50 text-indigo-700 rounded-full">{s.role}</span></td>
                  <td className="px-4 py-3 text-xs">{s.phone}</td>
                  <td className="px-4 py-3 text-xs text-slate-600">{s.hostelIds?.map((h) => h.name).join(", ") || "All"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
