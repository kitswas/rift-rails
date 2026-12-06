// Wax seal status component: a poured blob whose color and glyph say
// verified / unverified / incompatible at a glance. Placement belongs to
// whoever mounts it (the crate), so this module owns only the seal itself.

/** Status glyph: a symbol reads faster than a word. */
export function sealGlyph(status: string): string {
  if (status === "verified") return "✓";
  if (status === "incompatible" || status === "failed") return "✕";
  // Unverified means "not checked yet", not "wrong".
  return "?";
}

/** Wax color per status: good, caution, void. */
export function sealWax(status: string): string {
  if (status === "verified") return "seal--ok";
  if (status === "incompatible" || status === "failed") return "seal--bad";
  return "seal--warn";
}

/** Build the seal element. Decorative: the crate's label carries the status. */
export function createSeal(status: string): HTMLElement {
  const seal = document.createElement("span");
  seal.className = `seal ${sealWax(status)}`;
  seal.setAttribute("aria-hidden", "true");
  seal.textContent = sealGlyph(status);
  return seal;
}
