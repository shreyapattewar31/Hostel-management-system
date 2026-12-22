"use client";

import { useEffect, useState } from "react";
import { Plus, Printer, RotateCcw, Sparkles, X } from "lucide-react";
import { apiFetch, formatDate, formatINR } from "@/lib/api";

interface InvoiceRow {
  _id: string;
  invoiceNumber: string;
  period: string;
  type: string;
  totalPaise: number;
  paidPaise: number;
  lateFeePaise: number;
  dueAt: string;
  status: string;
  residentId?: { _id: string; name: string; phone: string };
}

interface PaymentRow {
  _id: string;
  receiptNumber: string;
  amountPaise: number;
  mode: string;
  reference?: string;
  status: string;
  paidAt: string;
  reversedReason?: string;
  residentId?: { name: string; phone: string };
  hostelId?: { name: string; address?: string; city?: string };
}

interface ExpenseRow {
  _id: string;
  category: string;
  description: string;
  amountPaise: number;
  date: string;
  status: string;
  reversedReason?: string;
}

export function BillingView({ hostelId, canEdit }: { hostelId: string; canEdit: boolean }) {
  const [subTab, setSubTab] = useState<"invoices" | "payments" | "expenses">("invoices");
  const [invoices, setInvoices] = useState<InvoiceRow[]>([]);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [expenses, setExpenses] = useState<ExpenseRow[]>([]);
  const [msg, setMsg] = useState("");
  const [receipt, setReceipt] = useState<PaymentRow | null>(null);
  const [payTarget, setPayTarget] = useState<InvoiceRow | null>(null);
  const [payAmount, setPayAmount] = useState("");
  const [payMode, setPayMode] = useState("upi");
  const [showExpense, setShowExpense] = useState(false);
  const [expForm, setExpForm] = useState({ category: "electricity", description: "", amountRupees: "" });

  const load = () => {
    const q = hostelId ? `?hostelId=${hostelId}` : "";
    Promise.all([
      apiFetch<{ invoices: InvoiceRow[] }>(`/invoices${q}`),
      apiFetch<{ payments: PaymentRow[] }>(`/payments${q}`),
      apiFetch<{ expenses: ExpenseRow[] }>(`/expenses${q}`),
    ])
      .then(([i, p, e]) => {
        setInvoices(i.invoices || []);
        setPayments(p.payments || []);
        setExpenses(e.expenses || []);
      })
      .catch(console.error);
  };

  useEffect(() => {
    load();
  }, [hostelId]);

  const handleGenerate = async (preview: boolean) => {
    if (!hostelId) return setMsg("Please select a specific hostel first.");
    const period = new Date().toISOString().slice(0, 7);
    try {
      const res = await apiFetch<{ createdCount: number; skippedCount: number; items: Array<unknown> }>("/invoices/generate", {
        method: "POST",
        body: JSON.stringify({ hostelId, period, preview }),
      });
      setMsg(
        preview
          ? `Preview for ${period}: ${res.items.length - res.skippedCount} new invoice(s) would be generated (${res.skippedCount} already exist).`
          : `Generated ${res.createdCount} invoice(s) for ${period} (${res.skippedCount} skipped as duplicate).`
      );
      if (!preview) load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Generation failed");
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget?.residentId) return;
    try {
      await apiFetch("/payments", {
        method: "POST",
        body: JSON.stringify({
          residentId: payTarget.residentId._id,
          amountRupees: Number(payAmount),
          mode: payMode,
        }),
      });
      setPayTarget(null);
      setPayAmount("");
      setMsg("Payment recorded! Allocated FIFO (oldest due first) & receipt issued.");
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Payment failed");
    }
  };

  const handleReversePayment = async (p: PaymentRow) => {
    const reason = prompt(`Enter reversal reason for ${p.receiptNumber} (entries are never deleted):`);
    if (!reason) return;
    try {
      await apiFetch(`/payments/${p._id}/reverse`, {
        method: "POST",
        body: JSON.stringify({ reason }),
      });
      setMsg(`Receipt ${p.receiptNumber} reversed and invoice dues updated.`);
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Reversal failed");
    }
  };

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hostelId) return setMsg("Please select a specific hostel first.");
    try {
      await apiFetch("/expenses", {
        method: "POST",
        body: JSON.stringify({
          hostelId,
          category: expForm.category,
          description: expForm.description,
          amountRupees: Number(expForm.amountRupees),
        }),
      });
      setShowExpense(false);
      setExpForm({ category: "electricity", description: "", amountRupees: "" });
      setMsg("Expense recorded!");
      load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Failed");
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1 bg-white p-1 rounded-lg border border-slate-200">
          {(["invoices", "payments", "expenses"] as const).map((t) => (
            <button
              key={t}
              onClick={() => setSubTab(t)}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-md capitalize ${subTab === t ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-50"}`}
            >
              {t} ({t === "invoices" ? invoices.length : t === "payments" ? payments.length : expenses.length})
            </button>
          ))}
        </div>

        <div className="flex gap-2">
          {canEdit && subTab === "invoices" && (
            <>
              <button onClick={() => handleGenerate(true)} className="px-3 py-2 text-xs font-semibold border border-slate-300 bg-white rounded-lg hover:border-indigo-400">
                Preview Rent Run
              </button>
              <button onClick={() => handleGenerate(false)} className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700">
                <Sparkles className="w-3.5 h-3.5" /> Generate Monthly Invoices
              </button>
            </>
          )}
          {canEdit && subTab === "expenses" && (
            <button onClick={() => setShowExpense(true)} className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-indigo-600 text-white rounded-lg">
              <Plus className="w-3.5 h-3.5" /> Record Expense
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

      {subTab === "invoices" && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="text-left px-4 py-3">Invoice</th>
                <th className="text-left px-4 py-3">Resident</th>
                <th className="text-left px-4 py-3">Total + Late</th>
                <th className="text-left px-4 py-3">Paid</th>
                <th className="text-left px-4 py-3">Due Date</th>
                <th className="text-left px-4 py-3">Status</th>
                <th className="text-right px-4 py-3">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {invoices.map((inv) => {
                const due = inv.totalPaise + inv.lateFeePaise - inv.paidPaise;
                return (
                  <tr key={inv._id}>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">{inv.invoiceNumber}</div>
                      <div className="text-xs text-slate-500">{inv.period} · {inv.type}</div>
                    </td>
                    <td className="px-4 py-3 text-xs font-medium">{inv.residentId?.name || "—"}</td>
                    <td className="px-4 py-3 text-xs">
                      <span className="font-semibold">{formatINR(inv.totalPaise)}</span>
                      {inv.lateFeePaise > 0 && <span className="text-rose-600 ml-1">(+{formatINR(inv.lateFeePaise)} late)</span>}
                    </td>
                    <td className="px-4 py-3 text-xs text-emerald-700 font-medium">{formatINR(inv.paidPaise)}</td>
                    <td className="px-4 py-3 text-xs text-slate-500">{formatDate(inv.dueAt)}</td>
                    <td className="px-4 py-3">
                      <span className={`px-2 py-0.5 rounded-full text-xs font-semibold capitalize ${
                        inv.status === "paid" ? "bg-emerald-50 text-emerald-700" : inv.status === "partial" ? "bg-amber-50 text-amber-700" : "bg-rose-50 text-rose-700"
                      }`}>
                        {inv.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      {canEdit && due > 0 && (
                        <button
                          onClick={() => {
                            setPayTarget(inv);
                            setPayAmount(String(due / 100));
                          }}
                          className="px-3 py-1 bg-emerald-600 text-white text-xs font-semibold rounded-md hover:bg-emerald-700"
                        >
                          Record Payment
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {subTab === "payments" && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="text-left px-4 py-3">Receipt #</th>
                <th className="text-left px-4 py-3">Resident</th>
                <th className="text-left px-4 py-3">Amount</th>
                <th className="text-left px-4 py-3">Mode</th>
                <th className="text-left px-4 py-3">Status</th>
                <th className="text-right px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {payments.map((p) => (
                <tr key={p._id} className={p.status === "reversed" ? "opacity-60" : ""}>
                  <td className="px-4 py-3 font-mono text-xs font-semibold">{p.receiptNumber}</td>
                  <td className="px-4 py-3 text-xs">{p.residentId?.name || "—"}</td>
                  <td className="px-4 py-3 text-xs font-semibold">{formatINR(p.amountPaise)}</td>
                  <td className="px-4 py-3 text-xs uppercase">{p.mode}</td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-semibold capitalize ${p.status === "captured" ? "bg-emerald-50 text-emerald-700" : "bg-slate-200 text-slate-700"}`}>
                      {p.status}
                    </span>
                    {p.reversedReason && <div className="text-[10px] text-rose-600 mt-0.5">{p.reversedReason}</div>}
                  </td>
                  <td className="px-4 py-3 text-right space-x-2">
                    <button onClick={() => setReceipt(p)} className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border rounded-md hover:bg-slate-50">
                      <Printer className="w-3 h-3" /> Receipt
                    </button>
                    {canEdit && p.status === "captured" && (
                      <button onClick={() => handleReversePayment(p)} className="inline-flex items-center gap-1 px-2.5 py-1 text-xs text-rose-700 border border-rose-200 rounded-md hover:bg-rose-50">
                        <RotateCcw className="w-3 h-3" /> Reverse
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {subTab === "expenses" && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="text-left px-4 py-3">Category</th>
                <th className="text-left px-4 py-3">Description</th>
                <th className="text-left px-4 py-3">Date</th>
                <th className="text-left px-4 py-3">Amount</th>
                <th className="text-left px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {expenses.map((ex) => (
                <tr key={ex._id}>
                  <td className="px-4 py-3 text-xs font-semibold capitalize">{ex.category}</td>
                  <td className="px-4 py-3 text-xs">{ex.description}</td>
                  <td className="px-4 py-3 text-xs text-slate-500">{formatDate(ex.date)}</td>
                  <td className="px-4 py-3 text-xs font-semibold text-rose-600">{formatINR(ex.amountPaise)}</td>
                  <td className="px-4 py-3 text-xs capitalize">{ex.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Record Payment Modal */}
      {payTarget && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-sm w-full p-6 shadow-xl">
            <h3 className="font-bold text-slate-900 mb-3">Record Payment (FIFO)</h3>
            <p className="text-xs text-slate-500 mb-3">For <strong>{payTarget.residentId?.name}</strong> — part payments clear oldest due first.</p>
            <form onSubmit={handleRecordPayment} className="space-y-3">
              <div>
                <label className="text-xs font-medium text-slate-700">Amount (₹)</label>
                <input type="number" step="1" required className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">Mode</label>
                <select className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" value={payMode} onChange={(e) => setPayMode(e.target.value)}>
                  <option value="upi">UPI</option>
                  <option value="cash">Cash</option>
                  <option value="bank_transfer">Bank Transfer</option>
                  <option value="card">Card</option>
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setPayTarget(null)} className="px-4 py-2 text-xs border rounded-lg">Cancel</button>
                <button type="submit" className="px-4 py-2 text-xs bg-emerald-600 text-white rounded-lg font-semibold">Save & Issue Receipt</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Expense Modal */}
      {showExpense && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-sm w-full p-6 shadow-xl">
            <h3 className="font-bold text-slate-900 mb-3">Record Expense (BIL-7)</h3>
            <form onSubmit={handleAddExpense} className="space-y-3">
              <select className="w-full px-3 py-2 border rounded-lg text-sm" value={expForm.category} onChange={(e) => setExpForm({ ...expForm, category: e.target.value })}>
                <option value="electricity">Electricity</option>
                <option value="water">Water</option>
                <option value="food">Food / Groceries</option>
                <option value="salary">Staff Salary</option>
                <option value="maintenance">Maintenance</option>
                <option value="internet">Internet</option>
                <option value="other">Other</option>
              </select>
              <input required placeholder="Description" className="w-full px-3 py-2 border rounded-lg text-sm" value={expForm.description} onChange={(e) => setExpForm({ ...expForm, description: e.target.value })} />
              <input type="number" required placeholder="Amount (₹)" className="w-full px-3 py-2 border rounded-lg text-sm" value={expForm.amountRupees} onChange={(e) => setExpForm({ ...expForm, amountRupees: e.target.value })} />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setShowExpense(false)} className="px-4 py-2 text-xs border rounded-lg">Cancel</button>
                <button type="submit" className="px-4 py-2 text-xs bg-indigo-600 text-white rounded-lg font-semibold">Record</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Printable Receipt Modal (BIL-6) */}
      {receipt && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-6 shadow-2xl">
            <div className="border-b pb-4 mb-4 flex justify-between items-start">
              <div>
                <div className="text-xs uppercase font-bold text-indigo-600">Payment Receipt</div>
                <div className="text-lg font-bold text-slate-900">{receipt.hostelId?.name || "Hostel"}</div>
                <div className="text-xs text-slate-500">{receipt.hostelId?.address} {receipt.hostelId?.city}</div>
              </div>
              <div className="text-right">
                <div className="font-mono text-sm font-bold">{receipt.receiptNumber}</div>
                <div className="text-xs text-slate-500">{formatDate(receipt.paidAt)}</div>
              </div>
            </div>
            <div className="space-y-2 text-sm">
              <div className="flex justify-between"><span className="text-slate-500">Received From</span><span className="font-semibold">{receipt.residentId?.name}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">Payment Mode</span><span className="uppercase font-medium">{receipt.mode}</span></div>
              <div className="flex justify-between"><span className="text-slate-500">Reference</span><span className="font-mono text-xs">{receipt.reference || "—"}</span></div>
              <div className="border-t pt-2 mt-2 flex justify-between text-base font-bold">
                <span>Amount Paid</span>
                <span className="text-emerald-700">{formatINR(receipt.amountPaise)}</span>
              </div>
            </div>
            <div className="no-print flex justify-end gap-2 mt-6">
              <button onClick={() => setReceipt(null)} className="px-4 py-2 text-xs border rounded-lg">Close</button>
              <button onClick={() => window.print()} className="px-4 py-2 text-xs bg-indigo-600 text-white rounded-lg font-semibold inline-flex items-center gap-1">
                <Printer className="w-3.5 h-3.5" /> Print / Save PDF
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
