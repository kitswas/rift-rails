import type { TimerDeps, Timers } from "./timing";
import { makeTimers } from "./timing";
import { devLog } from "./devLog";

export type ArtworkKind = "pixel" | "vector";

export interface ArtRenderSize {
  width: number;
  height: number;
}

interface ArtResultMessage {
  type?: string;
  reqId?: number;
  src?: string;
  error?: string;
}

interface PendingEntry {
  resolve: (src: string) => void;
  reject: (error: Error) => void;
}

export interface ArtBridgeHandle {
  ready: Promise<void>;
  postMessage: (message: unknown) => void;
  subscribeMessage: (handler: (event: MessageEvent) => void) => void;
}

export interface ArtDeps extends TimerDeps {
  createBridge: () => ArtBridgeHandle | null;
  kind?: ArtworkKind;
  timeoutMs?: number;
}

/** Viewport-sized keys multiply fast; keep the newest entries only. */
const MAX_CACHE_ENTRIES = 100;

const ARTWORK_MODES = {
  pixel: {
    requestType: "RENDER_PIXEL_DIORAMA",
    responseType: "DIORAMA_PIXEL_RESULT",
    errorType: "DIORAMA_PIXEL_ERROR",
    alt: "Dithered dimension diorama",
    className: "art-pixel",
  },
  vector: {
    requestType: "RENDER_VECTOR_DIORAMA",
    responseType: "DIORAMA_VECTOR_RESULT",
    errorType: null,
    alt: "Vector dimension diorama",
    className: "art-vector",
  },
} as const;

function normalizeSize(size?: ArtRenderSize): ArtRenderSize | undefined {
  if (!size) return undefined;
  const width = Math.min(2048, Math.round(size.width));
  const height = Math.min(2048, Math.round(size.height));
  return Number.isFinite(width) && Number.isFinite(height) && width >= 1 && height >= 1
    ? { width, height }
    : undefined;
}

export class DioramaPipelineService {
  bridge: ArtBridgeHandle | null = null;
  ready: Promise<void> | null = null;
  cache = new Map<string, string>();
  pending = new Map<string, Promise<string>>();
  processing = new Map<number, PendingEntry>();
  requestId = 0;
  private readonly createBridge: () => ArtBridgeHandle | null;
  private readonly mode: (typeof ARTWORK_MODES)[ArtworkKind];
  private readonly timers: Timers;
  private readonly timeoutMs: number;

  constructor(deps: ArtDeps) {
    this.createBridge = deps.createBridge;
    this.mode = ARTWORK_MODES[deps.kind ?? "pixel"];
    this.timers = makeTimers(deps);
    this.timeoutMs = deps.timeoutMs ?? 8000;
  }

  init(): void {
    if (this.bridge) return;
    const bridge = this.createBridge();
    if (!bridge) return;
    this.bridge = bridge;
    this.ready = bridge.ready;
    bridge.subscribeMessage((e) => this.onMessage(e));
  }

  onMessage(event: MessageEvent): void {
    const data = event.data as ArtResultMessage | null;
    if (!data || !data.reqId) return;
    if (data.type !== this.mode.responseType && data.type !== this.mode.errorType) return;
    const entry = this.processing.get(data.reqId);
    if (!entry) return;
    this.processing.delete(data.reqId);
    if (data.type === this.mode.responseType && data.src) {
      entry.resolve(data.src);
    } else {
      entry.reject(new Error(data.error || "Artwork rendering failed."));
    }
  }

  render(dimName: string, callback?: (markup: string) => void, size?: ArtRenderSize): string {
    if (!dimName) return "";
    const normalizedSize = normalizeSize(size);
    const key = normalizedSize
      ? JSON.stringify([dimName, normalizedSize.width, normalizedSize.height])
      : dimName;
    const cached = this.cache.get(key);
    if (cached !== undefined) {
      return cached;
    }
    this.init();
    if (!this.pending.has(key)) {
      this.pending.set(
        key,
        this.ready ? this.renderOnce(key, dimName, normalizedSize) : Promise.resolve(""),
      );
    }
    this.pending
      .get(key)
      ?.then((markup) => {
        callback?.(markup);
      })
      .catch((error: unknown) => devLog.error("art", "Diorama rendering failed:", error));
    return "";
  }

  /** One bridge request with a timeout covering both bridge readiness and the reply. */
  private renderOnce(
    key: string,
    dimName: string,
    normalizedSize?: ArtRenderSize,
  ): Promise<string> {
    const ready = this.ready;
    if (!ready) return Promise.resolve("");
    const request = new Promise<string>((resolve, reject) => {
      const reqId = ++this.requestId;
      const timeoutId = this.timers.setTimeoutFn(() => {
        this.processing.delete(reqId);
        reject(new Error("Artwork bridge timed out."));
      }, this.timeoutMs);
      const settle = (): void => this.timers.clearTimeoutFn(timeoutId);
      this.processing.set(reqId, {
        resolve: (src) => {
          settle();
          resolve(src);
        },
        reject: (error) => {
          settle();
          reject(error);
        },
      });
      void ready.then(
        () => {
          if (!this.processing.has(reqId)) return;
          try {
            this.bridge?.postMessage({
              type: this.mode.requestType,
              dimName,
              reqId,
              ...normalizedSize,
            });
          } catch (error) {
            this.processing.delete(reqId);
            settle();
            reject(error instanceof Error ? error : new Error(String(error)));
          }
        },
        (error: unknown) => {
          this.processing.delete(reqId);
          settle();
          reject(error instanceof Error ? error : new Error(String(error)));
        },
      );
    });
    return request
      .then((src) => {
        // Bridge responses must be base64 data URIs; anything else (or any quote break-out) never reaches innerHTML.
        const safeSrc =
          typeof src === "string" &&
          /^data:image\/(png|jpeg|jpg|gif|webp|svg\+xml);base64,[A-Za-z0-9+/=\s]+$/i.test(src)
            ? src
            : "";
        const markup = safeSrc
          ? `<img class="${this.mode.className}" src="${safeSrc}" alt="${this.mode.alt}" />`
          : "";
        this.cacheMarkup(key, markup);
        return markup;
      })
      .finally(() => {
        this.pending.delete(key);
      });
  }

  private cacheMarkup(key: string, markup: string): void {
    this.cache.delete(key);
    this.cache.set(key, markup);
    while (this.cache.size > MAX_CACHE_ENTRIES) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }
}
