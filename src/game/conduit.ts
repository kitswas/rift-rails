import type { DimId, Trajectory } from "./types";
import { isOwnedBy } from "./pluginKey";

export interface ConduitOptions {
  runway: readonly DimId[];
  // Plugin node ids may be keys here too (DimId is an open string).
  sectorPoolCounts: Partial<Record<DimId, number>>;
  waypointHubInterval: number;
  adjectives: readonly string[];
  nouns: Record<DimId, readonly string[]>;
  random?: () => number;
  /** Extra (plugin) node ids included in the sector pool at low weight. */
  extraNodes?: readonly string[];
  /** Dynamic callback for plugin node ids registered after construction. */
  getExtraNodeIds?: () => readonly string[];
  /** Copies per extra node in each bag (default 1, vs baseline pool counts). */
  extraNodeWeight?: number;
  /** Label lookup for plugin node ids with no procedural nouns. */
  getNodeLabel?: (id: string) => string | undefined;
}

export interface DimensionName {
  id: DimId;
  name: string;
}

/** Pure deck: runway fixed points, waypoint hub, shuffled sector bag. */
export class ConduitDeck {
  sectorBag: string[] = [];
  private readonly runway: DimId[];
  private readonly baseSectorPoolCounts: Partial<Record<DimId, number>>;
  private sectorPoolCounts: Partial<Record<DimId, number>>;
  private readonly waypointHubInterval: number;
  private readonly adjectives: string[];
  private readonly nouns: Record<DimId, string[]>;
  private readonly random: () => number;
  private extraNodes: string[];
  private readonly getExtraNodeIdsCb: (() => readonly string[]) | undefined;
  private readonly extraNodeWeight: number;
  private readonly getNodeLabel: ((id: string) => string | undefined) | undefined;
  private injectedExtras = new Set<string>();

  constructor(options: ConduitOptions) {
    this.runway = [...options.runway];
    this.baseSectorPoolCounts = { ...options.sectorPoolCounts };
    this.sectorPoolCounts = { ...options.sectorPoolCounts };
    this.waypointHubInterval = options.waypointHubInterval;
    this.adjectives = [...options.adjectives];
    this.nouns = Object.fromEntries(Object.entries(options.nouns).map(([k, v]) => [k, [...v]]));
    this.random = options.random ?? (() => 0.5);
    this.extraNodes = [...(options.extraNodes ?? [])];
    this.getExtraNodeIdsCb = options.getExtraNodeIds;
    this.extraNodeWeight = Math.max(1, Math.floor(options.extraNodeWeight ?? 1));
    this.getNodeLabel = options.getNodeLabel;
  }

  removePluginNodes(pluginId: string): void {
    this.sectorBag = this.sectorBag.filter((id) => !isOwnedBy(id, pluginId));
    this.extraNodes = this.extraNodes.filter((id) => !isOwnedBy(id, pluginId));
    for (const id of this.injectedExtras) {
      if (isOwnedBy(id, pluginId)) this.injectedExtras.delete(id);
    }
  }

