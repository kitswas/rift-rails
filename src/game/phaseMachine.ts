import type {
  ActionId,
  Phase,
  SaveState,
  StateHook,
  TextStrings,
  Trajectory,
  YardKey,
} from "./types";
import type { Registry } from "./registry";
import type { ActionQuote } from "./actionQuote";
import { hullPercent, type Voyage } from "./voyage";
import type { TransitionFXService } from "./fx";
import type { SoundFXService } from "./audio";
export interface PhaseMachineDeps {
  transitionTo: (phase: Phase) => boolean;
  executeQuote: (quote: ActionQuote) => void;
  log: (text: string, cls?: string) => void;
  updateUI: () => void;
  lockdownGameOver: (msg: string) => void;
  setChoices: (choices: Trajectory[]) => void;
  resetNav: () => void;
  addMenuItem: (
    label: string,
    onClick: () => void,
    uiClass?: string,
    actId?: ActionId,
    yardId?: YardKey,
    missionId?: string,
  ) => string;
  clearMenu: () => void;
  registry: Registry;
  voyage: Voyage;
  text?: TextStrings;
  phases: PhaseNames;
  resources?: Partial<ResourceNames>;
  classes?: Partial<PhaseClasses>;
  showNavScreen?: (visible: boolean) => void;
  /** Runs on every IDLE entry; focus restoration uses it to wait out a jump. */
  onIdle?: () => void;
  fx?: TransitionFXService;
  sound?: SoundFXService;
  /** Board gate (mentor tutorial): false hides the mission while the tutorial runs. */
  missionFilter?: (missionId: string, snap: SaveState) => boolean;
}

export interface PhaseNames {
  idle: Phase;
  encounter: Phase;
  yardRoot: Phase;
  yardCategory: Phase;
  missionBoard: Phase;
  navigating: Phase;
  jumping: Phase;
  dead: Phase;
  stranded: Phase;
}

export interface ResourceNames {
  module: string;
  carriage: string;
  crew: string;
}

const DEFAULT_RESOURCES: ResourceNames = {
  module: "module",
  carriage: "carriage",
  crew: "crew",
};

export interface PhaseClasses {
  btnDesperate: string;
  btnTravel: string;
  btnAction: string;
  logSuccess: string;
}

const DEFAULT_CLASSES: PhaseClasses = {
  btnDesperate: "btn-desperate",
  btnTravel: "btn-travel",
  btnAction: "btn-action",
  logSuccess: "log-success",
};

export class PhaseMachine {
  hooks: Record<string, StateHook>;
  private readonly phases: PhaseNames;
  private readonly resources: ResourceNames;
  private readonly classes: PhaseClasses;

