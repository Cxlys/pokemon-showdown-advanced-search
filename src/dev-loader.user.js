// ==UserScript==
// @name         Showdown Advanced Search (local dev loader)
// @namespace    https://play.pokemonshowdown.com/
// @version      1.0.0
// @description  Loads the advanced search script straight from the owner's project folder, so every saved change applies on the next page reload. Needs "Allow access to file URLs" for Tampermonkey.
// @match        https://play.pokemonshowdown.com/*
// @match        https://*.psim.us/*
// @grant        none
// @run-at       document-idle
// @require      file:///C:/path/to/Pokemon%20Showdown%20Advanced%20Search%20Plugin/src/showdown-advanced-search.user.js
// ==/UserScript==

// Nothing else here: the @require line above pulls in the real script.
// Don't install this together with a pasted copy of the full script, or the
// search will be patched in twice (the second copy then does nothing).
