# Pokemon Showdown Advanced Search Plugin

## Goal
A seamless "advanced search" plugin for Pokemon Showdown (the online battle
simulator, play.pokemonshowdown.com). It replaces the site's built-in Pokemon
search with a more powerful one that supports full boolean logic (AND, OR,
and likely NOT and grouping), plus sorting.

## The problem with the current search
- Filters can only be combined with AND. There is no OR.
- Typing a name fragment (e.g. "-Mega", which usually marks a Pokemon that can
  Mega Evolve) replaces all the active filters instead of combining with them.
- So queries like the examples below are impossible on the site today.

## Example queries the plugin must handle
1. Psychic AND Poison type, has the move Trick Room, sorted by Special Attack.
2. Mega-compatible Pokemon that are Psychic type AND have (Tailwind OR Trick Room).

More ideas will be added as the tool is built. Add them here.

## End state (what "done" looks like)
- A search feature that mimics the look and style of the original Showdown
  site, so it feels native.
- A box at the top holding all the search arguments needed to find Pokemon
  (types, moves, stats, Mega-compatibility, AND/OR logic, sorting, etc.).
- Underneath it, a results list that closely matches the original site's list
  style, including the tier shown for each Pokemon.
- Exact layout and controls are still to be designed.

## UI plan (the owner, 16 Dec 2026)
- Where: Teambuilder > a team > pick format > "Add Pokemon". That opens the
  list of Pokemon grouped by tier, showing abilities, types, base stats, tier.
- Plan: wipe that list area completely and replace it with our own HTML/JS
  (search box with all arguments on top, our results list below).
- KEEP the existing Import button; it must still work.
- Search should run in real time as the user types/changes filters. Fallback
  only if that proves too heavy: a Search button that runs the query.
  (Expectation: filtering ~1,500 species in memory is cheap; debounce input
  and render only visible rows, and real time should be fine.)
- Keep tier grouping in results, even when searching or sorting (the original
  search drops the tier headers as soon as you search or sort). Add a
  checkbox in the search bar to show or hide tier grouping.

## Search spec (the owner, 17 Dec 2026)
Filter UI (visual builder now; a Scryfall-style typed syntax is a maybe-later):
- **Name:** text field, fuzzy/substring match on Pokemon name.
- **Type:** dropdown of checkboxes, pick one or more (e.g. Fire + Bug). Text
  filter in the dropdown optional.
- **Ability:** dropdown of checkboxes with a text search box (many
  abilities). Picking several, e.g. Intimidate + Rock Head, means the Pokemon
  must have them.
- **Moves:** dropdown of checkboxes with a text search box.
- **Sort:** choose how to sort, e.g. highest Special Attack. The owner also wants
  to sort by more than one stat at once, e.g. "high SpA but low Speed": a
  Pokemon with high SpA and low Spe at the top, one with equal values in the
  middle.
- **Exclude checkboxes:** hide categories, e.g. Legendaries, Megas (when you
  already have one), and similar.
- **Tier filter:** when tiers are shown, search a specific tier or a range,
  e.g. "Fire type, UU or higher".
- Later, not now: search for Pokemon that resist a given type combination.

### Confirmed additions
- Per-dropdown match ALL / match ANY toggle (confirmed by the owner, 17 Dec 2026).
  Gives OR without a query language.
- Include / exclude per item in the Types, Abilities and Moves dropdowns
  (NOT per item), e.g. has Trick Room but not Tailwind. Interaction (the owner,
  17 Dec 2026, as of v0.1.1): left-click includes (tick), right-click
  excludes (red cross). No cycling: clicking again the same way clears the
  item. Enter in a dropdown's search box includes the top match (the hint
  text for this was removed in v0.1.2; the behaviour stays).
- Dropdown buttons (v0.1.7): fixed width. They show type icons for selected
  types, a single name for one selection, or a count like "Moves (2)". 3+
  types with Match ALL shows the ??? type icon.
- Layout (v0.1.1): Name has its own row; the Types / Abilities / Moves
  dropdowns sit on a "Filters" row. The filter panel stays above the
  results list (the owner rejected moving the filters into the top set box).
