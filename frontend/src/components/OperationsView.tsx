"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Check, QrCode, RefreshCw, UserCheck, WifiOff, X } from "lucide-react";
import { apiFetch, formatDate, formatDateTime } from "@/lib/api";

interface ComplaintRow {
  _id: string;
  title: string;
  category: string;
  roomNumber?: string;
  status: string;
  isOverdue: boolean;
  dueAt: string;
  residentId?: { name: string };
}

interface LeaveRow {
  _id: string;
  from: string;
  to: string;
  reason: string;
  destination?: string;
  status: string;
  guardianNotified: boolean;
  residentId?: { name: string; guardian?: { phone: string } };
}

interface GateLogRow {
  _id: string;
  direction: string;
  at: string;
  method: string;
  isLateReturn: boolean;
  residentId?: { name: string; qrCode: string };
}

interface OfflineEntry {
  hostelId: string;
  residentId: string;
  residentName: string;
  direction: "exit" | "entry";
  at: string;
  clientId: string;
}

export function OperationsView({ hostelId, role }: { hostelId: string; role: string }) {
  const [subTab, setSubTab] = useState<"gate" | "complaints" | "leaves" | "visitors">(role === "guard" ? "gate" : "complaints");
  const [complaints, setComplaints] = useState<ComplaintRow[]>([]);
  const [leaves, setLeaves] = useState<LeaveRow[]>([]);
  const [logs, setLogs] = useState<GateLogRow[]>([]);
  const [currentlyOut, setCurrentlyOut] = useState<GateLogRow[]>([]);
  const [residents, setResidents] = useState<Array<{ _id: string; name: string; qrCode: string }>>([]);
  const [visitors, setVisitors] = useState<Array<{ _id: string; name: string; phone: string; purpose?: string; inAt: string; outAt?: string; residentId?: { name: string } }>>([]);
  const [qrInput, setQrInput] = useState("");
  const [selectedResId, setSelectedResId] = useState("");
  const [offlineQueue, setOfflineQueue] = useState<OfflineEntry[]>([]);
  const [msg, setMsg] = useState("");
  const [visForm, setVisForm] = useState({ name: "", phone: "", purpose: "", residentId: "" });

  const load = () => {
    const q = hostelId ? `?hostelId=${hostelId}` : "";
    apiFetch<{ residents: typeof residents }>(`/residents${q}`).then((d) => setResidents(d.residents || [])).catch(() => {});
    if (role !== "guard") {
      apiFetch<{ complaints: ComplaintRow[] }>(`/complaints${q}`).then((d) => setComplaints(d.complaints || [])).catch(() => {});
      apiFetch<{ leaves: LeaveRow[] }>(`/leaves${q}`).then((d) => setLeaves(d.leaves || [])).catch(() => {});
    }
    apiFetch<{ logs: GateLogRow[]; currentlyOut: GateLogRow[] }>(`/gate-logs${q}`)
      .then((d) => {
        setLogs(d.logs || []);
        setCurrentlyOut(d.currentlyOut || []);
      })
      .catch(() => {});
    apiFetch<{ visitors: typeof visitors }>(`/visitors${q}`).then((d) => setVisitors(d.visitors || [])).catch(() => {});
  };

  useEffect(() => {
    load();
    const saved = localStorage.getItem("hms_offline_gate_queue");
    if (saved) setOfflineQueue(JSON.parse(saved));
  }, [hostelId]);

  const updateComplaint = async (id: string, status: string) => {
    try {
      await apiFetch(`/complaints/${id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status, note: `Marked ${status} from console` }),
      });
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed");
    }
  };

  const decideLeave = async (id: string, status: "approved" | "rejected") => {
    try {
      const res = await apiFetch<{ guardianAlert: string }>(`/leaves/${id}/decision`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      setMsg(`Leave ${status}. ${res.guardianAlert}`);
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed");
    }
  };

  const recordGate = async (direction: "exit" | "entry", offlineMode = false) => {
    if (!hostelId) return setMsg("Please select a specific hostel first.");
    const clientId = `gate-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    if (offlineMode) {
      const r = residents.find((x) => x._id === selectedResId || x.qrCode === qrInput.toUpperCase());
      if (!r) return setMsg("Select a resident to queue offline.");
      const next = [...offlineQueue, { hostelId, residentId: r._id, residentName: r.name, direction, at: new Date().toISOString(), clientId }];
      setOfflineQueue(next);
      localStorage.setItem("hms_offline_gate_queue", JSON.stringify(next));
      setMsg(`Queued offline (${r.name} — ${direction.toUpperCase()}). Sync when online!`);
      return;
    }

    try {
      await apiFetch("/gate-logs", {
        method: "POST",
        body: JSON.stringify({
          hostelId,
          residentId: selectedResId || undefined,
          qrCode: qrInput || undefined,
          direction,
          clientId,
          method: qrInput ? "qr" : "search",
        }),
      });
      setQrInput("");
      setMsg(`Gate ${direction.toUpperCase()} logged!`);
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Gate log failed");
    }
  };

  const syncOfflineQueue = async () => {
    if (offlineQueue.length === 0) return;
    try {
      const res = await apiFetch<{ synced: number; deduplicated: number }>("/gate-logs/sync", {
        method: "POST",
        body: JSON.stringify({ entries: offlineQueue }),
      });
      setOfflineQueue([]);
      localStorage.removeItem("hms_offline_gate_queue");
      setMsg(`Offline sync complete: ${res.synced} synced, ${res.deduplicated} deduplicated.`);
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Sync failed");
    }
  };

  const logVisitor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hostelId) return setMsg("Please select a specific hostel first.");
    try {
      await apiFetch("/visitors", { method: "POST", body: JSON.stringify({ hostelId, ...visForm }) });
      setVisForm({ name: "", phone: "", purpose: "", residentId: "" });
      setMsg("Visitor checked in.");
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed");
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1 bg-white p-1 rounded-lg border border-slate-200">
          {role !== "guard" && (
            <>
              <button onClick={() => setSubTab("complaints")} className={`px-3.5 py-1.5 text-xs font-semibold rounded-md ${subTab === "complaints" ? "bg-indigo-600 text-white" : "text-slate-600"}`}>
                Complaints ({complaints.length})
              </button>
              <button onClick={() => setSubTab("leaves")} className={`px-3.5 py-1.5 text-xs font-semibold rounded-md ${subTab === "leaves" ? "bg-indigo-600 text-white" : "text-slate-600"}`}>
                Leaves ({leaves.length})
              </button>
            </>
          )}
          <button onClick={() => setSubTab("gate")} className={`px-3.5 py-1.5 text-xs font-semibold rounded-md ${subTab === "gate" ? "bg-indigo-600 text-white" : "text-slate-600"}`}>
            Gate Log & Late List
          </button>
          <button onClick={() => setSubTab("visitors")} className={`px-3.5 py-1.5 text-xs font-semibold rounded-md ${subTab === "visitors" ? "bg-indigo-600 text-white" : "text-slate-600"}`}>
            Visitors ({visitors.length})
          </button>
        </div>

        {offlineQueue.length > 0 && (
          <button onClick={syncOfflineQueue} className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-500 text-white text-xs font-semibold rounded-lg">
            <RefreshCw className="w-3.5 h-3.5" /> Sync {offlineQueue.length} Offline Entry(s)
          </button>
        )}
      </div>

      {msg && (
        <div className="p-3 bg-indigo-50 border border-indigo-200 text-indigo-800 text-sm rounded-lg flex justify-between">
          <span>{msg}</span>
          <button onClick={() => setMsg("")}><X className="w-4 h-4" /></button>
        </div>
      )}

      {subTab === "gate" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3">
            <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
              <QrCode className="w-4 h-4 text-indigo-600" /> Record Exit / Entry (OPS-4)
            </h3>
            <input
              placeholder="Scan or enter QR code (e.g. SKB-XXXX)"
              className="w-full px-3 py-2 border rounded-lg text-sm font-mono"
              value={qrInput}
              onChange={(e) => setQrInput(e.target.value)}
            />
            <div className="text-center text-xs text-slate-400">OR SELECT BY NAME</div>
            <select className="w-full px-3 py-2 border rounded-lg text-sm" value={selectedResId} onChange={(e) => setSelectedResId(e.target.value)}>
              <option value="">-- Choose resident --</option>
              {residents.map((r) => (
                <option key={r._id} value={r._id}>{r.name} ({r.qrCode})</option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button onClick={() => recordGate("exit")} className="py-2 bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold rounded-lg">
                Log EXIT
              </button>
              <button onClick={() => recordGate("entry")} className="py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg">
                Log ENTRY
              </button>
            </div>
            <div className="border-t pt-3">
              <button onClick={() => recordGate("exit", true)} className="w-full py-1.5 text-xs border border-slate-300 rounded-lg text-slate-600 inline-flex items-center justify-center gap-1.5 hover:bg-slate-50">
                <WifiOff className="w-3.5 h-3.5" /> Simulate Offline Exit (Queue & Sync)
              </button>
            </div>
            <div className="pt-2">
              <div className="text-xs font-bold text-rose-600 uppercase mb-2">Currently Out / Late List ({currentlyOut.length})</div>
              <div className="space-y-1.5">
                {currentlyOut.map((l) => (
                  <div key={l._id} className="text-xs p-2 rounded bg-rose-50 border border-rose-100 flex justify-between">
                    <span className="font-medium text-rose-900">{l.residentId?.name}</span>
                    <span className="text-rose-600">{formatDateTime(l.at)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm lg:col-span-2">
            <h3 className="font-bold text-slate-900 text-sm mb-3">Recent Gate Movement</h3>
            <div className="divide-y divide-slate-100">
              {logs.map((l) => (
                <div key={l._id} className="py-2.5 flex items-center justify-between text-sm">
                  <div>
                    <span className="font-semibold text-slate-900">{l.residentId?.name}</span>
                    <span className={`ml-2 px-2 py-0.5 text-[10px] font-bold uppercase rounded-full ${l.direction === "entry" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>
                      {l.direction}
                    </span>
                    {l.isLateReturn && <span className="ml-2 text-[10px] font-bold text-rose-600">LATE RETURN</span>}
                  </div>
                  <div className="text-xs text-slate-500">
                    {l.method.toUpperCase()} · {formatDateTime(l.at)}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {subTab === "complaints" && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="text-left px-4 py-3">Complaint</th>
                <th className="text-left px-4 py-3">Resident / Room</th>
                <th className="text-left px-4 py-3">SLA Due</th>
                <th className="text-left px-4 py-3">Status</th>
                <th className="text-right px-4 py-3">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {complaints.map((c) => (
                <tr key={c._id}>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-900 flex items-center gap-2">
                      {c.title}
                      {c.isOverdue && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-bold bg-rose-100 text-rose-700 rounded">
                          <AlertTriangle className="w-2.5 h-2.5" /> ESCALATED
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500 capitalize">{c.category}</div>
                  </td>
                  <td className="px-4 py-3 text-xs">{c.residentId?.name} {c.roomNumber ? `(Room ${c.roomNumber})` : ""}</td>
                  <td className="px-4 py-3 text-xs text-slate-500">{formatDateTime(c.dueAt)}</td>
                  <td className="px-4 py-3 text-xs font-semibold capitalize">{c.status.replace("_", " ")}</td>
                  <td className="px-4 py-3 text-right space-x-2">
                    {c.status !== "resolved" && c.status !== "closed" && (
                      <>
                        {c.status === "open" && (
                          <button onClick={() => updateComplaint(c._id, "in_progress")} className="px-2.5 py-1 text-xs border rounded-md hover:bg-slate-50">
                            Start
                          </button>
                        )}
                        <button onClick={() => updateComplaint(c._id, "resolved")} className="px-2.5 py-1 text-xs bg-emerald-600 text-white rounded-md">
                          Resolve
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {subTab === "leaves" && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="text-left px-4 py-3">Resident</th>
                <th className="text-left px-4 py-3">Dates</th>
                <th className="text-left px-4 py-3">Reason</th>
                <th className="text-left px-4 py-3">Guardian Alert</th>
                <th className="text-right px-4 py-3">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {leaves.map((l) => (
                <tr key={l._id}>
                  <td className="px-4 py-3 font-semibold text-xs">{l.residentId?.name}</td>
                  <td className="px-4 py-3 text-xs">{formatDate(l.from)} → {formatDate(l.to)}</td>
                  <td className="px-4 py-3 text-xs text-slate-600">{l.reason} {l.destination ? `(${l.destination})` : ""}</td>
                  <td className="px-4 py-3 text-xs">{l.guardianNotified ? <span className="text-emerald-600 font-medium">✓ Sent</span> : "Pending"}</td>
                  <td className="px-4 py-3 text-right space-x-2">
                    {l.status === "pending" ? (
                      <>
                        <button onClick={() => decideLeave(l._id, "approved")} className="inline-flex items-center gap-1 px-2.5 py-1 text-xs bg-emerald-600 text-white rounded-md">
                          <Check className="w-3 h-3" /> Approve
                        </button>
                        <button onClick={() => decideLeave(l._id, "rejected")} className="px-2.5 py-1 text-xs border border-rose-200 text-rose-700 rounded-md">
                          Reject
                        </button>
                      </>
                    ) : (
                      <span className="text-xs font-semibold capitalize text-slate-600">{l.status}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {subTab === "visitors" && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <form onSubmit={logVisitor} className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3 h-fit">
            <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2"><UserCheck className="w-4 h-4 text-indigo-600" /> Log Visitor (OPS-6)</h3>
            <input required placeholder="Visitor Name" className="w-full px-3 py-2 border rounded-lg text-sm" value={visForm.name} onChange={(e) => setVisForm({ ...visForm, name: e.target.value })} />
            <input required placeholder="Phone Number" className="w-full px-3 py-2 border rounded-lg text-sm" value={visForm.phone} onChange={(e) => setVisForm({ ...visForm, phone: e.target.value })} />
            <select required className="w-full px-3 py-2 border rounded-lg text-sm" value={visForm.residentId} onChange={(e) => setVisForm({ ...visForm, residentId: e.target.value })}>
              <option value="">Resident visited...</option>
              {residents.map((r) => <option key={r._id} value={r._id}>{r.name}</option>)}
            </select>
            <input placeholder="Purpose" className="w-full px-3 py-2 border rounded-lg text-sm" value={visForm.purpose} onChange={(e) => setVisForm({ ...visForm, purpose: e.target.value })} />
            <button type="submit" className="w-full py-2 bg-indigo-600 text-white text-xs font-semibold rounded-lg">Check-in Visitor</button>
          </form>

          <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm lg:col-span-2 divide-y divide-slate-100">
            {visitors.map((v) => (
              <div key={v._id} className="py-3 flex justify-between items-center text-sm">
                <div>
                  <div className="font-semibold">{v.name} <span className="text-xs font-normal text-slate-500">({v.phone})</span></div>
                  <div className="text-xs text-slate-500">Visiting {v.residentId?.name} · {v.purpose || "General"} · In {formatDateTime(v.inAt)}</div>
                </div>
                {v.outAt ? (
                  <span className="text-xs text-slate-500">Out {formatDateTime(v.outAt)}</span>
                ) : (
                  <button
                    onClick={async () => {
                      await apiFetch(`/visitors/${v._id}/checkout`, { method: "PATCH" });
                      load();
                    }}
                    className="px-2.5 py-1 text-xs border rounded-md hover:bg-slate-50"
                  >
                    Mark Out
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
