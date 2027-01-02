// One reusable entry for every shop-like list: encounter actions, depot
// categories, the Mission Board and the Forge. The layout is the approved
// "wanted docket" prototype: header, name, a field list and an optional stamp.
import { sceneMark, sceneMarkSuffix } from "./sceneMark";

export interface ShopEntryData {
  /** Header left: what kind of thing this is, e.g. "Module" or "Wilds". */
  kind: string;
  name: string;
  desc?: string;
  /** What the player pays, already formatted without a sign, e.g. "2 Fuel" or "Free". */
  cost?: string;
  /** What a successful action gives, already formatted, e.g. "+6 Hull". */
  gains?: string[];
  /** What a failed action costs, already formatted, e.g. "-4 Hull". */
  fails?: string[];
  /** Whole-percent win chance, or null for a certain action. */
  odds?: number | null;
  /** Unmet-or-not requirements, e.g. ["Rep 2", "Weapon 2"]. */
  requires?: string[];
  /** Header note when there are no odds, e.g. "Locked" or "Aboard". */
  status?: string;
  /** Draw the rotated stamp over the entry. */
  locked?: boolean;
  /** The next action presents a guaranteed story scene. */
  scene?: boolean;
}

function span(cls: string, text?: string): HTMLSpanElement {
  const node = document.createElement("span");
  node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function field(label: string, value: string): HTMLSpanElement {
  const row = span("shop-field");
  row.append(span("shop-field-label", label), span("shop-field-value", value));
  return row;
}

export function renderShopEntry(button: HTMLButtonElement, entry: ShopEntryData): void {
  button.classList.add("shop-entry");

  const head = span("shop-head");
  const status =
    entry.odds !== null && entry.odds !== undefined
      ? `${entry.odds}% WIN`
      : (entry.status ?? "Open");
  head.append(span("shop-kind", entry.kind), span("shop-status", status));

  const fields = span("shop-fields");
  if (entry.cost) fields.append(field("Cost", entry.cost));
  if (entry.gains?.length) fields.append(field("Gain", entry.gains.join(" ")));
  if (entry.fails?.length) fields.append(field("Fail", entry.fails.join(" ")));
  if (entry.requires?.length) fields.append(field("Requires", entry.requires.join(" · ")));

  const children: (Node | string)[] = [head];
  if (entry.scene) {
    const row = span("shop-name-row");
    row.append(sceneMark(), span("shop-name", entry.name), sceneMarkSuffix());
    children.push(row);
  } else {
    children.push(span("shop-name", entry.name));
  }
  if (fields.childElementCount > 0) children.push(fields);
  if (entry.desc) children.push(span("shop-desc", entry.desc));
  if (entry.locked) children.push(span("shop-stamp", "Locked"));
  button.replaceChildren(...children);
}
