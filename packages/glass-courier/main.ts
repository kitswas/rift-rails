import type { PluginLifecycle } from "../../src/game/workerProtocol";

// Glass Courier storyline plugin. Narrative only: no grants, no engine edits.
// The first scene sets up Courier Sable and an unclaimed crate. The overlay
// choice picks which next verb to wait for; the matching real action resolves
// the branch and writes one narrative log line per voyage.
const STORAGE_KEY = "logged-branches";

const BRANCH_LOGS: Record<string, string> = {
  vip_escort: "Glass Courier: Sable escorted the marked crate. The consignee signed in silence.",
  hub_rest: "Glass Courier: Sable repaired the depot sign-lamp. The yard glowed through the night.",
};

const plugin: PluginLifecycle = {
  mount(api) {
    api.registerStoryline({
      id: "glass-courier-ledger",
      title: "The Glass Ledger",
      description: "Courier Sable chooses how to earn her name when an unclaimed crate appears at the depot.",
      start: { event: "afterMission", missionId: "supply_delivery" },
      first: "crate-arrival",
      nodes: [
        {
          id: "crate-arrival",
          actor: "The marked crate",
          verb: "waits beside",
          target: "the depot sign-lamp",
          outcome: "Courier Sable weighs her next job",
          text: "An unclaimed delivery crate sits beneath the depot sign-lamp, its wax seal still bright. Courier Sable reads the address twice. 'Two ways to earn a name here,' she says. 'Quiet and costly, or slow and kind.'",
          choices: [
            {
              id: "wait-escort",
              label: "Escort the marked crate",
              next: "escort-crate",
            },
            {
              id: "wait-repair",
              label: "Repair the depot sign-lamp",
              next: "repair-lamp",
            },
          ],
        },
        {
          id: "escort-crate",
          actor: "Courier Sable",
          verb: "escorts",
          target: "the marked crate",
          outcome: "the consignee receives a silent, costly delivery",
          text: "Sable accepts the VIP contract and carries the marked crate to the consignee herself. No one asks what is inside. She records the delivery in her glass ledger and keeps the fee.",
          trigger: { event: "afterMission", missionId: "vip_escort" },
          choices: [{ id: "file-ledger", label: "File the ledger", next: null }],
        },
        {
          id: "repair-lamp",
          actor: "Courier Sable",
          verb: "repairs",
          target: "the depot sign-lamp",
          outcome: "the yard glows warm and Sable stays the night",
          text: "Sable spends her shift on dockyard repairs and coaxes the depot sign-lamp back to life. The yard glows warm again. She leaves the crate until morning and stays to watch the light.",
          trigger: { event: "afterAction", actionId: "hub_rest", success: true },
          choices: [{ id: "close-ledger", label: "Close the ledger", next: null }],
        },
      ],
    });

    const logged = new Set<string>();
    let tail: Promise<void> = api.storage.get(STORAGE_KEY).then(
      (saved) => {
        if (Array.isArray(saved)) {
          for (const id of saved) if (typeof id === "string") logged.add(id);
        }
      },
      () => {},
    );

    const record = (id: string): void => {
      const line = BRANCH_LOGS[id];
      if (!line) return;
      tail = tail.then(async () => {
        if (logged.has(id)) return;
        logged.add(id);
        api.log(line);
        try {
          await api.storage.set(STORAGE_KEY, [...logged]);
        } catch {
          // Session guard still holds if persistence is unavailable.
        }
      });
    };

    api.on("afterMission", (payload) => {
      const id = (payload as { missionId?: unknown } | null)?.missionId;
      if (typeof id === "string") record(id);
    });

    api.on("afterAction", (payload) => {
      const raw = payload as { actionId?: unknown; success?: unknown } | null;
      if (raw?.success === true && typeof raw.actionId === "string") record(raw.actionId);
    });
  },
  unmount() {},
};

export default plugin;
