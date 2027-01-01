"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Engine, Hud, Keys, RemotePlayer } from "@/game/engine";
import { preset, Settings } from "@/game/renderer";
import { getMap, MAPS } from "@/game/maps";
import { CarConfig, DEFAULT_CAR, sanitizeCar } from "@/game/config";
import GaragePanel, { chip, Label } from "./GaragePanel";

type Tab = "race" | "garage" | "online" | "graphics";
type Lobby = { map: string; host: boolean; players: { id: string; name: string }[] };
type Score = { id: number; player: string; car: string; totalMs: number; bestLapMs: number };

const fmt = (ms: number) => {
  const m = Math.floor(ms / 60000);
  const s = (ms % 60000) / 1000;
  return `${m}:${s.toFixed(2).padStart(5, "0")}`;
};
const uid = () => Array.from({ length: 16 }, () => Math.floor(Math.random() * 36).toString(36)).join("");

const EFFECTS: [keyof Settings, string][] = [
  ["hdri", "HDRI lighting"], ["clearcoat", "Clearcoat"], ["normalMap", "Normal mapping"], ["roughMap", "Roughness map"],
  ["ssr", "Screen space reflections"], ["ssao", "Ambient occlusion"], ["volumetric", "Volumetric fog"], ["bloom", "Emissive bloom"],
  ["raindrops", "Raindrop refraction"], ["motionBlur", "Motion blur"], ["aces", "ACES tone mapping"], ["shadows", "Sun shadows"],
  ["fxaa", "Anti-aliasing (FXAA)"], ["autoScale", "Auto resolution (keeps FPS up)"],
];

const KEYMAP: Record<string, keyof Keys> = {
  ArrowUp: "up", KeyW: "up", ArrowDown: "down", KeyS: "down", ArrowLeft: "left", KeyA: "left", ArrowRight: "right", KeyD: "right",
  Space: "brake", ShiftLeft: "nitro", ShiftRight: "nitro", KeyN: "nitro",
};

