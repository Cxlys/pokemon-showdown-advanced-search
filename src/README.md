# Showdown Advanced Search (userscript)

Replaces the Pokemon list in Pokemon Showdown's teambuilder with an advanced
search. Version 1.1.1. Works on both the
current Showdown client and the new one (the Settings switch or /beta).

## Install (Tampermonkey, Chrome)
1. Make sure Tampermonkey can run scripts: right-click the Tampermonkey icon >
   Manage extension > turn on **Allow User Scripts** (Chrome 138+). If your
   other Tampermonkey scripts already run, this is done.
2. Open the Tampermonkey dashboard > **+** (Create a new script).
3. Delete the template, paste the whole of `showdown-advanced-search.user.js`,
   and press Ctrl+S.
4. Open or reload https://play.pokemonshowdown.com/teambuilder.

Quicker on a phone: open the script's gist link (the `@downloadURL` at the
top of the script) and Tampermonkey offers to install it. Installed that way,
Tampermonkey also checks the gist for new versions by itself.

To update by hand: paste the new version over the old one in the dashboard and save.

### Auto-update while developing (recommended)
Instead of pasting the script, install `src/dev-loader.user.js` in the same
way. It loads the script straight from this folder, so any change (including
switching git branches) applies on the next reload of Showdown.
1. Chrome > Extensions > Tampermonkey > Details > turn on
   **Allow access to file URLs**.
2. Tampermonkey dashboard > **+** > paste `dev-loader.user.js` > Ctrl+S.
3. Disable or delete any pasted copy of the full script, so only one runs.
If the search doesn't appear, open Tampermonkey's settings, set Config mode to
Advanced, and check that **Externals > Update Interval** isn't caching the file;
"Always" is safest.

## Use
Open a team, then click **Add Pokemon** (or the **+** in the team bar). The
Pokemon list now has a search panel on top:

- **Name**: part of a name. Typing in Showdown's own Pokemon box also fills it.
- **Types / Abilities / Moves** (on the Filters row): dropdowns with a filter
  box. Left-click an item to include it (tick), right-click to exclude it
  (cross); click again to clear. Selected types show as type icons; with more
  than 2 selections the button just says how many (or shows the "???" type for
  3+ types that must all match, which no Pokemon can).
  **Match ALL / Match ANY** sets whether a Pokemon needs every ticked item or
  just one.
- **Show** (dropdown): Legendary, Mythical, Mega, Can Mega Evolve, NFE, Little
  Cup, Paradox, Gigantamax, Required item, Regional form. Left-click = only show these (tick), right-click = hide them
  (cross). The button shows = when Pokemon must be in ALL ticked categories
  (default) or + for ANY; switch it with Match ALL / Match ANY inside the
  dropdown. Chosen ones appear as buttons beside the dropdown; click one to
  remove it. Hiding Can Mega Evolve also hides the Mega formes. NFE = middle
  evolution stage, Little Cup = first stage that can still evolve.
- **Tier**: from / to range, e.g. from "highest" to "UU" = UU or higher.
  **Group by tier** keeps tier headers on, even when sorting. NFE and LC are
  not in this range; use the Show buttons for them.
- **Column headers** above the results (Name, Types, Abilities, HP ... BST)
  sort like Showdown's own: click once (stats highest first), again to reverse,
  a third time to turn off.
- **Base stats** (box on the right; under the filters on phones): one slider
  per stat with two handles, for the lowest and highest value (0 to 255; BST
  runs from the lowest to the highest BST in the format). The search runs when
  you let go of a handle. Click either number to type an exact value (Enter to
  apply, Esc to cancel). The small reset button clears that stat; the eraser in
  the header clears them all. To sort by a
  stat, use the column headers above the results, or `sort:` in the Syntax tab.
- Each row (and the base stats box) has a small reset button on the right.
- **Reset All** clears all filters. The search icon at the end of that
  row (the info button) shows the version and credits. The count shows how
  many legal Pokemon match.
- Click a result (or press Enter in a name box) to put it on the team.

Only Pokemon legal in the team's format are listed (Showdown's own legal list).
Filters stay while the page is open, so you can add several team members with
the same search; the name box starts empty for each new slot.

## Syntax search (v0.2.1)
The Syntax search tab takes a typed query and runs it when you press Enter, for example
`is:canmega t:psychic (m:tailwind or m:"trick room") sort:spa`.
Keys: `t:`/`type:`, `a:`/`ability:`, `m:`/`move:`, `n:`/`name:` (or a bare word),
`is:` (legendary, mythical, mega, canmega, nfe, lc, paradox, gmax, requireditem,
regional, ultrabeast, restricted, sublegendary), `egg:`, `color:`, `gender:`, `regional-form:` or `form:`
(alola, galar, hisui, paldea), `required-item:` (required held item; `item:` also works), `gen:`, `dex<=151`, `weight>=100`, `height<1`, `tier:ou`, `tier>=uu`,
stats such as `spe>=100`, `sort:spa,-spe`, `group:none`. A space means and; use `or`
and brackets for either; `-` or `not` excludes. Bad terms are underlined and skipped.
The copy button beside the info button copies the query; on the Advanced tab it copies
the Advanced filters written as syntax, ready to paste into the Syntax box.
The ? button shows the full list.

## Settings and your own Show flags (v0.5.0)
Open the info button (magnifier) and click Settings. There you can turn off
built-in Show flags you never use, and add your own flags: give a name and a
syntax query (e.g. `Weather` = `a:drought or a:drizzle`). Your flags appear in
the Show list and work in the Syntax tab as `is:weather` (names with spaces in
quotes, e.g. `is:"speed control"`, or with dashes, `is:speed-control`; the
full name is needed). Settings are saved
in this browser (localStorage), so they stay after closing the tab. Click a flag's
query in the list to copy it, even when it is too long to show in full. On the new
client, Settings can also hide Showdown's own search box above the list. To change
a flag, add it again with the same name: you get a warning, and Add (or Enter)
a second time replaces it.

## Turn it off quickly
In the browser console: `PSAS_DISABLED = true` (Showdown's own list comes
back), or disable the script in Tampermonkey.

## Not in this version
- Opening a syntax query in the Advanced tab.
- Remembering filters after a reload.
- Type resistances, "only these types".