  private resolveExtraIds(): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const id of [...this.extraNodes, ...(this.getExtraNodeIdsCb?.() ?? [])]) {
      if (typeof id !== "string" || !id || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
    return out;
  }

  /** Inject extras registered after the current bag was shuffled (once per bag). */
  private injectMissingExtras(): void {
    for (const id of this.resolveExtraIds()) {
      if (this.injectedExtras.has(id) || this.sectorBag.includes(id)) continue;
      const pos = Math.floor(this.random() * (this.sectorBag.length + 1));
      this.sectorBag.splice(pos, 0, id);
      this.injectedExtras.add(id);
    }
  }

  setSectorPoolCounts(counts?: Partial<Record<DimId, number>>): void {
    this.sectorPoolCounts = counts ? { ...counts } : { ...this.baseSectorPoolCounts };
  }

  init(savedBag: string[] | null = null): void {
    this.injectedExtras.clear();
    // An empty saved bag is a real state (last card popped), not a fresh run.
    if (Array.isArray(savedBag)) {
      this.sectorBag = [...savedBag];
    } else {
      this.sectorBag = this.createShuffledSectorBag();
    }
  }

  shuffleArray<T>(arr: T[]): T[] {
    const out = [...arr];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      const a = out[i];
      out[i] = out[j] as T;
      out[j] = a as T;
    }
    return out;
  }

  createShuffledSectorBag(): string[] {
    const bag: string[] = [];
    for (const [nodeType, count] of Object.entries(this.sectorPoolCounts)) {
      for (let i = 0; i < (count ?? 0); i++) bag.push(nodeType);
    }
    // Plugin nodes: low weight (1 per bag) unless already in sectorPoolCounts.
    this.injectedExtras.clear();
    for (const id of this.resolveExtraIds()) {
      if (bag.includes(id)) {
        this.injectedExtras.add(id);
        continue;
      }
      for (let i = 0; i < this.extraNodeWeight; i++) bag.push(id);
      this.injectedExtras.add(id);
    }
    return this.shuffleArray(bag);
  }

  resolveNextNodeId(jumpCount: number, pop = false, routeStep?: string): DimId {
    const nextJump = jumpCount + 1;
    // Fixed points win: the opening runway is the tutorial, and a waypoint Hub
    // is the mission boundary. The bag is untouched either way.
    if (nextJump <= this.runway.length) {
      const fixed = this.runway[nextJump - 1];
      if (fixed !== undefined) return fixed;
    }
    if (nextJump % this.waypointHubInterval === 0) {
      return "hub";
    }
    if (routeStep) return routeStep;
    if (this.sectorBag.length === 0) {
      this.sectorBag = this.createShuffledSectorBag();
    } else {
      this.injectMissingExtras();
    }
    const next = pop ? this.sectorBag.pop() : this.sectorBag[this.sectorBag.length - 1];
    return (next ?? "hub") as DimId;
  }

  /**
   * The opening runway's final stop is the tutorial's Sanctuary. Pin only the
   * noun so the adjective palette and the Sanctuary diorama still match the
   * "Adjective Noun" name contract; the random draw still happens so the RNG
   * stream stays identical to every other stop.
   */
  private runwayHubNoun(jumpCount: number, id: DimId): string | undefined {
    return jumpCount + 1 === this.runway.length && id === "hub" ? "Sanctuary" : undefined;
  }

  generateDimensionForId(chosenId: DimId, nounOverride?: string): DimensionName {
    const nouns = this.nouns[chosenId] ?? [];
    // Unknown/plugin dimId: prefer the plugin label, fall back to the id itself.
    if (nouns.length === 0) {
      const label = this.getNodeLabel?.(chosenId);
      return { id: chosenId, name: label ?? chosenId };
    }
    const adj = this.adjectives[Math.floor(this.random() * this.adjectives.length)] ?? "";
    const drawnNoun = nouns[Math.floor(this.random() * nouns.length)] ?? "";
    const noun = nounOverride ?? drawnNoun;
    const name = `${adj} ${noun}`.trim();
    return { id: chosenId, name: name || chosenId };
  }

  getTrajectories(jumpCount: number, hasAstrolabe: boolean, routeStep?: string): Trajectory[] {
    const nextJump = jumpCount + 1;
    const isFixedPoint =
      nextJump <= this.runway.length || nextJump % this.waypointHubInterval === 0;
    if (routeStep && !isFixedPoint) {
      // A mission route is a fixed path: no branching, with or without the Astrolabe.
      return [{ ...this.generateDimensionForId(routeStep), returnId: null }];
    }

    if (!hasAstrolabe) {
      const chosenId = this.resolveNextNodeId(jumpCount, true);
      const dest = this.generateDimensionForId(chosenId, this.runwayHubNoun(jumpCount, chosenId));
      return [{ ...dest, returnId: null }];
    }

    let id1: DimId;
    let id2: DimId;
    if (isFixedPoint) {
      id1 = this.resolveNextNodeId(jumpCount, true);
      const dest = this.generateDimensionForId(id1, this.runwayHubNoun(jumpCount, id1));
      return [{ ...dest, returnId: null }];
    }
    id1 = this.resolveNextNodeId(jumpCount, true);
    id2 = this.resolveNextNodeId(jumpCount, true);

    const dest1 = this.generateDimensionForId(id1, this.runwayHubNoun(jumpCount, id1));
    const dest2 = this.generateDimensionForId(id2, this.runwayHubNoun(jumpCount, id2));

    return [
      { ...dest1, returnId: id2 },
      { ...dest2, returnId: id1 },
    ];
  }

  commitTrajectory(choice: Trajectory): { dimId: string; dimName: string } {
    if (choice.returnId !== null) {
      this.sectorBag.push(choice.returnId);
      this.sectorBag = this.shuffleArray(this.sectorBag);
    }
    return { dimId: choice.id, dimName: choice.name };
  }

  serialize(): string[] {
    return [...this.sectorBag];
  }
}
