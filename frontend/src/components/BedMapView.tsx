"use client";

import { useEffect, useState } from "react";
import { ArrowRightLeft, Edit2, Plus, Wrench, X } from "lucide-react";
import { apiFetch, BED_STATUS_META, formatDate, formatINR } from "@/lib/api";

interface BedItem {
  _id: string;
  label: string;
  status: string;
  roomId: string;
  reservedForName?: string;
  reservedUntil?: string;
  currentResidentId?: { _id: string; name: string; phone: string; status: string; intendedMoveOutAt?: string };
}

interface RoomItem {
  _id: string;
  number: string;
  floor: number;
  sharing: number;
  baseRentPaise: number;
  hasAc: boolean;
  amenities: string[];
  beds: BedItem[];
}

interface FloorItem {
  floor: number;
  rooms: RoomItem[];
}

export function BedMapView({ hostelId, canEdit, isOwner = true }: { hostelId: string; canEdit: boolean; isOwner?: boolean }) {
  const [floors, setFloors] = useState<FloorItem[]>([]);
  const [stats, setStats] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [showAddRoom, setShowAddRoom] = useState(false);
  const [showEditRoom, setShowEditRoom] = useState(false);
  const [editingRoom, setEditingRoom] = useState<RoomItem | null>(null);
  const [transferSource, setTransferSource] = useState<BedItem | null>(null);
  const [targetBedId, setTargetBedId] = useState("");
  const [message, setMessage] = useState("");
  const [roomForm, setRoomForm] = useState({ floor: "1", number: "", sharing: "2", baseRentRupees: "8500", hasAc: false });
  const [editRoomForm, setEditRoomForm] = useState({ floor: "1", number: "", sharing: "2", baseRentRupees: "8500", hasAc: false, amenities: "" });

  // Trigger refresh of sidebar bed count via custom event
  const notifyBedCountChanged = () => {
    window.dispatchEvent(new Event("hms:beds-changed"));
  };

  const loadMap = () => {
    setLoading(true);
    const q = hostelId ? `?hostelId=${hostelId}` : "";
    apiFetch<{ floors: FloorItem[]; stats: Record<string, number> }>(`/bed-map${q}`)
      .then((d) => {
        setFloors(d.floors || []);
        setStats(d.stats || {});
      })
      .catch(console.error)
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    setMessage("");
    loadMap();
  }, [hostelId]);

  const vacantBeds = floors.flatMap((f) => f.rooms.flatMap((r) => r.beds.filter((b) => b.status === "vacant").map((b) => ({ ...b, roomNo: r.number }))));

  const handleAddRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hostelId) return setMessage("Please select a specific hostel first.");
    try {
      await apiFetch("/rooms/bulk", {
        method: "POST",
        body: JSON.stringify({
          hostelId,
          rooms: [
            {
              floor: Number(roomForm.floor),
              number: roomForm.number,
              sharing: Number(roomForm.sharing),
              baseRentRupees: Number(roomForm.baseRentRupees),
              hasAc: roomForm.hasAc,
              amenities: roomForm.hasAc ? ["AC", "WiFi", "Wardrobe"] : ["WiFi", "Wardrobe"],
            },
          ],
        }),
      });
      setShowAddRoom(false);
      setRoomForm({ floor: "1", number: "", sharing: "2", baseRentRupees: "8500", hasAc: false });
      setMessage("Room and beds created!");
      notifyBedCountChanged();
      loadMap();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Failed to create room");
    }
  };

  const handleEditRoom = (room: RoomItem) => {
    setEditingRoom(room);
    setEditRoomForm({
      floor: String(room.floor),
      number: room.number,
      sharing: String(room.sharing),
      baseRentRupees: String(room.baseRentPaise / 100),
      hasAc: room.hasAc,
      amenities: room.amenities.join(", "),
    });
    setShowEditRoom(true);
  };

  const handleUpdateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRoom) return;
    try {
      const payload: Record<string, unknown> = {
        floor: Number(editRoomForm.floor),
        number: editRoomForm.number,
        sharing: Number(editRoomForm.sharing),
        hasAc: editRoomForm.hasAc,
        amenities: editRoomForm.amenities.split(",").map((a) => a.trim()).filter(Boolean),
      };
      if (isOwner) {
        payload.baseRentRupees = Number(editRoomForm.baseRentRupees);
      }
      await apiFetch(`/rooms/${editingRoom._id}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      setShowEditRoom(false);
      setEditingRoom(null);
      setMessage("Room updated successfully!");
      notifyBedCountChanged();
      loadMap();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Failed to update room");
    }
  };

  const handleToggleMaintenance = async (bed: BedItem) => {
    const next = bed.status === "maintenance" ? "vacant" : "maintenance";
    try {
      await apiFetch(`/beds/${bed._id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: next }),
      });
      loadMap();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Update failed");
    }
  };

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferSource?.currentResidentId || !targetBedId) return;
    try {
      await apiFetch("/beds/transfer", {
        method: "POST",
        body: JSON.stringify({
          residentId: transferSource.currentResidentId._id,
          targetBedId,
          reason: "Transferred via bed map",
        }),
      });
      setTransferSource(null);
      setTargetBedId("");
      setMessage("Resident transferred successfully! Allotment history preserved.");
      notifyBedCountChanged();
      loadMap();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Transfer failed");
    }
  };

  return (
    <div className="space-y-5">
      {/* Toolbar & Legend */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-3 text-xs font-medium">
          {Object.entries(BED_STATUS_META).map(([key, meta]) => (
            <span key={key} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-50 border border-slate-200">
              <span className={`w-2.5 h-2.5 rounded-full ${meta.dot}`} />
              {meta.label}: <strong>{stats[key] ?? 0}</strong>
            </span>
          ))}
        </div>

        {canEdit && isOwner && (
          <button
            onClick={() => setShowAddRoom(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg transition"
          >
            <Plus className="w-4 h-4" /> Add Room & Beds
          </button>
        )}
      </div>

      {message && (
        <div className="p-3 bg-indigo-50 border border-indigo-200 text-indigo-800 text-sm rounded-lg flex justify-between items-center">
          <span>{message}</span>
          <button onClick={() => setMessage("")}><X className="w-4 h-4" /></button>
        </div>
      )}

      {loading ? (
        <div className="text-sm text-slate-500 py-8 text-center">Loading bed map...</div>
      ) : floors.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-10 text-center text-slate-500 text-sm">
          No rooms configured yet. Click &ldquo;Add Room & Beds&rdquo; to set up your first floor.
        </div>
      ) : (
        <div className="space-y-6">
          {floors.map((floor) => (
            <div key={floor.floor} className="space-y-3">
              <h3 className="text-sm font-bold text-slate-700 uppercase tracking-wider">Floor {floor.floor}</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {floor.rooms.map((room) => (
                  <div key={room._id} className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
                    <div className="flex items-start justify-between mb-3">
                      <div>
                        <div className="font-bold text-slate-900">Room {room.number}</div>
                        <div className="text-xs text-slate-500">
                          {room.sharing}-Sharing · {room.hasAc ? "AC" : "Non-AC"} · {formatINR(room.baseRentPaise)}/mo
                        </div>
                      </div>
                      <div className="flex gap-1 flex-wrap justify-end max-w-[140px]">
                        {room.amenities.slice(0, 2).map((a) => (
                          <span key={a} className="px-1.5 py-0.5 text-[10px] rounded bg-slate-100 text-slate-600">{a}</span>
                        ))}
                        {canEdit && (
                          <button
                            onClick={() => handleEditRoom(room)}
                            className="ml-auto inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700"
                            title="Edit room"
                          >
                            <Edit2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      {room.beds.map((bed) => {
                        const meta = BED_STATUS_META[bed.status] || BED_STATUS_META.vacant;
                        return (
                          <div key={bed._id} className={`rounded-lg border p-2.5 ${meta.bg} ${meta.border}`}>
                            <div className="flex items-center justify-between">
                              <span className={`text-xs font-bold ${meta.text}`}>Bed {bed.label}</span>
                              <span className={`text-[10px] font-semibold uppercase ${meta.text}`}>{meta.label}</span>
                            </div>
                            <div className="mt-1.5 text-xs text-slate-700 truncate min-h-[16px]">
                              {bed.currentResidentId?.name || bed.reservedForName || (bed.status === "maintenance" ? "Under repair" : "Available")}
                            </div>
                            {bed.reservedUntil && (
                              <div className="text-[10px] text-amber-700 mt-0.5">Hold till {formatDate(bed.reservedUntil)}</div>
                            )}
                            {bed.currentResidentId?.intendedMoveOutAt && (
                              <div className="text-[10px] text-purple-700 mt-0.5">Out: {formatDate(bed.currentResidentId.intendedMoveOutAt)}</div>
                            )}
                            {canEdit && (
                              <div className="mt-2 flex gap-1">
                                {(bed.status === "vacant" || bed.status === "maintenance") && (
                                  <button
                                    onClick={() => handleToggleMaintenance(bed)}
                                    className="text-[10px] inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/80 hover:bg-white border border-slate-200 text-slate-700"
                                  >
                                    <Wrench className="w-2.5 h-2.5" />
                                    {bed.status === "maintenance" ? "Set Vacant" : "Maint."}
                                  </button>
                                )}
                                {(bed.status === "occupied" || bed.status === "on_notice") && bed.currentResidentId && (
                                  <button
                                    onClick={() => setTransferSource(bed)}
                                    className="text-[10px] inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/80 hover:bg-white border border-slate-200 text-indigo-700"
                                  >
                                    <ArrowRightLeft className="w-2.5 h-2.5" /> Transfer
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Add Room Modal */}
      {showAddRoom && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-6 shadow-xl">
            <div className="flex justify-between items-center mb-4">
              <h3 className="font-bold text-slate-900">Add Room & Beds (BED-1)</h3>
              <button onClick={() => setShowAddRoom(false)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleAddRoom} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-700">Floor</label>
                  <input type="number" required className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={roomForm.floor} onChange={(e) => setRoomForm({ ...roomForm, floor: e.target.value })} />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-700">Room Number</label>
                  <input required placeholder="e.g. 302" className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={roomForm.number} onChange={(e) => setRoomForm({ ...roomForm, number: e.target.value })} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-700">Sharing (Beds)</label>
                  <input type="number" min={1} max={12} required className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={roomForm.sharing} onChange={(e) => setRoomForm({ ...roomForm, sharing: e.target.value })} />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-700">Monthly Rent (₹)</label>
                  <input type="number" required className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={roomForm.baseRentRupees} onChange={(e) => setRoomForm({ ...roomForm, baseRentRupees: e.target.value })} />
                </div>
              </div>
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={roomForm.hasAc} onChange={(e) => setRoomForm({ ...roomForm, hasAc: e.target.checked })} />
                Air Conditioned (AC)
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowAddRoom(false)} className="px-4 py-2 text-sm border rounded-lg">Cancel</button>
                <button type="submit" className="px-4 py-2 text-sm bg-indigo-600 text-white rounded-lg font-medium">Create Room</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Transfer Bed Modal (BED-4) */}
      {transferSource && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-6 shadow-xl">
            <div className="flex justify-between items-center mb-4">
              <h3 className="font-bold text-slate-900">Transfer Resident (BED-4)</h3>
              <button onClick={() => setTransferSource(null)}><X className="w-4 h-4" /></button>
            </div>
            <p className="text-sm text-slate-600 mb-3">
              Moving <strong>{transferSource.currentResidentId?.name}</strong> from Bed {transferSource.label}. Allotment history will be kept and rent adjusted from today.
            </p>
            <form onSubmit={handleTransfer} className="space-y-4">
              <div>
                <label className="text-xs font-medium text-slate-700">Select Vacant Target Bed</label>
                <select required className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={targetBedId} onChange={(e) => setTargetBedId(e.target.value)}>
                  <option value="">-- Choose vacant bed --</option>
                  {vacantBeds.map((vb) => (
                    <option key={vb._id} value={vb._id}>
                      Room {vb.roomNo} — Bed {vb.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setTransferSource(null)} className="px-4 py-2 text-sm border rounded-lg">Cancel</button>
                <button type="submit" className="px-4 py-2 text-sm bg-indigo-600 text-white rounded-lg font-medium">Confirm Transfer</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Room Modal (BED-3) */}
      {showEditRoom && editingRoom && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-6 shadow-xl">
            <div className="flex justify-between items-center mb-4">
              <h3 className="font-bold text-slate-900">Edit Room {editingRoom.number} (BED-3)</h3>
              <button onClick={() => setShowEditRoom(false)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleUpdateRoom} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-700">Floor</label>
                  <input type="number" required className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={editRoomForm.floor} onChange={(e) => setEditRoomForm({ ...editRoomForm, floor: e.target.value })} />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-700">Room Number</label>
                  <input required placeholder="e.g. 302" className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={editRoomForm.number} onChange={(e) => setEditRoomForm({ ...editRoomForm, number: e.target.value })} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-700">Sharing (Beds)</label>
                  <input type="number" min={1} max={12} required className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={editRoomForm.sharing} onChange={(e) => setEditRoomForm({ ...editRoomForm, sharing: e.target.value })} />
                  <p className="text-xs text-amber-700 mt-1">Cannot reduce below {editingRoom.beds.filter((b) => ["occupied", "on_notice", "reserved"].includes(b.status)).length} occupied/reserved/on-notice beds.</p>
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-700">Monthly Rent (₹)</label>
                  <input
                    type="number"
                    required
                    disabled={!isOwner}
                    title={!isOwner ? "Only the Owner can change room rent pricing" : undefined}
                    className="w-full mt-1 px-3 py-2 border rounded-lg text-sm disabled:bg-slate-100 disabled:text-slate-500"
                    value={editRoomForm.baseRentRupees}
                    onChange={(e) => setEditRoomForm({ ...editRoomForm, baseRentRupees: e.target.value })}
                  />
                  {!isOwner && <p className="text-[10px] text-slate-500 mt-1">Owner-controlled pricing (read-only for Warden).</p>}
                </div>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">Amenities (comma-separated)</label>
                <input type="text" placeholder="e.g. WiFi, AC, Wardrobe" className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={editRoomForm.amenities} onChange={(e) => setEditRoomForm({ ...editRoomForm, amenities: e.target.value })} />
              </div>
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={editRoomForm.hasAc} onChange={(e) => setEditRoomForm({ ...editRoomForm, hasAc: e.target.checked })} />
                Air Conditioned (AC)
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowEditRoom(false)} className="px-4 py-2 text-sm border rounded-lg">Cancel</button>
                <button type="submit" className="px-4 py-2 text-sm bg-indigo-600 text-white rounded-lg font-medium">Update Room</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
