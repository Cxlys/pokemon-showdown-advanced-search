# Developing Showdown Advanced Search

This folder holds the userscript and a small loader for working on it. If you
only want to use the search, follow **Install** in the main [README](../README.md)
instead.

## Files
- `showdown-advanced-search.user.js`: the whole userscript. No build step and
  no dependencies; it runs as-is in Tampermonkey (`@grant none`).
- `dev-loader.user.js`: a tiny userscript that loads the script above straight
  from your clone, so a saved change shows up on the next page reload.

## Set up the dev loader
1. Clone the repository:
   `git clone https://github.com/Cxlys/pokemon-showdown-advanced-search.git`
2. Open `src/dev-loader.user.js` and change the `@require` line to the full
   path of `src/showdown-advanced-search.user.js` in your clone, written as a
   `file:///` URL with forward slashes and `%20` for spaces. For example:
   - Windows: `file:///C:/Users/you/code/pokemon-showdown-advanced-search/src/showdown-advanced-search.user.js`
   - macOS: `file:///Users/you/code/pokemon-showdown-advanced-search/src/showdown-advanced-search.user.js`
   - Linux: `file:///home/you/code/pokemon-showdown-advanced-search/src/showdown-advanced-search.user.js`

   Keep this edit out of your commits (for example
   `git update-index --skip-worktree src/dev-loader.user.js`).
3. Let Tampermonkey read local files. Chrome or Edge: Extensions >
   Tampermonkey > Details > turn on **Allow access to file URLs**. Firefox
   doesn't allow `file://` in `@require`; there, paste the full script into
   Tampermonkey instead and paste again after each change.
4. In the Tampermonkey dashboard, click **+** (Create a new script), paste your
   edited `dev-loader.user.js` over the template and save.
5. Turn off any other copy of Advanced Search (for example the one installed
   from the gist), so only one runs. Two copies patch the page twice.
6. Open or reload https://play.pokemonshowdown.com/teambuilder, open a team
   and pick a Pokemon slot.

After that, save the script, reload Showdown, and your change is live. This
also works when you switch git branches. If a change doesn't show up, open
Tampermonkey's settings, set **Config mode** to Advanced and set
**Externals > Update Interval** to **Always**, so the file isn't cached.

## Finding your way around the script
The comment at the top of the script explains how it hooks into Showdown. It
is split into numbered sections:
1. Constants, filter state and saved settings (`localStorage` key `psas-settings`).
2. Context for one format: the legal list and lookup tables.
3. Filter engine; 3b is the syntax search parser.
4. UI: the panel, dropdowns, sliders and results list.
5. Hooks into Showdown, with one adapter per client:
   - 5a: the old client (the current play.pokemonshowdown.com teambuilder,
     `TeambuilderRoom.updateChart`).
   - 5b: the new Preact client (`/beta` or the Settings switch,
     `PSSearchResults.updateDOM`).

   `installAny()` picks the adapter once at startup. Everything above section
   5 is shared by both clients.

Showdown's own client source is at
https://github.com/smogon/pokemon-showdown-client; the data comes from globals
it already loads (`BattlePokedex`, `BattleTeambuilderTable`, `BattleMovedex`).

## Handy while testing
- `PSAS_DISABLED = true` in the browser console brings back Showdown's own
  list without uninstalling anything.
- Bump `VERSION` and `@version` together when you change the script; the info
  button (magnifier) shows `VERSION`, so you can check which copy is running.
- Check both clients before sending a change: the normal teambuilder and the
  new one at https://play.pokemonshowdown.com/beta, on desktop and at a
  phone-sized width.

## Contributing
Issues and pull requests are welcome. Keep the script a single file with
`@grant none` and no Tampermonkey-only APIs, so it can become a browser
extension later.
