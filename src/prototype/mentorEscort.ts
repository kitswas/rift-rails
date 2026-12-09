// THROWAWAY PROTOTYPE. Question: does the production-shaped mentor tutorial
// feel right in the real game — Corvus panel with artwork, one request per
// step, the exact control highlighted, short escort mission to the wp5 hub?
// Runs on the live page via ?mentor-escort=1 (dev only), auto-departs a fresh
// voyage, suppresses the shipped waypoint cutscenes so the mentor loop is
// judged on its own. Not production code.
import { GAME_DATA } from "../game/data";
import type { CutsceneEngine } from "../game/cutscene";
import type { EngineService } from "../game/engine";
import type { Voyage } from "../game/voyage";
import type { SaveState } from "../game/types";

const ESCORT_ID = "corvus-tutorial:escort-corvus";

interface StepDef {
  id: string;
  request: string;
  react: string;
  target?: string;
  /** Last jumpCount at which this step can still complete; past it, auto-advance. */
  windowEnd: number;
  done: (s: SaveState, base: SaveState) => boolean;
}

const STEPS: StepDef[] = [
  {
    id: "survey",
    request: "Survey this hub, Conductor. Energy spent seeing beats Energy spent guessing.",
    react: "Corvus notes the survey. The hub offers its board and depot.",
    target: "#btn-explore",
    windowEnd: 1,
    done: (s) => s.isSurveyed,
  },
  {
    id: "board",
    request:
      "Now the Mission Board. My escort card is pinned there — seven stops of road, pay at the Sanctuary.",
    react: "Corvus taps the board. There — Escort Master Corvus, free to take.",
    target: '[data-act-id="hub_mission"]',
    windowEnd: 1,
    done: (s) => s.phase === GAME_DATA.phases.mission_board,
  },
  {
    id: "accept",
    request:
      "Take my card. Three stops walk themselves — salvage, salvage, the wilds — then the hub pays us both.",
    react: "Corvus seals it with a bow. Contract ours; the road decides the rest.",
    target: `[data-mission-id="${ESCORT_ID}"]`,
    windowEnd: 1,
    done: (s) => s.mission?.id === ESCORT_ID,
  },
  {
    id: "jump1",
    request: "Energy's spent here. Jump — it refills Energy and costs Fuel. Watch that gauge.",
    react: "Corvus braces as the rails split. Energy returns with the landing.",
    target: "#btn-travel",
    windowEnd: 1,
    done: (s, base) => s.jumpCount > base.jumpCount,
  },
  {
    id: "survey2",
    request: "New realm, same law: survey before you spend. One Energy to see, then act.",
    react: "Corvus smells vapor and crystal. This stop can be worked.",
    target: "#btn-explore",
    windowEnd: 2,
    done: (s) => s.isSurveyed,
  },
  {
    id: "gather",
    request:
      "Work the stop: siphon Fuel for the jumps ahead, or harvest Flux for the Forge. Both earn their keep.",
    react: "Corvus counts the take. The road onward is bought.",
    target: '[data-act-id="res_siphon"]',
    windowEnd: 2,
    done: (s, base) => s.fuel > base.fuel || s.flux > base.flux,
  },
  {
    id: "jump2",
    request: "Stop worked, bunkers counted. Jump again — salvage country once more.",
    react: "Corvus rides quiet through the jump. One wild crossing left.",
    target: "#btn-travel",
    windowEnd: 2,
    done: (s, base) => s.jumpCount > base.jumpCount,
  },
  {
    id: "press-on",
    request: "Again — through salvage to the wilds. The Sanctuary hub sits past the hunt.",
    react: "Corvus watches the wilds gather at the glass. Harpoons ready, I hope.",
    target: "#btn-travel",
    windowEnd: 3,
    done: (s, base) => s.jumpCount > base.jumpCount,
  },
  {
    id: "sanctuary",
    request:
      "Last jump of the escort. The Sanctuary hub pays on arrival — steel yourself, then go.",
    react: "Corvus gathers his veil. Home ground, at last.",
    target: "#btn-travel",
    windowEnd: 4,
    done: (s, base) => s.jumpCount > base.jumpCount,
  },
];

const CSS = `
.proto-hl { outline: 3px solid #d6a343 !important; outline-offset: 2px; box-shadow: 0 0 18px rgb(214 163 67 / 0.55) !important; }
body.proto-only-escort [data-mission-id]:not([data-mission-id="corvus-tutorial:escort-corvus"]) { display: none !important; }
.proto-panel { position: fixed; right: 12px; top: 84px; z-index: 60; width: 288px; max-width: calc(100vw - 24px); background: #efe4c8; color: #34281c; border: 2px solid #30120e; border-radius: 8px; padding: 12px 14px; font-family: Georgia, "Times New Roman", serif; box-shadow: 0 8px 24px rgb(0 0 0 / 0.4); }
.proto-panel .proto-head { display: flex; gap: 10px; align-items: center; }
.proto-panel img { width: 44px; height: 44px; border-radius: 50%; background: #30120e; object-fit: cover; }
.proto-panel h3 { font-size: 14px; margin: 0; }
.proto-panel .proto-tag { font-size: 10px; letter-spacing: 0.14em; color: #8c3b32; margin: 0; }
.proto-panel p { font-size: 13px; line-height: 1.45; margin: 10px 0 0; }
.proto-panel .proto-react { font-style: italic; color: #6b5a44; }
.proto-panel .proto-meta { font-size: 11px; color: #6b5a44; margin-top: 8px; display: flex; justify-content: space-between; align-items: center; white-space: nowrap; }
.proto-panel .proto-meta span { flex: none; }
.proto-panel .proto-meta button { flex: none; width: auto; height: auto; min-height: 0; background: #e6d9b8; color: #34281c; border: 1px solid #8a7454; border-radius: 999px; padding: 1px 8px; line-height: 1.3; cursor: pointer; font: inherit; font-size: 11px; }
.proto-panel .proto-meta button:hover { background: #efe4c8; }
@media (max-width: 600px) { .proto-panel { top: auto; bottom: 12px; left: 12px; right: 12px; width: auto; } }
`;

