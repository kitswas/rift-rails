// THROWAWAY PROTOTYPE. Question: how should a first-time player be guided
// through the real core loop (survey -> board -> contract -> jump -> gather)
// by each of five presentation lenses? Variants run on the live game page via
// ?tutorial-proto=mentor|mentor-narrative|minimal|drills|narrative|diegetic, drive the real
// voyage state, and reset the save on load. Dev-only: main.ts imports this
// module dynamically and only when import.meta.env.DEV is true.
import { GAME_DATA } from "../game/data";
import type { CutsceneEngine } from "../game/cutscene";
import type { EngineService } from "../game/engine";
import type { Voyage } from "../game/voyage";
import type { SaveState } from "../game/types";
import type { StoryScene } from "../game/storyline";

export type TutorialVariant =
  | "mentor"
  | "mentor-narrative"
  | "minimal"
  | "drills"
  | "narrative"
  | "diegetic";

export const TUTORIAL_VARIANTS: Array<{ key: TutorialVariant; name: string }> = [
  { key: "mentor", name: "Mentor companion" },
  { key: "mentor-narrative", name: "Mentor + narrative" },
  { key: "minimal", name: "Minimal NEXT chip" },
  { key: "drills", name: "Practice drills" },
  { key: "narrative", name: "Narrative choices" },
  { key: "diegetic", name: "Diegetic only" },
];

interface StepDef {
  id: string;
  word: string;
  request: string;
  drill: string;
  react: string;
  target: string;
  done: (s: SaveState, base: SaveState) => boolean;
  scene: { text: string; verb: string; target: string; outcome: string; a: string; b: string };
}

const STEPS: StepDef[] = [
  {
    id: "survey",
    word: "Survey",
    request: "Survey this hub, Conductor. Energy spent seeing beats Energy spent guessing.",
    drill: "Drill 1: Survey the hub (1 Energy).",
    react: "Corvus notes the survey. The hub offers its board and depot.",
    target: "#btn-explore",
    done: (s) => s.isSurveyed,
    scene: {
      text: "We are docked, and the cold between realms bites through the hull. Look around first — spend 1 Energy to see what this hub offers.",
      verb: "requests",
      target: "a look around",
      outcome: "the hub reveals its board and depot",
      a: "Survey the hub.",
      b: "Survey it twice as carefully.",
    },
  },
  {
    id: "board",
    word: "Mission Board",
    request:
      "Now the Mission Board. Contracts pay Flux and standing; the board is how a conductor eats.",
    drill: "Drill 2: Open the Mission Board.",
    react: "Corvus taps the board. The contracts are pinned in plain sight.",
    target: '[data-act-id="hub_mission"]',
    done: (s) => s.phase === GAME_DATA.phases.mission_board,
    scene: {
      text: "A conductor without a contract is a beggar with a boiler. The Mission Board pins paid work — open it.",
      verb: "points",
      target: "the Mission Board",
      outcome: "the contracts stand revealed",
      a: "Open the board.",
      b: "Open it and read every pin.",
    },
  },
  {
    id: "accept",
    word: "Accept a contract",
    request:
      "Take any open contract — Supply Delivery pays on the spot. Standing first, glory later.",
    drill: "Drill 3: Accept a contract.",
    react: "Corvus approves the signature. Ink dries faster than doubts.",
    target: "[data-mission-id]",
    done: (s, base) => s.mission !== null || s.flux > base.flux || s.rep > base.rep,
    scene: {
      text: "Pick a contract and sign. Flux now, or a fixed route that pays at the next hub. Either way, the board remembers you.",
      verb: "seals",
      target: "a contract",
      outcome: "the Authority owes you payment",
      a: "Sign for Flux now.",
      b: "Sign for the road instead.",
    },
  },
  {
    id: "jump",
    word: "Rift Jump",
    request:
      "Energy's spent here. Jump — it refills Energy, and costs Fuel. Watch that gauge like a hawk.",
    drill: "Drill 4: Rift Jump to the next realm.",
    react: "Corvus braces as the rails split. Energy returns with the landing.",
    target: "#btn-travel",
    done: (s, base) => s.jumpCount > base.jumpCount,
    scene: {
      text: "Nothing more to squeeze here. Spend Fuel and jump — the landing refills your Energy, every time.",
      verb: "commands",
      target: "the jump",
      outcome: "a new realm, Energy restored",
      a: "Jump.",
      b: "Jump, and hold the rail.",
    },
  },
  {
    id: "survey2",
    word: "Survey",
    request: "New realm, same law: survey before you spend. One Energy to see, then act.",
    drill: "Drill 5: Survey this realm.",
    react: "Corvus smells vapor and crystal. The realm can be worked.",
    target: "#btn-explore",
    done: (s) => s.isSurveyed,
    scene: {
      text: "A fresh realm, unsurveyed and full of promises. Spend the Energy to see what can be gathered here.",
      verb: "requests",
      target: "the survey",
      outcome: "the realm shows its workings",
      a: "Survey the realm.",
      b: "Survey, then count the exits.",
    },
  },
  {
    id: "siphon",
    word: "Siphon Fuel",
    request:
      "Siphon the vapors for Fuel. Jumps drink it; a dry tank strands scholars and conductors alike.",
    drill: "Drill 6: Siphon 5 Fuel — free, no risk.",
    react: "Corvus watches the gauge climb. The road onward is bought.",
    target: '[data-act-id="res_siphon"]',
    done: (s, base) => s.fuel > base.fuel,
    scene: {
      text: "Vapor thick enough to bottle. Siphon it into Fuel — the next jump will want payment, and so will the one after.",
      verb: "counts",
      target: "the siphoned fuel",
      outcome: "the bunkers fill",
      a: "Siphon the vapors.",
      b: "Siphon, and keep an ear on the gauge.",
    },
  },
  {
    id: "jump2",
    word: "Rift Jump",
    request:
      "Fuel bought, realm worked. Jump again — and this time, conductor, the rails are only yours.",
    drill: "Drill 7: The first jump on your own.",
    react: "Corvus folded his hands. The loop is yours now: survey, act, improve, jump.",
    target: "#btn-travel",
    done: (s, base) => s.jumpCount > base.jumpCount,
    scene: {
      text: "You have surveyed, signed, gathered, and jumped. The loop is whole. One more jump, on your own authority.",
      verb: "releases",
      target: "the conductor",
      outcome: "the voyage continues unwatched",
      a: "Jump on my own authority.",
      b: "Jump. The rails remember.",
    },
  },
];

