import JSZip from "jszip";
import { describe, expect, it, vi } from "vitest";
import { PluginHost } from "../src/game/host";
import { HOST_API_VERSION } from "../src/game/workerProtocol";
import type { HostDeps, HostMessage, PluginRuntime } from "../src/game/workerProtocol";

const MANIFEST = {
  id: "test-plugin",
  name: "Test Plugin",
  version: "1.0.0",
  minApi: HOST_API_VERSION,
  entry: "main.js",
  permissions: [],
};

async function makeZip(): Promise<ArrayBuffer> {
  const zip = new JSZip();
  zip.file("manifest.json", JSON.stringify(MANIFEST));
  zip.file("main.js", "const plugin = { mount() {}, unmount() {} };");
  return zip.generateAsync({ type: "arraybuffer" });
}

function makeHost(createRuntime: HostDeps["createRuntime"]): PluginHost {
  const deps = {
    blockedGrantPhases: new Set<string>(),
    voyage: { getSnapshot: () => ({}) },
    registry: {
      registerAction: vi.fn(),
      registerNode: vi.fn(),
      registerCutscene: vi.fn(),
      removePlugin: vi.fn(),
    },
    log: vi.fn(),
    events: { on: vi.fn() },
    createRuntime,
  } as unknown as HostDeps;
  return new PluginHost(deps);
}

describe("PluginHost runtime seam", () => {
  it("mounts a plugin through the injected runtime", async () => {
    let assembled = "";
    const runtime: PluginRuntime = {
      postMessage(message: HostMessage) {
        if (message.type === "init") {
          queueMicrotask(() => runtime.onmessage?.({ data: { type: "ready" } } as MessageEvent));
        }
      },
      terminate: vi.fn(),
      onmessage: null,
      onmessageerror: null,
      onerror: null,
    };
    const createRuntime = vi.fn((source: string) => {
      assembled = source;
      return runtime;
    });
    const host = makeHost(createRuntime);

    const manifest = await host.loadZip(await makeZip());

    expect(manifest.id).toBe("test-plugin");
    expect(host.isPluginActive("test-plugin")).toBe(true);
    expect(createRuntime).toHaveBeenCalledTimes(1);
    expect(assembled).toContain("plugin entry");
  });
});