export interface MentorEscortDeps {
  voyage: Voyage;
  engine: EngineService;
  cutscene: CutsceneEngine;
}

export function startMentorEscortPrototype(deps: MentorEscortDeps): void {
  const { voyage, engine, cutscene } = deps;
  const highlightClass = "proto-hl";
  const loreClass = GAME_DATA.dom.classes.logLore ?? "log-lore";

  // Mentor-only feel: shipped waypoint cutscenes stay off in this prototype.
  (cutscene as unknown as { play: () => void }).play = () => {};

  const style = document.createElement("style");
  style.textContent = CSS;
  document.head.appendChild(style);
  document.body.classList.add("proto-only-escort");
  localStorage.removeItem("rift_rails_auto_save");
  sessionStorage.clear();

  const panel = document.createElement("section");
  panel.className = "proto-panel";
  panel.setAttribute("aria-live", "polite");
  panel.setAttribute("aria-label", "Master Corvus, mentor prototype");
  panel.hidden = true;
  document.body.appendChild(panel);

  let departed = false;
  let departClicked = false;
  let index = 0;
  let base: SaveState = voyage.getSnapshot();
  let highlighted: HTMLElement | null = null;
  let finished = false;

  function current(): StepDef {
    return STEPS[Math.min(index, STEPS.length - 1)] as StepDef;
  }
  function clearHighlight(): void {
    highlighted?.classList.remove(highlightClass);
    highlighted = null;
  }
  function applyHighlight(): void {
    const targetSel = current().target;
    if (!targetSel) {
      clearHighlight();
      return;
    }
    const target = document.querySelector<HTMLElement>(targetSel);
    if (!target || target === highlighted) return;
    clearHighlight();
    if ((target as HTMLButtonElement).disabled) return;
    target.classList.add(highlightClass);
    highlighted = target;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
  }
  function render(reaction?: string): void {
    const def = current();
    panel.innerHTML =
      `<div class="proto-head"><img src="assets/corvus.svg" alt="" aria-hidden="true">` +
      `<div><p class="proto-tag">PROTOTYPE · MENTOR ESCORT</p><h3>Master Corvus</h3></div></div>` +
      `<p>${def.request}</p>` +
      (reaction ? `<p class="proto-react">${reaction}</p>` : "") +
      `<p class="proto-meta"><span>Step ${Math.min(index + 1, STEPS.length)} of ${STEPS.length}</span>` +
      (index === 0 ? `<button type="button" data-skip>Skip tutorial</button>` : "") +
      `</p>`;
    panel.querySelector("[data-skip]")?.addEventListener("click", () => {
      finished = true;
      clearHighlight();
      document.body.classList.remove("proto-only-escort");
      panel.hidden = true;
      engine.log("Corvus settles into silence. The voyage is yours.", loreClass);
    });
  }
  function enterStep(): void {
    base = voyage.getSnapshot();
    clearHighlight();
    render();
  }
  function finish(paid: boolean): void {
    finished = true;
    clearHighlight();
    document.body.classList.remove("proto-only-escort");
    panel.hidden = false;
    panel.innerHTML =
      `<div class="proto-head"><img src="assets/corvus.svg" alt="" aria-hidden="true">` +
      `<div><p class="proto-tag">PROTOTYPE · MENTOR ESCORT</p><h3>Master Corvus</h3></div></div>` +
      (paid
        ? `<p>The spires of the Sanctuary. Delivered intact, Conductor — contract settled, ticket stamped.</p>` +
          `<p class="proto-react">Final counsel: take the depot master's Astrolabe before the rails split. The board still lists work for a conductor who has done this once.</p>`
        : `<p>The escort window has closed, Conductor. The rails ahead are unwatched — survey, act, improve, jump.</p>`) +
      `<p class="proto-meta"><span>Tutorial prototype complete</span></p>`;
    window.setTimeout(() => {
      panel.hidden = true;
    }, 8000);
  }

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
          panel.hidden = false;
          enterStep();
        }, 900);
      } else if (fresh) {
        fresh.click();
      }
      return;
    }
    if (!departed || finished) return;
    const snap = voyage.getSnapshot();
    if ((snap.completedMissions ?? []).includes(ESCORT_ID)) {
      finish(true);
      window.clearInterval(timer);
      return;
    }
    const def = current();
    if (def.done(snap, base)) {
      index += 1;
      if (index >= STEPS.length) {
        finish(false);
        window.clearInterval(timer);
        return;
      }
      enterStep();
      render(def.react);
    } else if (snap.jumpCount > def.windowEnd) {
      index += 1;
      if (index >= STEPS.length) {
        finish(false);
        window.clearInterval(timer);
        return;
      }
      enterStep();
    }
    applyHighlight();
  }, 200);
}
