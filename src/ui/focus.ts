// Focus helpers for controls that re-render under the player.
const FOCUSABLE = 'button:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Focus the first enabled control in a container; false when none exists. */
export function focusFirstEnabled(container: ParentNode | null): boolean {
  const target = container?.querySelector<HTMLElement>(FOCUSABLE);
  if (!target) return false;
  target.focus();
  return document.activeElement === target;
}