  constructor(deps: PhaseMachineDeps) {
    this.phases = deps.phases;
    this.resources = { ...DEFAULT_RESOURCES, ...deps.resources };
    this.classes = { ...DEFAULT_CLASSES, ...deps.classes };
    const text = deps.text;
    const phases = this.phases;
    const resources = this.resources;
    const classes = this.classes;
    const registry = deps.registry;
    const voyage = deps.voyage;

    const evaluateSurvival = (): void => {
      const next = voyage.evaluateSurvival();
      if (next) deps.transitionTo(next);
    };
    this.hooks = {
      [phases.idle]: {
        onEnter: () => deps.onIdle?.(),
      },
      [phases.encounter]: {
        onEnter: () => {
          const snap = voyage.getSnapshot();
          // Dynamic: plugin nodes registered after startup resolve here too.
          const node = registry.getNode(snap.dimId);
          if (!node) {
            deps.log(
              text?.logEncounterTitle(snap.dimId, snap.dimId) ??
                `<b>${snap.dimId}:</b> ${snap.dimId}`,
            );
            return;
          }
          node.actions.forEach((actId) => {
            const act = registry.getAction(actId);
            if (!act) return;
            deps.addMenuItem(
              act.label,
              () => deps.executeQuote(voyage.getQuote(actId)),
              act.uiClass,
              actId,
            );
          });
        },
        onExit: () => deps.clearMenu(),
      },
      [phases.yardRoot]: {
        onEnter: () => {
          const categories = [
            { label: text?.btnYardModules ?? "Browse Modules", cat: resources.module },
            { label: text?.btnYardCarriages ?? "Browse Carriages", cat: resources.carriage },
            { label: text?.btnYardCrew ?? "Browse Crew", cat: resources.crew },
          ];
          categories.forEach(({ label, cat }) => {
            deps.addMenuItem(
              label,
              () => {
                voyage.setYardCategory(cat);
                deps.transitionTo(phases.yardCategory);
              },
              undefined,
              `hub_yard_${cat}`,
            );
          });
          deps.addMenuItem(
            text?.btnYardLeave ?? "Leave the depot",
            () => {
              deps.transitionTo(phases.encounter);
              evaluateSurvival();
            },
            classes.btnDesperate,
          );
        },
        onExit: () => deps.clearMenu(),
      },
      [phases.yardCategory]: {
        onEnter: () => {
          const snap = voyage.getSnapshot();
          registry
            .listYardKeys()
            .filter((k) => registry.getYardItem(k)?.type === snap.yardCat)
            .forEach((k) => {
              const item = registry.getYardItem(k);
              if (!item) return;
              deps.addMenuItem(
                "",
                () => {
                  if (voyage.buyYardItem(k)) {
                    deps.log(
                      text?.logYardPurchase(item.name) ?? `Procured and mounted: ${item.name}.`,
                      classes.logSuccess,
                    );
                    deps.updateUI();
                  }
                },
                undefined,
                undefined,
                k,
              );
            });
          deps.addMenuItem(
            text?.btnYardBack ?? "Back to Categories",
            () => deps.transitionTo(phases.yardRoot),
            classes.btnTravel,
          );
        },
        onExit: () => deps.clearMenu(),
      },
      [phases.missionBoard]: {
        onEnter: () => {
          const snap = voyage.getSnapshot();
          const done = new Set(snap.completedMissions);
          for (const mission of registry.listMissions()) {
            if (mission.once && done.has(mission.id)) continue;
            if (deps.missionFilter && !deps.missionFilter(mission.id, snap)) continue;
            deps.addMenuItem(
              mission.label,
              () => {
                const result = voyage.acceptMission(mission);
                if (!result.ok) return;
                deps.log(
                  text?.logMissionStart(mission.label) ?? `Mission accepted: ${mission.label}.`,
                  classes.logSuccess,
                );
                deps.transitionTo(phases.idle);
                evaluateSurvival();
              },
              classes.btnAction,
              undefined,
              undefined,
              mission.id,
            );
          }
          deps.addMenuItem(
            text?.btnMissionLeave ?? "Leave the board",
            () => {
              deps.transitionTo(phases.encounter);
              evaluateSurvival();
            },
            classes.btnTravel,
          );
        },
        onExit: () => deps.clearMenu(),
      },
      [phases.navigating]: {
        onEnter: () => {
          const snap = voyage.getSnapshot();
          deps.showNavScreen?.(true);
          deps.setChoices(snap.navChoices);
        },
        onExit: () => {
          deps.showNavScreen?.(false);
          deps.resetNav();
        },
      },
      [phases.jumping]: {
        onEnter: () => {
          const snap = voyage.getSnapshot();
          const targetDimId = snap.targetDimId ?? "";
          const targetDimName = snap.targetDimName ?? "";
          const adjective = targetDimName.split(" ")[0] ?? "";
          deps.fx?.applyThemeStyles(adjective);
          deps.fx?.playJumpEffect(
            targetDimName,
            () => {
              const jumpResult = voyage.completeJump(targetDimId, targetDimName);
              if (jumpResult.greenhouseYield > 0) {
                deps.log(
                  text?.logGreenhouse(jumpResult.greenhouseYield) ??
                    `Greenhouse alchemical beds generated +${jumpResult.greenhouseYield} Fuel.`,
                  classes.logSuccess,
                );
              }
              if (jumpResult.goblinYield > 0) {
                const goblinPct = hullPercent(jumpResult.goblinYield, voyage.getMaxHull());
                deps.log(
                  text?.logGoblin(goblinPct) ??
                    `Goblin Engineer repaired +${goblinPct}% Hull structure.`,
                  classes.logSuccess,
                );
              }
              if (jumpResult.missionComplete) {
                const mission = jumpResult.missionComplete;
                deps.log(
                  text?.logMissionComplete?.(
                    mission.label,
                    mission.rewardFlux,
                    mission.rewardRep,
                  ) ?? `Mission complete: ${mission.label}.`,
                  classes.logSuccess,
                );
              }
              if (jumpResult.missionAbandoned) {
                const mission = jumpResult.missionAbandoned;
                deps.log(
                  text?.logMissionAbandoned?.(mission.label) ??
                    `Route abandoned at the hub: ${mission.label}. No pay.`,
                );
              }
              const activeMission = voyage.getSnapshot().mission;
              if (activeMission && activeMission.steps.length > 0) {
                deps.log(
                  text?.logMissionStep?.(
                    activeMission.label,
                    activeMission.index,
                    activeMission.steps.length,
                  ) ??
                    `Route ${activeMission.label}: ${activeMission.index} of ${activeMission.steps.length} stops walked.`,
                  classes.logSuccess,
                );
              }
              const nodeLabel = registry.getNode(targetDimId)?.label ?? targetDimId;
              deps.log(
                text?.logLocEnter(targetDimName, nodeLabel, jumpResult.jumpCount) ??
                  `Rift Jump #${jumpResult.jumpCount} complete. Arrived at The ${targetDimName}: ${nodeLabel}`,
              );
            },
            () => {
              deps.transitionTo(phases.idle);
              evaluateSurvival();
            },
          );
        },
      },
      [phases.dead]: {
        onEnter: () => deps.lockdownGameOver(text?.logDead ?? "TRAIN WRECKED."),
      },
      [phases.stranded]: {
        onEnter: () =>
          deps.lockdownGameOver(text?.logStranded ?? "STRANDED. No Fuel, Hull, or Energy."),
      },
    };
  }
}
