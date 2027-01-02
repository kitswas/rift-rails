// Shared visual mark for a control whose next action presents a story scene.
// The glyph is decorative; the suffix is announced with the control name.
export function sceneMark(): HTMLSpanElement {
  const mark = document.createElement("span");
  mark.className = "scene-mark";
  mark.setAttribute("aria-hidden", "true");
  mark.textContent = "!";
  return mark;
}

export function sceneMarkSuffix(): HTMLSpanElement {
  const suffix = document.createElement("span");
  suffix.className = "visually-hidden";
  suffix.textContent = " — story scene";
  return suffix;
}
