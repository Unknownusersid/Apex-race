import type { V3 } from "./math";
import type { SkyDef } from "./env";

export type MapDef = {
  id: string;
  name: string;
  desc: string;
  gradient: string;
  theme: "city" | "coast" | "alpine" | "canyon" | "harbor";
  /** [x, z, elevation] control points of a closed loop */
  points: [number, number, number][];
  width: number;
  laps: number;
  sky: SkyDef;
  fogColor: V3;
  fogDensity: number;
  fogHeight: number;
  exposure: number;
  wet: number;
  rain: number;
  night: boolean;
  lampColor: V3;
  ground: V3;
  grip: number;
};

export const MAPS: MapDef[] = [
  {
    id: "neon",
    name: "Neon City",
    desc: "Rain-soaked midnight boulevards, mirror asphalt and neon towers.",
    gradient: "from-fuchsia-600 via-indigo-800 to-slate-950",
    theme: "city",
    points: [[0, -180, 0], [120, -180, 0], [200, -120, 0], [190, -20, 3], [100, 20, 6], [110, 110, 6], [190, 160, 2], [140, 220, 0], [0, 200, 0], [-90, 140, 0], [-200, 170, 0], [-230, 60, 0], [-150, 0, 4], [-220, -100, 0], [-150, -180, 0]],
    width: 8,
    laps: 3,
    sky: {
      zenith: [0.004, 0.006, 0.022], horizon: [0.09, 0.035, 0.13], ground: [0.02, 0.015, 0.03], cloud: [0.09, 0.05, 0.14],
      clouds: 0.55, stars: 0.5, sunDir: [-0.4, 0.6, 0.45], sunColor: [0.22, 0.3, 0.6],
      panels: [[0.4, 0.12, 0.3, 0.07, 4, 0.3, 2.2], [2.4, 0.2, 0.18, 0.16, 0.2, 2.5, 4], [-1.6, 0.1, 0.5, 0.05, 3, 1.5, 0.4], [-2.8, 0.35, 0.12, 0.2, 2, 2, 2.6]],
    },
    fogColor: [0.05, 0.025, 0.09], fogDensity: 0.0085, fogHeight: 4, exposure: 1.15, wet: 1, rain: 1, night: true,
    lampColor: [9, 5.5, 14], ground: [0.09, 0.09, 0.11], grip: 0.92,
  },
  {
    id: "coast",
    name: "Sunset Coast",
    desc: "Golden hour by the ocean with palms and long sweeping bends.",
    gradient: "from-amber-400 via-rose-500 to-indigo-900",
    theme: "coast",
    points: [[0, -230, 2], [140, -210, 4], [230, -120, 9], [210, 10, 16], [120, 60, 14], [150, 160, 8], [80, 240, 3], [-60, 220, 2], [-110, 130, 4], [-220, 110, 2], [-260, -20, 2], [-180, -90, 6], [-130, -200, 3]],
    width: 8.5,
    laps: 3,
    sky: {
      zenith: [0.07, 0.12, 0.34], horizon: [1.15, 0.45, 0.2], ground: [0.12, 0.08, 0.07], cloud: [0.9, 0.35, 0.3],
      clouds: 0.45, stars: 0, sunDir: [-0.85, 0.24, 0.3], sunColor: [6, 3.1, 1.4],
    },
    fogColor: [0.55, 0.28, 0.2], fogDensity: 0.0032, fogHeight: 3, exposure: 0.85, wet: 0, rain: 0, night: false,
    lampColor: [8, 5, 2], ground: [0.62, 0.45, 0.26], grip: 1,
  },
  {
    id: "alpine",
    name: "Alpine Pass",
    desc: "Snowfall, pine forests and a twisting mountain climb.",
    gradient: "from-sky-200 via-slate-400 to-slate-800",
    theme: "alpine",
    points: [[0, -200, 0], [110, -190, 4], [160, -110, 10], [90, -50, 16], [180, 20, 22], [190, 130, 28], [90, 190, 30], [20, 110, 24], [-70, 150, 20], [-180, 180, 16], [-220, 80, 12], [-120, 30, 9], [-200, -60, 5], [-140, -170, 1]],
    width: 7.5,
    laps: 3,
    sky: {
      zenith: [0.18, 0.3, 0.55], horizon: [0.62, 0.7, 0.82], ground: [0.4, 0.43, 0.48], cloud: [0.85, 0.87, 0.92],
      clouds: 0.6, stars: 0, sunDir: [0.5, 0.55, -0.4], sunColor: [2.8, 2.6, 2.4],
    },
    fogColor: [0.5, 0.56, 0.66], fogDensity: 0.0055, fogHeight: 16, exposure: 0.82, wet: 0.25, rain: 0, night: false,
    lampColor: [7, 6, 4], ground: [0.86, 0.9, 0.97], grip: 0.86,
  },
  {
    id: "canyon",
    name: "Dust Canyon",
    desc: "Red rock mesas, blazing sun and flat-out straights.",
    gradient: "from-orange-300 via-red-600 to-red-950",
    theme: "canyon",
    points: [[-40, -250, 0], [160, -240, 0], [250, -150, 5], [180, -60, 10], [240, 60, 8], [200, 180, 3], [60, 200, 0], [20, 100, 4], [-80, 80, 8], [-90, 200, 5], [-210, 210, 0], [-260, 80, 0], [-190, -40, 6], [-240, -170, 0]],
    width: 9,
    laps: 3,
    sky: {
      zenith: [0.1, 0.27, 0.66], horizon: [0.95, 0.65, 0.44], ground: [0.3, 0.14, 0.08], cloud: [1, 0.85, 0.7],
      clouds: 0.3, stars: 0, sunDir: [0.3, 0.75, 0.5], sunColor: [4.6, 3.8, 2.9],
    },
    fogColor: [0.7, 0.42, 0.26], fogDensity: 0.0026, fogHeight: 6, exposure: 0.78, wet: 0, rain: 0, night: false,
    lampColor: [8, 5, 2], ground: [0.62, 0.25, 0.11], grip: 0.97,
  },
  {
    id: "harbor",
    name: "Midnight Harbor",
    desc: "Container yards under sodium lamps and thick sea fog.",
    gradient: "from-cyan-500 via-teal-900 to-slate-950",
    theme: "harbor",
    points: [[-200, -150, 0], [0, -160, 0], [200, -150, 0], [220, -60, 0], [80, -40, 0], [70, 40, 0], [220, 70, 0], [210, 160, 0], [40, 170, 0], [-40, 90, 0], [-110, 170, 0], [-220, 150, 0], [-240, 20, 0]],
    width: 8,
    laps: 3,
    sky: {
      zenith: [0.006, 0.014, 0.026], horizon: [0.04, 0.11, 0.13], ground: [0.01, 0.02, 0.025], cloud: [0.06, 0.12, 0.14],
      clouds: 0.5, stars: 0.3, sunDir: [0.5, 0.5, 0.5], sunColor: [0.25, 0.4, 0.55],
      panels: [[1, 0.25, 0.2, 0.1, 4, 2.2, 0.6], [-2, 0.2, 0.25, 0.08, 4, 2.2, 0.6], [2.9, 0.15, 0.1, 0.1, 0.4, 3, 2.6]],
    },
    fogColor: [0.025, 0.07, 0.085], fogDensity: 0.012, fogHeight: 5, exposure: 1.2, wet: 0.7, rain: 0.45, night: true,
    lampColor: [16, 9, 2.5], ground: [0.13, 0.14, 0.15], grip: 0.95,
  },
];

export const getMap = (id: string) => MAPS.find((m) => m.id === id) ?? MAPS[0];