const CSS = `
.proto-hl { outline: 3px solid #d6a343 !important; outline-offset: 2px; box-shadow: 0 0 18px rgb(214 163 67 / 0.55) !important; }
.proto-panel { position: fixed; right: 12px; top: 84px; z-index: 60; width: 272px; max-width: calc(100vw - 24px); background: #efe4c8; color: #34281c; border: 2px solid #30120e; border-radius: 8px; padding: 12px 14px; font-family: Georgia, "Times New Roman", serif; box-shadow: 0 8px 24px rgb(0 0 0 / 0.4); }
.proto-panel .proto-portrait { display: inline-grid; place-items: center; width: 34px; height: 34px; border-radius: 50%; background: #8c3b32; color: #efe4c8; font-weight: bold; margin-right: 8px; vertical-align: middle; }
.proto-panel h3 { display: inline; font-size: 14px; margin: 0; }
.proto-panel p { font-size: 13px; line-height: 1.45; margin: 10px 0 0; }
.proto-panel .proto-meta { font-size: 11px; color: #6b5a44; margin-top: 8px; }
.proto-chip { position: fixed; left: 50%; transform: translateX(-50%); bottom: 76px; z-index: 60; background: #6b3328; color: #f3e2bd; border: 2px solid #d6a343; border-radius: 999px; padding: 8px 16px; font-family: Georgia, serif; font-size: 14px; display: flex; gap: 10px; align-items: center; box-shadow: 0 6px 18px rgb(0 0 0 / 0.4); }
.proto-chip button { background: #efe4c8; color: #34281c; border: 1px solid #b49f79; border-radius: 999px; padding: 2px 10px; cursor: pointer; font: inherit; font-size: 12px; }
.proto-switch { position: fixed; left: 50%; bottom: 14px; transform: translateX(-50%); z-index: 70; display: flex; align-items: center; gap: 8px; background: #30120e; color: #f3e2bd; border: 2px solid #d6a343; border-radius: 999px; padding: 6px 10px; font-family: Georgia, serif; font-size: 12px; }
.proto-switch a { color: #f3e2bd; text-decoration: none; padding: 2px 6px; }
.proto-switch a[aria-current="true"] { background: #8c3b32; border-radius: 999px; }
@media (max-width: 600px) { .proto-panel { top: auto; bottom: 118px; left: 12px; right: 12px; width: auto; } }
@media (prefers-reduced-motion: reduce) { .proto-hl { box-shadow: none !important; } }
`;

