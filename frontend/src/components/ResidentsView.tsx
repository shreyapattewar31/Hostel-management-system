"use client";

import { useEffect, useState } from "react";
import { Calculator, ExternalLink, LogOut, UserPlus, X } from "lucide-react";
import { apiFetch, formatDate, formatINR } from "@/lib/api";

interface ResidentRow {
  _id: string;
  name: string;
  phone: string;
  dob: string;
  status: string;
  isMinor: boolean;
  qrCode: string;
  depositHeldPaise: number;
  openDuesPaise: number;
  guardian: { name: string; phone: string };
  currentRoomId?: { number: string; baseRentPaise: number };
  currentBedId?: { _id: string; label: string };
  hostelId?: { _id: string; name: string };
  consent?: { guardianConsentRecorded: boolean };
}

interface EnquiryRow {
  _id: string;
  name: string;
  phone: string;
  source: string;
  preferredSharing?: number;
  status: string;
  notes?: string;
  bookingAmountPaise?: number;
  hostelId?: { _id: string; name: string };
}

export function ResidentsView({
  hostelId,
  canEdit,
  canSettle = true,
}: {
  hostelId: string;
  canEdit: boolean;
  canSettle?: boolean;
}) {
  const [tab, setTab] = useState<"residents" | "enquiries">("residents");
  const [residents, setResidents] = useState<ResidentRow[]>([]);
  const [enquiries, setEnquiries] = useState<EnquiryRow[]>([]);
  const [vacantBeds, setVacantBeds] = useState<Array<{ _id: string; label: string; roomNumber: string }>>([]);
  const [msg, setMsg] = useState("");
  const [showCheckIn, setShowCheckIn] = useState(false);
  const [settleTarget, setSettleTarget] = useState<ResidentRow | null>(null);
  const [inspectTarget, setInspectTarget] = useState<ResidentRow | null>(null);
  const [inspectForm, setInspectForm] = useState({ damageRupees: "0", inspectionNote: "Room inspected" });
  const [settleForm, setSettleForm] = useState({ noticeGivenDays: "20", electricityRupees: "640", damageRupees: "1200", inspectionNote: "Room inspected" });
  const [preview, setPreview] = useState<Record<string, number> | null>(null);
  const [checkInForm, setCheckInForm] = useState({
    name: "",
    phone: "",
    dob: "2002-01-01",
    bedId: "",
    guardianName: "",
    guardianPhone: "",
    emergencyName: "",
    emergencyPhone: "",
    aadhaarNumber: "",
    guardianConsentRecorded: false,
    privacyNoticeAccepted: true,
  });

  const load = () => {
    const q = hostelId ? `?hostelId=${hostelId}` : "";
    Promise.all([
      apiFetch<{ residents: ResidentRow[] }>(`/residents${q}`),
      apiFetch<{ enquiries: EnquiryRow[] }>(`/enquiries${q}`),
      apiFetch<{ floors: Array<{ rooms: Array<{ number: string; beds: Array<{ _id: string; label: string; status: string }> }> }> }>(`/bed-map${q}`),
    ])
      .then(([r, e, bm]) => {
        setResidents(r.residents || []);
        setEnquiries(e.enquiries || []);
        const vb = bm.floors.flatMap((f) =>
          f.rooms.flatMap((rm) => rm.beds.filter((b) => b.status === "vacant").map((b) => ({ _id: b._id, label: b.label, roomNumber: rm.number })))
        );
        setVacantBeds(vb);
      })
      .catch(console.error);
  };

  useEffect(() => {
    setMsg("");
    load();
  }, [hostelId]);

  useEffect(() => {
    setMsg("");
  }, [tab]);

  const loadSettlementPreview = async (r: ResidentRow, formState = settleForm) => {
    try {
      const data = await apiFetch<{ calculation: Record<string, number> }>(
        `/residents/${r._id}/settlement-preview?noticeGivenDays=${formState.noticeGivenDays}&electricityRupees=${formState.electricityRupees}&damageRupees=${formState.damageRupees}`
      );
      setPreview(data.calculation);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Preview failed");
    }
  };

  const handleCheckIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hostelId) return setMsg("Please select a specific hostel first.");
    try {
      await apiFetch("/residents/check-in", {
        method: "POST",
        body: JSON.stringify({
          hostelId,
          ...checkInForm,
          emergencyName: checkInForm.emergencyName || checkInForm.guardianName,
          emergencyPhone: checkInForm.emergencyPhone || checkInForm.guardianPhone,
        }),
      });
      setShowCheckIn(false);
      setMsg("Resident checked in! Bed marked occupied, deposit held, joining invoice generated.");
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Check-in failed");
    }
  };

  const handleMoveOut = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settleTarget) return;
    try {
      const res = await apiFetch<{ settlement: { refundPaise: number } }>(`/residents/${settleTarget._id}/move-out`, {
        method: "POST",
        body: JSON.stringify({
          noticeGivenDays: Number(settleForm.noticeGivenDays),
          electricityRupees: Number(settleForm.electricityRupees),
          damageRupees: Number(settleForm.damageRupees),
          inspectionNote: settleForm.inspectionNote,
        }),
      });
      setSettleTarget(null);
      setPreview(null);
      setMsg(`Move-out settled! Refund due: ${formatINR(res.settlement.refundPaise)}. Bed released.`);
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Move-out failed");
    }
  };

  const handleRecordInspection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inspectTarget) return;
    try {
      await apiFetch(`/residents/${inspectTarget._id}/inspection`, {
        method: "POST",
        body: JSON.stringify({
          damageRupees: Number(inspectForm.damageRupees || 0),
          inspectionNote: inspectForm.inspectionNote.trim() || "Room inspected",
        }),
      });
      setInspectTarget(null);
      setMsg("Room inspection recorded. Ready for Accountant/Owner financial settlement.");
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Inspection failed");
    }
  };

  const handleGiveNotice = async (r: ResidentRow) => {
    const outDate = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    try {
      await apiFetch(`/residents/${r._id}/notice`, {
        method: "POST",
        body: JSON.stringify({ intendedMoveOutAt: outDate }),
      });
      setMsg(`${r.name} marked On Notice. Bed is now visible for advance booking.`);
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed");
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2 bg-white p-1 rounded-lg border border-slate-200">
          <button
            onClick={() => setTab("residents")}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md ${tab === "residents" ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-50"}`}
          >
            Residents ({residents.length})
          </button>
          <button
            onClick={() => setTab("enquiries")}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-md ${tab === "enquiries" ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-50"}`}
          >
            Enquiries & Waitlist ({enquiries.length})
          </button>
        </div>

        <div className="flex items-center gap-2">
          {hostelId && (
            <a
              href={`/enquiry/${hostelId}`}
              target="_blank"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-slate-300 bg-white rounded-lg hover:border-indigo-400 text-slate-700"
            >
              <ExternalLink className="w-3.5 h-3.5" /> Shareable Enquiry Link
            </a>
          )}
          {canEdit && (
            <button
              onClick={() => setShowCheckIn(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg"
            >
              <UserPlus className="w-4 h-4" /> Check-in Resident
            </button>
          )}
        </div>
      </div>

      {msg && (
        <div className="p-3 bg-indigo-50 border border-indigo-200 text-indigo-800 text-sm rounded-lg flex justify-between">
          <span>{msg}</span>
          <button onClick={() => setMsg("")}><X className="w-4 h-4" /></button>
        </div>
      )}

      {tab === "residents" ? (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th className="text-left px-4 py-3">Resident</th>
                  <th className="text-left px-4 py-3">Room / Bed</th>
                  <th className="text-left px-4 py-3">Status</th>
                  <th className="text-left px-4 py-3">Deposit Held</th>
                  <th className="text-left px-4 py-3">Open Dues</th>
                  <th className="text-right px-4 py-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {residents.map((r) => (
                  <tr key={r._id} className="hover:bg-slate-50/60">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900 flex items-center gap-2">
                        {r.name}
                        {r.isMinor && (
                          <span className="px-1.5 py-0.5 text-[10px] font-bold bg-amber-100 text-amber-800 rounded">
                            MINOR {r.consent?.guardianConsentRecorded ? "✓ CONSENT" : "⚠ NO CONSENT"}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500">{r.phone} · QR: {r.qrCode}</div>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {r.currentRoomId ? `Room ${r.currentRoomId.number} — Bed ${r.currentBedId?.label}` : "—"}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`px-2 py-0.5 rounded-full text-xs font-semibold capitalize ${
                        r.status === "active" ? "bg-emerald-50 text-emerald-700" : r.status === "on_notice" ? "bg-purple-50 text-purple-700" : "bg-slate-100 text-slate-600"
                      }`}>
                        {r.status.replace("_", " ")}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs font-medium">{formatINR(r.depositHeldPaise)}</td>
                    <td className="px-4 py-3 text-xs font-semibold text-rose-600">
                      {r.openDuesPaise > 0 ? formatINR(r.openDuesPaise) : <span className="text-emerald-600">Cleared</span>}
                    </td>
                    <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                      {canEdit && r.status === "active" && (
                        <button onClick={() => handleGiveNotice(r)} className="px-2.5 py-1 text-xs border border-purple-200 text-purple-700 rounded-md hover:bg-purple-50">
                          Mark Notice
                        </button>
                      )}
                      {canEdit && (r.status === "active" || r.status === "on_notice") && (
                        <button
                          onClick={() => {
                            setInspectTarget(r);
                            setInspectForm({ damageRupees: "0", inspectionNote: "Room inspected" });
                          }}
                          className="px-2.5 py-1 text-xs border border-amber-200 text-amber-800 bg-amber-50 rounded-md hover:bg-amber-100"
                        >
                          Record Inspection
                        </button>
                      )}
                      {canSettle && (r.status === "active" || r.status === "on_notice") && (
                        <button
                          onClick={() => {
                            setSettleTarget(r);
                            loadSettlementPreview(r);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs bg-slate-900 text-white rounded-md hover:bg-slate-800"
                        >
                          <LogOut className="w-3 h-3" /> Settle & Move Out
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="text-left px-4 py-3">Lead</th>
                <th className="text-left px-4 py-3">Source</th>
                <th className="text-left px-4 py-3">Sharing</th>
                <th className="text-left px-4 py-3">Status</th>
                <th className="text-left px-4 py-3">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {enquiries.map((eq) => (
                <tr key={eq._id}>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-900">{eq.name}</div>
                    <div className="text-xs text-slate-500">{eq.phone}</div>
                  </td>
                  <td className="px-4 py-3 text-xs capitalize">{eq.source.replace("_", " ")}</td>
                  <td className="px-4 py-3 text-xs">{eq.preferredSharing ? `${eq.preferredSharing}-Sharing` : "—"}</td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-semibold capitalize ${
                      eq.status === "booked" ? "bg-emerald-50 text-emerald-700" : eq.status === "waitlisted" ? "bg-amber-50 text-amber-700" : "bg-indigo-50 text-indigo-700"
                    }`}>
                      {eq.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-500">{eq.notes || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Check-in Modal (RES-3 & RES-4) */}
      {showCheckIn && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-lg w-full p-6 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center mb-4">
              <h3 className="font-bold text-slate-900">Onboard & Check-in Resident (RES-3 / RES-4)</h3>
              <button onClick={() => setShowCheckIn(false)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleCheckIn} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-700">Full Name *</label>
                  <input required className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={checkInForm.name} onChange={(e) => setCheckInForm({ ...checkInForm, name: e.target.value })} />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-700">Mobile *</label>
                  <input required className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={checkInForm.phone} onChange={(e) => setCheckInForm({ ...checkInForm, phone: e.target.value })} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-700">Date of Birth *</label>
                  <input type="date" required className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={checkInForm.dob} onChange={(e) => setCheckInForm({ ...checkInForm, dob: e.target.value })} />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-700">Vacant Bed *</label>
                  <select required className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={checkInForm.bedId} onChange={(e) => setCheckInForm({ ...checkInForm, bedId: e.target.value })}>
                    <option value="">Select bed...</option>
                    {vacantBeds.map((vb) => (
                      <option key={vb._id} value={vb._id}>Room {vb.roomNumber} — Bed {vb.label}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-700">Guardian Name *</label>
                  <input required className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={checkInForm.guardianName} onChange={(e) => setCheckInForm({ ...checkInForm, guardianName: e.target.value })} />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-700">Guardian Phone *</label>
                  <input required className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={checkInForm.guardianPhone} onChange={(e) => setCheckInForm({ ...checkInForm, guardianPhone: e.target.value })} />
                </div>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">Aadhaar (masked automatically — last 4 digits stored)</label>
                <input placeholder="e.g. 1234 5678 9012" className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={checkInForm.aadhaarNumber} onChange={(e) => setCheckInForm({ ...checkInForm, aadhaarNumber: e.target.value })} />
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input type="checkbox" checked={checkInForm.guardianConsentRecorded} onChange={(e) => setCheckInForm({ ...checkInForm, guardianConsentRecorded: e.target.checked })} />
                Guardian consent recorded (mandatory if resident is under 18 — RES-4)
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input type="checkbox" checked={checkInForm.privacyNoticeAccepted} onChange={(e) => setCheckInForm({ ...checkInForm, privacyNoticeAccepted: e.target.checked })} />
                Itemised privacy notice accepted by resident (separate from terms)
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowCheckIn(false)} className="px-4 py-2 text-sm border rounded-lg">Cancel</button>
                <button type="submit" className="px-4 py-2 text-sm bg-indigo-600 text-white rounded-lg font-medium">Complete Check-in</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Record Inspection Modal (RES-5 Step 2 — Warden / Owner) */}
      {inspectTarget && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-sm w-full p-6 shadow-xl">
            <div className="flex justify-between items-center mb-3">
              <h3 className="font-bold text-slate-900">Record Room Inspection</h3>
              <button onClick={() => setInspectTarget(null)}><X className="w-4 h-4" /></button>
            </div>
            <p className="text-xs text-slate-500 mb-3">
              Step 2 of Move-Out for <strong>{inspectTarget.name}</strong>. Financial settlement & refund are handled by the Accountant or Owner.
            </p>
            <form onSubmit={handleRecordInspection} className="space-y-3">
              <div>
                <label className="text-xs font-medium text-slate-700">Estimated Damage (₹)</label>
                <input
                  type="number"
                  min="0"
                  className="w-full mt-1 px-3 py-2 border rounded-lg text-sm"
                  value={inspectForm.damageRupees}
                  onChange={(e) => setInspectForm({ ...inspectForm, damageRupees: e.target.value })}
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">Inspection Note</label>
                <textarea
                  rows={3}
                  required
                  className="w-full mt-1 px-3 py-2 border rounded-lg text-sm"
                  value={inspectForm.inspectionNote}
                  onChange={(e) => setInspectForm({ ...inspectForm, inspectionNote: e.target.value })}
                />
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button type="button" onClick={() => setInspectTarget(null)} className="px-4 py-2 text-xs border rounded-lg">Cancel</button>
                <button type="submit" className="px-4 py-2 text-xs bg-amber-600 text-white rounded-lg font-semibold">Save Inspection</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Move-out Settlement Modal (RES-5 + Page 6 formula — Accountant / Owner) */}
      {settleTarget && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-6 shadow-xl">
            <div className="flex justify-between items-center mb-3">
              <h3 className="font-bold text-slate-900 flex items-center gap-2">
                <Calculator className="w-4 h-4 text-indigo-600" /> Move-out Settlement
              </h3>
              <button onClick={() => { setSettleTarget(null); setPreview(null); }}><X className="w-4 h-4" /></button>
            </div>
            <p className="text-xs text-slate-500 mb-3">Settling <strong>{settleTarget.name}</strong> (Deposit held: {formatINR(settleTarget.depositHeldPaise)})</p>
            <form onSubmit={handleMoveOut} className="space-y-3">
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="text-[11px] font-medium text-slate-600">Notice Days</label>
                  <input type="number" className="w-full mt-1 px-2 py-1.5 border rounded text-sm" value={settleForm.noticeGivenDays} onChange={(e) => { const f = { ...settleForm, noticeGivenDays: e.target.value }; setSettleForm(f); loadSettlementPreview(settleTarget, f); }} />
                </div>
                <div>
                  <label className="text-[11px] font-medium text-slate-600">Electricity (₹)</label>
                  <input type="number" className="w-full mt-1 px-2 py-1.5 border rounded text-sm" value={settleForm.electricityRupees} onChange={(e) => { const f = { ...settleForm, electricityRupees: e.target.value }; setSettleForm(f); loadSettlementPreview(settleTarget, f); }} />
                </div>
                <div>
                  <label className="text-[11px] font-medium text-slate-600">Damage (₹)</label>
                  <input type="number" className="w-full mt-1 px-2 py-1.5 border rounded text-sm" value={settleForm.damageRupees} onChange={(e) => { const f = { ...settleForm, damageRupees: e.target.value }; setSettleForm(f); loadSettlementPreview(settleTarget, f); }} />
                </div>
              </div>
              {preview && (
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs space-y-1.5">
                  <div className="flex justify-between"><span>Deposit held</span><span className="font-semibold">{formatINR(preview.depositHeldPaise)}</span></div>
                  <div className="flex justify-between text-rose-600"><span>Unpaid invoices</span><span>- {formatINR(preview.unpaidInvoicesPaise)}</span></div>
                  <div className="flex justify-between text-rose-600"><span>Unpaid electricity</span><span>- {formatINR(preview.unpaidElectricityPaise)}</span></div>
                  <div className="flex justify-between text-rose-600"><span>Inspection damage</span><span>- {formatINR(preview.damagePaise)}</span></div>
                  <div className="flex justify-between text-rose-600"><span>Notice shortfall ({preview.noticeShortfallDays} days)</span><span>- {formatINR(preview.noticeShortfallPaise)}</span></div>
                  <div className="border-t pt-1.5 flex justify-between font-bold text-sm text-emerald-700">
                    <span>Refund to resident</span>
                    <span>{formatINR(preview.refundPaise)}</span>
                  </div>
                </div>
              )}
              <input placeholder="Inspection note..." className="w-full px-3 py-2 border rounded-lg text-sm" value={settleForm.inspectionNote} onChange={(e) => setSettleForm({ ...settleForm, inspectionNote: e.target.value })} />
              <div className="flex justify-end gap-2 pt-1">
                <button type="button" onClick={() => setSettleTarget(null)} className="px-4 py-2 text-xs border rounded-lg">Cancel</button>
                <button type="submit" className="px-4 py-2 text-xs bg-slate-900 text-white rounded-lg font-semibold">Finalize & Release Bed</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
