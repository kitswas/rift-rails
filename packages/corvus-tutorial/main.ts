import type { PluginLifecycle } from "../../src/game/workerProtocol";
// Corvus tutorial plugin entry - runs inside the plugin worker.
// The host concatenates worker bootstrap + build output + kickoff into one
// module, so `plugin` must be declared at top level for the host lifecycle;
// the default export keeps the file importable as a normal ES module.
//
// The tutorial is one escort: Corvus boards at the first hub, the player
// accepts his route at the Mission Board, and each runway stop is a leg of
// that route. The cutscenes narrate the legs; the mission pays at the
// Sanctuary hub (wp5). Steps match the fixed runway exactly: the final hub
// arrival completes the route, and `once` keeps the board from re-listing a
// passenger who has already disembarked.
const plugin: PluginLifecycle = {
  mount(api) {
    api.registerCutscene({
      id: "wp1",
      beats: [
        {
          text: "My business takes me to the Sanctuary, Conductor — four jumps down the line. I require safe passage. Name your price, or refuse and walk these rails alone.",
          choiceA: "Name your price, Scholar.",
          choiceB: "Four jumps? The rails owe us that much.",
        },
        {
          text: "Then hear the terms. Survey this hub, visit the Mission Board, and accept my escort before you jump. The route is fixed: two salvage stops, one wild hunt, then the Sanctuary.",
          choiceA: "To the board, then.",
          choiceB: "Board first. Boiler second.",
        },
        {
          text: "Do make haste. Spend Energy to Look around, and remember: when it runs out, only a Rift Jump refills it. The Crucible, too, will need Fuel before we move.",
          choiceA: "Understood. Energy first, then the escort.",
          choiceB: "I'll keep the boiler fed.",
        },
      ],
      logSummary: "Corvus demanded escort to the Sanctuary and pointed at the Mission Board.",
    });

    api.registerCutscene({
      id: "wp2",
      beats: [
        {
          text: "First leg of the escort: a salvage stop, thick with Flux and vapor. Do not try to take everything at once.",
          choiceA: "We need Fuel for the next Rift Jump more than shiny dust.",
          choiceB: "Flux is worth a fortune to the blacksmiths.",
        },
        {
          text: "Ignorance is rampant in this cab. The escort runs on Fuel, Conductor: siphon the vapors for Fuel, or harvest crystals for Flux to spend on improvements. Do not leave a Sector Node empty-handed.",
          choiceA: "Starting the siphoning pumps.",
          choiceB: "Securing the mineral harvesters.",
        },
      ],
      logSummary: "Corvus counted the first escort leg while gathering unrefined rift-matter.",
    });

    api.registerCutscene({
      id: "wp3",
      beats: [
        {
          text: "Second leg, same salvage country — and that rattling rod tells me the Train wants attention. If we are to reach the Sanctuary, improve her while we idle here: the Forge takes Flux.",
          choiceA: "The Aethelgard has held together this far.",
          choiceB: "I can hammer extra plating onto the Hull.",
        },
        {
          text: "Primitive thinking. A stronger Crucible Engine gives more Energy, but every jump costs more Fuel — count the escort's remaining legs before you spend. Better weapons survive the wilds ahead.",
          choiceA: "I'll balance boiler and weapons against the road.",
          choiceB: "We will improve what we can afford.",
        },
      ],
      logSummary: "Corvus counted the second escort leg and grumbled about boiler stress.",
    });

    api.registerCutscene({
      id: "wp4",
      beats: [
        {
          text: "Final leg before the Sanctuary, and shadows stir beyond the glass. Beasts are nesting near the rails. They hunt by the furnace light.",
          choiceA: "Man the harpoons. We fight.",
          choiceB: "Can we douse the furnace and drift past?",
        },
        {
          text: "Do not speak of stealth to a predator of the deep void. Their crystals give you Fuel and Flux. Hesitate, and they will tear up the Hull — and my passage with it.",
          choiceA: "Rally the stokers. Ready weapons.",
          choiceB: "Targeting the alphas.",
        },
      ],
      logSummary: "Corvus braced for the wilds on the last escort leg.",
    });

    api.registerCutscene({
      id: "wp5",
      beats: [
        {
          text: "The spires of the Sanctuary. Delivered intact, Conductor — my ticket is stamped and our contract is settled.",
          choiceA: "Safe travels into the Sanctuary, Corvus.",
          choiceB: "Good riddance to an unhelpful passenger.",
        },
        {
          text: "Take this final counsel, for the void beyond this Mission Hub has no mercy for the blind. Visit the depot master and buy an Astrolabe. Without it, you cannot steer when the rails split. The board still lists work for a conductor who has done this once.",
          choiceA: "I will find the depot master immediately.",
          choiceB: "The Astrolabe will be mounted.",
        },
      ],
      logSummary:
        "Master Corvus disembarked at the Sanctuary, leaving final counsel to procure an Astrolabe.",
    });

    api.registerMission({
      id: "escort-corvus",
      label: "Escort Master Corvus",
      desc: "Carry Corvus to the Sanctuary: two salvage stops, one wild hunt, pay on arrival.",
      repReq: 0,
      costFuel: 0,
      steps: ["res", "res", "hunt"],
      rewardFlux: 6,
      rewardRep: 1,
      once: true,
    });
  },
  unmount() {},
};

export default plugin;
