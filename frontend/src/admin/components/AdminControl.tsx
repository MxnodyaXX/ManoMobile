"use client";

import { Fragment, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import AgentsManager from "@/admin/components/repair/AgentsManager";
import { useToast } from "@/lib/ui/toast";
import { inputStyle, labelStyle, thStyle, tdStyle, btnAccent, DeleteConfirm } from "@/admin/components/shared/adminUi";
import { useIsMobile } from "@/cashier/hooks/useIsMobile";
import Barcode from "react-barcode";
import {
  Tag, Tags, Layers, Truck, Barcode as BarcodeIcon, Settings, Boxes, Wrench, SlidersHorizontal,
  Plus, Edit2, Trash2, X, Search, Phone, Mail, Eye, KeyRound, Check, ChevronDown,
  Store, MapPin, CalendarDays, Building2, Package, ClipboardCheck,
  CheckCircle2, XCircle, Clock, AlertTriangle, AlertCircle, Star, Copy,
} from "lucide-react";
import {
  useInventory,
  type Brand, type Category, type Subcategory, type Supplier, type BarcodeSettings,
} from "@/cashier/contexts/InventoryContext";
import { useRepair, type RepairDealer } from "@/cashier/contexts/RepairContext";
import { useParts, type PartRequestStatus } from "@/cashier/contexts/PartsContext";
import {
  useBarcodeTemplates, createTemplate, updateTemplate, deleteTemplate, setDefaultTemplate,
  fetchRepairSlots, setRepairSlot, REPAIR_SLOT_LABEL,
  LAYOUT_LABELS, type BarcodeTemplate, type BarcodeLayout, type RepairAudience, type RepairTagSlot,
} from "@/lib/inventory/barcodeTemplates";
import {
  useDeviceFaults, createDeviceFault, updateDeviceFault, deleteDeviceFault, type DeviceFault,
} from "@/lib/repair/deviceFaults";
import LabelCanvas from "@/admin/components/barcode/LabelCanvas";
import ReceiptTemplateManager from "@/admin/components/barcode/ReceiptTemplateManager";
import type { LabelElement } from "@/lib/inventory/labelElements";

/** A template being edited. Identity and default-ness are not editable here —
 *  they are set by saving and by the Set as Default action. */
type TemplateDraft = Omit<BarcodeTemplate, "id" | "isDefault">;

// ─── Chip toggle helper ───────────────────────────────────────────────────────

function ChipGroup({ items, selected, onToggle, hint }: {
  items: { id: number; label: string }[];
  selected: number[];
  onToggle: (id: number) => void;
  hint?: string;
}) {
  return (
    <div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
        {items.map(it => {
          const sel = selected.includes(it.id);
          return (
            <button key={it.id} onClick={() => onToggle(it.id)} style={{ padding: "4px 12px", borderRadius: 20, cursor: "pointer", fontFamily: "'Plus Jakarta Sans', sans-serif", fontSize: 12, fontWeight: sel ? 600 : 400, border: sel ? "1px solid var(--accent-glow)" : "1px solid var(--border)", background: sel ? "var(--accent-dim)" : "transparent", color: sel ? "var(--accent)" : "var(--text-secondary)" }}>
              {it.label}
            </button>
          );
        })}
      </div>
      {hint && <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4, fontFamily: "'Plus Jakarta Sans', sans-serif" }}>{hint}</div>}
    </div>
  );
}

// ─── Simple Name Modal (single free-text field: Category, Device Fault) ─────

function NameModal({ title, initial, onSave, onClose }: { title: string; initial: string; onSave: (name: string) => void; onClose: () => void }) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState("");
  function handleSave() {
    if (!value.trim()) { setError("Name is required"); return; }
    onSave(value.trim());
  }
  return createPortal(
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.55)", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center" }}>
      <div style={{ background: "var(--bg-card)", border: "1px solid var(--border)", borderRadius: 14, padding: 28, width: 360, fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 20 }}>
          <div style={{ fontSize: 16, fontWeight: 700, color: "var(--text-primary)" }}>{title}</div>
          <button onClick={onClose} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--text-muted)", padding: 4 }}><X size={16} /></button>
        </div>
        <div style={{ marginBottom: 20 }}>
          <label style={labelStyle}>Name</label>
          <input autoFocus type="text" value={value} onChange={e => { setValue(e.target.value); setError(""); }} onKeyDown={e => e.key === "Enter" && handleSave()} placeholder="Enter name…" style={{ ...inputStyle, borderColor: error ? "#dc2626" : "var(--border)" }} />
          {error && <div style={{ fontSize: 11, color: "#dc2626", marginTop: 3 }}>{error}</div>}
        </div>
        <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
          <button onClick={onClose} style={{ padding: "8px 18px", borderRadius: 8, border: "1px solid var(--border)", background: "transparent", color: "var(--text-secondary)", cursor: "pointer", fontSize: 13, fontFamily: "'Plus Jakarta Sans', sans-serif" }}>Cancel</button>
          <button onClick={handleSave} style={{ padding: "8px 18px", borderRadius: 8, border: "none", background: "var(--accent)", color: "#fff", cursor: "pointer", fontSize: 13, fontWeight: 600, fontFamily: "'Plus Jakarta Sans', sans-serif" }}>Save</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// ─── Brand Modal ──────────────────────────────────────────────────────────────

function BrandModal({ brand, onSave, onClose }: { brand: Brand | null; onSave: (b: Brand) => void; onClose: () => void }) {
  const { categories } = useInventory();
  const [name, setName]           = useState(brand?.name ?? "");
  const [type, setType]           = useState<Brand["type"]>(brand?.type ?? "accessory");
  const [catIds, setCatIds]       = useState<number[]>(brand?.categoryIds ?? []);
  const [nameError, setNameError] = useState("");

  const toggle = (id: number) => setCatIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);

  function handleSave() {
    if (!name.trim()) { setNameError("Name is required"); return; }
    onSave({ id: brand?.id ?? Date.now(), name: name.trim(), type, categoryIds: type === "device" ? [] : catIds, active: brand?.active ?? true });
  }

  const typeOptions: { value: Brand["type"]; label: string; desc: string }[] = [
    { value: "device",    label: "Device Brand",    desc: "Phones, tablets, etc."   },
    { value: "accessory", label: "Accessory Brand", desc: "Cases, cables, audio…"   },
    { value: "both",      label: "Both",            desc: "Devices & accessories"   },
  ];

  return createPortal(
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.55)", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
      <div style={{ background: "var(--bg-card)", border: "1px solid var(--border)", borderRadius: 16, width: "100%", maxWidth: 480, maxHeight: "90vh", overflowY: "auto", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
        <div style={{ padding: "20px 24px 16px", borderBottom: "1px solid var(--border)", display: "flex", alignItems: "center", justifyContent: "space-between", position: "sticky", top: 0, background: "var(--bg-card)", zIndex: 1 }}>
          <div>
            <div style={{ fontSize: 16, fontWeight: 700, color: "var(--text-primary)" }}>{brand ? "Edit Brand" : "Add Brand"}</div>
            <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>Configure brand type and category associations</div>
          </div>
          <button onClick={onClose} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--text-muted)", padding: 4 }}><X size={18} /></button>
        </div>

        <div style={{ padding: "20px 24px", display: "flex", flexDirection: "column", gap: 16 }}>
          {/* Name */}
          <div>
            <label style={labelStyle}>Brand Name</label>
            <input autoFocus type="text" value={name} onChange={e => { setName(e.target.value); setNameError(""); }} style={{ ...inputStyle, borderColor: nameError ? "#dc2626" : "var(--border)" }} placeholder="e.g. Baseus" />
            {nameError && <div style={{ fontSize: 11, color: "#dc2626", marginTop: 3 }}>{nameError}</div>}
          </div>

          {/* Type */}
          <div>
            <label style={labelStyle}>Brand Type</label>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {typeOptions.map(t => (
                <button key={t.value} onClick={() => setType(t.value)} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 14px", borderRadius: 10, cursor: "pointer", fontFamily: "'Plus Jakarta Sans', sans-serif", textAlign: "left", border: type === t.value ? "1px solid var(--accent-glow)" : "1px solid var(--border)", background: type === t.value ? "var(--accent-dim)" : "var(--bg-surface)" }}>
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600, color: type === t.value ? "var(--accent)" : "var(--text-primary)" }}>{t.label}</div>
                    <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 1 }}>{t.desc}</div>
                  </div>
                  {type === t.value && <div style={{ width: 20, height: 20, borderRadius: "50%", background: "var(--accent)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><Check size={11} color="#fff" /></div>}
                </button>
              ))}
            </div>
          </div>

          {/* Categories (only for accessory / both) */}
          {(type === "accessory" || type === "both") && (
            <div>
              <label style={labelStyle}>Relevant Categories</label>
              <ChipGroup
                items={categories.map(c => ({ id: c.id, label: c.name }))}
                selected={catIds}
                onToggle={toggle}
                hint="Leave empty to show for all accessory categories"
              />
            </div>
          )}
        </div>

        <div style={{ padding: "16px 24px 20px", borderTop: "1px solid var(--border)", display: "flex", gap: 10, justifyContent: "flex-end", position: "sticky", bottom: 0, background: "var(--bg-card)" }}>
          <button onClick={onClose} style={{ padding: "9px 20px", borderRadius: 8, border: "1px solid var(--border)", background: "transparent", color: "var(--text-secondary)", cursor: "pointer", fontSize: 13, fontFamily: "'Plus Jakarta Sans', sans-serif" }}>Cancel</button>
          <button onClick={handleSave} style={{ ...btnAccent, padding: "9px 20px" }}>{brand ? "Save Changes" : "Add Brand"}</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// ─── Supplier Modal ───────────────────────────────────────────────────────────

