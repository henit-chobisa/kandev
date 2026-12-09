# Dev Loop v2: open each step's deliverable

The block of each step goes at the end of that step's prompt, between the markers. `apply.mjs` reads this file:
it replaces the text between the markers when they are present, and adds the block at the end when they are not.
Workflow `33cd428c-4435-4afa-8c30-1a0d63e8fa12`.

## Brief
Step id: `10c67589-61fd-4b9c-b397-faf35ce366e2`

<!-- evidence:start -->
Last, call open_panel_kandev {kind: "plugin", plugin_id: "kandev-plugin-documents", panel: "documents", params: {file: "brief.md"}}.
<!-- evidence:end -->

## Spec
Step id: `8d8af718-4e2f-4214-8b33-b2757d5b38da`

<!-- evidence:start -->
Last, call open_panel_kandev {kind: "plugin", plugin_id: "kandev-plugin-documents", panel: "documents", params: {file: "spec.md"}}. For a Tier 2 card, open design-note.md instead.
<!-- evidence:end -->

## Build
Step id: `999bc691-9c0c-481d-adc8-141e1fea3b24`

<!-- evidence:start -->
Prove the build with the evidence-testing kit (~/.claude/skills/evidence-testing/SKILL.md): map the cases, run the explorers and the parallel Playwright run, then write testing.md with report.mjs. Last, call open_panel_kandev {kind: "plugin", plugin_id: "kandev-plugin-documents", panel: "documents", params: {file: "testing.md"}}.
<!-- evidence:end -->