- Layout rule from the owner: avoid wrapping and keep the pane size steady.
- Layout as of v0.1.7: the Name box fills its row. The Filters and Show
  rows never wrap. The panel width matches the set box above when chat is
  hidden. "Group by tier" sits on its own line at the bottom. Reset buttons
  on the Filters, Show and Tier rows, and one in the base stats header next
  to + (Name has none).
- Column header sort row above the results (v0.1.2): Name, Types,
  Abilities, HP, Atk, Def, SpA, SpD, Spe, BST. Click once to sort (stats
  highest first), again to reverse, a third time for off.
- Two tabs/headers at the top of the search panel: "Advanced search" (the
  visual filter builder, built now) and "Syntax search" (Scryfall-style typed
  query), both on the same shared filter engine. (Confirmed by the owner,
  17 Dec 2026.) Syntax search built in v0.2.1. v0.4.0 added keys: egg:,
  color:/colour:, gender:, regional-form: (short form:; region: is
  deliberately NOT accepted), required-item: (short item:), weight/wt,
  height/ht, gen, dex/num, and is:ultrabeast / is:restricted /
  is:sublegendary. Full syntax in `docs/syntax-search-spec.md`.
- Stat filters (confirmed by the owner, 17 Dec 2026): min/max limits on
  stats, e.g. Spe >= 100 (range sliders since v0.3.0, see below).
