// CLI for the balance harness: `pnpm balance -- --runs 5000 --policy scripted`.
// Reports run length, per-jump resource drift (checked against the closed form)
// and the effect of mounted plugins. `--report bands|runs|dominance` picks the
// detail view; `--sweep KEY=v1,v2` reruns the batch per config value,
// `--set KEY=v,KEY=v` overrides config for one batch,
// `--preset-set easy.huntWinRateDelta=0.1,easy.hubCostDelta=-1` overrides preset
// fields, and `--preset-sweep easy.huntWinRateDelta=-0.1,0.1` sweeps one field.
import { buildGameData } from "../../src/game/data";
import { configureDevLog } from "../../src/game/devLog";
import type { DifficultyId, DifficultyPreset, GameConfig, GameData } from "../../src/game/types";
import { DIFFICULTY_IDS, isDifficultyId } from "../../src/game/types";
import { BalanceDriver, flushPlugins } from "./harness";
import type { LegalAction } from "./harness";
import type { BurnOrder, Policy } from "./policies";
import {
  BAND_DEPTHS,
  CompetentPolicy,
  LookaheadPolicy,
  RandomPolicy,
  RequestAwarePolicy,
  ScriptedPolicy,
} from "./policies";
import { RequestDeck } from "../../src/game/requests";
import type { PluginId } from "./plugins";
import { PLUGIN_IDS } from "./plugins";
import type { PresetOverride } from "./report";
import {
  actionCounts,
  causeCounts,
  driftMismatch,
  parseConfigOverrides,
  parsePresetOverrides,
  parsePresetSweep,
  parseSweep,
  survivalByChapter,
  waypointHistogram,
} from "./report";

declare const process: { argv: string[]; env: Record<string, string | undefined> };

interface Args {
  runs: number;
  seed: number;
  policy: string;
  maxSteps: number;
  plugins: PluginId[];
  samples: number;
  report: string;
  sweep?: string;
  set?: string;
  presetSet?: string;
  presetSweep?: string;
  difficulty?: DifficultyId;
  engineTier?: number;
  weaponTier?: number;
  yard?: string;
  shop: boolean;
  /** Hull points kept in reserve after a matching action's worst case. */
  requestHullReserve?: number;
  burnOrder: BurnOrder;
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    runs: 1000,
    seed: 1,
    policy: "scripted",
    maxSteps: 2000,
    plugins: [],
    samples: 1,
    report: "summary",
    shop: true,
    burnOrder: "plating",
  };
  const tokens = argv.filter((token) => token !== "--");
  const num = (raw: string, flag: string): number => {
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) throw new Error(`${flag} expects a number, got ${raw}`);
    return parsed;
  };
  for (let i = 0; i < tokens.length; i += 2) {
    const key = tokens[i];
    const value = tokens[i + 1];
    if (key === undefined) break;
    if (value === undefined) throw new Error(`missing value for ${key}`);
    if (key === "--runs") args.runs = num(value, key);
    else if (key === "--seed") args.seed = num(value, key);
    else if (key === "--policy") args.policy = value;
    else if (key === "--max-steps") args.maxSteps = num(value, key);
    else if (key === "--plugins") {
      const ids = value.split(",");
      for (const id of ids) {
        if (!(PLUGIN_IDS as readonly string[]).includes(id))
          throw new Error(`unknown plugin: ${id}`);
      }
      args.plugins = ids as PluginId[];
    } else if (key === "--samples") args.samples = num(value, key);
    else if (key === "--report") args.report = value;
    else if (key === "--sweep") args.sweep = value;
    else if (key === "--set") args.set = value;
    else if (key === "--preset-set") args.presetSet = value;
    else if (key === "--preset-sweep") args.presetSweep = value;
    else if (key === "--difficulty") {
      if (!isDifficultyId(value)) throw new Error(`unknown difficulty: ${value}`);
      args.difficulty = value;
    } else if (key === "--engine-tier") args.engineTier = num(value, key);
    else if (key === "--weapon-tier") args.weaponTier = num(value, key);
    else if (key === "--yard") args.yard = value;
    else if (key === "--shop") args.shop = value !== "off";
    else if (key === "--request-hull-reserve") args.requestHullReserve = num(value, key);
    else if (key === "--burn-order") {
      if (value !== "plating" && value !== "parts") throw new Error(`unknown burn order: ${value}`);
      args.burnOrder = value;
    } else throw new Error(`unknown option: ${key}`);
  }
  return args;
}

