export type TimelineEffectPreset = "warm-film" | "cool-cinema" | "monochrome" | "soft-highlight" | "clean-detail" | "night-scene";

export interface TimelineEffectLayer {
  id: string;
  name: string;
  preset: TimelineEffectPreset;
  enabled: boolean;
  intensity: number;
  brightness: number;
  contrast: number;
  saturation: number;
  denoise: number;
  sharpen: number;
}

const PRESETS: Record<TimelineEffectPreset, Omit<TimelineEffectLayer, "id" | "enabled">> = {
  "warm-film": { name: "Warm film", preset: "warm-film", intensity: 1, brightness: 0.02, contrast: 1.08, saturation: 1.12, denoise: 0, sharpen: 0.12 },
  "cool-cinema": { name: "Cool cinema", preset: "cool-cinema", intensity: 1, brightness: -0.02, contrast: 1.12, saturation: 0.86, denoise: 0, sharpen: 0.08 },
  monochrome: { name: "Monochrome", preset: "monochrome", intensity: 1, brightness: 0, contrast: 1.1, saturation: 0, denoise: 0, sharpen: 0.08 },
  "soft-highlight": { name: "Soft highlight", preset: "soft-highlight", intensity: 1, brightness: 0.04, contrast: 0.94, saturation: 1.04, denoise: 0, sharpen: 0 },
  "clean-detail": { name: "Clean detail", preset: "clean-detail", intensity: 1, brightness: 0, contrast: 1, saturation: 1, denoise: 1.5, sharpen: 0.3 },
  "night-scene": { name: "Night scene", preset: "night-scene", intensity: 1, brightness: -0.12, contrast: 1.22, saturation: 0.82, denoise: 1, sharpen: 0.05 },
};

const bounded = (value: unknown, min: number, max: number, label: string): number => {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new Error("Timeline effect " + label + " is outside its supported range.");
  }
  return value;
};

export function normalizeTimelineEffectLayers(value: unknown): TimelineEffectLayer[] {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > 12) throw new Error("A clip can contain at most 12 effect layers.");
  const ids = new Set<string>();
  return value.map((item, index) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("Effect layer " + (index + 1) + " is invalid.");
    const layer = item as Record<string, unknown>;
    if (typeof layer.id !== "string" || !layer.id.trim() || layer.id.length > 160 || ids.has(layer.id)) {
      throw new Error("Effect layer IDs must be unique, non-empty and bounded.");
    }
    ids.add(layer.id);
    if (typeof layer.name !== "string" || !layer.name.trim() || layer.name.length > 80) throw new Error("Effect layer names must contain 1–80 characters.");
    if (!(typeof layer.preset === "string" && Object.prototype.hasOwnProperty.call(PRESETS, layer.preset))) throw new Error("Effect layer preset is unsupported.");
    if (typeof layer.enabled !== "boolean") throw new Error("Effect layer enabled state must be boolean.");
    const intensity = layer.intensity === undefined ? 1 : bounded(layer.intensity, 0, 1, "intensity");
    return {
      id: layer.id,
      name: layer.name.trim(),
      preset: layer.preset as TimelineEffectPreset,
      enabled: layer.enabled,
      intensity,
      brightness: bounded(layer.brightness, -0.5, 0.5, "brightness"),
      contrast: bounded(layer.contrast, 0.5, 2, "contrast"),
      saturation: bounded(layer.saturation, 0, 2, "saturation"),
      denoise: bounded(layer.denoise, 0, 10, "denoise"),
      sharpen: bounded(layer.sharpen, 0, 1, "sharpen"),
    };
  });
}

export function createTimelineEffectLayer(id: string, preset: TimelineEffectPreset): TimelineEffectLayer {
  if (typeof id !== "string" || !id.trim() || id.length > 160) throw new Error("A unique effect layer ID is required.");
  const definition = PRESETS[preset];
  if (!definition) throw new Error("Choose a supported effect preset.");
  return { id: id.trim(), ...definition, enabled: true, intensity: 1 };
}

export function appendTimelineEffectLayer(current: unknown, layer: TimelineEffectLayer): TimelineEffectLayer[] {
  const layers = normalizeTimelineEffectLayers(current);
  if (layers.some(item => item.id === layer.id)) throw new Error("Effect layer ID already exists.");
  if (layers.length >= 12) throw new Error("A clip can contain at most 12 effect layers.");
  return [...layers, ...normalizeTimelineEffectLayers([layer])];
}

export function removeTimelineEffectLayer(current: unknown, id: string): TimelineEffectLayer[] {
  const layers = normalizeTimelineEffectLayers(current);
  if (typeof id !== "string" || !id.trim()) throw new Error("Choose an effect layer to remove.");
  if (!layers.some(layer => layer.id === id)) throw new Error("Effect layer was not found.");
  return layers.filter(layer => layer.id !== id);
}

export function toggleTimelineEffectLayer(current: unknown, id: string): TimelineEffectLayer[] {
  const layers = normalizeTimelineEffectLayers(current);
  if (typeof id !== "string" || !id.trim()) throw new Error("Choose an effect layer to toggle.");
  let found = false;
  const next = layers.map(layer => {
    if (layer.id !== id) return layer;
    found = true;
    return { ...layer, enabled: !layer.enabled };
  });
  if (!found) throw new Error("Effect layer was not found.");
  return next;
}

export function moveTimelineEffectLayer(current: unknown, id: string, direction: "up" | "down"): TimelineEffectLayer[] {
  const layers = normalizeTimelineEffectLayers(current);
  if (typeof id !== "string" || !id.trim() || (direction !== "up" && direction !== "down")) {
    throw new Error("Choose a valid effect layer and direction.");
  }
  const index = layers.findIndex(layer => layer.id === id);
  if (index < 0) throw new Error("Effect layer was not found.");
  const target = index + (direction === "up" ? -1 : 1);
  if (target < 0 || target >= layers.length) return layers;
  const next = layers.slice();
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}