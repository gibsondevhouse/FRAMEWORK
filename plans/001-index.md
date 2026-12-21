# Campaign register

> A register of active and archived campaigns.

## Milestones

| ID | Goal | Status |
| --- | --- | --- |
| M1 | Design System Foundation & Global Chrome | active |
| M2 | Broadsheet Front Page & Editorial Newsroom | draft |
| M3 | Publication-Grade Legal Readers | draft |
| M4 | Library Truth, Search, Workspaces, Settings & Help | draft |
| M5 | Hallmark Zero-Gate Sweep & Baseline Lock | draft |

Next free campaign ID: **010**

## Frontend

| ID | Milestone | Plan | State | Depends on |
| --- | --- | --- | --- | --- |
| 001 | M1 | [Design Tokens, Base Primitives & Floor Gate Zero](merged/001-tokens-primitives-floor-gates/001-plan.md) | merged | none |
| 002 | M1 | [Unified Masthead, Underline Switchboard & Global Chrome](active/002-masthead-switchboard-chrome/002-plan.md) | pr-ready | 001 |
| 003 | M2 | [Home Broadsheet Front Page & First-Run Welcome](active/003-home-broadsheet-welcome/003-plan.md) | draft | 002 |
| 004 | M2 | [Ranked Editorial Newsroom](active/004-editorial-newsroom/004-plan.md) | draft | 002 |
| 005 | M3 | [Serif Reader System, Sticky Offsets & Corpus Staging](active/005-serif-readers-staging/005-plan.md) | draft | 002 |
| 006 | M3 | [Constitution & Public Law Text Integrity and Reader Craft](active/006-constitution-plaw-craft/006-plan.md) | draft | 005 |
| 007 | M4 | [Canonical Corpus Counts & Library Editorial Overhaul](active/007-corpus-counts-library/007-plan.md) | draft | 003 |
| 008 | M4 | [Search, Workspaces, Settings & Help/Data Sources Unification](active/008-search-workspaces-settings-help/008-plan.md) | draft | 002 |
| 009 | M5 | [Hallmark Zero-Gate Sweep, Responsive QA & Playwright Baseline Lock](active/009-hallmark-sweep-baselines/009-plan.md) | draft | 004, 006, 007, 008 |
