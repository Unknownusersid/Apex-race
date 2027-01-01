"use client";

import { useCallback, useEffect, useState } from "react";
import { BUILTIN_MODELS, CarConfig, POINT_BUDGET, sanitizeCar } from "@/game/config";

type Props = { car: CarConfig; setCar: (c: CarConfig) => void; owner: string };

const PAINTS = ["#d4111e", "#ff6a00", "#f2c200", "#12b85a", "#00a8c6", "#1246d8", "#6a1fd0", "#e01e8c", "#f4f5f7", "#7d858f", "#0b0c10", "#8a6a2f"];
const NEONS = ["", "#00d9ff", "#ff1fa8", "#7cff2b", "#ffa200", "#8b3dff", "#ff2a2a"];

export function Label({ children }: { children: React.ReactNode }) {
  return <p className="mb-1.5 mt-4 text-[11px] font-bold uppercase tracking-[0.18em] text-cyan-300/80">{children}</p>;
}

export const chip = (active: boolean) =>
  `rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
    active ? "border-cyan-300 bg-cyan-400/20 text-white shadow-[0_0_14px_rgba(34,211,238,.35)]" : "border-white/10 bg-white/5 text-slate-300 hover:border-white/30"
  }`;

export default function GaragePanel({ car, setCar, owner }: Props) {
  const [saved, setSaved] = useState<{ id: number; config: CarConfig }[]>([]);
  const [models, setModels] = useState<{ id: number; name: string }[]>([]);
  const [msg, setMsg] = useState("");
  const [flip, setFlip] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<CarConfig>) => setCar({ ...car, ...patch });

  const refresh = useCallback(async () => {
    try {
      const [a, b] = await Promise.all([
        fetch(`/api/cars?owner=${owner}`).then((r) => r.json()),
        fetch("/api/models").then((r) => r.json()),
      ]);
      setSaved(a.cars ?? []);
      setModels(b.models ?? []);
    } catch {
      setMsg("Could not reach the garage server.");
    }
  }, [owner]);

  useEffect(() => {
    if (!owner) return;
    const t = setTimeout(refresh, 0);
    return () => clearTimeout(t);
  }, [owner, refresh]);

  const save = async () => {
    const res = await fetch("/api/cars", { method: "POST", body: JSON.stringify({ owner, config: car }) });
    const data = await res.json();
    setMsg(res.ok ? `Saved “${car.name}” to your garage.` : data.error);
    void refresh();
  };
  const remove = async (id: number) => {
    await fetch(`/api/cars?owner=${owner}&id=${id}`, { method: "DELETE" });
    void refresh();
  };
  const upload = async (file: File) => {
    if (file.size > 4 * 1024 * 1024) return setMsg("Model must be under 4 MB.");
    setBusy(true);
    setMsg("Checking model…");
    try {
      const { parseGLB } = await import("@/game/glb");
      const model = await parseGLB(await file.arrayBuffer());
      const form = new FormData();
      form.set("file", file);
      form.set("flip", flip ? "1" : "0");
      const res = await fetch("/api/models", { method: "POST", body: form });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setMsg(`Added! ${Math.round(model.triangles / 1000)}k triangles.${model.triangles > 80000 ? " Heavy for low-end PCs." : ""}`);
      set({ model: `custom:${data.id}` });
      await refresh();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const stat = (key: "speed" | "accel" | "grip", label: string) => (
    <label className="flex items-center gap-3 text-xs text-slate-300">
      <span className="w-20">{label}</span>
      <input
        type="range" min={1} max={10} value={car[key]} className="flex-1 accent-cyan-400"
        onChange={(e) => {
          const others = car.speed + car.accel + car.grip - car[key];
          set({ [key]: Math.min(Number(e.target.value), POINT_BUDGET - others) });
        }}
      />
      <b className="w-5 text-right text-white">{car[key]}</b>
    </label>
  );
  const slider = (key: "metallic" | "roughness" | "clearcoat", label: string, min = 0) => (
    <label className="flex items-center gap-3 text-xs text-slate-300">
      <span className="w-20">{label}</span>
      <input type="range" min={min} max={1} step={0.05} value={car[key]} className="flex-1 accent-fuchsia-400" onChange={(e) => set({ [key]: Number(e.target.value) })} />
      <b className="w-8 text-right text-white">{car[key].toFixed(2)}</b>
    </label>
  );

  return (
    <div>
      <Label>Body · .glb models</Label>
      <div className="grid grid-cols-3 gap-2">
        {BUILTIN_MODELS.map((m) => (
          <button key={m.id} onClick={() => set({ model: m.id })} className={chip(car.model === m.id)}>
            {m.name}
            <span className="block text-[10px] font-normal text-slate-400">{m.kind}</span>
          </button>
        ))}
        {models.map((m) => (
          <button key={m.id} onClick={() => set({ model: `custom:${m.id}` })} className={chip(car.model === `custom:${m.id}`)}>
            <span className="block truncate">{m.name}</span>
            <span className="block text-[10px] font-normal text-fuchsia-300">uploaded</span>
          </button>
        ))}
      </div>
      <div className="mt-2 rounded-lg border border-dashed border-white/20 p-2.5 text-xs text-slate-400">
        <label className="block cursor-pointer font-semibold text-cyan-200">
          {busy ? "Working…" : "＋ Upload your own car .glb (max 4 MB, no Draco)"}
          <input
            type="file" accept=".glb" className="sr-only" disabled={busy}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void upload(f);
            }}
          />
        </label>
        <label className="mt-1.5 flex items-center gap-2">
          <input type="checkbox" checked={flip} onChange={(e) => setFlip(e.target.checked)} /> Turn 180° (if it drives backwards)
        </label>
      </div>

      <Label>Paint</Label>
      <div className="flex flex-wrap items-center gap-2">
        {PAINTS.map((c) => (
          <button key={c} aria-label={`Paint ${c}`} onClick={() => set({ paint: c })} style={{ background: c }} className={`h-7 w-7 rounded-full border-2 ${car.paint === c ? "border-cyan-300 scale-110" : "border-white/20"}`} />
        ))}
        <input type="color" aria-label="Custom paint" value={car.paint} onChange={(e) => set({ paint: e.target.value })} className="h-8 w-10 bg-transparent" />
      </div>
      <div className="mt-3 space-y-1.5">
        {slider("metallic", "Metallic")}
        {slider("roughness", "Roughness", 0.05)}
        {slider("clearcoat", "Clearcoat")}
      </div>

      <Label>Rims · Glass tint</Label>
      <div className="flex items-center gap-3 text-xs text-slate-300">
        Rims <input type="color" value={car.rim} onChange={(e) => set({ rim: e.target.value })} className="h-8 w-10 bg-transparent" />
        Glass <input type="color" value={car.glass} onChange={(e) => set({ glass: e.target.value })} className="h-8 w-10 bg-transparent" />
      </div>

      <Label>Spoiler</Label>
      <div className="flex gap-2">
        {(["none", "lip", "gt"] as const).map((s) => (
          <button key={s} onClick={() => set({ spoiler: s })} className={chip(car.spoiler === s)}>
            {s === "gt" ? "GT wing" : s === "lip" ? "Lip" : "Stock"}
          </button>
        ))}
      </div>

      <Label>Underglow</Label>
      <div className="flex flex-wrap gap-2">
        {NEONS.map((c) => (
          <button key={c || "off"} onClick={() => set({ underglow: c })} style={c ? { background: c, boxShadow: `0 0 12px ${c}` } : undefined} className={`h-7 min-w-7 rounded-full border-2 text-[10px] ${car.underglow === c ? "border-white" : "border-white/20"}`}>
            {c ? "" : "off"}
          </button>
        ))}
      </div>

      <Label>Tuning · {POINT_BUDGET - car.speed - car.accel - car.grip} points left</Label>
      <div className="space-y-1.5">
        {stat("speed", "Top speed")}
        {stat("accel", "Acceleration")}
        {stat("grip", "Handling")}
      </div>

      <Label>Save build</Label>
      <div className="flex gap-2">
        <input value={car.name} maxLength={24} onChange={(e) => set({ name: e.target.value })} className="min-w-0 flex-1 rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-cyan-300" />
        <button onClick={save} className="rounded-lg bg-cyan-400 px-4 py-2 text-sm font-bold text-slate-950 hover:bg-cyan-300">Save</button>
      </div>
      {msg && <p className="mt-2 text-xs text-amber-300">{msg}</p>}
      <div className="mt-2 space-y-1">
        {saved.map((s) => (
          <div key={s.id} className="flex items-center gap-2 rounded-lg bg-white/5 px-2 py-1.5 text-xs">
            <span className="h-4 w-4 rounded-full" style={{ background: s.config.paint }} />
            <button onClick={() => setCar(sanitizeCar(s.config))} className="flex-1 truncate text-left font-semibold text-white hover:text-cyan-300">{s.config.name}</button>
            <button onClick={() => remove(s.id)} className="text-slate-500 hover:text-red-400">delete</button>
          </div>
        ))}
      </div>
    </div>
  );
}
