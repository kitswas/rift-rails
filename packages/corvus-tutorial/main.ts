import type { PluginLifecycle } from "../../src/game/workerProtocol";
// Corvus tutorial plugin entry - runs inside the plugin worker.
// The host concatenates worker bootstrap + build output + kickoff into one
// module, so `plugin` must be declared at top level for the host lifecycle;
// the default export keeps the file importable as a normal ES module.
//
// The plugin's only job is the escort contract: Corvus rides the opening
// runway (res, res, hunt), the Sanctuary hub pays, and `once` keeps his card
// off the board afterwards. Guidance itself lives in the core mentor panel
// (src/game/tutorial.ts), which needs DOM access plugins do not have.
const plugin: PluginLifecycle = {
  mount(api) {
    api.registerMission({
      id: "escort-corvus",
      label: "Escort Master Corvus",
      desc: "Escort Corvus to the Sanctuary through two Supply Site stops and one Wilds stop. The reward pays on arrival.",
      repReq: 0,
      costFuel: 0,
      steps: ["res", "res", "hunt"],
      rewardFlux: 10,
      rewardRep: 1,
      once: true,
    });
  },
  unmount() {},
};

export default plugin;
