import type { PluginLifecycle } from "../../src/game/workerProtocol";
// Rift Salvager plugin entry - runs inside the plugin worker.
// The host concatenates worker bootstrap + build output + kickoff into one
// module, so `plugin` must be declared at top level for the host lifecycle;
// the default export keeps the file importable as a normal ES module.
//
// Mechanic: Salvage Melt trades 2 Fuel + 1 Energy for 4 Flux. The rate
// is deliberately lossy against the best core source (Safe Harvest pays
// 6 Flux per 1 Energy; hub contracts are Reputation-first), so the
// decision is about location and surplus: deterministic flux away from
// hub/res nodes when fuel is surplus, at the price of the energy a jump
// would refresh. No grants are issued, so there is no free-resource loop.
// Registered ids are host-namespaced, so the action arrives as
// "rift-salvager:salvage_melt".
const MELT_ACTION_ID = "rift-salvager:salvage_melt";

const plugin: PluginLifecycle = {
  mount(api) {
    api.registerAction({
      id: "salvage_melt",
      label: "Salvage Melt",
      desc: "Melt 2 Fuel and 1 Energy into 4 Flux. The rate is poor, but you can use it away from Mission Hub contracts.",
      consumes: [
        { res: "energy", amount: 1 },
        { res: "fuel", amount: 2 },
      ],
      produces: [{ res: "flux", amount: 4 }],
      logSuccess: "The salvage furnace melted 2 Fuel and 1 Energy into 4 Flux.",
    });

    api.registerNode({
      id: "salvage_yard",
      label: "Salvage Yard",
      desc: "A drifting yard where wreck cores are melted into Flux.",
      exploreCost: 1,
      isHub: false,
      actions: ["salvage_melt"],
    });

    // Melt count is authoritative in memory for the session; storage is only
    // read once to seed it after a reload. afterJump resets both.
    let meltsThisJump: number | null = null;
    async function seedMelts(): Promise<number> {
      if (meltsThisJump !== null) return meltsThisJump;
      const prev = await api.storage.get("meltsThisJump");
      meltsThisJump = typeof prev === "number" && Number.isFinite(prev) ? prev : 0;
      return meltsThisJump;
    }

    const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

    // Audit melts per jump in plugin storage. Real payloads:
    // afterAction { actionId, success }, afterJump { jumpCount }.
    api.on("afterAction", async (payload) => {
      try {
        const p = payload as { actionId?: unknown; success?: unknown } | null;
        const actionId = p && typeof p.actionId === "string" ? p.actionId : "";
        if (actionId !== MELT_ACTION_ID) return;
        if (!p || p.success !== true) return;
        const current = await seedMelts();
        meltsThisJump = current + 1;
        await api.storage.set("meltsThisJump", meltsThisJump);
        api.log(
          `Rift Salvager: Salvage Melt used ${meltsThisJump} ${meltsThisJump === 1 ? "time" : "times"} this jump.`,
        );
      } catch (err) {
        api.log(
          `Rift Salvager: could not update the Salvage Melt count for this jump (${errText(err)}).`,
        );
      }
    });

    api.on("afterJump", async (payload) => {
      try {
        const p = payload as { jumpCount?: unknown } | null;
        const jumpCount =
          p && typeof p.jumpCount === "number" && Number.isFinite(p.jumpCount) ? p.jumpCount : 0;
        meltsThisJump = 0;
        await api.storage.set("meltsThisJump", 0);
        await api.storage.set("lastJump", jumpCount);
      } catch (err) {
        api.log(
          `Rift Salvager: could not reset the Salvage Melt count for the new jump (${errText(err)}).`,
        );
      }
    });
  },
  unmount() {},
};

export default plugin;
