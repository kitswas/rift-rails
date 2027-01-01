// Deterministic physical-imperfection noise for paper notes and tickets.
// Each object has a stable key; the waypoint jump count reseeds it so the
// desk rearranges after every Rift Jump without changing mid-leg.

export type MaterialProfile = "cell" | "ticket" | "docket" | "sheet" | "tab";

export interface MaterialNoise {
  tilt: number;
  dx: number;
  dy: number;
  scale: number;
  padTop: number;
  padBottom: number;
}

interface ProfileRange {
  tilt: number;
  dx: number;
  dy: [number, number];
  scale: [number, number];
  padTop: [number, number];
  padBottom: [number, number];
}

const PROFILES: Record<MaterialProfile, ProfileRange> = {
  cell: {
    tilt: 0.85,
    dx: 1.1,
    dy: [-1, 2],
    scale: [0.988, 1.004],
    padTop: [-0.5, 2],
    padBottom: [-1, 1],
  },
  ticket: {
    tilt: 0.6,
    dx: 0.8,
    dy: [-1, 1],
    scale: [0.992, 1.006],
    padTop: [-1, 1],
    padBottom: [-1, 1],
  },
  docket: {
    tilt: 0.65,
    dx: 1.2,
    dy: [-1, 1.5],
    scale: [0.985, 1.008],
    padTop: [-0.5, 1],
    padBottom: [-0.5, 1],
  },
  sheet: {
    tilt: 0.35,
    dx: 0.8,
    dy: [-0.75, 0.75],
    scale: [0.994, 1.003],
    padTop: [0, 0],
    padBottom: [0, 0],
  },
  tab: {
    tilt: 0.75,
    dx: 0.6,
    dy: [0, 1.5],
    scale: [0.992, 1.006],
    padTop: [-0.5, 1],
    padBottom: [-0.5, 0.5],
  },
};

export function hashNoiseSeed(value: string): number {
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash >>> 0;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function range(rng: () => number, [min, max]: [number, number]): number {
  return min + rng() * (max - min);
}

function signedTilt(rng: () => number, max: number): number {
  const min = max * 0.35;
  const magnitude = min + rng() * (max - min);
  return rng() < 0.5 ? -magnitude : magnitude;
}

export function materialNoise(key: string, jump: number, profile: MaterialProfile): MaterialNoise {
  const rangeFor = PROFILES[profile];
  const rng = mulberry32(hashNoiseSeed(`${jump}:${key}`));
  return {
    tilt: signedTilt(rng, rangeFor.tilt),
    dx: range(rng, [-rangeFor.dx, rangeFor.dx]),
    dy: range(rng, rangeFor.dy),
    scale: range(rng, rangeFor.scale),
    padTop: range(rng, rangeFor.padTop),
    padBottom: range(rng, rangeFor.padBottom),
  };
}

interface NoiseTarget {
  selector: string;
  profile: MaterialProfile;
  key: (node: HTMLElement, index: number) => string;
}

function compactText(node: HTMLElement): string {
  return (node.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 48);
}

function menuKey(node: HTMLElement, index: number): string {
  return (
    node.dataset.actId ??
    node.dataset.yardId ??
    node.dataset.missionId ??
    (node.id || compactText(node) || `entry-${index}`)
  );
}

function headingKey(prefix: string, node: HTMLElement, index: number): string {
  const heading = node.querySelector("h3, h4")?.textContent?.replace(/\s+/g, " ").trim();
  return `${prefix}:${heading || node.id || index}`;
}

const TARGETS: NoiseTarget[] = [
  {
    selector: ".hud-cell",
    profile: "cell",
    key: (node) => `cell:${node.dataset.inspect ?? node.id ?? compactText(node)}`,
  },
  {
    selector: "#action-buttons > button",
    profile: "ticket",
    key: (node) => `action:${node.id}`,
  },
  {
    selector: "#encounter-choices > button.action-ticket",
    profile: "ticket",
    key: (node, index) => `ticket:${menuKey(node, index)}`,
  },
  {
    selector: "#encounter-choices > button.shop-entry",
    profile: "docket",
    key: (node, index) => `docket:${menuKey(node, index)}`,
  },
  {
    selector: "#encounter-choices > button:not(.action-ticket):not(.shop-entry)",
    profile: "ticket",
    key: (node, index) => `menu:${menuKey(node, index)}`,
  },
  {
    selector: "#burner-offers .burner-buttons button",
    profile: "ticket",
    key: (node) => `burn:${node.dataset.burnKind ?? ""}:${node.dataset.burnItem ?? ""}`,
  },
  {
    selector: ".outfit-card",
    profile: "sheet",
    key: (node) => `outfit:${node.dataset.inspect ?? compactText(node)}`,
  },
  {
    selector: "#bottom-nav .nav-tab",
    profile: "tab",
    key: (node) => `tab:${node.id}`,
  },
  {
    selector: ".manual-section",
    profile: "sheet",
    key: (node, index) => headingKey("manual", node, index),
  },
  {
    selector: "#story-log",
    profile: "sheet",
    key: () => "story-log",
  },
];

function applyNoise(node: HTMLElement, key: string, jump: number, profile: MaterialProfile): void {
  const noise = materialNoise(key, jump, profile);
  const { style } = node;
  style.setProperty("--paper-tilt", `${noise.tilt.toFixed(2)}deg`);
  style.setProperty("--paper-dx", `${noise.dx.toFixed(2)}px`);
  style.setProperty("--paper-dy", `${noise.dy.toFixed(2)}px`);
  style.setProperty("--paper-scale", noise.scale.toFixed(3));
  style.setProperty("--paper-pad-top", `${noise.padTop.toFixed(2)}px`);
  style.setProperty("--paper-pad-bottom", `${noise.padBottom.toFixed(2)}px`);
}

export function applyMaterialNoise(jump: number, root?: ParentNode): void {
  const scope = root ?? document;
  for (const target of TARGETS) {
    scope.querySelectorAll<HTMLElement>(target.selector).forEach((node, index) => {
      applyNoise(node, target.key(node, index), jump, target.profile);
    });
  }
}
