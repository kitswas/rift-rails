import type { PluginLifecycle } from "../../src/game/workerProtocol";
// Corvus tutorial plugin entry - runs inside the plugin worker.
// The host concatenates worker bootstrap + build output + kickoff into one
// module, so `plugin` must be declared at top level for the host lifecycle;
// the default export keeps the file importable as a normal ES module.
const plugin: PluginLifecycle = {
  mount(api) {
    api.registerCutscene({
      id: "wp1",
      beats: [
        {
          text: "The Crucible needs Fuel, Conductor. Watch the gauges, or the cold between Realms will crack the Train.",
          choiceA: "I know how to tend a mystic furnace, Scholar.",
          choiceB: "The wards will hold against the cold.",
        },
        {
          text: "Hardly inspiring. Spend a little Energy to open the depot and see what the merchants have. We need supplies before the next jump.",
          choiceA: "I will see what the scavengers are selling.",
          choiceB: "Opening the depot now.",
        },
        {
          text: "Do make haste. And remember: when your Energy runs out, only a Rift Jump will refill it.",
          choiceA: "Understood. The Crucible Engine is primed.",
          choiceB: "I'll keep the boiler fed.",
        },
      ],
      logSummary: "Corvus adjusted his veil and demanded the depot be opened.",
    });

    api.registerCutscene({
      id: "wp2",
      beats: [
        {
          text: "Smell that stench? The air is thick with Flux. Do not try to take everything at once.",
          choiceA: "We need Fuel for the next Rift Jump more than shiny dust.",
          choiceB: "Flux is worth a fortune to the blacksmiths.",
        },
        {
          text: "Ignorance is rampant in this cab. Siphon the vapors for Fuel, or harvest crystals for Flux to spend on improvements. Do not leave a Sector Node empty-handed.",
          choiceA: "Starting the siphoning pumps.",
          choiceB: "Securing the mineral harvesters.",
        },
      ],
      logSummary: "Corvus warned against greed while gathering unrefined rift-matter.",
    });

    api.registerCutscene({
      id: "wp3",
      beats: [
        {
          text: "Listen to that rattling rod. If you want this Train to last, improve it at the depot.",
          choiceA: "The Aethelgard has held together this far.",
          choiceB: "I can hammer extra plating onto the Hull.",
        },
        {
          text: "Primitive thinking. Improving the Crucible Engine gives you more Energy, but each Rift Jump costs more Fuel. Improve the weapons if you want to survive the wilds.",
          choiceA: "I'll balance the boiler and weapons carefully.",
          choiceB: "We will improve what we can afford.",
        },
      ],
      logSummary: "Corvus grumbled about boiler stress and hammering.",
    });

    api.registerCutscene({
      id: "wp4",
      beats: [
        {
          text: "Shadows stirring beyond the glass. Beasts are nesting near the rails. They hunt by the furnace light.",
          choiceA: "Man the harpoons. We fight.",
          choiceB: "Can we douse the furnace and drift past?",
        },
        {
          text: "Do not speak of stealth to a predator of the deep void. Their crystals give you Fuel and Flux. Hesitate, and they will tear up the Hull.",
          choiceA: "Rally the stokers. Ready weapons.",
          choiceB: "Targeting the alphas.",
        },
      ],
      logSummary: "Corvus prepared his talismans as beasts surrounded the Train.",
    });

    api.registerCutscene({
      id: "wp5",
      beats: [
        {
          text: "The spires of the Sanctuary. My ticket is stamped, and my business with this soot-stained cab is concluded.",
          choiceA: "Safe travels into the Sanctuary, Corvus.",
          choiceB: "Good riddance to an unhelpful passenger.",
        },
        {
          text: "Take this final counsel, Conductor, for the void beyond this Mission Hub has no mercy for the blind. Visit the depot master and buy an Astrolabe. Without it, you cannot steer when the rails split.",
          choiceA: "I will find the depot master immediately.",
          choiceB: "The Astrolabe will be mounted.",
        },
      ],
      logSummary:
        "Master Corvus disembarked at the Sanctuary, leaving final counsel to procure an Astrolabe.",
    });
  },
  unmount() {},
};

export default plugin;
