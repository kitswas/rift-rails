import type { PluginLifecycle } from "../../src/game/workerProtocol";
// Field Repair plugin entry - runs inside the plugin worker.
// The host concatenates worker bootstrap + build output + kickoff into one
// module, so `plugin` must be declared at top level for the host lifecycle;
// the default export keeps the file importable as a normal ES module.
//
// Mechanic: a single-use emergency hull stabilizer.
//   * Watches hull in state snapshots on `afterAction` (post-action snapshot,
//     i.e. after combat/drill/maze hull damage has landed) and `afterJump`.
//   * Fires once, only when hull <= 6 (critical) and the voyage is not
//     already DEAD/STRANDED: +5 hull via host-clamped adjustResource.
//   * Usage is persistent per voyage: `expended` is cached in memory for the
//     session, but the authoritative "used" flag lives in api.storage, so it
//     survives save/load and plugin reloads.
//   * Log discipline: a deploy line on use, a ready/spent status line on
//     every `afterJump`, and a failure line if the grant is rejected (no
//     charge is burned when the host refuses the grant).
const plugin: PluginLifecycle = {
  mount(api) {
    const CRITICAL_HULL = 6;
    const REPAIR_AMOUNT = 5;
    const STORAGE_KEY = "stabilizer";

    const readUsed = (saved: unknown): boolean =>
      !!saved && typeof saved === "object" && (saved as { used?: unknown }).used === true;

    const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

    // `expended` is process-local; persisted truth lives in api.storage, so the
    // single charge survives save/load and plugin reloads (fresh worker).
    // Seed it from storage once at mount so a spent charge is honoured even
    // when the hull is healthy (e.g. the status line on afterJump).
    let expended = false;
    let inFlight = false;
    const seeded = api.storage
      .get(STORAGE_KEY)
      .then((saved) => {
        if (readUsed(saved)) expended = true;
      })
      .catch((err: unknown) => {
        api.log(`Field Repair: could not load the saved stabilizer state (${errText(err)}).`);
      });

    function isTerminal(phase: string): boolean {
      return phase === "DEAD" || phase === "STRANDED";
    }

    function isCritical(hull: number): boolean {
      return Number.isFinite(hull) && hull <= CRITICAL_HULL;
    }

    async function maybeDeploy(): Promise<void> {
      // Cheap synchronous guards first: at most one deploy attempt in flight,
      // and none at all once spent.
      if (expended || inFlight) return;
      const before = api.state();
      if (!before || isTerminal(before.phase) || !isCritical(before.hull)) return;

      inFlight = true;
      try {
        if (readUsed(await api.storage.get(STORAGE_KEY))) {
          expended = true;
          return;
        }
        // Re-read after the storage round-trip. The worker processes queued
        // messages in order, so this snapshot is still before any newer event
        // is handled; never spend the charge on a stale emergency.
        const during = api.state();
        if (!during || isTerminal(during.phase) || !isCritical(during.hull)) return;

        const result = await api.grant({
          kind: "adjustResource",
          resource: "hull",
          amount: REPAIR_AMOUNT,
        });
        if (!result || result.ok !== true) {
          api.log(
            `Field Repair: emergency stabilizer failed to deploy (${(result && result.reason) || "unknown"}); the charge stays armed.`,
          );
          return;
        }
        expended = true;
        await api.storage.set(STORAGE_KEY, {
          used: true,
          jump: during.jumpCount,
          hullBefore: during.hull,
        });
        api.log(
          `Field Repair: emergency stabilizer deployed (+${REPAIR_AMOUNT} Hull at jump ${during.jumpCount}).`,
        );
      } catch (err) {
        api.log(`Field Repair: emergency stabilizer stopped with an error (${errText(err)}).`);
      } finally {
        inFlight = false;
      }
    }

    api.on("afterAction", () => {
      void maybeDeploy();
    });

    api.on("afterJump", async () => {
      // Wait for the mount-time seed so the status line reflects persisted use.
      await seeded;
      await maybeDeploy();
      if (expended) {
        const s = api.state();
        api.log(`Field Repair: emergency stabilizer spent (jump ${s ? s.jumpCount : "?"}).`);
      } else {
        api.log("Field Repair: emergency stabilizer ready.");
      }
    });
  },
  unmount() {},
};

export default plugin;
