# Showdown Advanced Search (userscript)

Replaces the Pokemon list in Pokemon Showdown's teambuilder with an advanced
search. Version 0.1.1.

## Install (Tampermonkey, Chrome)
1. Make sure Tampermonkey can run scripts: right-click the Tampermonkey icon >
   Manage extension > turn on **Allow User Scripts** (Chrome 138+). If your
   other Tampermonkey scripts already run, this is done.
2. Open the Tampermonkey dashboard > **+** (Create a new script).
3. Delete the template, paste the whole of `showdown-advanced-search.user.js`,
   and press Ctrl+S.
4. Open or reload https://play.pokemonshowdown.com/teambuilder.

To update: paste the new version over the old one in the dashboard and save.

## Use
Open a team, then click **Add Pokemon** (or the **+** in the team bar). The
Pokemon list now has a search panel on top:

- **Name**: part of a name. Typing in Showdown's own Pokemon box also fills it.
- **Types / Abilities / Moves** (on the Filters row): dropdowns with a filter
  box. Left-click an item to include it (tick), right-click to exclude it
  (cross); click again to clear. Enter in the filter box includes the top item.
  **Match ALL / Match ANY** sets whether a Pokemon needs every ticked item or
  just one.
- **Show**: Legendary, Mythical, Mega, Can Mega Evolve, NFE, Paradox. Click to
  cycle hide (cross) > must be (!) > off.
- **Tier**: from / to range, e.g. from "highest" to "UU" = UU or higher.
  **Group by tier** keeps tier headers on, even when sorting.
- **Base stats**: add rows like `Spe >= 100`. The arrow button sorts by that
  stat (up = highest first, down = lowest first). Several sorted rows combine,
  e.g. SpA up + Spe down puts high-SpA, low-Speed Pokemon first.
- **Reset** clears all filters. The count shows how many legal Pokemon match.
- Click a result (or press Enter in a name box) to put it on the team.

Only Pokemon legal in the team's format are listed (Showdown's own legal list).
Filters stay while the page is open, so you can add several team members with
the same search; the name box starts empty for each new slot.

## Turn it off quickly
In the browser console: `PSAS_DISABLED = true` (Showdown's own list comes
back), or disable the script in Tampermonkey.

## Not in this version
- Syntax search tab (placeholder only), and export filters to syntax.
- Remembering filters after a reload.
- Type resistances, "only these types".