const ALL_BANDS = "all";

/** Config keys the CLI may override: every numeric GameConfig field. */
type NumericConfigKey = {
  [K in keyof GameConfig]: GameConfig[K] extends number ? K : never;
}[keyof GameConfig];

function isNumericConfigKey(key: string, config: GameConfig): key is NumericConfigKey {
  return typeof config[key as keyof GameConfig] === "number";
}

/** Preset field as a mergeable patch; the CLI parser already validated the field. */
function presetPatch(field: PresetOverride["field"], value: number): Partial<DifficultyPreset> {
  switch (field) {
    case "startFuel":
      return { startFuel: value };
    case "startHull":
      return { startHull: value };
    case "huntWinRateDelta":
      return { huntWinRateDelta: value };
    case "hullDamageDelta":
      return { hullDamageDelta: value };
    case "hubCostDelta":
      return { hubCostDelta: value };
    case "burnerHullCostDelta":
      return { burnerHullCostDelta: value };
  }
}

/** Builds one content graph per batch with --set/--preset-set plus batch overrides. */
type ContentFactory = (
  config?: Partial<Record<NumericConfigKey, number>>,
  difficulties?: Partial<Record<DifficultyId, Partial<DifficultyPreset>>>,
) => GameData;

function makePolicy(args: Args, seed: number): Policy {
  if (args.policy === "random") return new RandomPolicy(seed + 2);
  if (args.policy === "competent") {
    return new CompetentPolicy({
      shop: args.shop && args.yard === undefined,
      burnOrder: args.burnOrder,
    });
  }
  if (args.policy === "scripted") return new ScriptedPolicy({ burnOrder: args.burnOrder });
  if (args.policy === "request") {
    return new RequestAwarePolicy({
      depth: BAND_DEPTHS.normal ?? 1,
      samples: args.samples,
      hullReserve: args.requestHullReserve,
      burnOrder: args.burnOrder,
    });
  }
  const depth = BAND_DEPTHS[args.policy];
  if (depth !== undefined) {
    return new LookaheadPolicy({ depth, samples: args.samples, burnOrder: args.burnOrder });
  }
  throw new Error(`unknown policy: ${args.policy}`);
}

interface DriftSample {
  node: string;
  fuel: number;
  hull: number;
  flux: number;
}

interface LoopStats {
  /** Distinct Realm Request briefs shown (new arrival per step). */
  briefs: number;
  /** Encounter decisions where at least two affordable actions were offered. */
  multiChoices: number;
  /** Encounter choices matching the open request. */
  matches: number;
  /** Encounter choices taken while a request was open that did not match it. */
  mismatches: number;
  /** Hub landings that closed a Chapter. */
  chaptersClosed: number;
  /** Sum of Chapter steps resolved across closed Chapters. */
  stepsResolved: number;
  /** Sum of Chapter steps drawn across closed Chapters. */
  stepsTotal: number;
}

interface RunResult {
  waypoint: number;
  cause: "wreck" | "stranded" | "timeout" | "stalled";
  pluginLogs: string[];
  actions: Record<string, number>;
  loop?: LoopStats;
}

/** A policy that keeps cycling without a Rift Jump is looping, not playing. */
const STALL_STEPS = 120;

// High starting fuel keeps the Burner out of drift samples, and hull is
// restored after every jump so killing blows don't bias the sample toward
// survivors. The scripted policy never reads hull, so its choices are unchanged.
const DRIFT_ISOLATION_FUEL = 10000;
const DRIFT_JUMPS_PER_RUN = 20;
const RUNWAY_END_WAYPOINT = 5;

