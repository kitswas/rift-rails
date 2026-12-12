# Repo Rules

1. Never edit this file directly.
2. Every line of code is a liability.
3. Always run formatters and linters before committing.
4. Do not commit secrets or sensitive information.
5. If usage instructions change, update the README.md accordingly.
6. If edits in one file affect another, update both files to maintain consistency.
7. Deleting/minimizing is better than adding.
8. Single source of truth. Otherwise, bugs follow.
9. Git commits should be atomic and self-contained. Commit message description should be concise and explain why (what's not obvious from the diff). Skip descriptions for small changes.
10. Make no assumptions. Always ask for clarification if needed.
11. Do not implement workarounds or use hacks. Keep the implementation clean and maintainable. If something is not working, fix the root cause instead of patching it.
12. Prioritize simplicity and clarity in code and design.
13. All Python one-shot/automation scripts (not module files) must declare their dependencies (versioned) via [inline script metadata](https://packaging.python.org/en/latest/specifications/inline-script-metadata/#inline-script-metadata).
14. Resource lifecycle should be managed using the `with` statement (in Python), RAII in C++ or equivalent patterns in other languages.
15. Frontend devs must be able to develop and preview the frontend without the backend running.
16. Every external API call or operation that costs real money or resources must have a mock adapter or dry-run mode for testing.
17. Large model (main thread) orchestrates. Subagents are smaller models that carry out well-defined tasks. To avoid concurrent edits to a shared resource, we can have n read-only subagents in parallel or 1 write-capable subagent per resource (like a git worktree, database, directory-tree). Subagent types - investigator (findings with citations), builder (implements a plan), reviewer (cross-checks), and general-purpose. Subagents are not allowed to spawn other subagents. Use subagents to avoid filling up the context window with irrelevant information.
18. Follow the design guidelines for SVGs in Artwork-rules.md.
19. Do not dump documentation in the Readme.md. Use a separate documentation file for each topic and link to it from the README.md.
20. Before any HTML/CSS/UI edit: load `modern-web-guidance`, read `Design.md`; if missing, stop and ask.
21. Refer to Glossary.md. Each term in the glossary should be arranged in docs/domain-narrative.md as an X-verb-Y chain. If it does not fit into the narrative, the glossary is ill-formed.
22. Judgment calls are the maintainer's, not the agent's. Agents never decide balance numbers, design/API shapes, or copy wording - they fix only what recorded rulings or verifiable facts entail, and present discretionary choices as proposals for ruling. No numerical change without running the balance checker first and showing its output.
23. Approved work is frozen. Before editing accepted work, list what must not change; change only what was explicitly opened. An unrequested change is a defect.
24. Recurrence stops the patch. When a defect returns, write the failing test or exact reproduction first, then fix the cause. A second patch at the same spot means the model is wrong.
25. Two failed attempts end the retry. If the same symptom survives two attempts, change hypothesis or ask; never silently retry.
26. State the workspace: branch and worktree are stated before editing and rechecked after any history change.
