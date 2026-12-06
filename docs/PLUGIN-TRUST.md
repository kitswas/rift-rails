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
a module Worker on the game's own origin and can use `fetch`, `import()`,
IndexedDB and nested workers directly. The `net:fetch` permission is a
declaration for players, not an enforced block.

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
- Networked plugins stay off unless the host mediates `fetch` with an allowlist.

## What not to do

- A second worker does not add isolation.
- Do not build an SDK or signing infrastructure before a second author exists.
- The sandbox protects against malice; host validation stays for bugs.
