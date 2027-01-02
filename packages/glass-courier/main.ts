import type { PluginLifecycle } from "../../src/game/workerProtocol";

// Glass Courier storyline plugin. Narrative only: no grants, no engine edits.
// The first scene sets up Courier Sable and an unclaimed crate. Both branches
// resolve into their follow-up scene immediately, so the story never leaves an
// unrelated action pending.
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
          choices: [{ id: "file-ledger", label: "File the ledger", next: null }],
        },
        {
          id: "repair-lamp",
          actor: "Courier Sable",
          verb: "repairs",
          target: "the depot sign-lamp",
          outcome: "the yard glows warm and Sable stays the night",
          text: "Sable spends her shift on dockyard repairs and coaxes the depot sign-lamp back to life. The yard glows warm again. She leaves the crate until morning and stays to watch the light.",
          choices: [{ id: "close-ledger", label: "Close the ledger", next: null }],
        },
      ],
    });
  },
  unmount() {},
};

export default plugin;
