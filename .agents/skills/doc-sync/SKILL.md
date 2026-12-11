---
name: doc-sync
description: Synchronize xrpeco's English/Japanese documentation pairs (`README.md` ↔ `README-ja.md`, `ROADMAP.md` ↔ `ROADMAP-ja.md`, `docs/**/*.md` ↔ `docs/en/**/*.md`) and keep their relative links, heading anchors and backticked paths valid. Use when editing anything under `docs/` (including `docs/en/`), `README.md`, `README-ja.md`, `ROADMAP.md`, `ROADMAP-ja.md`, `DESIGN.md`, `AGENTS.md` or `SECURITY.md`, when adding a doc under `docs/`, when renaming or moving any file or heading that docs link to, before committing such a change, or when auditing doc translations and link integrity. Not for `research/` (dated, no mirror) or `.agents/`.
---

# Documentation Translation Sync (`doc-sync`)

Follow AGENTS.md "Reading order and sources of truth" for which facts belong where. This skill covers only keeping the two languages and their links in step.

## Source-of-Truth Map

| Document Pair | Source of Truth | Mirror | Notes |
| --- | --- | --- | --- |
| README | `README.md` (English) | `README-ja.md` (Japanese) | English is canonical; the mirror links to `docs/...` and `ROADMAP-ja.md` |
| Roadmap | `ROADMAP.md` (English) | `ROADMAP-ja.md` (Japanese) | English is canonical |
| Project docs | `docs/**/*.md` (Japanese) | `docs/en/**/*.md` (English) | Same relative path under `docs/en/` |
| Root English docs | `AGENTS.md`, `SECURITY.md` | — | English only; link to `docs/en/...` and `ROADMAP.md` |
| Root Japanese doc | `DESIGN.md` | — | Japanese only; link to `docs/...` and `ROADMAP-ja.md` |

When both sides of a pair were edited and they disagree, the source of truth wins; carry any new fact found only in the mirror back to the source first, then re-derive the mirror.

## Sync Rules

1. **Same structure, natural prose.** Keep the heading hierarchy (`##`, `###`) and section order identical between source and mirror. Copy code identifiers, transaction types, credential names, file paths, URLs and numbers verbatim.
2. **Relative links follow the extra depth of `docs/en/`.**
   - `docs/architecture.md` → `../ROADMAP-ja.md`; `docs/en/architecture.md` → `../../ROADMAP.md`.
   - `docs/demo/README.md` → `../../ROADMAP-ja.md`; `docs/en/demo/README.md` → `../../../ROADMAP.md`.
   - Links in `docs/en/` point to English twins and English anchors; links in `docs/` point to Japanese twins and Japanese anchors.
3. **Numbers and implemented-vs-roadmap claims** are checked against the source file before writing either language.

## NEVER

- **NEVER add a fact only to the mirror.** The next sync re-derives the mirror from the source and silently deletes it.
- **NEVER retranslate or reword a heading without fixing every `#anchor` that points to it, in both languages.** Japanese headings become the anchor text verbatim, so any wording change breaks inbound links.
- **NEVER mirror `research/` or strip its dates.** It is the one dated area; `docs/` records only the resulting state.
- **NEVER write "updated", "translated" or dated notes in `docs/`.** `docs/` describes the current state only; history lives in commits.
- **NEVER treat a heading-count warning as done.** It means a section exists in one language only.

## Workflow

1. Edit the source of truth, then the mirror in the same commit.
2. Renamed or moved a file or heading? Find inbound references before finishing:
   ```sh
   rg -n '<old path or #anchor>' docs ROADMAP.md ROADMAP-ja.md README.md README-ja.md AGENTS.md DESIGN.md SECURITY.md
   ```
3. Run both checks:
   ```sh
   vp run docs:paths
   vpx .agents/skills/doc-sync/scripts/check-sync.ts
   ```
   - `docs:paths`: every backticked repo path exists and every `docs/` file has its `docs/en/` twin.
   - `check-sync.ts`: relative links and heading anchors resolve; `##`/`###` counts match per pair. Any failure, including a count mismatch, exits 1.
4. Done only when both commands exit `0`. A pair whose heading counts differ fails `check-sync.ts`; make the mirror keep the source's structure (rule 1) instead of explaining the difference in a commit message.
