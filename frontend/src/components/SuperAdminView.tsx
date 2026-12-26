"use client";

import { useEffect, useState } from "react";
import { Building2, PauseCircle, PlayCircle, Shield } from "lucide-react";
import { apiFetch, formatDate, formatINR } from "@/lib/api";

interface OrgRow {
  _id: string;
  name: string;
  city?: string;
  contactPhone: string;
  subscriptionStatus: string;
  renewsAt: string;
  planId?: { name: string; bedLimit: number; priceMonthlyPaise: number };
  usage: { hostelsCount: number; bedsCount: number; residentsCount: number; usersCount: number };
}

interface PlanRow {
  _id: string;
  name: string;
  code: string;
  priceMonthlyPaise: number;
  bedLimit: number;
  hostelLimit: number;
  features: string[];
}

interface OverviewData {
  platform: {
    organisations: { total: number; active: number; trial: number; suspended: number; expired: number };
    infrastructure: { hostels: number; beds: number; residents: number };
    billing: { monthlyRevenueInvoiced: number; currency: string };
  };
}

export function SuperAdminView() {
  const [orgs, setOrgs] = useState<OrgRow[]>([]);
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [overview, setOverview] = useState<OverviewData["platform"] | null>(null);
  const [msg, setMsg] = useState("");

  const load = () => {
    Promise.all([
      apiFetch<{ organisations: OrgRow[] }>("/admin/organisations"),
      apiFetch<{ plans: PlanRow[] }>("/admin/plans"),
      apiFetch<OverviewData>("/admin/overview"),
    ])
      .then(([o, p, ov]) => {
        setOrgs(o.organisations || []);
        setPlans(p.plans || []);
        setOverview(ov?.platform || null);
      })
      .catch(console.error);
  };

  useEffect(() => {
    load();
  }, []);

  const toggleStatus = async (org: OrgRow) => {
    const next = org.subscriptionStatus === "suspended" ? "active" : "suspended";
    try {
      await apiFetch(`/admin/organisations/${org._id}/status`, {
        method: "PATCH",
        body: JSON.stringify({
          subscriptionStatus: next,
          reason: next === "suspended" ? "Admin suspension — read-only enforced" : "Reactivated",
        }),
      });
      setMsg(`${org.name} is now ${next.toUpperCase()}.`);
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Update failed");
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: "Total Organisations", value: overview?.organisations.total ?? 0 },
          { label: "Active / Trial", value: (overview?.organisations.active ?? 0) + (overview?.organisations.trial ?? 0) },
          { label: "Total Hostels", value: overview?.infrastructure.hostels ?? 0 },
          { label: "Total Beds Tracked", value: overview?.infrastructure.beds ?? 0 },
        ].map((k) => (
          <div key={k.label} className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
            <div className="text-xs font-semibold text-slate-500 uppercase">{k.label}</div>
            <div className="text-2xl font-bold text-slate-900 mt-1">{k.value}</div>
          </div>
        ))}
      </div>

      {msg && <div className="p-3 bg-indigo-50 text-indigo-800 border border-indigo-200 rounded-lg text-sm">{msg}</div>}

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center gap-2 font-semibold text-slate-900">
          <Building2 className="w-4 h-4 text-indigo-600" /> Organisations & Subscriptions (ORG-4)
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="text-left px-4 py-3">Organisation</th>
                <th className="text-left px-4 py-3">Plan</th>
                <th className="text-left px-4 py-3">Beds Used</th>
                <th className="text-left px-4 py-3">Status</th>
                <th className="text-left px-4 py-3">Renews</th>
                <th className="text-right px-4 py-3">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {orgs.map((o) => {
                const limit = o.planId?.bedLimit ?? 50;
                const pct = Math.min(100, Math.round((o.usage.bedsCount / limit) * 100));
                return (
                  <tr key={o._id}>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">{o.name}</div>
                      <div className="text-xs text-slate-500">{o.city} · {o.contactPhone}</div>
                    </td>
                    <td className="px-4 py-3">{o.planId?.name || "—"}</td>
                    <td className="px-4 py-3">
                      <div className="text-xs font-medium">{o.usage.bedsCount} / {limit} ({pct}%)</div>
                      <div className="w-24 bg-slate-100 h-1.5 rounded-full mt-1">
                        <div className={`h-full rounded-full ${pct >= 90 ? "bg-rose-500" : "bg-indigo-500"}`} style={{ width: `${pct}%` }} />
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-xs font-semibold capitalize ${
                          o.subscriptionStatus === "suspended"
                            ? "bg-rose-100 text-rose-700"
                            : o.subscriptionStatus === "trial"
                            ? "bg-amber-100 text-amber-700"
                            : "bg-emerald-100 text-emerald-700"
                        }`}
                      >
                        {o.subscriptionStatus}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">{formatDate(o.renewsAt)}</td>
                    <td className="px-4 py-3 text-right">
                      <button
                        onClick={() => toggleStatus(o)}
                        className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                          o.subscriptionStatus === "suspended"
                            ? "bg-emerald-600 text-white hover:bg-emerald-700"
                            : "bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100"
                        }`}
                      >
                        {o.subscriptionStatus === "suspended" ? <PlayCircle className="w-3.5 h-3.5" /> : <PauseCircle className="w-3.5 h-3.5" />}
                        {o.subscriptionStatus === "suspended" ? "Reactivate" : "Suspend"}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div>
        <h3 className="text-sm font-bold text-slate-800 mb-3 flex items-center gap-2">
          <Shield className="w-4 h-4 text-indigo-600" /> SaaS Plans (Page 7)
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {plans.map((p) => (
            <div key={p._id} className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
              <div className="font-bold text-slate-900">{p.name}</div>
              <div className="text-lg font-extrabold text-indigo-600 mt-1">
                {p.priceMonthlyPaise === 0 ? "Free" : formatINR(p.priceMonthlyPaise)}
                {p.priceMonthlyPaise > 0 && <span className="text-xs font-normal text-slate-500">/mo</span>}
              </div>
              <div className="text-xs text-slate-500 mt-2">
                {p.bedLimit} beds · {p.hostelLimit === -1 ? "Unlimited hostels" : `${p.hostelLimit} hostel(s)`}
              </div>
              <ul className="mt-3 space-y-1 text-xs text-slate-600">
                {p.features.slice(0, 3).map((f) => <li key={f}>• {f}</li>)}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