function SupplierModal({ supplier, onSave, onClose }: { supplier: Supplier | null; onSave: (s: Supplier) => void; onClose: () => void }) {
  const { brands } = useInventory();
  const blank: Supplier = { id: 0, name: "", phone: "", email: "", brandIds: [], active: true };
  const [form, setForm] = useState<Supplier>(supplier ?? blank);
  const [errors, setErrors] = useState<Partial<Record<keyof Supplier, string>>>({});

  const set = (k: keyof Supplier, v: string) => setForm(f => ({ ...f, [k]: v }));
  const toggleBrand = (id: number) => setForm(f => ({ ...f, brandIds: f.brandIds.includes(id) ? f.brandIds.filter(x => x !== id) : [...f.brandIds, id] }));

  function validate() {
    const e: typeof errors = {};
    if (!form.name.trim()) e.name = "Name is required";
    setErrors(e);
    return Object.keys(e).length === 0;
  }

  function handleSave() {
    if (!validate()) return;
    onSave({ ...form, id: form.id || Date.now() });
  }

  const field = (label: string, key: keyof Supplier, placeholder = "") => (
    <div>
      <label style={labelStyle}>{label}</label>
      <input type="text" value={form[key] as string} onChange={e => { set(key, e.target.value); setErrors(p => ({ ...p, [key]: undefined })); }} placeholder={placeholder} style={{ ...inputStyle, borderColor: errors[key] ? "#dc2626" : "var(--border)" }} />
      {errors[key] && <div style={{ fontSize: 11, color: "#dc2626", marginTop: 3 }}>{errors[key]}</div>}
    </div>
  );

  return createPortal(
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.55)", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
      <div style={{ background: "var(--bg-card)", border: "1px solid var(--border)", borderRadius: 16, width: "100%", maxWidth: 480, maxHeight: "90vh", overflowY: "auto", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
        <div style={{ padding: "20px 24px 16px", borderBottom: "1px solid var(--border)", display: "flex", alignItems: "center", justifyContent: "space-between", position: "sticky", top: 0, background: "var(--bg-card)", zIndex: 1 }}>
          <div>
            <div style={{ fontSize: 16, fontWeight: 700, color: "var(--text-primary)" }}>{supplier ? "Edit Supplier" : "Add Supplier"}</div>
            <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>Contact details and brand associations</div>
          </div>
          <button onClick={onClose} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--text-muted)", padding: 4 }}><X size={18} /></button>
        </div>
        <div style={{ padding: "20px 24px", display: "flex", flexDirection: "column", gap: 16 }}>
          {field("Supplier Name", "name", "e.g. TechImports PVT")}
          {field("Phone", "phone", "+94 77 000 0000")}
          {field("Email", "email", "orders@supplier.lk")}
          <div>
            <label style={labelStyle}>Supplied Brands</label>
            <ChipGroup
              items={brands.map(b => ({ id: b.id, label: b.name }))}
              selected={form.brandIds}
              onToggle={toggleBrand}
              hint="Leave empty to show for all brands"
            />
          </div>
        </div>
        <div style={{ padding: "16px 24px 20px", borderTop: "1px solid var(--border)", display: "flex", gap: 10, justifyContent: "flex-end", position: "sticky", bottom: 0, background: "var(--bg-card)" }}>
          <button onClick={onClose} style={{ padding: "9px 20px", borderRadius: 8, border: "1px solid var(--border)", background: "transparent", color: "var(--text-secondary)", cursor: "pointer", fontSize: 13, fontFamily: "'Plus Jakarta Sans', sans-serif" }}>Cancel</button>
          <button onClick={handleSave} style={{ ...btnAccent, padding: "9px 20px" }}>{supplier ? "Save Changes" : "Add Supplier"}</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// ─── Categories Manager ───────────────────────────────────────────────────────

function CategoriesManager() {
  const {
    categories, subcategories, loading, configured,
    addCategory, updateCategory, setCategoryActive, deleteCategory,
    addSubcategory, updateSubcategory, setSubcategoryActive, deleteSubcategory,
  } = useInventory();
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [modal, setModal] = useState<Category | null | "new">(null);
  const [deleteTarget, setDeleteTarget] = useState<Category | null>(null);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  // Subcategory add/edit shares one modal; `categoryId` is which row it opened
  // from — "new" preselects that category, editing shows the sub's own.
  const [subModal, setSubModal] = useState<{ sub: Subcategory | null; categoryId: number } | null>(null);
  const [subDeleteTarget, setSubDeleteTarget] = useState<Subcategory | null>(null);
  const [busy, setBusy] = useState(false);
  const filtered = categories.filter(c => c.name.toLowerCase().includes(search.toLowerCase()));

  const toggleExpand = (id: number) =>
    setExpanded(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });

  async function handleSave(name: string) {
    setBusy(true);
    try {
      if (modal && modal !== "new") await updateCategory(modal.id, name);
      else await addCategory(name);
      setModal(null);
    } catch (e) {
      toast.dialog("error", "Could not save category", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await deleteCategory(deleteTarget.id);
      setDeleteTarget(null);
    } catch (e) {
      toast.dialog("error", "Could not remove category", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleActive(c: Category) {
    setBusy(true);
    try {
      await setCategoryActive(c.id, !c.active);
    } catch (e) {
      toast.dialog("error", "Could not update category", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveSub(s: Subcategory) {
    setBusy(true);
    try {
      const { id, active, ...rest } = s;
      if (subModal?.sub) await updateSubcategory(subModal.sub.id, rest);
      else await addSubcategory(rest);
      setSubModal(null);
    } catch (e) {
      toast.dialog("error", "Could not save subcategory", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteSub() {
    if (!subDeleteTarget) return;
    setBusy(true);
    try {
      await deleteSubcategory(subDeleteTarget.id);
      setSubDeleteTarget(null);
    } catch (e) {
      toast.dialog("error", "Could not remove subcategory", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleSubActive(s: Subcategory) {
    setBusy(true);
    try {
      await setSubcategoryActive(s.id, !s.active);
    } catch (e) {
      toast.dialog("error", "Could not update subcategory", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
        <div style={{ position: "relative", flex: 1, maxWidth: 320 }}>
          <Search size={13} style={{ position: "absolute", left: 11, top: "50%", transform: "translateY(-50%)", color: "var(--text-muted)", pointerEvents: "none" }} />
          <input type="text" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search categories…" style={{ ...inputStyle, paddingLeft: 34, fontSize: 12 }} />
        </div>
        <button onClick={() => setModal("new")} style={btnAccent}><Plus size={13} /> Add Category</button>
      </div>
      <div style={{ background: "var(--bg-card)", border: "1px solid var(--border)", borderRadius: 14, overflow: "hidden" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
          <thead><tr><th style={{ ...thStyle, width: 32 }}></th><th style={thStyle}>#</th><th style={thStyle}>Category Name</th><th style={thStyle}>Subcategories</th><th style={thStyle}>Status</th><th style={{ ...thStyle, width: 110 }}></th></tr></thead>
          <tbody>
            {filtered.length === 0 ? <tr><td colSpan={6} style={{ ...tdStyle, textAlign: "center", padding: 36, color: "var(--text-muted)" }}>{search ? "No categories match" : "No categories added yet"}</td></tr>
              : filtered.map((c, i) => {
                const open = expanded.has(c.id);
                const subs = subcategories.filter(s => s.categoryId === c.id);
                return (
                <Fragment key={c.id}>
                  <tr style={{ opacity: c.active ? 1 : 0.55, cursor: "pointer" }} onClick={() => toggleExpand(c.id)}>
                    <td style={{ ...tdStyle, textAlign: "center", color: "var(--text-muted)" }}>
                      <ChevronDown size={14} style={{ transform: open ? "rotate(0deg)" : "rotate(-90deg)", transition: "transform 0.15s" }} />
                    </td>
                    <td style={{ ...tdStyle, color: "var(--text-muted)", fontSize: 12, width: 48 }}>{i + 1}</td>
                    <td style={tdStyle}><div style={{ display: "flex", alignItems: "center", gap: 9 }}><div style={{ width: 30, height: 30, borderRadius: 8, background: "var(--accent-dim)", border: "1px solid var(--accent-glow)", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--accent)", flexShrink: 0 }}><Tag size={13} /></div><span style={{ fontWeight: 500 }}>{c.name}</span></div></td>
                    <td style={{ ...tdStyle, fontSize: 12, color: "var(--text-secondary)" }}>{subs.length === 0 ? <span style={{ fontStyle: "italic", color: "var(--text-muted)" }}>None</span> : `${subs.length} subcategor${subs.length === 1 ? "y" : "ies"}`}</td>
                    <td style={tdStyle}>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: 20, background: c.active ? "#dcfce7" : "var(--bg-surface)", color: c.active ? "#16a34a" : "var(--text-muted)" }}>
                        {c.active ? <CheckCircle2 size={11} /> : <XCircle size={11} />} {c.active ? "Active" : "Inactive"}
                      </span>
                    </td>
                    <td style={tdStyle} onClick={e => e.stopPropagation()}><div style={{ display: "flex", gap: 4 }}>
                      <button onClick={() => { if (!busy) void handleToggleActive(c); }} title={c.active ? "Deactivate" : "Activate"} style={{ background: "none", border: "none", cursor: "pointer", color: c.active ? "#dc2626" : "#16a34a", padding: 4 }}>{c.active ? <XCircle size={14} /> : <CheckCircle2 size={14} />}</button>
                      <button onClick={() => setModal(c)} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--text-muted)", padding: 4 }}><Edit2 size={14} /></button>
                      <button onClick={() => setDeleteTarget(c)} style={{ background: "none", border: "none", cursor: "pointer", color: "#dc2626", padding: 4 }}><Trash2 size={14} /></button>
                    </div></td>
                  </tr>
                  {open && (
                    <tr key={`${c.id}-sub`}>
                      <td></td>
                      <td colSpan={5} style={{ padding: "4px 14px 14px 14px", background: "var(--bg-surface)" }}>
                        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                          {subs.length === 0 && <div style={{ fontSize: 12, color: "var(--text-muted)", padding: "6px 2px" }}>No subcategories under {c.name} yet.</div>}
                          {subs.map(s => (
                            <div key={s.id} style={{ display: "flex", alignItems: "center", gap: 9, padding: "7px 10px", background: "var(--bg-card)", border: "1px solid var(--border)", borderRadius: 8, opacity: s.active ? 1 : 0.55 }}>
                              <Tags size={12} color="var(--text-muted)" style={{ flexShrink: 0 }} />
                              <span style={{ fontSize: 12.5, fontWeight: 500, color: "var(--text-primary)", flex: 1 }}>{s.name}</span>
                              <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 10.5, fontWeight: 700, padding: "1px 7px", borderRadius: 20, background: s.active ? "#dcfce7" : "var(--bg-surface)", color: s.active ? "#16a34a" : "var(--text-muted)" }}>
                                {s.active ? <CheckCircle2 size={10} /> : <XCircle size={10} />} {s.active ? "Active" : "Inactive"}
                              </span>
                              <button onClick={() => { if (!busy) void handleToggleSubActive(s); }} title={s.active ? "Deactivate" : "Activate"} style={{ background: "none", border: "none", cursor: "pointer", color: s.active ? "#dc2626" : "#16a34a", padding: 3 }}>{s.active ? <XCircle size={13} /> : <CheckCircle2 size={13} />}</button>
                              <button onClick={() => setSubModal({ sub: s, categoryId: c.id })} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--text-muted)", padding: 3 }}><Edit2 size={13} /></button>
                              <button onClick={() => setSubDeleteTarget(s)} style={{ background: "none", border: "none", cursor: "pointer", color: "#dc2626", padding: 3 }}><Trash2 size={13} /></button>
                            </div>
                          ))}
                          <button
                            onClick={() => setSubModal({ sub: null, categoryId: c.id })}
                            style={{ display: "flex", alignItems: "center", gap: 6, alignSelf: "flex-start", padding: "6px 10px", borderRadius: 7, border: "1px dashed var(--border)", background: "transparent", color: "var(--accent)", cursor: "pointer", fontSize: 11.5, fontWeight: 600, fontFamily: "'Plus Jakarta Sans', sans-serif", marginTop: 2 }}
                          >
                            <Plus size={12} /> Add Subcategory
                          </button>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
                );
              })}
          </tbody>
        </table>
        <div style={{ padding: "10px 16px", borderTop: "1px solid var(--border)", fontSize: 12, color: "var(--text-muted)", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>{filtered.length} of {categories.length} categories{loading ? " · loading…" : ""}</div>
      </div>
      {!configured && (
        <div style={{ display: "flex", gap: 9, padding: "11px 14px", borderRadius: 10, background: "rgba(251,191,36,0.08)", border: "1px solid rgba(251,191,36,0.4)", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
          <AlertCircle size={15} color="#fbbf24" style={{ flexShrink: 0, marginTop: 1 }} />
          <p style={{ fontSize: 12.5, color: "var(--text-secondary)", lineHeight: 1.55 }}>Connect Supabase to manage accessory categories.</p>
        </div>
      )}
      {modal !== null && <NameModal title={modal === "new" ? "Add Category" : "Edit Category"} initial={modal === "new" ? "" : modal.name} onSave={name => { if (!busy) void handleSave(name); }} onClose={() => setModal(null)} />}
      {deleteTarget && <DeleteConfirm name={deleteTarget.name} onConfirm={() => { if (!busy) void handleDelete(); }} onClose={() => setDeleteTarget(null)} />}
      {subModal && (
        <SubcategoryModal
          sub={subModal.sub}
          defaultCategoryId={subModal.categoryId}
          onSave={s => { if (!busy) void handleSaveSub(s); }}
          onClose={() => setSubModal(null)}
        />
      )}
      {subDeleteTarget && <DeleteConfirm name={subDeleteTarget.name} onConfirm={() => { if (!busy) void handleDeleteSub(); }} onClose={() => setSubDeleteTarget(null)} />}
    </div>
  );
}

// ─── Subcategory Modal ────────────────────────────────────────────────────────

function SubcategoryModal({ sub, defaultCategoryId, onSave, onClose }: {
  sub: Subcategory | null; defaultCategoryId?: number; onSave: (s: Subcategory) => void; onClose: () => void;
}) {
  const { categories } = useInventory();
  const [name, setName] = useState(sub?.name ?? "");
  const [categoryId, setCategoryId] = useState<number | "">(sub?.categoryId ?? defaultCategoryId ?? "");
  const [nameError, setNameError] = useState("");
  const [catError, setCatError] = useState("");

  function handleSave() {
    let ok = true;
    if (!name.trim()) { setNameError("Name is required"); ok = false; }
    if (categoryId === "") { setCatError("Pick a category"); ok = false; }
    if (!ok) return;
    onSave({ id: sub?.id ?? Date.now(), categoryId: categoryId as number, name: name.trim(), active: sub?.active ?? true });
  }

  return createPortal(
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.55)", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
      <div style={{ background: "var(--bg-card)", border: "1px solid var(--border)", borderRadius: 14, padding: 28, width: 380, fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 20 }}>
          <div style={{ fontSize: 16, fontWeight: 700, color: "var(--text-primary)" }}>{sub ? "Edit Subcategory" : "Add Subcategory"}</div>
          <button onClick={onClose} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--text-muted)", padding: 4 }}><X size={16} /></button>
        </div>
        <div style={{ marginBottom: 14 }}>
          <label style={labelStyle}>Main Category</label>
          <select
            value={categoryId}
            onChange={e => { setCategoryId(e.target.value ? Number(e.target.value) : ""); setCatError(""); }}
            style={{ ...inputStyle, cursor: "pointer", borderColor: catError ? "#dc2626" : "var(--border)" }}
          >
            <option value="">Select a category…</option>
            {categories.map(c => <option key={c.id} value={c.id}>{c.name}{c.active ? "" : " (inactive)"}</option>)}
          </select>
          {catError && <div style={{ fontSize: 11, color: "#dc2626", marginTop: 3 }}>{catError}</div>}
        </div>
        <div style={{ marginBottom: 20 }}>
          <label style={labelStyle}>Subcategory Name</label>
          <input autoFocus type="text" value={name} onChange={e => { setName(e.target.value); setNameError(""); }} onKeyDown={e => e.key === "Enter" && handleSave()} placeholder="e.g. Type-C" style={{ ...inputStyle, borderColor: nameError ? "#dc2626" : "var(--border)" }} />
          {nameError && <div style={{ fontSize: 11, color: "#dc2626", marginTop: 3 }}>{nameError}</div>}
        </div>
        <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
          <button onClick={onClose} style={{ padding: "8px 18px", borderRadius: 8, border: "1px solid var(--border)", background: "transparent", color: "var(--text-secondary)", cursor: "pointer", fontSize: 13, fontFamily: "'Plus Jakarta Sans', sans-serif" }}>Cancel</button>
          <button onClick={handleSave} style={{ padding: "8px 18px", borderRadius: 8, border: "none", background: "var(--accent)", color: "#fff", cursor: "pointer", fontSize: 13, fontWeight: 600, fontFamily: "'Plus Jakarta Sans', sans-serif" }}>Save</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// ─── Device Faults Manager ────────────────────────────────────────────────────
// Admin-managed checklist shown on New Repair -> Step 2 (Device & Faults) —
// see deviceFaults.ts / migration 20260821000002_device_faults.sql. Unlike
// Categories/Brands/Suppliers above, this is genuinely persisted to Supabase
// rather than in-memory state, since an admin's edits here need to actually
// stick for every cashier, not just the current browser tab.

function DeviceFaultsManager() {
  const { faults, loading, error, configured, reload } = useDeviceFaults();
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [modal, setModal] = useState<DeviceFault | null | "new">(null);
  const [deleteTarget, setDeleteTarget] = useState<DeviceFault | null>(null);
  const [busy, setBusy] = useState(false);
  const filtered = faults.filter(f => f.label.toLowerCase().includes(search.toLowerCase()));

  async function handleSave(label: string) {
    const wasNew = modal === "new";
    setBusy(true);
    try {
      if (modal && modal !== "new") {
        await updateDeviceFault(modal.id, label);
      } else {
        const highest = faults.reduce((m, f) => Math.max(m, f.sortOrder), 0);
        await createDeviceFault(label, highest);
      }
      await reload();
      setModal(null);
      toast.dialog("success", wasNew ? "Fault added" : "Fault updated", label);
    } catch (e) {
      toast.dialog("error", "Could not save", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await deleteDeviceFault(deleteTarget.id);
      await reload();
      setDeleteTarget(null);
    } catch (e) {
      toast.dialog("error", "Could not remove", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {(!configured || error) && (
        <div style={{ display: "flex", gap: 9, padding: "11px 14px", borderRadius: 10, background: "rgba(251,191,36,0.08)", border: "1px solid rgba(251,191,36,0.4)", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
          <AlertCircle size={15} color="#fbbf24" style={{ flexShrink: 0, marginTop: 1 }} />
          <p style={{ fontSize: 12.5, color: "var(--text-secondary)", lineHeight: 1.55 }}>
            {!configured
              ? "Connect Supabase to manage the device faults checklist."
              : `${error} — run migration 20260821000002_device_faults.sql.`}
          </p>
        </div>
      )}
      <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
        <div style={{ position: "relative", flex: 1, maxWidth: 320 }}>
          <Search size={13} style={{ position: "absolute", left: 11, top: "50%", transform: "translateY(-50%)", color: "var(--text-muted)", pointerEvents: "none" }} />
          <input type="text" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search faults…" style={{ ...inputStyle, paddingLeft: 34, fontSize: 12 }} />
        </div>
        <button onClick={() => setModal("new")} style={btnAccent}><Plus size={13} /> Add Fault</button>
      </div>
      <div style={{ background: "var(--bg-card)", border: "1px solid var(--border)", borderRadius: 14, overflow: "hidden" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
          <thead><tr><th style={thStyle}>#</th><th style={thStyle}>Fault</th><th style={{ ...thStyle, width: 80 }}></th></tr></thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={3} style={{ ...tdStyle, textAlign: "center", padding: 36, color: "var(--text-muted)" }}>Loading…</td></tr>
            ) : filtered.length === 0 ? (
              <tr><td colSpan={3} style={{ ...tdStyle, textAlign: "center", padding: 36, color: "var(--text-muted)" }}>{search ? "No faults match" : "No faults added yet"}</td></tr>
            ) : filtered.map((f, i) => (
              <tr key={f.id}>
                <td style={{ ...tdStyle, color: "var(--text-muted)", fontSize: 12, width: 48 }}>{i + 1}</td>
                <td style={tdStyle}>
                  <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
                    <div style={{ width: 30, height: 30, borderRadius: 8, background: "var(--accent-dim)", border: "1px solid var(--accent-glow)", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--accent)", flexShrink: 0 }}><AlertTriangle size={13} /></div>
                    <span style={{ fontWeight: 500 }}>{f.label}</span>
                  </div>
                </td>
                <td style={tdStyle}>
                  <div style={{ display: "flex", gap: 4 }}>
                    <button onClick={() => setModal(f)} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--text-muted)", padding: 4 }}><Edit2 size={14} /></button>
                    <button onClick={() => setDeleteTarget(f)} style={{ background: "none", border: "none", cursor: "pointer", color: "#dc2626", padding: 4 }}><Trash2 size={14} /></button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div style={{ padding: "10px 16px", borderTop: "1px solid var(--border)", fontSize: 12, color: "var(--text-muted)", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>{filtered.length} of {faults.length} faults</div>
      </div>
      {modal !== null && (
        <NameModal
          title={modal === "new" ? "Add Fault" : "Edit Fault"}
          initial={modal === "new" ? "" : modal.label}
          onSave={label => { if (!busy) void handleSave(label); }}
          onClose={() => setModal(null)}
        />
      )}
      {deleteTarget && (
        <DeleteConfirm
          name={deleteTarget.label}
          message="It will disappear from the New Repair checklist; jobs that already used it keep their recorded fault text."
          onConfirm={() => { if (!busy) void handleDelete(); }}
          onClose={() => setDeleteTarget(null)}
        />
      )}
    </div>
  );
}

// ─── Brands Manager ───────────────────────────────────────────────────────────

function BrandsManager() {
  const { brands, loading, configured, addBrand, updateBrand, setBrandActive, deleteBrand } = useInventory();
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [modal, setModal] = useState<Brand | null | "new">(null);
  const [deleteTarget, setDeleteTarget] = useState<Brand | null>(null);
  const [busy, setBusy] = useState(false);
  const filtered = brands.filter(b => b.name.toLowerCase().includes(search.toLowerCase()));

  async function handleSave(b: Brand) {
    setBusy(true);
    try {
      const { id, ...rest } = b;
      if (modal && modal !== "new") await updateBrand(modal.id, rest);
      else await addBrand(rest);
      setModal(null);
    } catch (e) {
      toast.dialog("error", "Could not save brand", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await deleteBrand(deleteTarget.id);
      setDeleteTarget(null);
    } catch (e) {
      toast.dialog("error", "Could not remove brand", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleActive(b: Brand) {
    setBusy(true);
    try {
      await setBrandActive(b.id, !b.active);
    } catch (e) {
      toast.dialog("error", "Could not update brand", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const typeBadge = (type: Brand["type"]) => {
    const map = { device: { bg: "#dbeafe", color: "#1d4ed8", label: "Device" }, accessory: { bg: "var(--accent-dim)", color: "var(--accent)", label: "Accessory" }, both: { bg: "#dcfce7", color: "#16a34a", label: "Both" } } as const;
    const s = map[type];
    return <span style={{ background: s.bg, color: s.color, fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: 20 }}>{s.label}</span>;
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
        <div style={{ position: "relative", flex: 1, maxWidth: 320 }}>
          <Search size={13} style={{ position: "absolute", left: 11, top: "50%", transform: "translateY(-50%)", color: "var(--text-muted)", pointerEvents: "none" }} />
          <input type="text" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search brands…" style={{ ...inputStyle, paddingLeft: 34, fontSize: 12 }} />
        </div>
        <button onClick={() => setModal("new")} style={btnAccent}><Plus size={13} /> Add Brand</button>
      </div>
      <div style={{ background: "var(--bg-card)", border: "1px solid var(--border)", borderRadius: 14, overflow: "hidden" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
          <thead><tr><th style={thStyle}>#</th><th style={thStyle}>Brand Name</th><th style={thStyle}>Type</th><th style={thStyle}>Categories</th><th style={thStyle}>Status</th><th style={{ ...thStyle, width: 110 }}></th></tr></thead>
          <tbody>
            {filtered.length === 0 ? <tr><td colSpan={6} style={{ ...tdStyle, textAlign: "center", padding: 36, color: "var(--text-muted)" }}>{search ? "No brands match" : "No brands added yet"}</td></tr>
              : filtered.map((b, i) => (
                <tr key={b.id} style={{ opacity: b.active ? 1 : 0.55 }}>
                  <td style={{ ...tdStyle, color: "var(--text-muted)", fontSize: 12, width: 48 }}>{i + 1}</td>
                  <td style={tdStyle}><div style={{ display: "flex", alignItems: "center", gap: 9 }}><div style={{ width: 30, height: 30, borderRadius: 8, background: "var(--bg-surface)", border: "1px solid var(--border)", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--text-secondary)", flexShrink: 0 }}><Layers size={13} /></div><span style={{ fontWeight: 600 }}>{b.name}</span></div></td>
                  <td style={tdStyle}>{typeBadge(b.type)}</td>
                  <td style={{ ...tdStyle, fontSize: 12, color: "var(--text-secondary)" }}>
                    {b.categoryIds.length === 0 ? <span style={{ color: "var(--text-muted)", fontStyle: "italic" }}>All</span> : b.categoryIds.length + " linked"}
                  </td>
                  <td style={tdStyle}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: 20, background: b.active ? "#dcfce7" : "var(--bg-surface)", color: b.active ? "#16a34a" : "var(--text-muted)" }}>
                      {b.active ? <CheckCircle2 size={11} /> : <XCircle size={11} />} {b.active ? "Active" : "Inactive"}
                    </span>
                  </td>
                  <td style={tdStyle}><div style={{ display: "flex", gap: 4 }}>
                    <button onClick={() => { if (!busy) void handleToggleActive(b); }} title={b.active ? "Deactivate" : "Activate"} style={{ background: "none", border: "none", cursor: "pointer", color: b.active ? "#dc2626" : "#16a34a", padding: 4 }}>{b.active ? <XCircle size={14} /> : <CheckCircle2 size={14} />}</button>
                    <button onClick={() => setModal(b)} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--text-muted)", padding: 4 }}><Edit2 size={14} /></button>
                    <button onClick={() => setDeleteTarget(b)} style={{ background: "none", border: "none", cursor: "pointer", color: "#dc2626", padding: 4 }}><Trash2 size={14} /></button>
                  </div></td>
                </tr>
              ))}
          </tbody>
        </table>
        <div style={{ padding: "10px 16px", borderTop: "1px solid var(--border)", fontSize: 12, color: "var(--text-muted)", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>{filtered.length} of {brands.length} brands{loading ? " · loading…" : ""}</div>
      </div>
      {!configured && (
        <div style={{ display: "flex", gap: 9, padding: "11px 14px", borderRadius: 10, background: "rgba(251,191,36,0.08)", border: "1px solid rgba(251,191,36,0.4)", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
          <AlertCircle size={15} color="#fbbf24" style={{ flexShrink: 0, marginTop: 1 }} />
          <p style={{ fontSize: 12.5, color: "var(--text-secondary)", lineHeight: 1.55 }}>Connect Supabase to manage accessory brands.</p>
        </div>
      )}
      {modal !== null && <BrandModal brand={modal === "new" ? null : modal} onSave={b => { if (!busy) void handleSave(b); }} onClose={() => setModal(null)} />}
      {deleteTarget && <DeleteConfirm name={deleteTarget.name} onConfirm={() => { if (!busy) void handleDelete(); }} onClose={() => setDeleteTarget(null)} />}
    </div>
  );
}

// ─── Suppliers Manager ────────────────────────────────────────────────────────

function SuppliersManager() {
  const { suppliers, brands, loading, configured, addSupplier, updateSupplier, setSupplierActive, deleteSupplier } = useInventory();
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [modal, setModal] = useState<Supplier | null | "new">(null);
  const [deleteTarget, setDeleteTarget] = useState<Supplier | null>(null);
  const [busy, setBusy] = useState(false);
  const filtered = suppliers.filter(s => s.name.toLowerCase().includes(search.toLowerCase()) || s.phone.toLowerCase().includes(search.toLowerCase()) || s.email.toLowerCase().includes(search.toLowerCase()));

  async function handleSave(s: Supplier) {
    setBusy(true);
    try {
      const { id, ...rest } = s;
      if (modal && modal !== "new") await updateSupplier(modal.id, rest);
      else await addSupplier(rest);
      setModal(null);
    } catch (e) {
      toast.dialog("error", "Could not save supplier", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await deleteSupplier(deleteTarget.id);
      setDeleteTarget(null);
    } catch (e) {
      toast.dialog("error", "Could not remove supplier", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleActive(s: Supplier) {
    setBusy(true);
    try {
      await setSupplierActive(s.id, !s.active);
    } catch (e) {
      toast.dialog("error", "Could not update supplier", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
        <div style={{ position: "relative", flex: 1, maxWidth: 380 }}>
          <Search size={13} style={{ position: "absolute", left: 11, top: "50%", transform: "translateY(-50%)", color: "var(--text-muted)", pointerEvents: "none" }} />
          <input type="text" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search by name, phone, email…" style={{ ...inputStyle, paddingLeft: 34, fontSize: 12 }} />
        </div>
        <button onClick={() => setModal("new")} style={btnAccent}><Plus size={13} /> Add Supplier</button>
      </div>
      <div style={{ background: "var(--bg-card)", border: "1px solid var(--border)", borderRadius: 14, overflow: "hidden" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
          <thead><tr><th style={thStyle}>#</th><th style={thStyle}>Supplier Name</th><th style={thStyle}>Phone</th><th style={thStyle}>Email</th><th style={thStyle}>Brands</th><th style={thStyle}>Status</th><th style={{ ...thStyle, width: 110 }}></th></tr></thead>
          <tbody>
            {filtered.length === 0 ? <tr><td colSpan={7} style={{ ...tdStyle, textAlign: "center", padding: 36, color: "var(--text-muted)" }}>{search ? "No suppliers match" : "No suppliers added yet"}</td></tr>
              : filtered.map((s, i) => (
                <tr key={s.id} style={{ opacity: s.active ? 1 : 0.55 }}>
                  <td style={{ ...tdStyle, color: "var(--text-muted)", fontSize: 12, width: 48 }}>{i + 1}</td>
                  <td style={tdStyle}><div style={{ display: "flex", alignItems: "center", gap: 9 }}><div style={{ width: 30, height: 30, borderRadius: 8, background: "#dbeafe", display: "flex", alignItems: "center", justifyContent: "center", color: "#1d4ed8", flexShrink: 0 }}><Truck size={13} /></div><span style={{ fontWeight: 600 }}>{s.name}</span></div></td>
                  <td style={tdStyle}>{s.phone ? <div style={{ display: "flex", alignItems: "center", gap: 5, color: "var(--text-secondary)", fontSize: 12.5 }}><Phone size={12} />{s.phone}</div> : <span style={{ color: "var(--text-muted)", fontSize: 12 }}>—</span>}</td>
                  <td style={tdStyle}>{s.email ? <div style={{ display: "flex", alignItems: "center", gap: 5, color: "var(--text-secondary)", fontSize: 12.5 }}><Mail size={12} />{s.email}</div> : <span style={{ color: "var(--text-muted)", fontSize: 12 }}>—</span>}</td>
                  <td style={{ ...tdStyle, fontSize: 12, color: "var(--text-secondary)" }}>
                    {s.brandIds.length === 0 ? <span style={{ color: "var(--text-muted)", fontStyle: "italic" }}>All</span> : brands.filter(b => s.brandIds.includes(b.id)).map(b => b.name).join(", ")}
                  </td>
                  <td style={tdStyle}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: 20, background: s.active ? "#dcfce7" : "var(--bg-surface)", color: s.active ? "#16a34a" : "var(--text-muted)" }}>
                      {s.active ? <CheckCircle2 size={11} /> : <XCircle size={11} />} {s.active ? "Active" : "Inactive"}
                    </span>
                  </td>
                  <td style={tdStyle}><div style={{ display: "flex", gap: 4 }}>
                    <button onClick={() => { if (!busy) void handleToggleActive(s); }} title={s.active ? "Deactivate" : "Activate"} style={{ background: "none", border: "none", cursor: "pointer", color: s.active ? "#dc2626" : "#16a34a", padding: 4 }}>{s.active ? <XCircle size={14} /> : <CheckCircle2 size={14} />}</button>
                    <button onClick={() => setModal(s)} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--text-muted)", padding: 4 }}><Edit2 size={14} /></button>
                    <button onClick={() => setDeleteTarget(s)} style={{ background: "none", border: "none", cursor: "pointer", color: "#dc2626", padding: 4 }}><Trash2 size={14} /></button>
                  </div></td>
                </tr>
              ))}
          </tbody>
        </table>
        <div style={{ padding: "10px 16px", borderTop: "1px solid var(--border)", fontSize: 12, color: "var(--text-muted)", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>{filtered.length} of {suppliers.length} suppliers{loading ? " · loading…" : ""}</div>
      </div>
      {!configured && (
        <div style={{ display: "flex", gap: 9, padding: "11px 14px", borderRadius: 10, background: "rgba(251,191,36,0.08)", border: "1px solid rgba(251,191,36,0.4)", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
          <AlertCircle size={15} color="#fbbf24" style={{ flexShrink: 0, marginTop: 1 }} />
          <p style={{ fontSize: 12.5, color: "var(--text-secondary)", lineHeight: 1.55 }}>Connect Supabase to manage accessory suppliers.</p>
        </div>
      )}
      {modal !== null && <SupplierModal supplier={modal === "new" ? null : modal} onSave={s => { if (!busy) void handleSave(s); }} onClose={() => setModal(null)} />}
      {deleteTarget && <DeleteConfirm name={deleteTarget.name} onConfirm={() => { if (!busy) void handleDelete(); }} onClose={() => setDeleteTarget(null)} />}
    </div>
  );
}

// ─── Repair Dealer Modal ──────────────────────────────────────────────────────

const today = () => new Date().toISOString().slice(0, 10);

/** "2021-07-05" → "05 Jul 2021" (falls back to the raw value if unparseable). */
function fmtJoined(iso: string) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

function DealerModal({ dealer, onSave, onClose }: { dealer: RepairDealer | null; onSave: (d: RepairDealer) => void; onClose: () => void }) {
  const blank: RepairDealer = { id: 0, name: "", address: "", contact: "", joinedAt: today(), remarks: "" };
  const [form, setForm] = useState<RepairDealer>(dealer ?? blank);
  const [errors, setErrors] = useState<Partial<Record<keyof RepairDealer, string>>>({});

  const set = (k: keyof RepairDealer, v: string) => {
    setForm(f => ({ ...f, [k]: v }));
    setErrors(p => ({ ...p, [k]: undefined }));
  };

  function handleSave() {
    const e: typeof errors = {};
    if (!form.name.trim())    e.name    = "Dealer name is required";
    if (!form.contact.trim()) e.contact = "Contact number is required";
    setErrors(e);
    if (Object.keys(e).length) return;
    onSave({
      ...form,
      id: form.id || Date.now(),
      name: form.name.trim(),
      address: form.address.trim(),
      contact: form.contact.trim(),
      joinedAt: form.joinedAt || today(),
      remarks: form.remarks?.trim() || "",
    });
  }

  return createPortal(
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.55)", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
      <div style={{ background: "var(--bg-card)", border: "1px solid var(--border)", borderRadius: 16, width: "100%", maxWidth: 480, maxHeight: "90vh", overflowY: "auto", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
        <div style={{ padding: "20px 24px 16px", borderBottom: "1px solid var(--border)", display: "flex", alignItems: "center", justifyContent: "space-between", position: "sticky", top: 0, background: "var(--bg-card)", zIndex: 1 }}>
          <div>
            <div style={{ fontSize: 16, fontWeight: 700, color: "var(--text-primary)" }}>{dealer ? "Edit Repair Dealer" : "Add Repair Dealer"}</div>
            <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>Shown in the dealer dropdown when logging a new repair</div>
          </div>
          <button onClick={onClose} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--text-muted)", padding: 4 }}><X size={18} /></button>
        </div>

        <div style={{ padding: "20px 24px", display: "flex", flexDirection: "column", gap: 16 }}>
          <div>
            <label style={labelStyle}>Dealer Name *</label>
            <input autoFocus type="text" value={form.name} onChange={e => set("name", e.target.value)} placeholder="e.g. Tech Hub Colombo" style={{ ...inputStyle, borderColor: errors.name ? "#dc2626" : "var(--border)" }} />
            {errors.name && <div style={{ fontSize: 11, color: "#dc2626", marginTop: 3 }}>{errors.name}</div>}
          </div>
          <div>
            <label style={labelStyle}>Address</label>
            <textarea value={form.address} onChange={e => set("address", e.target.value)} placeholder="e.g. 123 Galle Road, Colombo 03" style={{ ...inputStyle, resize: "vertical", minHeight: 60 }} />
          </div>
          <div>
            <label style={labelStyle}>Contact Number *</label>
            <input type="text" value={form.contact} onChange={e => set("contact", e.target.value)} placeholder="+94 11 234 5678" style={{ ...inputStyle, borderColor: errors.contact ? "#dc2626" : "var(--border)" }} />
            {errors.contact && <div style={{ fontSize: 11, color: "#dc2626", marginTop: 3 }}>{errors.contact}</div>}
          </div>
          <div>
            <label style={labelStyle}>Joining Date</label>
            <input type="date" value={form.joinedAt} max={today()} onChange={e => set("joinedAt", e.target.value)} style={inputStyle} />
          </div>
          <div>
            <label style={labelStyle}>Remarks</label>
            <textarea value={form.remarks ?? ""} onChange={e => set("remarks", e.target.value)} placeholder="e.g. Wholesale partner — 15% discount" style={{ ...inputStyle, resize: "vertical", minHeight: 60 }} />
          </div>
        </div>

        <div style={{ padding: "16px 24px 20px", borderTop: "1px solid var(--border)", display: "flex", gap: 10, justifyContent: "flex-end", position: "sticky", bottom: 0, background: "var(--bg-card)" }}>
          <button onClick={onClose} style={{ padding: "9px 20px", borderRadius: 8, border: "1px solid var(--border)", background: "transparent", color: "var(--text-secondary)", cursor: "pointer", fontSize: 13, fontFamily: "'Plus Jakarta Sans', sans-serif" }}>Cancel</button>
          <button onClick={handleSave} style={{ ...btnAccent, padding: "9px 20px" }}>{dealer ? "Save Changes" : "Add Dealer"}</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// ─── Repair Dealers Manager ───────────────────────────────────────────────────

function DealersManager() {
  const { dealers, saveDealer, removeDealer } = useRepair();
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [modal, setModal] = useState<RepairDealer | null | "new">(null);
  const [deleteTarget, setDeleteTarget] = useState<RepairDealer | null>(null);

  const q = search.trim().toLowerCase();
  const filtered = dealers.filter(d =>
    !q || d.name.toLowerCase().includes(q) || d.address.toLowerCase().includes(q) || d.contact.toLowerCase().includes(q)
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <div style={{ position: "relative", flex: 1, minWidth: 180, maxWidth: 380 }}>
          <Search size={13} style={{ position: "absolute", left: 11, top: "50%", transform: "translateY(-50%)", color: "var(--text-muted)", pointerEvents: "none" }} />
          <input type="text" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search by name, address, contact…" style={{ ...inputStyle, paddingLeft: 34, fontSize: 12 }} />
        </div>
        <button onClick={() => setModal("new")} style={btnAccent}><Plus size={13} /> Add Dealer</button>
      </div>

      <div style={{ background: "var(--bg-card)", border: "1px solid var(--border)", borderRadius: 14, overflow: "hidden" }}>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", minWidth: 720, borderCollapse: "collapse", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
            <thead><tr><th style={thStyle}>#</th><th style={thStyle}>Dealer Name</th><th style={thStyle}>Address</th><th style={thStyle}>Contact</th><th style={thStyle}>Joined</th><th style={{ ...thStyle, width: 80 }}></th></tr></thead>
            <tbody>
              {filtered.length === 0 ? <tr><td colSpan={6} style={{ ...tdStyle, textAlign: "center", padding: 36, color: "var(--text-muted)" }}>{search ? "No dealers match" : "No repair dealers added yet"}</td></tr>
                : filtered.map((d, i) => (
                  <tr key={d.id}>
                    <td style={{ ...tdStyle, color: "var(--text-muted)", fontSize: 12, width: 48 }}>{i + 1}</td>
                    <td style={tdStyle}>
                      <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
                        <div style={{ width: 30, height: 30, borderRadius: 8, background: "var(--accent-dim)", border: "1px solid var(--accent-glow)", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--accent)", flexShrink: 0 }}><Store size={13} /></div>
                        <div>
                          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                            <span style={{ fontWeight: 600 }}>{d.name}</span>
                            {d.inHouse && <span style={{ background: "#dcfce7", color: "#16a34a", fontSize: 10, fontWeight: 700, padding: "1px 7px", borderRadius: 20 }}>In-house</span>}
                          </div>
                          {d.remarks && <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 1 }}>{d.remarks}</div>}
                        </div>
                      </div>
                    </td>
                    <td style={{ ...tdStyle, fontSize: 12.5, color: "var(--text-secondary)", maxWidth: 240 }}>
                      {d.address ? <div style={{ display: "flex", alignItems: "flex-start", gap: 5 }}><MapPin size={12} style={{ marginTop: 2, flexShrink: 0 }} />{d.address}</div> : <span style={{ color: "var(--text-muted)" }}>—</span>}
                    </td>
                    <td style={tdStyle}>{d.contact ? <div style={{ display: "flex", alignItems: "center", gap: 5, color: "var(--text-secondary)", fontSize: 12.5, whiteSpace: "nowrap" }}><Phone size={12} />{d.contact}</div> : <span style={{ color: "var(--text-muted)", fontSize: 12 }}>—</span>}</td>
                    <td style={tdStyle}><div style={{ display: "flex", alignItems: "center", gap: 5, color: "var(--text-secondary)", fontSize: 12.5, whiteSpace: "nowrap" }}><CalendarDays size={12} />{fmtJoined(d.joinedAt)}</div></td>
                    <td style={tdStyle}>
                      <div style={{ display: "flex", gap: 4 }}>
                        <button onClick={() => setModal(d)} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--text-muted)", padding: 4 }}><Edit2 size={14} /></button>
                        {/* The in-house entry drives receipt formatting shop-wide — editable, not removable. */}
                        {!d.inHouse && <button onClick={() => setDeleteTarget(d)} style={{ background: "none", border: "none", cursor: "pointer", color: "#dc2626", padding: 4 }}><Trash2 size={14} /></button>}
                      </div>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
        <div style={{ padding: "10px 16px", borderTop: "1px solid var(--border)", fontSize: 12, color: "var(--text-muted)", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>{filtered.length} of {dealers.length} dealers</div>
      </div>

      {/* Announced after the database has agreed, not before. The modal also
          stays open on a refusal, so the typing is still there to try again
          with — losing a half-filled form is the second insult after being
          told something saved when it did not. */}
      {modal !== null && <DealerModal dealer={modal === "new" ? null : modal} onSave={async d => {
          const isEdit = dealers.some(x => x.id === d.id);
          const res = await saveDealer(d);
          if (!res.ok) {
            toast.dialog("error", "That dealer was not saved", res.error ?? "The database refused the change.");
            return;
          }
          toast.dialog("success", isEdit ? "Dealer updated" : "Dealer added", d.name);
          setModal(null);
        }} onClose={() => setModal(null)} />}
      {deleteTarget && <DeleteConfirm name={deleteTarget.name} onConfirm={async () => {
          const res = await removeDealer(deleteTarget.id);
          if (!res.ok) {
            toast.dialog("error", "That dealer was not removed", res.error ?? "The database refused the change.");
            return;
          }
          toast.dialog("success", "Dealer deleted", `${deleteTarget.name} has been removed from the registry.`);
          setDeleteTarget(null);
        }} onClose={() => setDeleteTarget(null)} />}
    </div>
  );
}

// ─── Part Requests Manager ────────────────────────────────────────────────────

const REQ_STATUS_CFG: Record<PartRequestStatus, { color: string; bg: string; border: string }> = {
  Pending:  { color: "#fbbf24", bg: "rgba(251,191,36,0.1)",  border: "rgba(251,191,36,0.25)"  },
  Approved: { color: "#16a34a", bg: "rgba(22,163,74,0.1)",   border: "rgba(22,163,74,0.25)"   },
  Issued:   { color: "#60a5fa", bg: "rgba(96,165,250,0.1)",  border: "rgba(96,165,250,0.25)"  },
  Rejected: { color: "#dc2626", bg: "rgba(220,38,38,0.1)",   border: "rgba(220,38,38,0.25)"   },
};

function fmtRequestedAt(d: Date) {
  return new Date(d).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

/**
 * Where a technician's part request is approved or rejected. Auto-approved
 * requests (technician has the "use parts without approval" permission —
 * Admin Control → Repair Parts... see TechnicianPermissions) never land here
 * as Pending; they show up already Approved, for visibility only.
 */
function PartRequestsManager() {
  const { partRequests, parts, resolveRequest } = useParts();
  const toast = useToast();
  const [statusFilter, setStatusFilter] = useState<PartRequestStatus | "All">("Pending");

  const sorted = [...partRequests].sort((a, b) => new Date(b.requestedAt).getTime() - new Date(a.requestedAt).getTime());
  const filtered = statusFilter === "All" ? sorted : sorted.filter(r => r.status === statusFilter);
  const pendingCount = partRequests.filter(r => r.status === "Pending").length;

  async function approve(r: typeof partRequests[number]) {
    try {
      await resolveRequest(r.id, "Approved");
      toast.dialog("success", "Request approved", `${r.quantity}× ${r.partName} for ${r.jobId} — stock updated.`);
    } catch (e) {
      // Most often the stock ran out between the request and this click; the
      // database refused the deduction and says so.
      toast.dialog("error", "Could not approve", e instanceof Error ? e.message : String(e));
    }
  }
  async function reject(r: typeof partRequests[number]) {
    try {
      await resolveRequest(r.id, "Rejected");
      toast.dialog("success", "Request rejected", `${r.partName} for ${r.jobId} was rejected — no stock deducted.`);
    } catch (e) {
      toast.dialog("error", "Could not reject", e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", gap: 4, padding: 4, background: "var(--bg-card)", border: "1px solid var(--border)", borderRadius: 10, width: "fit-content", flexWrap: "wrap" }}>
        {(["Pending", "Approved", "Issued", "Rejected", "All"] as (PartRequestStatus | "All")[]).map(s => {
          const active = statusFilter === s;
          const count = s === "All" ? partRequests.length : partRequests.filter(r => r.status === s).length;
          return (
            <button key={s} onClick={() => setStatusFilter(s)} style={{ display: "flex", alignItems: "center", gap: 6, padding: "7px 14px", borderRadius: 7, fontSize: 12.5, background: active ? "var(--bg-secondary)" : "transparent", border: active ? "1px solid var(--border-active)" : "1px solid transparent", color: active ? "var(--text-primary)" : "var(--text-secondary)", fontWeight: active ? 600 : 400, cursor: "pointer", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
              {s}
              {count > 0 && <span style={{ fontSize: 10, fontWeight: 700, padding: "1px 6px", borderRadius: 20, background: active ? "var(--border)" : "var(--bg-surface)", color: active ? "var(--text-primary)" : "var(--text-muted)" }}>{count}</span>}
            </button>
          );
        })}
      </div>

      {pendingCount === 0 && statusFilter === "Pending" ? (
        <div style={{ padding: "36px 18px", borderRadius: 12, background: "var(--bg-card)", border: "1px solid var(--border)", textAlign: "center" }}>
          <ClipboardCheck size={26} color="var(--text-muted)" style={{ marginBottom: 10 }} />
          <p style={{ fontSize: 13, color: "var(--text-secondary)" }}>No requests waiting on approval</p>
        </div>
      ) : filtered.length === 0 ? (
        <div style={{ padding: "36px 18px", borderRadius: 12, background: "var(--bg-card)", border: "1px solid var(--border)", textAlign: "center" }}>
          <p style={{ fontSize: 13, color: "var(--text-muted)" }}>No {statusFilter.toLowerCase()} requests</p>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {filtered.map(r => {
            const cfg = REQ_STATUS_CFG[r.status];
            const part = parts.find(p => p.sku === r.partSku);
            const shortStock = r.status === "Pending" && part && part.stock < r.quantity;
            return (
              <div key={r.id} style={{ background: "var(--bg-card)", border: "1px solid var(--border)", borderRadius: 12, padding: "14px 18px", display: "flex", gap: 16, alignItems: "flex-start", flexWrap: "wrap" }}>
                <div style={{ width: 36, height: 36, borderRadius: 10, background: `${cfg.color}12`, border: `1px solid ${cfg.border}`, display: "flex", alignItems: "center", justifyContent: "center", color: cfg.color, flexShrink: 0 }}>
                  {r.status === "Pending" && <Clock size={16} />}
                  {r.status === "Approved" && <CheckCircle2 size={16} />}
                  {r.status === "Issued" && <Package size={16} />}
                  {r.status === "Rejected" && <XCircle size={16} />}
                </div>
                <div style={{ flex: 1, minWidth: 240 }}>
                  <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10, marginBottom: 4 }}>
                    <p style={{ fontSize: 13.5, fontWeight: 700, color: "var(--text-primary)" }}>{r.quantity}× {r.partName}</p>
                    <span style={{ fontSize: 11, fontWeight: 600, padding: "3px 9px", borderRadius: 6, color: cfg.color, background: cfg.bg, border: `1px solid ${cfg.border}`, flexShrink: 0 }}>{r.status}</span>
                  </div>
                  <div style={{ display: "flex", gap: 16, flexWrap: "wrap", fontSize: 12, color: "var(--text-muted)" }}>
                    <span>Job: <strong style={{ color: "var(--text-secondary)" }}>{r.jobId}</strong></span>
                    <span>Device: <strong style={{ color: "var(--text-secondary)" }}>{r.jobDevice}</strong></span>
                    <span>Technician: <strong style={{ color: "var(--text-secondary)" }}>{r.technicianName}</strong></span>
                    <span>SKU: <strong style={{ color: "var(--text-secondary)" }}>{r.partSku}</strong></span>
                  </div>
                  {r.note && <p style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 6 }}>Note: {r.note}</p>}
                  {shortStock && (
                    <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 8, fontSize: 11.5, color: "#b45309" }}>
                      <AlertTriangle size={12} /> Only {part!.stock} in stock — approving will still floor stock at 0
                    </div>
                  )}
                  <p style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 6 }}>
                    Requested {fmtRequestedAt(r.requestedAt)}
                    {r.resolvedAt && ` · Resolved ${fmtRequestedAt(r.resolvedAt)}`}
                  </p>
                </div>
                {r.status === "Pending" && (
                  <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
                    <button onClick={() => reject(r)} style={{ display: "flex", alignItems: "center", gap: 5, padding: "7px 14px", borderRadius: 8, fontSize: 12, fontWeight: 600, border: "1px solid rgba(220,38,38,0.35)", background: "rgba(220,38,38,0.08)", color: "#dc2626", cursor: "pointer", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
                      <XCircle size={13} /> Reject
                    </button>
                    <button onClick={() => approve(r)} style={{ display: "flex", alignItems: "center", gap: 5, padding: "7px 14px", borderRadius: 8, fontSize: 12, fontWeight: 600, border: "1px solid rgba(22,163,74,0.35)", background: "rgba(22,163,74,0.1)", color: "#16a34a", cursor: "pointer", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
                      <CheckCircle2 size={13} /> Approve
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─── Barcode Manager ──────────────────────────────────────────────────────────

const FORMAT_OPTIONS: { value: BarcodeSettings["format"]; label: string; desc: string }[] = [
  { value: "CODE128", label: "Code 128", desc: "Alphanumeric · compact · most common" },
  { value: "CODE39",  label: "Code 39",  desc: "Uppercase letters + digits" },
  { value: "EAN13",   label: "EAN-13",   desc: "13-digit numeric retail standard" },
];

// The two label rolls actually in use — picking a preset avoids retyping
// (and mistyping) dimensions each time the roll gets swapped. Whichever one
// is picked here must also be selected as the matching paper size/stock in
// the printer driver — the app can't switch that half automatically.
const LABEL_PRESETS: { width: number; height: number; label: string }[] = [
  { width: 50, height: 25, label: "50 × 25mm" },
  { width: 38, height: 25, label: "38 × 25mm" },
];

/**
 * Label templates.
 *
 * One shop prints several different labels off the same printer — a product
 * barcode, a repair job tag, a part label — and they are not the same design.
 * Each saved template carries its own geometry and the `layout` that draws it,
 * so editing one never silently changes another. The template marked default
 * is what the app loads at startup.
 */
function BarcodeManager() {
  // One tab per part of the shop — Repairs, Accessories, Mobile Devices,
  // Inventory — and inside each, its Labels and its Receipts. Labels are the
  // same gallery-plus-editor everywhere (LABEL_SECTIONS below), each showing
  // only its own kinds of template; Repairs' receipts are the three printed
  // documents a job produces.
  const [section, setSection] = useState<LabelSection>("repair");
  const [sub, setSub] = useState<"labels" | "receipts">("labels");
  const [repairSide, setRepairSide] = useState<RepairAudience>("internal");
  const [repairDoc, setRepairDoc] = useState<"receipt" | "issue" | "dealerInvoice" | "combinedInvoice">("receipt");

  const { templates, loading, error, configured, reload } = useBarcodeTemplates();

  const ff = "'Plus Jakarta Sans', sans-serif";
  const hasReceipts = section !== "inventory" && section !== "part";
  const showing = hasReceipts ? sub : "labels";

  const tabBar = (children: React.ReactNode) => (
    <div style={{ display: "flex", gap: 4, padding: 4, background: "var(--bg-card)", border: "1px solid var(--border)", borderRadius: 10, width: "fit-content", flexWrap: "wrap" }}>
      {children}
    </div>
  );
  const tab = (active: boolean, label: string, onClick: () => void, strong = false) => (
    <button key={label} onClick={onClick} style={{
      padding: strong ? "7px 15px" : "6px 16px", borderRadius: 7, fontSize: 12.5, cursor: "pointer", fontFamily: ff,
      ...(strong
        ? { background: active ? "var(--bg-secondary)" : "transparent", border: active ? "1px solid var(--border-active)" : "1px solid transparent", color: active ? "var(--text-primary)" : "var(--text-secondary)", fontWeight: active ? 600 : 400 }
        : { background: active ? "var(--accent)" : "transparent", border: "none", color: active ? "#fff" : "var(--text-secondary)", fontWeight: 600 }),
    }}>{label}</button>
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>

      {/* Which part of the shop */}
      {tabBar((Object.keys(LABEL_SECTIONS) as LabelSection[]).map(k =>
        tab(section === k, LABEL_SECTIONS[k].label, () => setSection(k), true)))}

      {/* Its labels or its receipts (Repair Parts and Inventory have labels only) */}
      {hasReceipts && tabBar(<>
        {tab(showing === "labels", "Labels", () => setSub("labels"))}
        {tab(showing === "receipts", "Receipts", () => setSub("receipts"))}
      </>)}

      {showing === "labels" ? (
        <>
          {/* Repair labels split again: our own customers' jobs vs other shops'. */}
          {section === "repair" && (
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              {tabBar(<>
                {tab(repairSide === "internal", "Internal", () => setRepairSide("internal"))}
                {tab(repairSide === "external", "External", () => setRepairSide("external"))}
              </>)}
              <span style={{ fontSize: 12, color: "var(--text-muted)", fontFamily: ff }}>
                {repairSide === "internal" ? "Tags for our own customers' jobs (MANO MOBILE CENTRE)." : "Tags for jobs from other shops (dealers)."}
              </span>
            </div>
          )}
          <LabelTemplatesPanel
            // One panel per tab: without the key, the draft open on one tab
            // (a repair tag) carried over into the next.
            key={section === "repair" ? `repair-${repairSide}` : section}
            templates={templates}
            loading={loading}
            error={error}
            configured={configured}
            reload={reload}
            title={section === "repair" ? `${repairSide === "internal" ? "Internal" : "External"} Repair Tag` : LABEL_SECTIONS[section].title}
            layouts={LABEL_SECTIONS[section].layouts}
            audience={section === "repair" ? repairSide : undefined}
          />
        </>
      ) : section === "repair" ? (
        <>
          {tabBar(<>
            {tab(repairDoc === "receipt", "Job Receipt", () => setRepairDoc("receipt"))}
            {tab(repairDoc === "issue", "Job Issue Invoice", () => setRepairDoc("issue"))}
            {tab(repairDoc === "dealerInvoice", "Dealer Invoice", () => setRepairDoc("dealerInvoice"))}
            {tab(repairDoc === "combinedInvoice", "Repair + Products Invoice", () => setRepairDoc("combinedInvoice"))}
          </>)}
          <ReceiptTemplateManager key={repairDoc} kind={repairDoc} />
        </>
      ) : section === "accessory" ? (
        <ReceiptTemplateManager key="accessoryInvoice" kind="accessoryInvoice" />
      ) : (
        // Phone sale receipts print a fixed layout today — there is no
        // template behind them to design, so say so rather than show an
        // editor that would change nothing.
        <div style={{ background: "var(--bg-card)", border: "1px solid var(--border)", borderRadius: 14, padding: "28px 24px", fontFamily: ff }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: "var(--text-primary)" }}>
            Mobile phone sale receipts
          </div>
          <p style={{ fontSize: 12.5, color: "var(--text-secondary)", marginTop: 6, maxWidth: 560, lineHeight: 1.6 }}>
            These receipts print with the built-in layout for now — there is no design to edit yet.
            Designable phone receipts will appear here once they are added.
          </p>
        </div>
      )}
    </div>
  );
}

/**
 * The label tabs, each showing only its own kind of template.
 */
type LabelSection = "repair" | "part" | "accessory" | "device" | "inventory";
const LABEL_SECTIONS: Record<LabelSection, { label: string; title: string; layouts: BarcodeLayout[] }> = {
  repair:    { label: "Repairs",        title: "Repair Tag",           layouts: ["repair"] },
  part:      { label: "Repair Parts",   title: "Repair Part Label",    layouts: ["part"] },
  accessory: { label: "Accessories",    title: "Accessory Label",      layouts: ["accessory"] },
  device:    { label: "Mobile Devices", title: "Mobile Device Label",  layouts: ["device"] },
  inventory: { label: "Inventory",      title: "Inventory Label",      layouts: ["simple"] },
};

/** A saved template as an editable draft. A repair template saved before sides
 *  existed takes the side it's being edited under. */
function toDraft(t: BarcodeTemplate, audience?: RepairAudience): TemplateDraft {
  return {
    name: t.name, layout: t.layout, format: t.format, width: t.width, height: t.height,
    fontSize: t.fontSize, showText: t.showText, prefix: t.prefix,
    labelWidthMm: t.labelWidthMm, labelHeightMm: t.labelHeightMm, labelMarginMm: t.labelMarginMm,
    elements: t.elements,
    repairAudience: t.repairAudience ?? audience ?? null,
  };
}

/** The little "Normal tag" / "With passcode" marker on a repair template card. */
const usedForChip: React.CSSProperties = {
  fontSize: 9.5, fontWeight: 700, padding: "2px 7px", borderRadius: 20,
  background: "rgba(74,222,128,0.14)", color: "#16a34a", letterSpacing: "0.02em",
};

// ─── Barcode Labels gallery + editor ──────────────────────────────────────────
// Shared by the "Barcode Labels", "Mobile Devices" and "Accessories" tabs.
// Unrestricted (Barcode Labels) it shows every saved template and lets the
// Layout picker choose any of them; restricted to one layout (the two new
// tabs) the gallery only shows that layout's templates, "New Template"
// presets it, and the Layout picker is hidden since there's nothing to pick
// — everything else (Settings/Design, LabelCanvas, save/delete/set-default)
// is exactly the machinery the "labels" tab already used.
function LabelTemplatesPanel({ templates, loading, error, configured, reload, title, layouts, audience }: {
  templates: BarcodeTemplate[];
  loading: boolean;
  error: string | null;
  configured: boolean;
  reload: () => Promise<void>;
  /** What this tab is called ("Repair Tag") and the template kinds it shows. */
  title: string;
  layouts: BarcodeLayout[];
  /** Repairs only: show just this side's templates, and pick which of them
   *  prints for a normal job and for one with a passcode. */
  audience?: RepairAudience;
}) {
  const { setBarcodeSettings } = useInventory();
  const toast = useToast();

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<TemplateDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<"settings" | "design">("settings");

  // A repair template saved before sides existed counts as internal.
  const visibleTemplates = templates.filter(t =>
    layouts.includes(t.layout) && (!audience || (t.repairAudience ?? "internal") === audience));

  // Which of this side's templates prints for each case.
  const [slots, setSlots] = useState<Partial<Record<RepairTagSlot, string | null>>>({});
  useEffect(() => {
    if (!audience) return;
    let on = true;
    fetchRepairSlots().then(s => { if (on) setSlots(s); });
    return () => { on = false; };
  }, [audience]);
  const chooseSlot = async (slot: RepairTagSlot, templateId: string | null) => {
    const before = slots;
    setSlots(s => ({ ...s, [slot]: templateId }));
    try {
      await setRepairSlot(slot, templateId);
      toast.success("Saved", `${REPAIR_SLOT_LABEL[slot]} updated`);
    } catch (e) {
      setSlots(before);
      toast.error("Not saved", e instanceof Error ? e.message : String(e));
    }
  };

  const asDraft = (t: BarcodeTemplate): TemplateDraft => toDraft(t, audience);

  // Land on the default template once the list arrives, so the panel is never
  // blank and the thing being edited is the thing that actually prints.
  useEffect(() => {
    if (draft || visibleTemplates.length === 0) return;
    const first = visibleTemplates.find(t => t.isDefault) ?? visibleTemplates[0];
    setSelectedId(first.id);
    setDraft(toDraft(first, audience));
  }, [visibleTemplates, draft, audience]);

  const selected = templates.find(t => t.id === selectedId) ?? null;
  const s = draft;
  const set = <K extends keyof TemplateDraft>(k: K, v: TemplateDraft[K]) =>
    setDraft(prev => (prev ? { ...prev, [k]: v } : prev));

  const dirty = !!s && (!selected || JSON.stringify(asDraft(selected)) !== JSON.stringify(s));
  const sampleCode = !s ? "" : s.format === "EAN13" ? "123456789012" : `${s.prefix || "MM"}-TG-001`;

  const pick = (t: BarcodeTemplate) => {
    if (dirty && !confirm("Discard unsaved changes to this template?")) return;
    setSelectedId(t.id);
    setDraft(asDraft(t));
  };

  const startNew = () => {
    if (dirty && !confirm("Discard unsaved changes to this template?")) return;
    setSelectedId(null);
    setDraft({
      name: "", layout: layouts[0], format: "CODE128", width: 2, height: 60, fontSize: 12,
      // A part label starts on the 38 × 25mm bin stock the built-in one prints on.
      showText: true, prefix: "MM", labelWidthMm: layouts[0] === "part" ? 38 : 50, labelHeightMm: 25, labelMarginMm: 3,
      elements: [],
      repairAudience: audience ?? null,
    });
  };

  /** Keep the live app in step when the template it prints with changes. */
  const syncIfDefault = (t: BarcodeTemplate) => {
    if (!t.isDefault) return;
    setBarcodeSettings({
      format: t.format, width: t.width, height: t.height, fontSize: t.fontSize,
      showText: t.showText, prefix: t.prefix, labelWidthMm: t.labelWidthMm,
      labelHeightMm: t.labelHeightMm, labelMarginMm: t.labelMarginMm,
    });
  };

  const save = async (asNew = false) => {
    if (!s) return;
    if (!s.name.trim()) { toast.dialog("error", "Name the template", "Give it a name you'll recognise on the printer, e.g. “Product 50×25”."); return; }
    setBusy(true);
    try {
      const saved = (!asNew && selectedId)
        ? await updateTemplate(selectedId, s)
        : await createTemplate(s);
      await reload();
      setSelectedId(saved.id);
      setDraft(asDraft(saved));
      syncIfDefault(saved);
      toast.dialog("success", asNew || !selectedId ? "Template created" : "Template saved", `${saved.name} — ${saved.labelWidthMm} × ${saved.labelHeightMm} mm`);
    } catch (e) {
      toast.dialog("error", "Could not save template", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const makeDefault = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      await setDefaultTemplate(selected.id);
      await reload();
      syncIfDefault({ ...selected, isDefault: true });
      toast.dialog("success", "Default template set", `${selected.name} is now what the app prints with.`);
    } catch (e) {
      toast.dialog("error", "Could not set default", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!selected) return;
    // Something has to be the default, or the app has no settings to start from.
    if (selected.isDefault) {
      toast.dialog("error", "This is the default template", "Make another template the default first, then delete this one.");
      return;
    }
    if (!confirm(`Delete the template “${selected.name}”?`)) return;
    setBusy(true);
    try {
      await deleteTemplate(selected.id);
      await reload();
      setSelectedId(null);
      setDraft(null);
      toast.dialog("success", "Template deleted", `${selected.name} has been removed.`);
    } catch (e) {
      toast.dialog("error", "Could not delete template", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const ff = "'Plus Jakarta Sans', sans-serif";
  const emptyGalleryHint = `No ${title.toLowerCase()} templates yet — click New Template to create one.`;

  return (
    <>
      {(!configured || error) && (
        <div style={{ display: "flex", gap: 9, padding: "11px 14px", borderRadius: 10, background: "rgba(251,191,36,0.08)", border: "1px solid rgba(251,191,36,0.4)", fontFamily: ff }}>
          <AlertCircle size={15} color="#fbbf24" style={{ flexShrink: 0, marginTop: 1 }} />
          <p style={{ fontSize: 12.5, color: "var(--text-secondary)", lineHeight: 1.55 }}>
            {!configured
              ? "Connect Supabase to save label templates."
              : `${error} — run migration 20260819000011_barcode_templates.sql.`}
          </p>
        </div>
      )}

      {/* ── The saved designs ── */}
      <div style={{ background: "var(--bg-card)", border: "1px solid var(--border)", borderRadius: 14, overflow: "hidden" }}>
        <div style={{ padding: "14px 20px", borderBottom: "1px solid var(--border)", display: "flex", alignItems: "center", gap: 8 }}>
          <BarcodeIcon size={15} color="var(--accent)" />
          <span style={{ fontSize: 14, fontWeight: 700, color: "var(--text-primary)", fontFamily: ff }}>
            {title} Templates
          </span>
          <span style={{ fontSize: 11.5, color: "var(--text-muted)", fontFamily: ff }}>
            {visibleTemplates.length} saved
          </span>
          <button onClick={startNew} style={{ ...btnAccent, marginLeft: "auto" }}><Plus size={13} /> New Template</button>
        </div>

        <div style={{ padding: 16, display: "flex", gap: 10, flexWrap: "wrap" }}>
          {loading ? (
            <p style={{ fontSize: 12.5, color: "var(--text-muted)", fontFamily: ff, padding: "6px 2px" }}>Loading templates…</p>
          ) : visibleTemplates.length === 0 ? (
            <p style={{ fontSize: 12.5, color: "var(--text-muted)", fontFamily: ff, padding: "6px 2px" }}>
              {emptyGalleryHint}
            </p>
          ) : visibleTemplates.map(t => {
            const active = t.id === selectedId;
            return (
              <button
                key={t.id}
                onClick={() => pick(t)}
                style={{
                  textAlign: "left", padding: "11px 14px", borderRadius: 11, minWidth: 178, cursor: "pointer",
                  fontFamily: ff, transition: "all 0.15s",
                  border: active ? "1px solid var(--accent-glow)" : "1px solid var(--border)",
                  background: active ? "var(--accent-dim)" : "var(--bg-surface)",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 3 }}>
                  <span style={{ fontSize: 13, fontWeight: 700, color: active ? "var(--accent)" : "var(--text-primary)" }}>{t.name}</span>
                  {t.isDefault && (
                    <span style={{ fontSize: 9.5, fontWeight: 800, padding: "1px 6px", borderRadius: 20, background: "var(--accent)", color: "#fff", letterSpacing: "0.04em" }}>DEFAULT</span>
                  )}
                </div>
                <div style={{ fontSize: 11, color: "var(--text-muted)" }}>{LAYOUT_LABELS[t.layout].label}</div>
                <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 1 }}>{t.labelWidthMm} × {t.labelHeightMm} mm · {t.format}</div>
                {audience && (slots[audience] === t.id || slots[`${audience}_passcode`] === t.id) && (
                  <div style={{ display: "flex", gap: 4, marginTop: 6, flexWrap: "wrap" }}>
                    {slots[audience] === t.id && <span style={usedForChip}>Normal tag</span>}
                    {slots[`${audience}_passcode`] === t.id && <span style={usedForChip}>With passcode</span>}
                  </div>
                )}
              </button>
            );
          })}
          {/* An unsaved new template sits in the row so it isn't invisible */}
          {!selectedId && s && (
            <div style={{ padding: "11px 14px", borderRadius: 11, minWidth: 178, fontFamily: ff, border: "1px dashed var(--accent-glow)", background: "var(--accent-dim)" }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: "var(--accent)", marginBottom: 3 }}>{s.name || "Untitled template"}</div>
              <div style={{ fontSize: 11, color: "var(--text-muted)" }}>Not saved yet</div>
            </div>
          )}
        </div>

        {/* Repairs: which of this side's templates actually prints. */}
        {audience && (
          <div style={{ borderTop: "1px solid var(--border)", padding: "14px 20px", display: "flex", gap: 16, flexWrap: "wrap", alignItems: "flex-end", fontFamily: ff }}>
            <div style={{ fontSize: 12, color: "var(--text-secondary)", maxWidth: 260, lineHeight: 1.5 }}>
              <strong style={{ color: "var(--text-primary)" }}>Use for {audience === "internal" ? "our own jobs" : "other shops' jobs"}</strong><br />
              {audience === "internal" ? "MANO MOBILE CENTRE customers." : "Jobs from Phone House and the other dealers."} Only these templates are used for them.
            </div>
            {([audience, `${audience}_passcode`] as RepairTagSlot[]).map(slot => (
              <label key={slot} style={{ display: "flex", flexDirection: "column", gap: 5, minWidth: 220 }}>
                <span style={{ fontSize: 10.5, fontWeight: 700, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.06em" }}>{REPAIR_SLOT_LABEL[slot]}</span>
                <select
                  value={slots[slot] ?? ""}
                  onChange={e => void chooseSlot(slot, e.target.value || null)}
                  style={{ padding: "8px 10px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--bg-surface)", color: "var(--text-primary)", fontSize: 12.5, fontFamily: ff }}
                >
                  <option value="">{slot.endsWith("_passcode") ? "Same as the normal tag" : "Built-in tag (no design)"}</option>
                  {visibleTemplates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              </label>
            ))}
          </div>
        )}
      </div>

      {!s ? null : (
        <>
          {/* Settings are the barcode itself; Design is where it sits on the label */}
          <div style={{ display: "flex", gap: 4, padding: 4, background: "var(--bg-card)", border: "1px solid var(--border)", borderRadius: 10, width: "fit-content" }}>
            {([["settings", "Barcode Settings"], ["design", "Label Design"]] as const).map(([m, lbl]) => {
              const active = mode === m;
              return (
                <button key={m} onClick={() => setMode(m)} style={{ display: "flex", alignItems: "center", gap: 6, padding: "7px 15px", borderRadius: 7, fontSize: 12.5, cursor: "pointer", fontFamily: ff, background: active ? "var(--bg-secondary)" : "transparent", border: active ? "1px solid var(--border-active)" : "1px solid transparent", color: active ? "var(--text-primary)" : "var(--text-secondary)", fontWeight: active ? 600 : 400 }}>
                  {lbl}
                  {m === "design" && s.elements.length > 0 && (
                    <span style={{ fontSize: 10, fontWeight: 700, padding: "1px 6px", borderRadius: 20, background: "var(--accent)", color: "#fff" }}>{s.elements.length}</span>
                  )}
                </button>
              );
            })}
          </div>

          {mode === "design" ? (
            <div style={{ background: "var(--bg-card)", border: "1px solid var(--border)", borderRadius: 14, overflow: "hidden" }}>
              <div style={{ padding: "14px 20px", borderBottom: "1px solid var(--border)", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <Eye size={15} color="var(--accent)" />
                <span style={{ fontSize: 14, fontWeight: 700, color: "var(--text-primary)", fontFamily: ff }}>Label Design</span>
                <span style={{ fontSize: 11.5, color: "var(--text-muted)", fontFamily: ff }}>
                  {s.elements.length === 0
                    ? `Empty — this template prints the built-in ${LAYOUT_LABELS[s.layout].label.toLowerCase()}`
                    : "This design replaces the built-in layout"}
                </span>
                {s.elements.length > 0 && (
                  <button
                    onClick={() => { if (confirm("Clear the design and go back to the built-in layout?")) set("elements", []); }}
                    style={{ marginLeft: "auto", padding: "6px 12px", borderRadius: 8, fontSize: 11.5, fontWeight: 600, background: "none", border: "1px solid var(--border)", color: "#dc2626", cursor: "pointer", fontFamily: ff }}
                  >
                    Clear design
                  </button>
                )}
              </div>
              <div style={{ padding: 20 }}>
                <LabelCanvas
                  elements={s.elements}
                  onChange={(els: LabelElement[]) => set("elements", els)}
                  widthMm={s.labelWidthMm}
                  heightMm={s.labelHeightMm}
                  format={s.format}
                  barWidth={s.width}
                  layout={s.layout}
                  // Only templates that actually have something to copy, and
                  // never this one — copying a label onto itself is a no-op
                  // that still looks like it did something.
                  sources={templates
                    .filter(t => t.elements.length > 0 && t.id !== selectedId)
                    .map(t => ({
                      id: t.id, name: t.name, layoutLabel: LAYOUT_LABELS[t.layout].label,
                      widthMm: t.labelWidthMm, heightMm: t.labelHeightMm,
                      format: t.format, barWidth: t.width, elements: t.elements,
                    }))}
                />
              </div>
            </div>
          ) : (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20 }}>
            <div style={{ background: "var(--bg-card)", border: "1px solid var(--border)", borderRadius: 14, overflow: "hidden" }}>
              <div style={{ padding: "14px 20px", borderBottom: "1px solid var(--border)", display: "flex", alignItems: "center", gap: 8 }}>
                <Settings size={15} color="var(--accent)" />
                <span style={{ fontSize: 14, fontWeight: 700, color: "var(--text-primary)", fontFamily: ff }}>
                  {selectedId ? "Edit Template" : "New Template"}
                </span>
                {dirty && <span style={{ marginLeft: "auto", fontSize: 11, fontWeight: 700, color: "#fbbf24", fontFamily: ff }}>Unsaved changes</span>}
              </div>
              <div style={{ padding: 20, display: "flex", flexDirection: "column", gap: 18 }}>

                <div>
                  <label style={labelStyle}>Template Name</label>
                  <input type="text" value={s.name} onChange={e => set("name", e.target.value)} placeholder="e.g. Product 50×25" style={inputStyle} />
                </div>

                {/* Only where a tab holds more than one kind, and only those
                    kinds. Otherwise the tab decides it, so the picker is hidden. */}
                {layouts.length > 1 && (
                <div>
                  <label style={labelStyle}>Layout</label>
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {(Object.keys(LAYOUT_LABELS) as BarcodeLayout[]).map(l => {
                      const active = s.layout === l;
                      return (
                        <button key={l} onClick={() => set("layout", l)} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 14px", borderRadius: 10, cursor: "pointer", fontFamily: ff, textAlign: "left", border: active ? "1px solid var(--accent-glow)" : "1px solid var(--border)", background: active ? "var(--accent-dim)" : "var(--bg-surface)" }}>
                          <div>
                            <div style={{ fontSize: 13, fontWeight: 600, color: active ? "var(--accent)" : "var(--text-primary)" }}>{LAYOUT_LABELS[l].label}</div>
                            <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2 }}>{LAYOUT_LABELS[l].blurb}</div>
                          </div>
                          {active && <div style={{ width: 20, height: 20, borderRadius: "50%", background: "var(--accent)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><Check size={11} color="#fff" /></div>}
                        </button>
                      );
                    })}
                  </div>
                </div>
                )}

                <div>
                  <label style={labelStyle}>Format</label>
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {FORMAT_OPTIONS.map(f => (
                      <button key={f.value} onClick={() => set("format", f.value)} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 14px", borderRadius: 10, cursor: "pointer", fontFamily: ff, textAlign: "left", border: s.format === f.value ? "1px solid var(--accent-glow)" : "1px solid var(--border)", background: s.format === f.value ? "var(--accent-dim)" : "var(--bg-surface)" }}>
                        <div><div style={{ fontSize: 13, fontWeight: 600, color: s.format === f.value ? "var(--accent)" : "var(--text-primary)" }}>{f.label}</div><div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2 }}>{f.desc}</div></div>
                        {s.format === f.value && <div style={{ width: 20, height: 20, borderRadius: "50%", background: "var(--accent)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><Check size={11} color="#fff" /></div>}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label style={labelStyle}>Product Code Prefix</label>
                  <input type="text" value={s.prefix} onChange={e => set("prefix", e.target.value.toUpperCase())} placeholder="e.g. MM" style={inputStyle} />
                  <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4, fontFamily: ff }}>Codes generated in inventory will start with this prefix</div>
                </div>

                <div>
                  <label style={labelStyle}>Label Size (mm)</label>
                  <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
                    {LABEL_PRESETS.map(p => {
                      const active = s.labelWidthMm === p.width && s.labelHeightMm === p.height;
                      return (
                        <button
                          key={p.label}
                          onClick={() => setDraft(prev => (prev ? { ...prev, labelWidthMm: p.width, labelHeightMm: p.height } : prev))}
                          style={{
                            flex: 1, padding: "8px 10px", borderRadius: 8, cursor: "pointer", fontFamily: ff,
                            fontSize: 12, fontWeight: 700,
                            border: active ? "1px solid var(--accent-glow)" : "1px solid var(--border)",
                            background: active ? "var(--accent-dim)" : "var(--bg-surface)",
                            color: active ? "var(--accent)" : "var(--text-primary)",
                          }}
                        >
                          {p.label}
                        </button>
                      );
                    })}
                  </div>
                  <div style={{ display: "flex", gap: 10 }}>
                    <input type="number" min={10} max={150} value={s.labelWidthMm} onChange={e => set("labelWidthMm", Number(e.target.value) || s.labelWidthMm)} placeholder="Width" style={inputStyle} />
                    <input type="number" min={10} max={150} value={s.labelHeightMm} onChange={e => set("labelHeightMm", Number(e.target.value) || s.labelHeightMm)} placeholder="Height" style={inputStyle} />
                  </div>
                  <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4, fontFamily: ff }}>
                    Must match the label stock loaded in the printer <strong>and</strong> the paper size/stock selected in the print dialog &mdash; switching this alone doesn&apos;t change what Windows sends to the printer.
                  </div>
                </div>

                <div>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
                    <label style={labelStyle}>Label Side Margin</label>
                    <span style={{ fontSize: 12, fontWeight: 700, color: "var(--accent)", fontFamily: ff }}>{s.labelMarginMm}mm</span>
                  </div>
                  <input type="range" min={0} max={8} step={0.5} value={s.labelMarginMm} onChange={e => set("labelMarginMm", Number(e.target.value))} style={{ width: "100%", accentColor: "var(--accent)", cursor: "pointer" }} />
                  <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4, fontFamily: ff }}>Blank space kept on the left and right of the barcode so it doesn&apos;t sit flush against the label edge</div>
                </div>

                {([["Bar Width", "width", 1, 4], ["Bar Height", "height", 30, 120], ["Font Size", "fontSize", 8, 20]] as [string, "width" | "height" | "fontSize", number, number][]).map(([lbl, key, min, max]) => (
                  <div key={key}>
                    <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
                      <label style={labelStyle}>{lbl}</label>
                      <span style={{ fontSize: 12, fontWeight: 700, color: "var(--accent)", fontFamily: ff }}>{s[key]}{key === "width" ? "×" : "px"}</span>
                    </div>
                    <input type="range" min={min} max={max} step={key === "width" ? 0.1 : 1} value={s[key]} onChange={e => set(key, Number(e.target.value))} style={{ width: "100%", accentColor: "var(--accent)", cursor: "pointer" }} />
                  </div>
                ))}

                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <div><div style={{ fontSize: 13, fontWeight: 600, color: "var(--text-primary)", fontFamily: ff }}>Show Text Below</div><div style={{ fontSize: 11, color: "var(--text-muted)", fontFamily: ff }}>Human-readable code under bars</div></div>
                  <button onClick={() => set("showText", !s.showText)} style={{ width: 44, height: 24, borderRadius: 12, border: "none", cursor: "pointer", position: "relative", background: s.showText ? "var(--accent)" : "var(--bg-surface)", boxShadow: "inset 0 0 0 1px var(--border)", transition: "background 0.2s" }}>
                    <div style={{ position: "absolute", top: 2, left: s.showText ? 22 : 2, width: 20, height: 20, borderRadius: "50%", background: "#fff", transition: "left 0.2s", boxShadow: "0 1px 3px rgba(0,0,0,0.2)" }} />
                  </button>
                </div>
              </div>
            </div>

            <div style={{ background: "var(--bg-card)", border: "1px solid var(--border)", borderRadius: 14, overflow: "hidden" }}>
              <div style={{ padding: "14px 20px", borderBottom: "1px solid var(--border)", display: "flex", alignItems: "center", gap: 8 }}>
                <Eye size={15} color="var(--accent)" /><span style={{ fontSize: 14, fontWeight: 700, color: "var(--text-primary)", fontFamily: ff }}>Live Preview</span>
              </div>
              <div style={{ padding: 24 }}>
                <div style={{ background: "#fff", borderRadius: 10, border: "1px solid var(--border)", padding: "20px 24px", display: "flex", alignItems: "center", justifyContent: "center", marginBottom: 16 }}>
                  <Barcode value={sampleCode} format={s.format} width={s.width} height={s.height} fontSize={s.fontSize} displayValue={s.showText} margin={6} />
                </div>
                <div style={{ background: "var(--bg-surface)", borderRadius: 10, padding: "14px 16px" }}>
                  {([["Layout", LAYOUT_LABELS[s.layout].label], ["Format", FORMAT_OPTIONS.find(f => f.value === s.format)?.label ?? s.format], ["Sample Code", sampleCode], ["Bar Width", `${s.width}×`], ["Height", `${s.height}px`], ["Font", `${s.fontSize}px`], ["Show Text", s.showText ? "Yes" : "No"], ["Label Size", `${s.labelWidthMm} × ${s.labelHeightMm} mm`], ["Side Margin", `${s.labelMarginMm}mm`]] as [string, string][]).map(([k, v]) => (
                    <div key={k} style={{ display: "flex", justifyContent: "space-between", fontSize: 12, padding: "3px 0", fontFamily: ff }}>
                      <span style={{ color: "var(--text-muted)" }}>{k}</span>
                      <span style={{ color: "var(--text-primary)", fontWeight: 600 }}>{v}</span>
                    </div>
                  ))}
                </div>
                {s.layout !== "simple" && (
                  <p style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 12, lineHeight: 1.55, fontFamily: ff }}>
                    The preview shows the barcode only. {LAYOUT_LABELS[s.layout].label} adds its own header and footer around it, which you&apos;ll see on the print dialog for that label.
                  </p>
                )}
              </div>
            </div>
          </div>
          )}

          {/* ── Actions ── */}
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
            <button onClick={() => save(false)} disabled={busy || !dirty} style={{ ...btnAccent, opacity: busy || !dirty ? 0.5 : 1, cursor: busy || !dirty ? "not-allowed" : "pointer" }}>
              <Check size={13} /> {busy ? "Saving…" : selectedId ? "Save Changes" : "Create Template"}
            </button>
            {selectedId && (
              <button onClick={() => save(true)} disabled={busy} style={{ padding: "9px 16px", borderRadius: 9, fontSize: 12.5, fontWeight: 600, background: "var(--bg-surface)", border: "1px solid var(--border)", color: "var(--text-primary)", cursor: busy ? "not-allowed" : "pointer", fontFamily: ff, display: "flex", alignItems: "center", gap: 6 }}>
                <Copy size={13} /> Save as New
              </button>
            )}
            {selected && !selected.isDefault && (
              <button onClick={makeDefault} disabled={busy} style={{ padding: "9px 16px", borderRadius: 9, fontSize: 12.5, fontWeight: 600, background: "var(--bg-surface)", border: "1px solid var(--border)", color: "var(--text-primary)", cursor: busy ? "not-allowed" : "pointer", fontFamily: ff, display: "flex", alignItems: "center", gap: 6 }}>
                <Star size={13} /> Set as Default
              </button>
            )}
            {selected && (
              <button onClick={remove} disabled={busy} style={{ padding: "9px 16px", borderRadius: 9, fontSize: 12.5, fontWeight: 600, background: "none", border: "1px solid var(--border)", color: "#dc2626", cursor: busy ? "not-allowed" : "pointer", fontFamily: ff, display: "flex", alignItems: "center", gap: 6, marginLeft: "auto" }}>
                <Trash2 size={13} /> Delete
              </button>
            )}
          </div>
        </>
      )}
    </>
  );
}

// ─── Settings (Admin Credentials) ────────────────────────────────────────────

function CredentialsManager() {
  const { adminCredentials, setAdminCredentials } = useInventory();
  const [currentPw, setCurrentPw]   = useState("");
  const [newUser, setNewUser]       = useState("");
  const [newPw, setNewPw]           = useState("");
  const [confirmPw, setConfirmPw]   = useState("");
  const [authError, setAuthError]   = useState("");
  const [success, setSuccess]       = useState("");

  function handleChange() {
    setAuthError(""); setSuccess("");
    if (currentPw !== adminCredentials.password) { setAuthError("Current password is incorrect"); return; }
    const u = newUser.trim() || adminCredentials.username;
    if (newPw && newPw.length < 6) { setAuthError("New password must be at least 6 characters"); return; }
    if (newPw && newPw !== confirmPw) { setAuthError("Passwords do not match"); return; }
    setAdminCredentials({ username: u, password: newPw || adminCredentials.password });
    setCurrentPw(""); setNewUser(""); setNewPw(""); setConfirmPw("");
    setSuccess("Credentials updated successfully");
  }

  return (
    <div style={{ maxWidth: 480 }}>
      <div style={{ background: "var(--bg-card)", border: "1px solid var(--border)", borderRadius: 14, overflow: "hidden" }}>
        <div style={{ padding: "14px 20px", borderBottom: "1px solid var(--border)", display: "flex", alignItems: "center", gap: 8 }}>
          <KeyRound size={15} color="var(--accent)" />
          <span style={{ fontSize: 14, fontWeight: 700, color: "var(--text-primary)", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>Admin Credentials</span>
        </div>
        <div style={{ padding: 20, display: "flex", flexDirection: "column", gap: 14 }}>
          {/* Current info */}
          <div style={{ background: "var(--bg-surface)", borderRadius: 10, padding: "12px 16px", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontSize: 13, color: "var(--text-muted)", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>Current Username</span>
            <span style={{ fontSize: 14, fontWeight: 700, color: "var(--text-primary)", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>{adminCredentials.username}</span>
          </div>
          <div>
            <label style={labelStyle}>New Username (leave blank to keep current)</label>
            <input type="text" value={newUser} onChange={e => setNewUser(e.target.value)} placeholder={adminCredentials.username} style={inputStyle} />
          </div>
          <div>
            <label style={labelStyle}>Current Password *</label>
            <input type="password" value={currentPw} onChange={e => { setCurrentPw(e.target.value); setAuthError(""); setSuccess(""); }} style={inputStyle} placeholder="Enter current password to confirm changes" />
          </div>
          <div>
            <label style={labelStyle}>New Password (leave blank to keep current)</label>
            <input type="password" value={newPw} onChange={e => setNewPw(e.target.value)} placeholder="Min 6 characters" style={inputStyle} />
          </div>
          <div>
            <label style={labelStyle}>Confirm New Password</label>
            <input type="password" value={confirmPw} onChange={e => setConfirmPw(e.target.value)} placeholder="Repeat new password" style={inputStyle} />
          </div>
          {authError && <div style={{ background: "#fee2e2", border: "1px solid #fca5a5", borderRadius: 8, padding: "9px 12px", fontSize: 13, color: "#dc2626", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>{authError}</div>}
          {success && <div style={{ background: "#dcfce7", border: "1px solid #86efac", borderRadius: 8, padding: "9px 12px", fontSize: 13, color: "#16a34a", fontFamily: "'Plus Jakarta Sans', sans-serif" }}>{success}</div>}
          <button onClick={handleChange} style={{ ...btnAccent, alignSelf: "flex-end" }}>Update Credentials</button>
        </div>
      </div>
    </div>
  );
}

// ─── Main ─────────────────────────────────────────────────────────────────────

type AdminTab = "Categories" | "Brands" | "Suppliers" | "Dealers" | "Agents" | "PartRequests" | "Faults" | "Barcode" | "Settings";

type TabSpec = { id: AdminTab; icon: React.ComponentType<{ size?: number; strokeWidth?: number }>; label: string };

/**
 * Admin Control in three parts rather than ten tabs in a row.
 *
 * Ten equally-weighted tabs is a list to read, not a menu to navigate: nothing
 * says which of them belong together, so finding "Repair Agents" means scanning
 * all ten every time. They do group, and along a line the shop already thinks
 * in — what stock is described by, how repairs are run, and how the system
 * itself behaves.
 *
 * Two rows rather than dropdowns. Everything stays visible and one click deep;
 * a dropdown would hide nine of the ten behind a menu to save a strip of
 * vertical space that this page has plenty of.
 */
const GROUPS: {
  id: string;
  label: string;
  icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
  blurb: string;
  tabs: TabSpec[];
}[] = [
  {
    id: "inventory",
    label: "Inventory",
    icon: Boxes,
    blurb: "What stock is described by",
    tabs: [
      { id: "Categories",   icon: Tag,            label: "Categories"      },
      { id: "Brands",       icon: Layers,         label: "Brands"          },
      { id: "Suppliers",    icon: Truck,          label: "Suppliers"       },
    ],
  },
  {
    id: "repairs",
    label: "Repairs",
    icon: Wrench,
    blurb: "Who does the work and what it needs",
    tabs: [
      { id: "Dealers",      icon: Store,          label: "Repair Dealers"  },
      { id: "Agents",       icon: Building2,      label: "Repair Agents"   },
      { id: "PartRequests", icon: ClipboardCheck, label: "Part Requests"   },
      { id: "Faults",       icon: AlertTriangle,  label: "Device Faults"   },
    ],
  },
  {
    id: "system",
    label: "System",
    icon: SlidersHorizontal,
    blurb: "How the system itself behaves",
    tabs: [
      { id: "Barcode",      icon: BarcodeIcon,    label: "Barcode"         },
      { id: "Settings",     icon: KeyRound,       label: "Settings"        },
    ],
  },
];

/** Which group a tab lives in. Derived, so the tab stays the single source of
 *  truth for where you are and the group never drifts out of step with it. */
const groupOf = (tab: AdminTab) => GROUPS.find(g => g.tabs.some(t => t.id === tab)) ?? GROUPS[0];

export default function AdminControl() {
  const [tab, setTab] = useState<AdminTab>("Categories");
  // Where you were in each group, so coming back to Repairs returns you to
  // Part Requests rather than dumping you on Repair Dealers every time.
  const [lastInGroup, setLastInGroup] = useState<Record<string, AdminTab>>({});
  const isMobile = useIsMobile();
  const { partRequests } = useParts();
  const pendingRequestCount = partRequests.filter(r => r.status === "Pending").length;

  const group = groupOf(tab);

  const openTab = (next: AdminTab) => {
    setTab(next);
    setLastInGroup(m => ({ ...m, [groupOf(next).id]: next }));
  };

  /** Anything in this group that needs attention, for the group pill's badge —
   *  otherwise a pending part request is invisible from any other group. */
  const groupBadge = (id: string) =>
    id === "repairs" && pendingRequestCount > 0 ? pendingRequestCount : undefined;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 24, flex: 1, minHeight: 0 }}>
      <div className="fade-up" style={{
        display: "flex", flexDirection: isMobile ? "column" : "row",
        alignItems: isMobile ? "stretch" : "center",
        justifyContent: "space-between", gap: isMobile ? 12 : 16,
      }}>
        <div>
          <h1 className="heading-xl" style={{ fontSize: 24, color: "var(--text-primary)" }}>Admin Control</h1>
          <p style={{ fontSize: 13, color: "var(--text-secondary)", marginTop: 5 }}>Manage reference data used across the inventory system.</p>
        </div>
        <div className={isMobile ? "tabs-scroll" : undefined}>
          <div style={{ display: "flex", gap: 6, background: "var(--bg-card)", border: "1px solid var(--border)", borderRadius: 12, padding: 6, width: "fit-content" }}>
            {GROUPS.map(({ id, label, icon: Icon, blurb }) => {
              const isActive = group.id === id;
              const badge = groupBadge(id);
              return (
                <button
                  key={id}
                  onClick={() => openTab(lastInGroup[id] ?? GROUPS.find(g => g.id === id)!.tabs[0].id)}
                  title={blurb}
                  style={{ display: "flex", alignItems: "center", gap: 7, padding: "9px 18px", borderRadius: 8, fontSize: 13, border: isActive ? "1px solid var(--accent-glow)" : "1px solid transparent", background: isActive ? "var(--accent-dim)" : "transparent", color: isActive ? "var(--accent)" : "var(--text-secondary)", fontWeight: isActive ? 700 : 500, cursor: "pointer", transition: "all 0.18s", fontFamily: "'Plus Jakarta Sans', sans-serif", whiteSpace: "nowrap" }}
                  onMouseEnter={e => { if (!isActive) { (e.currentTarget as HTMLButtonElement).style.background = "var(--border)"; (e.currentTarget as HTMLButtonElement).style.color = "var(--text-primary)"; } }}
                  onMouseLeave={e => { if (!isActive) { (e.currentTarget as HTMLButtonElement).style.background = "transparent"; (e.currentTarget as HTMLButtonElement).style.color = "var(--text-secondary)"; } }}
                >
                  <Icon size={14} strokeWidth={isActive ? 2.5 : 1.8} />{label}
                  {/* Carried up from the tab inside, so something waiting in a
                      group you are not looking at still says so. */}
                  {badge !== undefined && (
                    <span style={{ fontSize: 10, fontWeight: 700, padding: "1px 6px", borderRadius: 20, background: isActive ? "var(--accent)" : "#fbbf24", color: isActive ? "var(--accent-fg)" : "#000" }}>{badge}</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>
      {/* The group's own sections. Full width rather than tucked beside the
          title, because this is the row that gets used — the group above it is
          picked once and then left alone. */}
      <div className="fade-up fade-up-2" style={{ marginTop: -8, borderTop: "1px solid var(--border)", paddingTop: 14 }}>
        <div className={isMobile ? "tabs-scroll" : undefined}>
          <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: isMobile ? "nowrap" : "wrap" }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-muted)", letterSpacing: "0.07em", textTransform: "uppercase", fontFamily: "'Plus Jakarta Sans', sans-serif", marginRight: 10, whiteSpace: "nowrap" }}>
              {group.label}
            </span>
            {group.tabs.map(({ id, icon: Icon, label }) => {
              const isActive = tab === id;
              const badge = id === "PartRequests" && pendingRequestCount > 0 ? pendingRequestCount : undefined;
              return (
                <button
                  key={id}
                  onClick={() => openTab(id)}
                  style={{ display: "flex", alignItems: "center", gap: 7, padding: "7px 13px", borderRadius: 8, fontSize: 12.5, border: "1px solid transparent", background: isActive ? "var(--bg-card)" : "transparent", color: isActive ? "var(--text-primary)" : "var(--text-muted)", fontWeight: isActive ? 700 : 400, cursor: "pointer", transition: "all 0.18s", fontFamily: "'Plus Jakarta Sans', sans-serif", whiteSpace: "nowrap", boxShadow: isActive ? "inset 0 -2px 0 var(--accent)" : undefined }}
                  onMouseEnter={e => { if (!isActive) (e.currentTarget as HTMLButtonElement).style.color = "var(--text-primary)"; }}
                  onMouseLeave={e => { if (!isActive) (e.currentTarget as HTMLButtonElement).style.color = "var(--text-muted)"; }}
                >
                  <Icon size={13} strokeWidth={isActive ? 2.4 : 1.8} />{label}
                  {badge !== undefined && (
                    <span style={{ fontSize: 10, fontWeight: 700, padding: "1px 6px", borderRadius: 20, background: "#fbbf24", color: "#000" }}>{badge}</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>
      <div className="fade-up fade-up-3" style={{ flex: 1, overflowY: "auto", paddingBottom: 32 }}>
        {tab === "Categories"   && <CategoriesManager />}
        {tab === "Brands"       && <BrandsManager />}
        {tab === "Suppliers"    && <SuppliersManager />}
        {tab === "Dealers"      && <DealersManager />}
        {tab === "Agents"       && <AgentsManager />}
        {tab === "PartRequests" && <PartRequestsManager />}
        {tab === "Faults"       && <DeviceFaultsManager />}
        {tab === "Barcode"      && <BarcodeManager />}
        {tab === "Settings"     && <CredentialsManager />}
      </div>
    </div>
  );
}