export default function Game() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const mapRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<Engine | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>("race");
  const [racing, setRacing] = useState(false);
  const [hud, setHud] = useState<Hud | null>(null);
  const [car, setCar] = useState<CarConfig>(DEFAULT_CAR);
  const [settings, setSettings] = useState<Settings>(() => preset("balanced"));
  const [mapId, setMapId] = useState(MAPS[0].id);
  const [name, setName] = useState("Driver");
  const [owner, setOwner] = useState("");
  const [scores, setScores] = useState<Score[]>([]);
  const [roomInput, setRoomInput] = useState("");
  const [room, setRoom] = useState("");
  const [lobby, setLobby] = useState<Lobby | null>(null);
  const [netMsg, setNetMsg] = useState("");
  const [touch, setTouch] = useState(false);

  const live = useRef({ car, name, mapId, racing });
  useEffect(() => {
    live.current = { car, name, mapId, racing };
  }, [car, name, mapId, racing]);
  const action = useRef<"" | "start" | "map">("");

  // ---- boot ----
  useEffect(() => {
    let engine: Engine | null = null;
    let cancelled = false;
    (async () => {
      let st = preset("balanced");
      let cfg = DEFAULT_CAR;
      let id = "";
      let driver = `Driver${Math.floor(Math.random() * 900 + 100)}`;
      try {
        const s = localStorage.getItem("apex.settings");
        if (s) st = { ...st, ...JSON.parse(s) };
        const c = localStorage.getItem("apex.car");
        if (c) cfg = sanitizeCar(JSON.parse(c));
        id = localStorage.getItem("apex.owner") || uid();
        driver = localStorage.getItem("apex.name") || driver;
        localStorage.setItem("apex.owner", id);
      } catch {
        id = id || uid();
      }
      const { Engine } = await import("@/game/engine");
      if (cancelled || !canvasRef.current) return;
      try {
        engine = new Engine(canvasRef.current, st);
      } catch (e) {
        setError((e as Error).message);
        return;
      }
      engine.onError = setError;
      engine.onHud = setHud;
      engine.onFinish = (totalMs, bestLapMs, map) => {
        void fetch("/api/scores", {
          method: "POST",
          body: JSON.stringify({ map, totalMs, bestLapMs, player: live.current.name, car: live.current.car.name }),
        }).catch(() => {});
      };
      engineRef.current = engine;
      setSettings(st);
      setCar(cfg);
      setOwner(id);
      setName(driver);
      setTouch(window.matchMedia("(pointer: coarse)").matches);
      setReady(true);
    })();
    return () => {
      cancelled = true;
      engine?.dispose();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    void engineRef.current?.setCar(car);
    try {
      localStorage.setItem("apex.car", JSON.stringify(car));
      localStorage.setItem("apex.name", name);
    } catch {}
  }, [car, name, ready]);

  const applySettings = (s: Settings) => {
    setSettings(s);
    engineRef.current?.setSettings(s);
    try {
      localStorage.setItem("apex.settings", JSON.stringify(s));
    } catch {}
  };

  useEffect(() => {
    if (tab !== "race" || racing) return;
    let ok = true;
    fetch(`/api/scores?map=${mapId}`)
      .then((r) => r.json())
      .then((d) => ok && setScores(d.scores ?? []))
      .catch(() => {});
    return () => {
      ok = false;
    };
  }, [tab, mapId, racing]);

  const go = useCallback((map: string, opts: { multi: boolean; slot?: number; countdownMs?: number }) => {
    const e = engineRef.current;
    if (!e) return;
    e.audio.start();
    (document.activeElement as HTMLElement | null)?.blur();
    e.startRace(map, opts);
    e.minimap = mapRef.current;
    setHud(null);
    setRacing(true);
  }, []);

  const quit = useCallback(() => {
    engineRef.current?.showGarage();
    setRacing(false);
  }, []);

  // ---- keyboard ----
  useEffect(() => {
    const handle = (down: boolean) => (ev: KeyboardEvent) => {
      const e = engineRef.current;
      const t = ev.target as HTMLElement;
      if (!e || t.tagName === "INPUT") return;
      const k = KEYMAP[ev.code];
      if (k) {
        e.keys[k] = down;
        if (live.current.racing) ev.preventDefault();
      }
      if (!down || ev.repeat) return;
      if (ev.code === "KeyC") e.camMode = (e.camMode + 1) % 3;
      if (ev.code === "KeyR") e.resetCar();
      if (ev.code === "KeyM") e.audio.muted = !e.audio.muted;
      if (ev.code === "Escape" && live.current.racing) quit();
    };
    const d = handle(true), u = handle(false);
    const clear = () => {
      const e = engineRef.current;
      if (e) (Object.keys(e.keys) as (keyof Keys)[]).forEach((k) => (e.keys[k] = false));
    };
    window.addEventListener("keydown", d);
    window.addEventListener("keyup", u);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("keydown", d);
      window.removeEventListener("keyup", u);
      window.removeEventListener("blur", clear);
    };
  }, [quit]);

  // ---- multiplayer polling ----
  useEffect(() => {
    if (!room) return;
    const id = uid();
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    let seenStart = -1;
    let race = 0;
    const tick = async () => {
      const e = engineRef.current;
      const sent = performance.now();
      const act = action.current;
      action.current = "";
      try {
        const state = live.current.racing ? e?.netState() : null;
        const res = await fetch("/api/multiplayer", {
          method: "POST",
          body: JSON.stringify({
            room, id, action: act, name: live.current.name, car: live.current.car, map: live.current.mapId,
            state: state && race ? { ...state, race } : null,
          }),
          signal: AbortSignal.timeout(4000),
        });
        const data = await res.json();
        if (!alive) return;
        if (!res.ok) {
          setNetMsg(data.error);
          setRoom("");
          return;
        }
        setNetMsg("");
        const rtt = performance.now() - sent;
        setLobby({ map: data.map, host: data.host, players: data.players });
        if (data.startAt !== seenStart) {
          const wait = data.startAt - data.now - rtt / 2;
          if (data.startAt > 0 && wait > 0) {
            race = data.startAt;
            go(data.map, { multi: true, slot: data.slot, countdownMs: wait });
          }
          seenStart = data.startAt;
        }
        const others: RemotePlayer[] = (data.players as { id: string; name: string; car: unknown; state: (RemotePlayer & { race: number }) | null }[])
          .filter((p) => p.state && p.state.race === race)
          .map((p) => ({ ...p.state!, id: p.id, name: p.name, car: p.car }));
        e?.setRemotePlayers(others);
      } catch {
        if (alive) setNetMsg("Connection problem, retrying…");
        if (act) action.current = act;
      }
      if (alive) timer = setTimeout(tick, live.current.racing ? 110 : 700);
    };
    void tick();
    return () => {
      alive = false;
      clearTimeout(timer);
      setLobby(null);
      void fetch("/api/multiplayer", { method: "POST", body: JSON.stringify({ action: "leave", room, id }), keepalive: true }).catch(() => {});
    };
  }, [room, go]);

  const join = (code: string) => {
    const c = code.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
    if (c.length < 3) return setNetMsg("Room codes are 3-8 letters or digits.");
    engineRef.current?.audio.start();
    setNetMsg("Connecting…");
    setRoomInput(c);
    setRoom(c);
  };

  const hold = (e: React.PointerEvent<HTMLElement>) => {
    const en = engineRef.current;
    const k = e.currentTarget.dataset.k as keyof Keys;
    if (e.type === "pointerdown") e.currentTarget.setPointerCapture(e.pointerId);
    if (en) en.keys[k] = e.type === "pointerdown";
  };
  const press = { onPointerDown: hold, onPointerUp: hold, onPointerCancel: hold };

  const drag = useRef<{ x: number; y: number } | null>(null);
  const lobbyMap = lobby ? (lobby.host ? mapId : lobby.map) : mapId;

  const mapCards = (disabled = false) => (
    <div className="space-y-2">
      {MAPS.map((m) => (
        <button
          key={m.id} disabled={disabled}
          onClick={() => {
            setMapId(m.id);
            if (room) action.current = "map";
          }}
          className={`relative w-full overflow-hidden rounded-xl border bg-gradient-to-r p-3 text-left transition ${m.gradient} ${
            (room ? lobbyMap : mapId) === m.id ? "border-white shadow-[0_0_18px_rgba(255,255,255,.3)]" : "border-white/10 opacity-60 hover:opacity-100"
          }`}
        >
          <b className="block text-sm uppercase tracking-wider text-white drop-shadow">{m.name}</b>
          <span className="block text-[11px] text-white/85 drop-shadow">{m.desc}</span>
        </button>
      ))}
    </div>
  );

  return (
    <main className="fixed inset-0 select-none overflow-hidden bg-[#05060a] text-white">
      <canvas
        ref={canvasRef}
        className="h-full w-full touch-none"
        onPointerDown={(e) => {
          drag.current = { x: e.clientX, y: e.clientY };
          if (engineRef.current) engineRef.current.orbit.auto = false;
        }}
        onPointerMove={(e) => {
          const en = engineRef.current;
          if (!drag.current || !en) return;
          en.orbit.yaw -= (e.clientX - drag.current.x) * 0.008;
          en.orbit.pitch = Math.max(0.03, Math.min(0.9, en.orbit.pitch + (e.clientY - drag.current.y) * 0.004));
          drag.current = { x: e.clientX, y: e.clientY };
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerLeave={() => (drag.current = null)}
      />

      {!ready && !error && (
        <div className="absolute inset-0 grid place-items-center">
          <p className="animate-pulse text-sm uppercase tracking-[0.4em] text-cyan-300">Starting engines…</p>
        </div>
      )}
      {error && (
        <div className="absolute inset-x-4 top-4 z-50 mx-auto max-w-lg rounded-xl border border-red-500/50 bg-red-950/90 p-4 text-sm">
          <b>Graphics error:</b> {error}
          <button className="ml-3 underline" onClick={() => setError("")}>dismiss</button>
        </div>
      )}

      {!racing && (
        <>
          <header className="pointer-events-none absolute left-5 top-4">
            <h1 className="bg-gradient-to-r from-cyan-300 via-white to-fuchsia-400 bg-clip-text text-3xl font-black italic tracking-tight text-transparent sm:text-5xl">APEX//RUSH</h1>
            <p className="text-[10px] uppercase tracking-[0.35em] text-slate-400">Custom WebGL2 street racing</p>
            <p className="mt-2 hidden text-xs text-slate-500 lg:block">Drag to rotate the car</p>
          </header>
          <aside className="absolute inset-x-0 bottom-0 top-[48%] flex flex-col border-white/10 bg-[#080a12]/90 min-[901px]:inset-y-0 min-[901px]:left-auto min-[901px]:w-[390px] min-[901px]:border-l">
            <nav className="flex gap-1 border-b border-white/10 p-2">
              {(["race", "garage", "online", "graphics"] as Tab[]).map((t) => (
                <button key={t} onClick={() => setTab(t)} className={`flex-1 rounded-lg py-2 text-xs font-bold uppercase tracking-wider ${tab === t ? "bg-white text-slate-950" : "text-slate-400 hover:text-white"}`}>
                  {t === "online" ? "Multiplayer" : t}
                </button>
              ))}
            </nav>
            <div className="flex-1 overflow-y-auto p-4">
              {tab === "race" && (
                <>
                  <Label>Choose a map</Label>
                  {mapCards(!!room && !lobby?.host)}
                  <button
                    disabled={!ready || !!room}
                    onClick={() => go(mapId, { multi: false })}
                    className="mt-4 w-full rounded-xl bg-gradient-to-r from-cyan-400 to-fuchsia-500 py-3 text-lg font-black italic uppercase tracking-widest text-slate-950 hover:brightness-110 disabled:opacity-40"
                  >
                    {room ? "Use Multiplayer tab" : "Race vs AI ▶"}
                  </button>
                  <p className="mt-2 text-[11px] leading-5 text-slate-400">
                    <b className="text-slate-200">WASD / arrows</b> drive · <b className="text-slate-200">Space</b> drift · <b className="text-slate-200">Shift</b> nitro · <b className="text-slate-200">C</b> camera · <b className="text-slate-200">R</b> reset · <b className="text-slate-200">M</b> mute · <b className="text-slate-200">Esc</b> quit
                  </p>
                  <Label>Leaderboard · {getMap(mapId).name}</Label>
                  {scores.length === 0 && <p className="text-xs text-slate-500">No times yet. Set the first one.</p>}
                  {scores.map((s, i) => (
                    <div key={s.id} className="flex gap-2 border-b border-white/5 py-1 text-xs">
                      <span className="w-5 text-slate-500">{i + 1}</span>
                      <span className="flex-1 truncate">{s.player} <span className="text-slate-500">· {s.car}</span></span>
                      <b className="tabular-nums text-cyan-300">{fmt(s.totalMs)}</b>
                    </div>
                  ))}
                </>
              )}
              {tab === "garage" && <GaragePanel car={car} setCar={setCar} owner={owner} />}
              {tab === "online" && (
                <>
                  <Label>Driver name</Label>
                  <input value={name} maxLength={20} onChange={(e) => setName(e.target.value)} className="w-full rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-sm outline-none focus:border-cyan-300" />
                  {!room ? (
                    <>
                      <Label>Join or create a room</Label>
                      <div className="flex gap-2">
                        <input value={roomInput} placeholder="ROOM CODE" maxLength={8} onChange={(e) => setRoomInput(e.target.value.toUpperCase())} className="min-w-0 flex-1 rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-sm uppercase tracking-widest outline-none focus:border-cyan-300" />
                        <button onClick={() => join(roomInput)} className="rounded-lg bg-cyan-400 px-4 text-sm font-bold text-slate-950">Join</button>
                      </div>
                      <button onClick={() => join(uid().slice(0, 5))} className="mt-2 w-full rounded-lg border border-fuchsia-400/50 bg-fuchsia-500/10 py-2 text-sm font-bold text-fuchsia-200">Create private room</button>
                      <p className="mt-3 text-xs text-slate-400">Share the room code with friends (up to 8 racers). Your garage car is what they see.</p>
                    </>
                  ) : (
                    <>
                      <Label>Room</Label>
                      <p className="text-3xl font-black tracking-[0.3em] text-cyan-300">{room}</p>
                      <Label>Racers</Label>
                      <p className="text-sm">● {name} (you){lobby?.host ? " · host" : ""}</p>
                      {lobby?.players.map((p) => <p key={p.id} className="text-sm text-slate-300">● {p.name}</p>)}
                      <Label>Map {lobby?.host ? "(you choose)" : "(host chooses)"}</Label>
                      {mapCards(!lobby?.host)}
                      {lobby?.host ? (
                        <button onClick={() => (action.current = "start")} className="mt-3 w-full rounded-xl bg-gradient-to-r from-cyan-400 to-fuchsia-500 py-3 font-black uppercase tracking-widest text-slate-950">Start race for everyone ▶</button>
                      ) : (
                        <p className="mt-3 animate-pulse text-center text-sm text-amber-300">Waiting for the host to start…</p>
                      )}
                      <button onClick={() => setRoom("")} className="mt-2 w-full rounded-lg border border-white/15 py-2 text-xs text-slate-300">Leave room</button>
                    </>
                  )}
                  {netMsg && <p className="mt-2 text-xs text-amber-300">{netMsg}</p>}
                </>
              )}
              {tab === "graphics" && (
                <>
                  <Label>Preset · tuned for Pentium G3240 / 4 GB</Label>
                  <div className="flex gap-2">
                    {(["potato", "balanced", "high"] as const).map((q) => (
                      <button key={q} onClick={() => applySettings(preset(q))} className={`${chip(settings.quality === q)} flex-1 capitalize`}>{q}</button>
                    ))}
                  </div>
                  <p className="mt-2 text-xs text-slate-400">Balanced renders every effect at reduced resolution. With auto resolution on, a very slow GPU will also switch off fog, reflections, AO and shadows during a race. If it stutters on integrated graphics, use Potato or switch off the screen-space effects.</p>
                  <Label>Render scale · {Math.round(settings.scale * 100)}%</Label>
                  <input type="range" min={0.35} max={1} step={0.05} value={settings.scale} onChange={(e) => applySettings({ ...settings, scale: Number(e.target.value) })} className="w-full accent-cyan-400" />
                  <Label>Effects</Label>
                  {EFFECTS.map(([key, label]) => (
                    <label key={key} className="flex cursor-pointer items-center justify-between border-b border-white/5 py-1.5 text-sm text-slate-200">
                      {label}
                      <input type="checkbox" className="h-4 w-4 accent-cyan-400" checked={!!settings[key]} onChange={(e) => applySettings({ ...settings, [key]: e.target.checked })} />
                    </label>
                  ))}
                  <p className="mt-2 text-[11px] text-slate-500">Raindrops show on rainy maps (Neon City, Midnight Harbor).</p>
                </>
              )}
            </div>
          </aside>
        </>
      )}

      {/* HUD stays mounted so the minimap canvas exists when a race begins */}
      <div className={racing ? "pointer-events-none absolute inset-0" : "hidden"}>
        {hud && (
          <>
            <div className="absolute left-3 top-3 rounded-xl border border-white/10 bg-black/50 px-4 py-2">
              <p className="text-3xl font-black italic">{hud.position}<span className="text-base text-slate-400">/{hud.total}</span></p>
              <p className="text-xs uppercase tracking-widest text-cyan-300">Lap {hud.lap}/{hud.laps}</p>
              <p className="tabular-nums text-sm">{fmt(hud.time)}</p>
              <p className="tabular-nums text-[11px] text-slate-400">Lap {fmt(hud.lapTime)}{hud.best !== null && ` · Best ${fmt(hud.best)}`}</p>
              <div className="mt-1 border-t border-white/10 pt-1">
                {hud.standings.slice(0, 8).map((s, i) => (
                  <p key={i} className={`text-[11px] ${s.me ? "font-bold text-cyan-300" : "text-slate-400"}`}>{i + 1}. {s.name}</p>
                ))}
              </div>
            </div>
            <div className={`absolute right-3 rounded-2xl border border-white/10 bg-black/50 px-5 py-3 text-right ${touch ? "top-44" : "bottom-3"}`}>
              <p className="text-5xl font-black italic tabular-nums leading-none sm:text-6xl">{hud.speed}</p>
              <p className="text-[10px] uppercase tracking-[0.3em] text-slate-400">km/h · gear {hud.gear}</p>
              <div className="mt-2 h-2 w-40 overflow-hidden rounded-full bg-white/10">
                <div className="h-full bg-gradient-to-r from-cyan-400 to-fuchsia-500" style={{ width: `${hud.nitro * 100}%` }} />
              </div>
              <p className="text-[9px] uppercase tracking-[0.3em] text-fuchsia-300">Nitro</p>
            </div>
            <p className="absolute bottom-1 left-1/2 -translate-x-1/2 text-[10px] text-white/40">{hud.fps} FPS · {hud.res} res</p>
            {hud.countdown !== null && (
              <p className="absolute inset-x-0 top-1/4 text-center text-8xl font-black italic text-white drop-shadow-[0_0_30px_#22d3ee]">{hud.countdown || "GO!"}</p>
            )}
            {hud.wrongWay && <p className="absolute inset-x-0 top-24 text-center text-3xl font-black text-red-500">⚠ WRONG WAY</p>}
            {hud.finished !== null && (
              <div className="pointer-events-auto absolute left-1/2 top-1/2 w-72 -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-cyan-300/40 bg-[#080a12]/95 p-6 text-center">
                <p className="text-xs uppercase tracking-[0.4em] text-cyan-300">Finished</p>
                <p className="text-6xl font-black italic">P{hud.position}</p>
                <p className="tabular-nums">{fmt(hud.finished)}</p>
                {hud.best !== null && <p className="text-xs text-slate-400">Best lap {fmt(hud.best)}</p>}
                {!room && <button onClick={() => go(mapId, { multi: false })} className="mt-4 w-full rounded-lg bg-cyan-400 py-2 font-bold text-slate-950">Race again</button>}
                {room && lobby?.host && <button onClick={() => (action.current = "start")} className="mt-4 w-full rounded-lg bg-cyan-400 py-2 font-bold text-slate-950">Rematch</button>}
                <button onClick={quit} className="mt-2 w-full rounded-lg border border-white/20 py-2 text-sm">Back to garage</button>
              </div>
            )}
          </>
        )}
        <canvas ref={mapRef} width={180} height={180} className="absolute right-3 top-3 h-32 w-32 rounded-full border border-white/10 bg-black/45 sm:h-40 sm:w-40" />
        <button onClick={quit} className="pointer-events-auto absolute left-1/2 top-3 -translate-x-1/2 rounded-full border border-white/15 bg-black/50 px-4 py-1 text-xs text-slate-300">✕ Menu</button>
        {touch && (
          <div className="pointer-events-auto absolute inset-x-3 bottom-4 flex touch-none items-end justify-between text-2xl">
            <div className="flex gap-3">
              <button data-k="left" {...press} className="h-20 w-20 rounded-full bg-white/15">◀</button>
              <button data-k="right" {...press} className="h-20 w-20 rounded-full bg-white/15">▶</button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <button data-k="nitro" {...press} className="h-16 w-16 rounded-full bg-fuchsia-500/40 text-sm font-bold">N₂O</button>
              <button data-k="brake" {...press} className="h-16 w-16 rounded-full bg-amber-500/30 text-sm font-bold">DRIFT</button>
              <button data-k="down" {...press} className="h-16 w-16 rounded-full bg-red-500/30">▼</button>
              <button data-k="up" {...press} className="h-16 w-16 rounded-full bg-cyan-500/40">▲</button>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