type DecisionHook = (driver: BalanceDriver, actions: LegalAction[], policy: Policy) => void;

async function runOnce(
  driver: BalanceDriver,
  policy: Policy,
  maxSteps: number,
  drift: DriftSample[] | null,
  onDecision?: DecisionHook,
): Promise<RunResult> {
  let steps = 0;
  let collected = 0;
  let last = driver.snapshot();
  let lastJump = last.jumpCount;
  let stepsSinceJump = 0;
  let stalled = false;
  const applied: Record<string, number> = {};
  const loop: LoopStats = {
    briefs: 0,
    multiChoices: 0,
    matches: 0,
    mismatches: 0,
    chaptersClosed: 0,
    stepsResolved: 0,
    stepsTotal: 0,
  };
  let lastBriefKey: string | null = null;
  while (!driver.isTerminal() && steps < maxSteps) {
    if (drift && collected >= DRIFT_JUMPS_PER_RUN) break;
    const actions = driver.legalActions();
    if (actions.length === 0) break;
    onDecision?.(driver, actions, policy);
    const before = driver.snapshot();
    const request = before.realmRequest?.status === "open" ? before.realmRequest : null;
    if (request) {
      const key = `${request.step}|${request.nodeId}|${request.problemTag}|${request.trait}|${request.targetActionId}`;
      if (key !== lastBriefKey) {
        loop.briefs += 1;
        lastBriefKey = key;
      }
    } else {
      lastBriefKey = null;
    }
    const phaseBefore = driver.phase();
    if (phaseBefore === "ENCOUNTER") {
      // legalActions already filters to affordable, unlocked non-menu-node options.
      if (actions.filter((action) => action.kind === "menu").length >= 2) loop.multiChoices += 1;
    }
    const choice = policy.choose(actions, driver);
    if (choice.kind === "menu" && phaseBefore === "ENCOUNTER" && request) {
      const actId = driver.menu[choice.index]?.actId;
      if (actId !== undefined) {
        if (RequestDeck.judge(request, actId).kind === "match") loop.matches += 1;
        else loop.mismatches += 1;
      }
    }
    const label = actionLabel(driver, choice);
    applied[label] = (applied[label] ?? 0) + 1;
    driver.apply(choice);
    if (driver.hasPlugins) await flushPlugins();
    steps += 1;
    const now = driver.snapshot();
    if (before.chapter && !now.chapter && now.dimId === "hub" && !driver.isTerminal()) {
      loop.chaptersClosed += 1;
      loop.stepsResolved += before.chapter.resolved;
      loop.stepsTotal += before.chapter.step;
    }
    if (now.jumpCount > lastJump) {
      lastJump = now.jumpCount;
      stepsSinceJump = 0;
    } else {
      stepsSinceJump += 1;
      if (stepsSinceJump > STALL_STEPS) {
        stalled = true;
        break;
      }
    }
    if (drift && now.jumpCount > last.jumpCount) {
      // Runway and hub nodes are fixed, so only bag nodes match the analytic mix.
      if (last.jumpCount > RUNWAY_END_WAYPOINT && last.dimId !== "hub") {
        drift.push({
          node: last.dimId,
          fuel: now.fuel - last.fuel,
          hull: now.hull - last.hull,
          flux: now.flux - last.flux,
        });
        collected += 1;
      }
      driver.voyage.state.hull = driver.content.config.MAX_HULL;
      last = driver.snapshot();
    }
  }
  // A stuck state never transitions, so ask the game's own predicate how it ends.
  const survival = driver.voyage.evaluateSurvival();
  const phase = driver.phase();
  const cause: RunResult["cause"] = stalled
    ? "stalled"
    : phase === "DEAD" || survival === "DEAD"
      ? "wreck"
      : phase === "STRANDED" || survival === "STRANDED"
        ? "stranded"
        : "timeout";
  if ((cause === "timeout" || cause === "stalled") && process.env.RIFT_DEBUG) {
    const snap = driver.snapshot();
    console.log(
      `  timeout seed stuck at ${phase} ${snap.dimId} wp${snap.jumpCount} hull ${snap.hull} fuel ${snap.fuel} flux ${snap.flux} en ${snap.energy}/${driver.voyage.getMaxEnergy()} services ${driver.servicesThisHub}`,
    );
  }
  return {
    waypoint: driver.snapshot().jumpCount,
    cause,
    pluginLogs: driver.log,
    actions: applied,
    loop,
  };
}

