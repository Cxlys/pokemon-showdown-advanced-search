// ==UserScript==
// @name         Showdown Advanced Search (local dev loader)
// @namespace    https://play.pokemonshowdown.com/
// @version      1.0.0
// @description  Developer loader: runs the advanced search script from your local clone, so saved changes apply on the next reload. Set the @require path below to your clone; see src/README.md.
// @match        https://play.pokemonshowdown.com/*
// @match        https://*.psim.us/*
// @grant        none
// @run-at       document-idle
// @require      file:///C:/path/to/pokemon-showdown-advanced-search/src/showdown-advanced-search.user.js
// ==/UserScript==

// Nothing else here: the @require line above pulls in the real script.
// Change it to the file:/// path of src/showdown-advanced-search.user.js in
// your clone (forward slashes, %20 for spaces). Setup steps: src/README.md.
// Don't install this together with a pasted copy of the full script, or the
// search will be patched in twice (the second copy then does nothing).
