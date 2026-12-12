# Core Design Rules

UI rules for Rift Rails. Art follows `Artwork-rules.md`; sound follows `Audio-rules.md`. These rules decide what to build before any code is written.  
These rules outrank the code: when the two disagree, change one of them in the same change.

1. **The Codebase Is the Design Tool**
   No external design tool, no mockup service, no framework to import. Existing markup, styles, and components are the single source of truth. If it is not in the repo, it does not exist yet.

2. **Design in Text First**
   Before editing, present a brief: section hierarchy, behavior at each size, and every interactive state. Unclear brief means stop and ask. Prose is cheap to change; pixels are not.

3. **Reuse Before Inventing**
   Use the existing token, component, or pattern the way neighboring screens use it. A new color value, type size, shadow, or duplicate component is a defect unless nothing existing fits.

4. **One Home for Every Value**
   Each color, spacing step, radius, layer, and label is defined once and read everywhere. Add a shared definition rather than a second literal. Two sources of truth guarantee drift.

5. **Theme Is Data, Not Palette**
   Procedural realm colors arrive at runtime. Components stay neutral and consume them indirectly. Never bake one realm's colors into a control or screen.

6. **Mahogany Boards, Paper Notes**
   Identity comes from mahogany boards, parchment notes, engraved ink, corner nails, and warm status colors. Status color communicates meaning and nothing else. Decoration never competes with information. Title screen and in-game panels share the same boards.

7. **Hierarchy Over Density**
   Each screen answers one question, and its next action is the most prominent thing. Group by meaning, not by implementation order; when the player must hold more than about five things in mind, group or reveal them progressively. Evidence sits beside the decision it supports, never behind navigation. If everything is emphasized, nothing is.

8. **Every Screen Has Two Sizes**
   Stack on small screens, use the available space on large ones. Reflow content; never hide it to make layout easier. New breakpoints need a reason.

9. **Every Control Has Every State**
   Default, hover, focus, active, loading, empty, error, and disabled. An undefined state is designed by the browser, and the browser is not the designer.

10. **Keyboard Is a First-Class Input**
    Semantic elements, visible focus, logical order, focus trapped inside dialogs and returned on close. Anything clickable is reachable and operable without a pointer. A button shows its key only while the key works. Escape closes the top layer and returns focus.

11. **Assistive Tech Reads the Same UI**
    Hide decorative art, label meaningful controls, announce changes, expose current state. No information carried by color or position alone. Text meets AA contrast, and text tiers differ by hue as well as lightness. Never remove an existing accessibility attribute or focus handler.

12. **Motion Respects the Player**
    Motion signals transition, never blocks play. Keep it brief and honor reduced-motion preferences. Silence and stillness are valid states, not bugs.

13. **Types Are Part of the Design**
    No `any`, no untyped placeholder data. Stubs are labeled, never silent. A screen that cannot be typed clearly is not understood yet.

14. **Constraints Beat Options**
    No new layer, wrapper, setting, or abstraction without a proven need. The smallest design that fully works wins. Fix root causes instead of adding workarounds.

15. **Proof Before Done**
    Compare the result to these rules, capture a rendered screenshot at ≥601px and ≤600px plus the reduced-motion state, then run `pnpm format:check`, `pnpm typecheck`, `pnpm lint`, `pnpm check:docs` and `pnpm test` after the last edit. DOM assertions alone are not visual proof; unverified design is unfinished design. A component ported from a prototype must also be checked against the host stylesheet's base-element rules — declarations the component does not set are inherited, and declarations it sets can be outranked, both failing silently — so assert computed layout values (alignment, widths, background, border, shadow) in a real browser (`tests/e2e/`), not only DOM text in jsdom.

16. **The Player's Place Survives Navigation**
    Leaving a screen and coming back preserves what the player was doing:
    scroll, selection, the focused control, the open tab, and any pending
    choice. A Voyage in progress is never silently reset by navigation.
    Losing the player's place is a defect, not a cost of doing business.

17. **Every State Has an Honest Name**
    Every state shown to the player is named for what it is, including none
    and unknown. A missing value is not zero, an unknown outcome is not a
    failure, and an empty list is not a loading screen. If the game does not
    know yet, it says so.

18. **Waiting Is Visible and Staged**
    Anything the player waits on shows its stage: queued, working, then done,
    failed, or cancelled. If the game can stop the work, it offers cancel. A
    failure gives the reason and the next action. Motion runs only while the
    game works for the player, or once, briefly, to mark what changed
    elsewhere on screen.

19. **One Truth per State**
    A screen's state is one value rendered exhaustively: every state has a
    look, and no look comes from a parallel flag. If two values can disagree
    about what the player sees, one of them is wrong.

20. **Content Stays in Its Box**
    A container that scrolls or clips positions its own absolutely placed
    content. Otherwise hidden or offset content is placed against the page
    and stretches it; the overflow that looks like a layout bug is usually a
    missing anchor.

21. **Lead with the First Decision**
    Order a surface by the player's decisions, not by its content: the first
    choice comes first. Defer the rest behind a named, visible control when
    showing everything would overwhelm; show it all when there is room.
    Defer for comprehension, never convenience, and keep what a decision
    needs beside it.

## Decisions

- **Principles only.** This document was created on the maintainer's
  instruction that the codebase is the single source of truth
  (2026-11-24); an implementation-details version
  (paths, token lists, commands) was explicitly rejected (2026-11-24). Rule
  15's check commands are the one concrete exception already in the document.
  Status: user-explicit.
- **Boards and paper, not metal plates.** Panels started as machined metal
  plates (2026-11-24); "can we make panels wooden? cards paper
  notes?" (2026-11-25) replaced them, with teak-or-mahogany colour — "Not birch
  or oak" (2026-11-25) — and a paper conversion that lost status colour-coding
  was rejected (2026-11-25). Rule 6 above codifies the result as mahogany
  boards. Status: user-explicit.
- **Palette separation is agent-assumed.** The neutral-components /
  realm-colours-as-data split (rule 5) entered through an agent proposal
  ("separate neutral UI surfaces from realm accents", 2026-11-05)
  and was never explicitly confirmed by the maintainer. Status: agent-assumed.
- **Audience shapes disclosure, not rules.** Working assumption (2026-12-12):
  mobile play skews casual and PC play skews experienced. Casual players are
  confused by cargo loading, so narrow screens lead with Difficulty and page
  Cargo behind a labelled switch, while wide screens show both. This is the
  maintainer's read, not a measurement: if it is disproved, rule 21 still
  holds and only this layout decision is revisited. Status: user-explicit
  working assumption.