function mean(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function percentile(sorted: number[], p: number): number {
  const index = Math.min(sorted.length - 1, Math.floor(sorted.length * p));
  return sorted[index] ?? 0;
}

/** Closed-form per-jump drift for the scripted line at engine tier 0. */
function analyticDrift(config: GameConfig): DriftSample {
  const solitaryWin = config.HUNT_SOLITARY_WIN_RATE;
  return {
    fuel:
      (config.RES_SIPHON_FUEL + config.HUNT_SOLITARY_FUEL * solitaryWin) / 3 -
      config.TRAVEL_BASE_FUEL_COST,
    hull: (-config.HUNT_SOLITARY_HULL_DMG * (1 - solitaryWin) - config.MAZE_BLAST_BASE_DMG) / 3,
    flux: (config.HUNT_SOLITARY_FLUX * solitaryWin + config.MAZE_BLAST_FLUX) / 3,
  };
}

function formatSigned(value: number): string {
  return `${value >= 0 ? "+" : ""}${value.toFixed(2)}`;
}

function reportDrift(drift: DriftSample[], config: GameConfig): void {
  if (drift.length === 0) return;
  const expected = analyticDrift(config);
  const counts = new Map<string, number>();
  for (const sample of drift) counts.set(sample.node, (counts.get(sample.node) ?? 0) + 1);
  console.log(`\nper-jump drift (bag nodes, tier 0, n=${drift.length})`);
  console.log(
    `  mix       ${[...counts].map(([node, count]) => `${node} ${((count / drift.length) * 100).toFixed(1)}%`).join(" · ")}`,
  );
  for (const node of counts.keys()) {
    const samples = drift.filter((sample) => sample.node === node);
    console.log(
      `  ${node.padEnd(4)} n=${String(samples.length).padStart(5)} fuel ${formatSigned(mean(samples.map((sample) => sample.fuel)))} · hull ${formatSigned(mean(samples.map((sample) => sample.hull)))} · flux ${formatSigned(mean(samples.map((sample) => sample.flux)))}`,
    );
  }
  console.log(
    `  observed  fuel ${formatSigned(mean(drift.map((sample) => sample.fuel)))} · hull ${formatSigned(mean(drift.map((sample) => sample.hull)))} · flux ${formatSigned(mean(drift.map((sample) => sample.flux)))}`,
  );
  console.log(
    `  analytic  fuel ${formatSigned(expected.fuel)} · hull ${formatSigned(expected.hull)} · flux ${formatSigned(expected.flux)}`,
  );
  const observed = {
    fuel: mean(drift.map((sample) => sample.fuel)),
    hull: mean(drift.map((sample) => sample.hull)),
    flux: mean(drift.map((sample) => sample.flux)),
  };
  for (const mismatch of driftMismatch(observed, expected, 0.15)) {
    console.log(`  DRIFT MISMATCH ${mismatch} (tolerance 0.15)`);
  }
}

function reportActionUse(results: RunResult[]): void {
  const counts = actionCounts(results);
  const rows = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  if (rows.length === 0) return;
  console.log(`\naction use (${results.length} runs)`);
  for (const [label, count] of rows) {
    console.log(`  ${label.padEnd(34)} ${count}`);
  }
}

/** Encounter actions: the node level verbs a player spends Energy on. */
const ENCOUNTER_VERB = /^(res_|hunt_|maze_)/;

function reportLoop(results: RunResult[]): void {
  const n = results.length;
  const stats = results.map((result) => result.loop);
  const loop = (pick: (value: LoopStats) => number): number =>
    stats.reduce((sum, value) => sum + (value ? pick(value) : 0), 0) / n;
  const briefs = loop((value) => value.briefs);
  const multi = loop((value) => value.multiChoices);
  const matches = loop((value) => value.matches);
  const mismatches = loop((value) => value.mismatches);
  const chapters = loop((value) => value.chaptersClosed);
  const stepsResolved = loop((value) => value.stepsResolved);
  const stepsTotal = loop((value) => value.stepsTotal);
  const totals = actionCounts(results);
  const verbs = Object.entries(totals)
    .filter(([label]) => ENCOUNTER_VERB.test(label))
    .sort((a, b) => b[1] - a[1]);
  const active = verbs.filter(([, count]) => count / n > 0.1);
  console.log("\nrequest loop");
  console.log(
    `  briefs/run ${briefs.toFixed(2)} · multi-option encounter decisions/run ${multi.toFixed(2)} · chapters closed/run ${chapters.toFixed(2)} · steps resolved ${stepsTotal > 0 ? ((stepsResolved / stepsTotal) * 100).toFixed(1) : "0.0"}%`,
  );
  console.log(
    `  matched encounter choices/run ${matches.toFixed(2)} · mismatched ${mismatches.toFixed(2)} · active encounter verbs (>0.1/run) ${active.length}: ${active.map(([label, count]) => `${label} ${(count / n).toFixed(2)}`).join(", ") || "none"}`,
  );
  console.log(
    `  all encounter verbs: ${verbs.map(([label, count]) => `${label} ${count}`).join(", ") || "none"}`,
  );
  const burnFeeds = (["plating", "module", "carriage"] as const)
    .map((feed) => `burn:${feed} ${((totals[`burn:${feed}`] ?? 0) / n).toFixed(2)}`)
    .join(" · ");
  console.log(`  burner ${burnFeeds}`);
}

function reportRuns(label: string, results: RunResult[]): void {
  const waypoints = results.map((result) => result.waypoint).sort((a, b) => a - b);
  const causes = causeCounts(results);
  const causeText = ["wreck", "stranded", "stalled", "timeout"]
    .map((cause) => `${cause} ${causes[cause] ?? 0}`)
    .join(" ");
  const reached = (target: number): string =>
    `${((waypoints.filter((waypoint) => waypoint >= target).length / waypoints.length) * 100).toFixed(1)}%`;
  const totals = actionCounts(results);
  const rare = (["burn:plating"] as const)
    .filter((key) => (totals[key] ?? 0) > 0)
    .map((key) => `${key} ${totals[key]}`)
    .join(" ");
  console.log(
    `${label}: median ${percentile(waypoints, 0.5)} · mean ${mean(waypoints).toFixed(1)} · p10 ${percentile(waypoints, 0.1)} · p90 ${percentile(waypoints, 0.9)} · reached wp10 ${reached(10)} wp20 ${reached(20)} wp30 ${reached(30)} · ${causeText}${rare ? ` · ${rare}` : ""}`,
  );
}

function reportBands(results: RunResult[]): void {
  const shares = survivalByChapter(results, 8);
  const causes = causeCounts(results);
  console.log("\nsurvival by chapter (10 waypoints each)");
  shares.forEach((share, index) => {
    console.log(`  chapter ${index + 1} (wp${(index + 1) * 10}): ${(share * 100).toFixed(1)}%`);
  });
  console.log(
    `  endings ${Object.entries(causes)
      .map(([cause, count]) => `${cause} ${count}`)
      .join(" · ")}`,
  );
}

function reportRunHistogram(results: RunResult[]): void {
  console.log("\nfinal waypoint histogram");
  for (const [waypoint, count] of waypointHistogram(results)) {
    console.log(`  wp${waypoint}: ${count}`);
  }
}

/** Rerun the same batch with one numeric config value changed at a time. */
async function reportSweep(args: Args, contentFor: ContentFactory): Promise<void> {
  if (!args.sweep) return;
  const { key, values } = parseSweep(args.sweep);
  if (!isNumericConfigKey(key, contentFor().config)) {
    throw new Error(`unknown numeric config key: ${key}`);
  }
  for (const value of values) {
    reportRuns(`${key}=${value}`, await runBatch(args, args.plugins, contentFor({ [key]: value })));
  }
}

/** Rerun the same batch with one difficulty preset field changed at a time. */
async function reportPresetSweep(args: Args, contentFor: ContentFactory): Promise<void> {
  if (!args.presetSweep) return;
  const { preset, field, values } = parsePresetSweep(args.presetSweep);
  if (!isDifficultyId(preset)) throw new Error(`unknown difficulty preset: ${preset}`);
  for (const value of values) {
    reportRuns(
      `${preset}.${field}=${value}`,
      await runBatch(
        { ...args, difficulty: preset },
        args.plugins,
        contentFor({}, { [preset]: presetPatch(field, value) }),
      ),
    );
  }
}

async function runBatch(
  args: Args,
  plugins: PluginId[],
  content: GameData,
  onDecision?: DecisionHook,
): Promise<RunResult[]> {
  const results: RunResult[] = [];
  for (let run = 0; run < args.runs; run += 1) {
    const seed = args.seed + run * 101;
    const driver = new BalanceDriver({
      content,
      seed,
      plugins,
      difficulty: args.difficulty,
      initialEngineTier: args.engineTier,
      initialWeaponTier: args.weaponTier,
      initialYard: args.yard,
    });
    const policy = makePolicy(args, seed);
    results.push(await runOnce(driver, policy, args.maxSteps, null, onDecision));
  }
  return results;
}

function actionLabel(driver: BalanceDriver, action: LegalAction): string {
  if (action.kind === "menu") {
    const entry = driver.menu[action.index];
    return entry?.actId ?? entry?.yardId ?? entry?.missionId ?? "menu";
  }
  if (action.kind === "burn") return `burn:${action.feed}`;
  if (action.kind === "forge") return `forge:${action.tier}`;
  return action.kind;
}

/**
 * Q-gap report: at every encounter with a real choice, how much does each
 * action lose against the best one? A large gap for an action means it is a
 * trap; a zero gap means it is a genuine alternative.
 */
async function reportDominance(args: Args, content: GameData): Promise<void> {
  const gaps = new Map<string, { n: number; total: number }>();
  const bestCount = new Map<string, number>();
  let decisions = 0;
  const hook: DecisionHook = (driver, actions, policy) => {
    if (driver.phase() !== "ENCOUNTER" || actions.length < 2) return;
    if (!(policy instanceof LookaheadPolicy)) return;
    const scores = policy.scoreActions(actions, driver).sort((a, b) => b.score - a.score);
    const top = scores[0];
    if (!top) return;
    decisions += 1;
    const topLabel = actionLabel(driver, top.action);
    bestCount.set(topLabel, (bestCount.get(topLabel) ?? 0) + 1);
    for (const entry of scores) {
      const key = actionLabel(driver, entry.action);
      const record = gaps.get(key) ?? { n: 0, total: 0 };
      record.n += 1;
      record.total += top.score - entry.score;
      gaps.set(key, record);
    }
  };
  await runBatch(args, args.plugins, content, hook);

  console.log(`\ndominance report (${decisions} encounter decisions, paired trials)`);
  console.log("  action                              mean gap   best");
  const rows = [...gaps]
    .map(([action, record]) => ({
      action,
      gap: record.total / record.n,
      best: bestCount.get(action) ?? 0,
    }))
    .sort((a, b) => b.gap - a.gap);
  for (const row of rows) {
    console.log(
      `  ${row.action.padEnd(34)} ${row.gap.toFixed(2).padStart(9)} ${String(row.best).padStart(6)}`,
    );
  }
}

async function main(): Promise<void> {
  // The harness is a tool, not a player: keep only warnings and errors on the console.
  configureDevLog({ level: "warn" });
  const args = parseArgs(process.argv.slice(2));
  const defaults = buildGameData();
  const configSet: Partial<Record<NumericConfigKey, number>> = {};
  if (args.set) {
    for (const [key, value] of Object.entries(parseConfigOverrides(args.set))) {
      if (!isNumericConfigKey(key, defaults.config)) {
        throw new Error(`unknown numeric config key: ${key}`);
      }
      configSet[key] = value;
    }
  }
  const presetSet: Partial<Record<DifficultyId, Partial<DifficultyPreset>>> = {};
  if (args.presetSet) {
    for (const { preset, field, value } of parsePresetOverrides(args.presetSet)) {
      if (!isDifficultyId(preset)) throw new Error(`unknown difficulty preset: ${preset}`);
      presetSet[preset] = { ...presetSet[preset], ...presetPatch(field, value) };
    }
  }
  const contentFor: ContentFactory = (config = {}, difficulties = {}) => {
    const presets: Partial<Record<DifficultyId, Partial<DifficultyPreset>>> = { ...presetSet };
    for (const id of DIFFICULTY_IDS) {
      const patch = difficulties[id];
      if (patch) presets[id] = { ...presets[id], ...patch };
    }
    return buildGameData({ config: { ...configSet, ...config }, difficulties: presets });
  };

  console.log("Rift Rails balance report");
  console.log(
    `policy ${args.policy} · runs ${args.runs} · seed ${args.seed} · plugins ${args.plugins.join(",") || "none"} · difficulty ${args.difficulty ?? "normal"} · burn ${args.burnOrder} · tiers ${args.engineTier ?? 0}/${args.weaponTier ?? 0} · yard ${args.yard ?? "none"}`,
  );

  if (args.sweep) {
    await reportSweep(args, contentFor);
    return;
  }

  if (args.presetSweep) {
    await reportPresetSweep(args, contentFor);
    return;
  }

  if (args.report === "dominance") {
    await reportDominance(args, contentFor());
    return;
  }

  // One row per difficulty band: where does each player model end up?
  if (args.policy === ALL_BANDS) {
    for (const band of Object.keys(BAND_DEPTHS)) {
      const bandResults = await runBatch({ ...args, policy: band }, args.plugins, contentFor());
      reportRuns(band.padEnd(6), bandResults);
    }
    return;
  }

  const content = contentFor();
  const baseline = await runBatch(args, args.plugins, content);
  reportRuns("baseline", baseline);
  if (args.report === "bands") reportBands(baseline);
  else if (args.report === "runs") reportRunHistogram(baseline);
  else if (args.report === "loop") reportLoop(baseline);
  reportActionUse(baseline);

  // Difficulty presets are part of the game surface: cover easy/hard by
  // default instead of only when --difficulty is passed by hand.
  if (!args.difficulty && args.plugins.length === 0) {
    for (const preset of DIFFICULTY_IDS) {
      if (preset === "normal") continue;
      reportRuns(preset, await runBatch({ ...args, difficulty: preset }, [], content));
    }
  }

  // Same seeds, plugin off vs on, so the delta is paired.
  for (const plugin of args.plugins) {
    const without = await runBatch(
      args,
      args.plugins.filter((id) => id !== plugin),
      content,
    );
    const withIt = await runBatch(args, args.plugins, content);
    const delta = mean(withIt.map((r) => r.waypoint)) - mean(without.map((r) => r.waypoint));
    console.log(`plugin ${plugin.padEnd(14)} mean waypoints ${formatSigned(delta)} vs without`);
    const logs = new Set(withIt.flatMap((r) => r.pluginLogs));
    for (const line of [...logs].slice(0, 5)) console.log(`  log: ${line}`);
  }

  if (args.policy === "scripted") {
    const drift: DriftSample[] = [];
    for (let run = 0; run < args.runs; run += 1) {
      const seed = args.seed + run * 101;
      const driver = new BalanceDriver({ content, seed, initialFuel: DRIFT_ISOLATION_FUEL });
      await runOnce(driver, new ScriptedPolicy({ hubServices: false }), args.maxSteps, drift);
    }
    reportDrift(drift, content.config);
  }
}

await main();
