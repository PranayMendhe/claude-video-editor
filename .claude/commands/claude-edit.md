---
description: Edit a raw clip into a polished short video using the 5-step claude-edit workflow
argument-hint: <path-to-clip>
---

Run the `claude-edit` skill on the clip at `$ARGUMENTS`.

- If `$ARGUMENTS` is empty, ask the user which file under `raw/` to edit.
- If the path isn't yet under `raw/`, ask whether to copy it there first (never move/modify files outside this repo without confirmation).
- Follow `.claude/skills/claude-edit/SKILL.md` exactly: run the 5 steps in order (transcribe, rough cut, storyboard, render beats, stitch), stopping at each human checkpoint (rough cut approval, storyboard review, final review) instead of proceeding silently.
- Use `work/<slug>/` for all intermediate artifacts for this clip, and never modify anything under `raw/`.