export interface TutorialDirectorDeps {
  voyage: Voyage;
  engine: EngineService;
  cutscene: CutsceneEngine;
}

export function startTutorialPrototype(variant: TutorialVariant, deps: TutorialDirectorDeps): void {
  const { voyage, engine, cutscene } = deps;
  const loreClass = GAME_DATA.dom.classes.logLore ?? "log-lore";
  const style = document.createElement("style");
  style.textContent = CSS;
  document.head.appendChild(style);

  // Fresh voyage every load: variant switching must never inherit a save.
  localStorage.removeItem("rift_rails_auto_save");
  sessionStorage.clear();

  const switcher = document.createElement("nav");
  switcher.className = "proto-switch";
  switcher.setAttribute("aria-label", "Tutorial prototype variants");
  switcher.innerHTML = TUTORIAL_VARIANTS.map(
    (v) =>
      `<a href="?tutorial-proto=${v.key}"${v.key === variant ? ' aria-current="true"' : ""}>${v.name}</a>`,
  ).join("");
  switcher.dataset.protoUi = "true";
  document.body.appendChild(switcher);

  let panel: HTMLDivElement | null = null;
  let chip: HTMLDivElement | null = null;
  let guideOn = true;
  const isNarrative = variant === "narrative" || variant === "mentor-narrative";
  if (variant === "mentor" || variant === "mentor-narrative" || variant === "drills") {
    panel = document.createElement("div");
    panel.className = "proto-panel";
    panel.dataset.protoUi = "true";
    panel.setAttribute("aria-live", "polite");
    document.body.appendChild(panel);
  }
  if (variant === "minimal") {
    chip = document.createElement("div");
    chip.className = "proto-chip";
    chip.dataset.protoUi = "true";
    chip.innerHTML = `<span></span><button type="button">Guide ●</button>`;
    const toggle = chip.querySelector("button");
    toggle?.addEventListener("click", () => {
      guideOn = !guideOn;
      toggle.textContent = guideOn ? "Guide ●" : "Guide ○";
      chip
        ?.querySelector("span")
        ?.replaceChildren(document.createTextNode(guideOn ? current().word : "—"));
      clearHighlight();
    });
    document.body.appendChild(chip);
  }

  let departed = false;
  let departClicked = false;
  let index = 0;
  let base: SaveState = voyage.getSnapshot();
  let attempts = 0;
  let ticks: string[] = [];
  let highlighted: HTMLElement | null = null;
  let narrativeOpen = false;
  let finished = false;

  function current(): StepDef {
    return STEPS[Math.min(index, STEPS.length - 1)] as StepDef;
  }
  function clearHighlight(): void {
    highlighted?.classList.remove("proto-hl");
    highlighted = null;
  }
  function applyHighlight(): void {
    if (
      variant === "diegetic" ||
      (variant === "minimal" && !guideOn) ||
      (isNarrative && narrativeOpen)
    ) {
      clearHighlight();
      return;
    }
    const def = current();
    const target = document.querySelector<HTMLElement>(def.target);
    if (!target || target === highlighted) return;
    clearHighlight();
    if ((target as HTMLButtonElement).disabled) return;
    target.classList.add("proto-hl");
    highlighted = target;
  }
  function renderPanel(reaction?: string): void {
    if (!panel) return;
    const def = current();
    if (finished) {
      panel.innerHTML =
        `<span class="proto-portrait" aria-hidden="true">C</span><h3>Master Corvus</h3>` +
        `<p>${variant === "drills" ? "All drills passed. The yard releases you — the voyage is real now." : "The loop is yours: survey, act, improve, jump. I shall watch from the journal."}</p>` +
        `<p class="proto-meta">${ticks.join(" · ")}</p>`;
      return;
    }
    if (variant === "drills") {
      panel.innerHTML =
        `<span class="proto-portrait" aria-hidden="true">C</span><h3>Practice drills</h3>` +
        `<p>${def.drill}</p>` +
        `<p class="proto-meta">Attempts: ${attempts} · Passed: ${ticks.length} / ${STEPS.length}</p>` +
        (reaction ? `<p>${reaction}</p>` : "");
    } else {
      panel.innerHTML =
        `<span class="proto-portrait" aria-hidden="true">C</span><h3>Master Corvus</h3>` +
        `<p>${def.request}</p>` +
        (reaction ? `<p><em>${reaction}</em></p>` : "") +
        `<p class="proto-meta">Request ${index + 1} of ${STEPS.length}</p>`;
    }
  }
  function renderChip(): void {
    if (!chip) return;
    const span = chip.querySelector("span");
    if (span)
      span.textContent = finished ? "Voyage continues" : guideOn ? `NEXT · ${current().word}` : "—";
  }
  function playScene(def: StepDef): void {
    const scene: StoryScene = {
      pluginId: "tutorial-prototype",
      storyId: "corvus",
      title: "Escort Master Corvus",
      node: {
        id: def.id,
        actor: "Master Corvus",
        verb: def.scene.verb,
        target: def.scene.target,
        outcome: def.scene.outcome,
        text: def.scene.text,
        choices: [
          { id: "a", label: def.scene.a, next: null },
          { id: "b", label: def.scene.b, next: null },
        ],
      },
    };
    narrativeOpen = true;
    cutscene.playStory(scene, () => {
      narrativeOpen = false;
    });
  }
  function enterStep(): void {
    base = voyage.getSnapshot();
    attempts = 0;
    clearHighlight();
    if (isNarrative) playScene(current());
    renderPanel();
    renderChip();
  }
  function finish(): void {
    finished = true;
    clearHighlight();
    if (variant === "diegetic") {
      engine.log("The loop is yours now: survey, act, improve, jump.", loreClass);
    } else if (isNarrative) {
      playScene({
        ...current(),
        scene: {
          text: "You have surveyed, signed, gathered, and jumped — twice. The rails are yours, Conductor. Mind the gauges.",
          verb: "releases",
          target: "the conductor",
          outcome: "the voyage continues unwatched",
          a: "Take the rails.",
          b: "The rails remember.",
        },
      });
    }
    renderPanel();
    renderChip();
  }

  if (variant === "drills") {
    document.addEventListener(
      "click",
      (event) => {
        if (finished || !departed) return;
        const el = (event.target as HTMLElement).closest("button");
        if (!el || el.closest("[data-proto-ui]")) return;
        const target = document.querySelector<HTMLElement>(current().target);
        if (target && el !== target && !target.contains(el)) attempts += 1;
      },
      true,
    );
  }

  document.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const active = document.activeElement as HTMLElement | null;
    if (
      active &&
      (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.isContentEditable)
    )
      return;
    const i = TUTORIAL_VARIANTS.findIndex((v) => v.key === variant);
    const step = event.key === "ArrowRight" ? 1 : -1;
    const next =
      TUTORIAL_VARIANTS[(i + step + TUTORIAL_VARIANTS.length) % TUTORIAL_VARIANTS.length];
    if (next) location.search = `?tutorial-proto=${next.key}`;
  });

  const timer = window.setInterval(() => {
    if (!departClicked) {
      const depart = document.getElementById("btn-depart");
      const fresh = document.getElementById("btn-new-game");
      const departureHidden = document.getElementById("departure-screen")?.hidden;
      if (depart && departureHidden === false) {
        depart.click();
        departClicked = true;
        window.setTimeout(() => {
          departed = true;
          enterStep();
        }, 900);
      } else if (fresh) {
        fresh.click();
      }
      return;
    }
    if (!departed || finished) return;
    const snap = voyage.getSnapshot();
    const def = current();
    const overlay = document.getElementById("cutscene-overlay");
    const sceneOpen = isNarrative && narrativeOpen && overlay && !overlay.hidden;
    if (def.done(snap, base) && !sceneOpen) {
      ticks = [...ticks, def.word];
      if (variant === "diegetic") engine.log(def.react, loreClass);
      index += 1;
      if (index >= STEPS.length) {
        finish();
        window.clearInterval(timer);
        return;
      }
      enterStep();
      if (variant === "mentor" || variant === "mentor-narrative") renderPanel(def.react);
    }
    applyHighlight();
    renderChip();
  }, 200);
}