- Tier range filter, e.g. "UU or higher" (part of the owner's original spec).
  As of v0.1.2 it no longer offers NFE / LC / LC Uber (those are covered by
  the category toggles).
- Base stats box (confirmed; layout as of v0.3.0): compact box on the right
  of the panel with a fixed "Base stats" header. Each stat (HP, Atk, Def,
  SpA, SpD, Spe, BST) has a two-handle range slider (stats 0-255; BST runs
  from the format's min to max). Search runs on release. Tap a number to
  type it. Per-stat reset; an eraser icon in the header resets the whole
  box. Compact 20px rows on phones. (Replaced the v0.1.x add-a-row
  comparator filters.)
- Category filter ("Show", confirmed): Legendary, Mythical, Mega, Can Mega
  Evolve, NFE (middle stage), Little Cup (first stage that can evolve),
  Paradox. As of v0.1.3 it is a dropdown like the others: left-click = must
  be, right-click = hide. Chosen categories appear as removable buttons
  beside the dropdown. Hiding Can Mega Evolve also hides Mega formes.
  v0.1.8: Show has a Match ALL/ANY toggle, default ALL; the Show button
  shows "=" for ALL and a plus icon for ANY, with hover text explaining the
  mode. Dropdown hint says "show only these". Crossed categories always
  hide. Chips use full category names, with a "+N" button for overflow.
  v0.4.0 added Show flags Gigantamax, Required item, Regional form. Since
  v0.5.1 the Show dropdown hint points to Settings.
- Sorting: per-stat sort buttons were removed in v0.3.0; the column header
  sort row above the results is the way to sort.
- One shared filter engine behind both tabs.
- Clicking a result adds that Pokemon to the team (confirmed 17 Dec 2026).
- The add slot at the top of the team (next to the team's other Pokemon)
  opens the same list with the same advanced search.
- Format legality: only show Pokemon legal in the team's chosen format.
  Per-format tier lists and bans live in `BattleTeambuilderTable`
  (teambuilder-tables.js), not pokedex.js; reuse `BattlePokemonSearch`'s
  format handling where possible.
- "Reset All" button that clears all filters, plus per-row reset buttons
  (v0.1.7; renamed "Reset All" in v0.1.9).
- Info button (v0.1.9): fa-search button in the panel's tabs row, right of
  "Reset All". Click shows a small popover with "Showdown Advanced Search"
  and the version from the `VERSION` constant; clicking it again or
  anywhere else closes it. (A top bar button was tried in v0.1.8 and
  dropped: Showdown redraws the user bar and removes it.)
- Settings (v0.5.0): collapsed section in the info popup. Hide built-in
  Show flags, and add custom flags (name + syntax query) usable as
  is:<name>. Stored in localStorage key `psas-settings`. (v0.5.1 removed a
  Ko-fi link.) v0.5.2: click a custom flag's query to copy it (shows
  "Copied ✓"); adding a flag with the same name as an existing custom flag
  warns first, then Add/Enter again replaces it. Built-in names stay
  blocked.
- Phone support (v0.2.2): speed and layout fixes for phones.
- Custom flags in syntax (v0.5.3) need the full name, spaces kept:
  is:"speed control" or is:speed-control (not is:speedcontrol or a prefix).
- Group by tier checkbox is on the Syntax tab too (v1.0.2), synced with
  Advanced; a group: term in the query overrides it (box greyed).
- New client only (v1.1.1): Settings toggle to hide Showdown's own search
  box above the list, moving the list up into that space.
- Performance (measured 17 Dec 2026): +0.6 MB heap, searches 8-15 ms on
  desktop, no leak after GC (v1.0.3 fixed a leak: old lists' window
  listeners are now removed on reopen).
- Match count showing how many Pokemon match.
- Later, with the syntax tab: "export to syntax" turns the current filters
  into a syntax string, so a search can be saved and reused by pasting it.
- Deferred: remembering last-used filters (only if it becomes a pain point;
  syntax export covers most of the need).

### Ideas for later / not yet agreed
- "Only these types" option for exact typing.
- XOR ("has one but not the other") left out as niche; could come later via
  the typed syntax.
- Type resistances (Pokemon that resist a given type combination).

## Planned approach
- Run as a browser plugin (Tampermonkey userscript or Chrome extension) that
  overrides the site's existing search.
- Use the list of Pokemon that are legal in the user's current format, which
  Showdown already has, and apply our own search logic to it.
- Render the new search in the same HTML container that Showdown's search
  uses, so it feels native and keeps the normal results list.

## Assumptions to verify first
- VERIFIED (Dec 2026): Showdown loads the whole database up front as static
  JS files that define globals (`BattlePokedex`, `BattleMovedex`,
  `BattleTeambuilderTable` with per-format tiers and all learnsets,
  `BattleSearchIndex`). Nothing is fetched per search; the format list
  (`BattleFormats`) comes over the websocket. So we read the globals, no
  request interception. Details: `research/showdown-data-loading.md`.
- RESOLVED: both Showdown clients are supported (v1.1.1). Code is a shared
  core plus one self-contained adapter per client (section 5a old, 5b new),
  picked once by `installAny()`. Old client: patches
  `TeambuilderRoom.updateChart` for the Pokemon chart only (results in
  `.teambuilder-results`). New (Preact) client: hooks
  `PSSearchResults.updateDOM` and draws the panel inside its Pokemon
  dexlist.

## Open decisions
- **Extension type:** DECIDED (the owner, Dec 2026): Tampermonkey userscript, with
  `@grant none` and no Tampermonkey-only APIs, so it stays portable to a
  Chrome MV3 extension later. See `research/platform-choice.md`.
- **Query syntax / UI:** DECIDED: visual filter builder now ("Advanced
  search" tab); Scryfall-style "Syntax search" tab later, placeholder for now.
- **Feature list beyond the examples:** not yet defined.
- **Repo / version control:** git, local plus a GitHub remote. `main` is
  the main branch. Feature work goes on `feature/<name>` branches, merged to `main` once
  the owner confirms the feature works, then a new branch for the next feature.
  The owner's rule: each thread creates a branch per feature, finishes it, closes
  it. Only one thread works on a feature branch at a time (shared folder).

## Current state
- `main` (ee1622f) holds v1.1.1 of the userscript in `src/`; `main` is the
  only branch, locally and on GitHub. Install steps in `src/README.md`.
- v1.0.1 was the first GitHub release (tag v1.0.1; release page published
  by the owner).
- Updates: `@updateURL` / `@downloadURL` point at the owner's secret gist
  raw URL; each approved version is pushed to that gist.
- Syntax spec: `docs/syntax-search-spec.md` (the owner's decisions in
  section 9). `docs/` is gitignored and out of git history, so the spec
  lives on disk only.
- Research notes live in `research/` (local only, ignored by git).

## Working rules
- All work and file changes happen in the project folder (the root
  of this repository) on the owner's PC.
- Keep this file up to date when decisions are made or structure changes.
