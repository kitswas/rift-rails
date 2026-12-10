# Plugin trust model

How far a plugin is trusted, what the host actually enforces, and what changes
when plugins are written by people other than the maintainer.

## Today: trusted code, contained bugs

Every registry entry is reviewed before it is committed. The registry pins each
zip by SHA-256, size and manifest fields, and the host mounts only bytes that
match (`fetchVerifiedPluginZip`). A plugin is therefore *trusted code that may
have bugs*.

The host re-validates everything a plugin asks for - registrations, grants,
storage, event payloads - and clamps resource changes. That protects the game
from mistakes. It is **not** a security boundary against malice: plugins run in
a module Worker on the game's own origin and can use `import()`, IndexedDB
and nested workers directly. `fetch` is stubbed inside the worker sandbox
unless the manifest grants `net:fetch` (`src/game/worker/bootstrap.ts`), so
that one permission is enforced; the remaining same-origin reach is not a
boundary players can rely on.

## When untrusted authors arrive

The boundary has to become an **origin**, not a worker. The target:

- Run plugin code in a sandboxed iframe (`sandbox="allow-scripts"`, `srcdoc`).
  That gives an opaque origin: no access to the game's storage, cookies or DOM.
- `srcdoc` documents inherit the page CSP, so `connect-src 'self'` blocks
  exfiltration to external hosts without extra work.
- Keep the existing postMessage protocol; only the transport changes.
- Plugin data stays in host storage. An opaque origin cannot persist anything
  on its own, which is exactly what we want.
- Registry inclusion becomes a reviewed and signed entry: the author submits a
  zip, CI rebuilds and validates it, the maintainer reviews the source diff and
  merges. The committed hash is the review artifact.
- Add a resource watchdog (remove an unresponsive iframe) and a per-plugin log
  rate cap.

## Residual risks to accept or close

- An iframe can navigate itself, leaking data placed in a URL. Keep secrets out
  of what a plugin receives.
- CPU exhaustion is mitigated by the watchdog, never prevented.
- Plugins granted `net:fetch` or `*` fetch directly from the worker; host-mediated
  fetch with an allowlist only arrives if the trust model tightens.

## What not to do

- A second worker does not add isolation.
- Do not build an SDK or signing infrastructure before a second author exists.
- The sandbox protects against malice; host validation stays for bugs.

## Decisions

- **Trust model is open.** Whether to keep "trusted but buggy" plugins in a
  module Worker or tighten to CSP plus a cross-origin iframe for untrusted
  authors was explicitly left undecided on 2026-12-06
  ("I have not changed the trust model without your call"). The
  section above describes the iframe target; it is not a settled ruling.
  Status: OPEN.
- **Settled host enforcements.** SHA-256 + manifest pinning before mount
  (`a806ec7`), with zip byte size added as a validated registry field in
  `08896da`; PK-header zip validation before JSZip so non-zip responses fail
  clearly (`2109be2`, `src/game/host.ts`); grants routed through
  EngineService with resource-whitelist validation instead of raw voyage
  calls (`d377a8d`); one typed worker protocol so hand-mirrored literals
  cannot drift silently (`5dd52bf`). Status: agent-accepted.
- **`net:fetch` gates `fetch` in the worker.** The worker network block
  landed in `ff5df4d` (`self.fetch` stubbed unless the manifest grants
  `net:fetch` or `*`); `fc9d8c0` added the permission name the same day. The
  remaining same-origin reach (`import()`, IndexedDB, nested workers) is what
  the open trust-model decision above is about. Status: agent-accepted
  (recorded in `ff5df4d`/`fc9d8c0`).
