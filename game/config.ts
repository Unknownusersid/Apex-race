export type CarConfig = {
  name: string;
  /** builtin id, or "custom:<db id>" for an uploaded GLB */
  model: string;
  paint: string;
  metallic: number;
  roughness: number;
  clearcoat: number;
  rim: string;
  glass: string;
  spoiler: "none" | "lip" | "gt";
  underglow: string;
  speed: number;
  accel: number;
  grip: number;
};

export const BUILTIN_MODELS = [
  { id: "apex", name: "Apex GT", kind: "Hypercar" },
  { id: "coupe", name: "Kaze S", kind: "Sports coupe" },
  { id: "muscle", name: "Brawler 70", kind: "Muscle" },
  { id: "rally", name: "Gravel RS", kind: "Rally hatch" },
  { id: "truck", name: "Titan", kind: "Pickup" },
  { id: "formula", name: "Vortex F", kind: "Open wheel" },
];

export const POINT_BUDGET = 20;

export const DEFAULT_CAR: CarConfig = {
  name: "My Racer",
  model: "apex",
  paint: "#d4111e",
  metallic: 0.6,
  roughness: 0.3,
  clearcoat: 1,
  rim: "#c9ced6",
  glass: "#10202c",
  spoiler: "none",
  underglow: "#00d9ff",
  speed: 7,
  accel: 7,
  grip: 6,
};

export function sanitizeCar(input: unknown): CarConfig {
  const c = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const hex = (v: unknown, d: string) => (typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v) ? v : d);
  const num = (v: unknown, d: number, a: number, b: number) =>
    typeof v === "number" && Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : d;
  const model = typeof c.model === "string" && /^(custom:\d{1,9}|apex|coupe|muscle|rally|truck|formula)$/.test(c.model) ? c.model : "apex";
  let speed = Math.round(num(c.speed, 7, 1, 10));
  let accel = Math.round(num(c.accel, 7, 1, 10));
  let grip = Math.round(num(c.grip, 6, 1, 10));
  while (speed + accel + grip > POINT_BUDGET) {
    if (speed >= accel && speed >= grip) speed--;
    else if (accel >= grip) accel--;
    else grip--;
  }
  return {
    name: typeof c.name === "string" ? c.name.slice(0, 24) : DEFAULT_CAR.name,
    model,
    paint: hex(c.paint, DEFAULT_CAR.paint),
    metallic: num(c.metallic, 0.6, 0, 1),
    roughness: num(c.roughness, 0.3, 0.05, 1),
    clearcoat: num(c.clearcoat, 1, 0, 1),
    rim: hex(c.rim, DEFAULT_CAR.rim),
    glass: hex(c.glass, DEFAULT_CAR.glass),
    spoiler: c.spoiler === "lip" || c.spoiler === "gt" ? c.spoiler : "none",
    underglow: c.underglow === "" ? "" : hex(c.underglow, ""),
    speed,
    accel,
    grip,
  };
}
