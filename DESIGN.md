# FPLGRID interface

A calm personal workspace for weekly FPL decisions. The main paths are a weekly briefing on the dashboard and the manager's starting XI in the optimizer.

## Visual language

Warm ivory backgrounds, evergreen navigation and pitch, sage recommendation panels and occasional peach accents. Inter handles headings and body text; JetBrains Mono is reserved for numbers where alignment matters. Avoid treating every number as a headline.

`app/workspace.css` is the visual layer, loaded after the original shared styles. It contains the theme tokens, responsive shell, pitch, comparison rows and chip timeline. Existing database, fixture and live pages inherit its shared controls and table styling.

## Layout

- Fixed 212px desktop navigation, mobile menu below 760px.
- Main page padding 42px on wide screens, reducing to 14px on phones.
- Optimizer: primary decision area plus a 284px supporting column; stack below 1020px.
- Four optimizer tabs: starting XI, transfers, chip strategy, squad builder. Keep the selected tab keyboard accessible.
- A shared manager summary keeps the saved team ID, rank, bank and refresh controls consistent across tabs.

## Components

Use `surface` for significant sections; avoid nested decorative cards. `section-heading` pairs a small eyebrow with a clear heading. `soft-badge` is supporting metadata. `reason-details` keeps deeper evidence behind a native disclosure. `Icon` provides a consistent line style without another dependency.

The squad pitch is code-rendered, with club abbreviations on shirts, readable player links, captain markers, fixture labels and projected points. Reserve goalkeeper and outfield bench priorities are separate. Pitch/list switching preserves the same recommendation.

## Content and states

Prefer plain decision language. Name the forecast gameweek and identify the squad as the last published team. Label experimental projections and estimated transfers honestly. Chip scores are uncalibrated timing signals, not confidence percentages. Do not imply that recommendations have been submitted to FPL.

Keep an explicit refresh action after a failed team request. Preserve dark mode, reduced-motion handling, focus outlines, mobile menu focus trapping and semantic table captions. Tests should verify behavior and route contracts rather than obsolete presentation text.
