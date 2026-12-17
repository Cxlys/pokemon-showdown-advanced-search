// ==UserScript==
// @name         Showdown Advanced Search
// @namespace    https://play.pokemonshowdown.com/
// @version      1.1.2
// @description  Replaces the Pokemon list in Pokemon Showdown's teambuilder with an advanced search: include/exclude filters, match all/any, base stat limits, multi-stat sorting, categories, tier ranges and a typed syntax search.
// @match        https://play.pokemonshowdown.com/*
// @match        https://*.psim.us/*
// @grant        none
// @run-at       document-idle
// @updateURL    https://gist.githubusercontent.com/Cxlys/d050fb551752967102db71c5262be77e/raw/showdown-advanced-search.user.js
// @downloadURL  https://gist.githubusercontent.com/Cxlys/d050fb551752967102db71c5262be77e/raw/showdown-advanced-search.user.js
// ==/UserScript==

/*
 * How it works (short version)
 * - Showdown already has the whole Pokedex, tier lists and learnsets in the page
 *   (BattlePokedex, BattleTeambuilderTable, ...). We read those directly.
 * - The teambuilder shows its Pokemon list inside `.teambuilder-results` when the
 *   Pokemon name box is focused (TeambuilderRoom.updateChart with chart type
 *   "pokemon"). We patch updateChart so that, for the Pokemon chart only, our
 *   panel is drawn there instead. Items, abilities and moves keep the normal list.
 * - The legal Pokemon list (with tier headers) comes from Showdown's own
 *   BattlePokemonSearch.getBaseResults() for the team's format, so format
 *   legality matches the site exactly.
 * - Result rows use Showdown's own row renderer, and clicking one goes through
 *   Showdown's own click handler, so it is added to the team like normal.
 *
 * Layout of this file:
 *   1. Constants and filter state
 *   2. Context: the legal list and lookup tables for one format
 *   3. Filter engine (pure: context + query -> rows), and 3b. the Syntax
 *      search parser, which feeds the same engine.
 *   4. UI: panel HTML, events, results rendering
 *   5. Hooks into Showdown's teambuilder: shared parts, then one
 *      self-contained adapter per client (5a old client, 5b new client),
 *      picked once at startup by installAny().
 */
(function () {
	'use strict';

	var VERSION = '1.1.2';
	var LOG = '[Advanced Search]';

	/*********************************************************
	 * 1. Constants and filter state
	 *********************************************************/

	var STATS = [
		['hp', 'HP'], ['atk', 'Atk'], ['def', 'Def'], ['spa', 'SpA'],
		['spd', 'SpD'], ['spe', 'Spe'], ['bst', 'BST'],
	];
	var CATEGORIES = [
		['legendary', 'Legendary'],
		['mythical', 'Mythical'],
		['mega', 'Mega'],
		['canmega', 'Can Mega Evolve'],
		['nfe', 'NFE'],
		['lc', 'Little Cup'],
		['paradox', 'Paradox'],
		['gmax', 'Gigantamax'],
		['requireditem', 'Required item'],
		['regional', 'Regional form'],
	];
	// Lower number = stronger tier. Doubles tiers share the singles scale.
	// GUESS: Showdown has no official cross-tier ordering, this is our own.
	var TIER_RANK = {
		AG: 0, Uber: 1, DUber: 1, OU: 2, DOU: 2, UUBL: 3, DBL: 3, UU: 4, DUU: 4,
		RUBL: 5, RU: 6, NUBL: 7, NU: 8, DNU: 8, PUBL: 9, PU: 10, ZUBL: 11, ZU: 12,
		NFE: 13, 'LC Uber': 14, LC: 15,
	};
	// Not-fully-evolved tiers are left out of the tier range; the NFE and
	// Little Cup buttons under Show handle them instead (the owner, 17 Dec 2026).
	var EVO_TIERS = { NFE: 1, LC: 1, 'LC Uber': 1 };
	var DROPDOWNS = [
		['types', 'Types'],
		['abilities', 'Abilities'],
		['moves', 'Moves'],
	];
	var CHUNK = 60; // result rows rendered per batch

	/*********************************************************
	 * Settings, saved in this browser (localStorage)
	 * - hidden: built-in Show categories the owner of the browser turned off
	 * - custom: their own Show flags: { name, query } (a syntax query)
	 *********************************************************/
	var SETTINGS_KEY = 'psas-settings';
	function loadSettings() {
		var st = null;
		try { st = JSON.parse(window.localStorage.getItem(SETTINGS_KEY) || 'null'); } catch (err) {}
		if (!st || typeof st !== 'object') st = {};
		if (!Array.isArray(st.hidden)) st.hidden = [];
		if (!Array.isArray(st.custom)) st.custom = [];
		st.custom = st.custom.filter(function (f) { return f && typeof f.name === 'string' && typeof f.query === 'string'; });
		// New client only: show Showdown's own search box above the list (default on).
		st.nativeBox = st.nativeBox !== false;
		return st;
	}
	var settings = loadSettings();
	function saveSettings() {
		try { window.localStorage.setItem(SETTINGS_KEY, JSON.stringify({ hidden: settings.hidden, custom: settings.custom, nativeBox: settings.nativeBox })); } catch (err) {}
	}
	function customKey(name) { return 'my:' + id(name); }
	// A flag name compared word by word: case, and spaces vs dashes, don't matter.
	function flagWords(name) { return ('' + name).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
	// The flag's name as written in syntax: lower case, spaces kept (quoted when needed).
	function customName(key) {
		for (var i = 0; i < settings.custom.length; i++) {
			if (customKey(settings.custom[i].name) === key) return settings.custom[i].name.toLowerCase();
		}
		return key.slice(3);
	}
	// The Show list: built-in categories that aren't turned off, then custom flags.
	function allCategories() {
		var out = [];
		for (var c = 0; c < CATEGORIES.length; c++) if (settings.hidden.indexOf(CATEGORIES[c][0]) < 0) out.push(CATEGORIES[c]);
		for (var f = 0; f < settings.custom.length; f++) out.push([customKey(settings.custom[f].name), settings.custom[f].name]);
		return out;
	}

	function defaultState() {
		return {
			tab: 'advanced',
			name: '',
			types: { mode: 'all', items: {} },     // items: { value: 1 (include) | -1 (exclude) }
			abilities: { mode: 'all', items: {} },
			moves: { mode: 'all', items: {} },
			ranges: {},                             // base stat sliders: { stat: [low | null, high | null] }, null = no limit
			statSort: {},                           // { stat: 1 (high first) | -1 (low first) }
			stats: [],                              // made from ranges + statSort by syncStats(): { stat, cmp, value, sort }
			cats: {},                               // { key: -1 (hide) | 1 (must be) }
			show: { mode: 'all', items: {} },      // Show dropdown, by label; copied into cats
			colSort: null,                          // { col, dir: 1 | -1 } from the column headers
			tierBest: '',
			tierWorst: '',
			group: true,
			syntax: '',                             // text in the Syntax box
			syntaxRun: '',                          // text last searched (Enter)
		};
	}
	// Filters persist while the page is open (e.g. while adding several team
	// members). Not saved across reloads yet: the owner deferred that.
	var state = defaultState();

	/*********************************************************
	 * Small helpers
	 *********************************************************/

	function id(s) {
		return ('' + (s || '')).toLowerCase().replace(/[^a-z0-9]+/g, '');
	}
	function esc(s) {
		return ('' + s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
			.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
	}
	function keysWith(obj, val) {
		var out = [];
		for (var k in obj) if (obj[k] === val) out.push(k);
		return out;
	}
	function normTier(t) {
		return ('' + (t || '')).replace(/[()]/g, '').trim();
	}
	function tierRank(t) {
		t = normTier(t);
		return (t in TIER_RANK) ? TIER_RANK[t] : 100;
	}

	/*********************************************************
	 * 2. Context for one format
	 *********************************************************/

	var ctxCache = null;

	// `ts` is Showdown's BattlePokemonSearch for the team's format.
	function buildContext(ts, format) {
		if (ctxCache && ctxCache.ts === ts) return ctxCache;
		var dex = ts.dex;
		var base = ts.getBaseResults();
		var ctx = {
			ts: ts,
			dex: dex,
			gen: dex.gen,
			format: format,
			natdex: !!(ts.formatType && ('' + ts.formatType).indexOf('natdex') >= 0),
			base: [],        // [['header', text] | ['pokemon', id]]
			species: {},     // id -> Species
			legal: {},
			canMega: {},
			types: [],
			abilities: [],
			tiers: [],
			tierOf: {},      // id -> tier string
			moves: null,     // built lazily
			learn: {},       // moveid -> { speciesid: bool }
		};
		var typeSet = {}, abilSet = {}, tierSet = {};
		for (var i = 0; i < base.length; i++) {
			var row = base[i];
			if (row[0] === 'header') { ctx.base.push(row); continue; }
			if (row[0] !== 'pokemon') continue;
			var sp = dex.species.get(row[1]);
			if (!sp || !sp.exists || ctx.legal[sp.id]) continue;
			ctx.legal[sp.id] = true;
			ctx.species[sp.id] = sp;
			ctx.base.push(['pokemon', sp.id]);
			for (var t = 0; t < sp.types.length; t++) typeSet[sp.types[t]] = 1;
			if (ctx.gen >= 3) for (var slot in sp.abilities) if (sp.abilities[slot]) abilSet[sp.abilities[slot]] = 1;
			var tier = ts.getTier(sp);
			ctx.tierOf[sp.id] = tier;
			if (normTier(tier)) tierSet[normTier(tier)] = 1;
			if (sp.isMega) {
				// GUESS: a base Pokemon "can Mega Evolve" in this format if one of its
				// Mega formes is in the format's legal list.
				var from = typeof sp.battleOnly === 'string' ? sp.battleOnly : sp.baseSpecies;
				ctx.canMega[id(from)] = true;
			}
		}
		// BST slider range: lowest to highest BST in this format's list.
		ctx.bstMin = Infinity;
		ctx.bstMax = 0;
		for (var bid in ctx.species) {
			var bst = statValue(ctx, ctx.species[bid], 'bst');
			if (bst < ctx.bstMin) ctx.bstMin = bst;
			if (bst > ctx.bstMax) ctx.bstMax = bst;
		}
		if (ctx.bstMin > ctx.bstMax) { ctx.bstMin = 0; ctx.bstMax = 1530; }
		ctx.types = Object.keys(typeSet).sort();
		ctx.abilities = Object.keys(abilSet).sort();
		ctx.tiers = Object.keys(tierSet).sort(function (a, b) {
			return (tierRank(a) - tierRank(b)) || (a < b ? -1 : a > b ? 1 : 0);
		});
		ctxCache = ctx;
		return ctx;
	}

	function getMoveList(ctx) {
		if (ctx.moves) return ctx.moves;
		var list = [];
		for (var mid in window.BattleMovedex) {
			var m = ctx.dex.moves.get(mid);
			if (!m || !m.exists || m.gen > ctx.gen || m.isZ || m.isMax) continue;
			// GUESS: hide moves that are not in this generation's games, except "Past"
			// moves in National Dex formats.
			if (m.isNonstandard && !(m.isNonstandard === 'Past' && ctx.natdex)) continue;
			list.push(m.name);
		}
		list.sort();
		ctx.moves = list;
		return list;
	}

	function canLearn(ctx, speciesid, moveName) {
		var mid = id(moveName);
		var cache = ctx.learn[mid] || (ctx.learn[mid] = {});
		if (!(speciesid in cache)) cache[speciesid] = !!ctx.ts.canLearn(speciesid, mid);
		return cache[speciesid];
	}

	/*********************************************************
	 * 3. Filter engine
	 *********************************************************/

	function statValue(ctx, sp, stat) {
		var s = sp.baseStats;
		if (stat === 'bst') {
			return s.hp + s.atk + s.def + s.spa + (ctx.gen === 1 ? 0 : s.spd) + s.spe;
		}
		return s[stat];
	}

	function tagsOf(ctx, sp) {
		var tags = (sp.tags || []).slice();
		if (sp.baseSpecies && sp.baseSpecies !== sp.name) {
			var b = ctx.dex.species.get(sp.baseSpecies);
			if (b && b.tags) tags = tags.concat(b.tags);
		}
		return tags;
	}

	// 'Alola', 'Galar', 'Hisui', 'Paldea' or ''. Pikachu-Alola is a cap, not a
	// regional form.
	function regionOf(sp) {
		var m = /^(Alola|Galar|Hisui|Paldea)/.exec(sp.forme || '');
		return m && sp.baseSpecies !== 'Pikachu' ? m[1] : '';
	}

	function categoryFlag(ctx, sp, key) {
		switch (key) {
		case 'legendary':
			var t = tagsOf(ctx, sp);
			return t.indexOf('Restricted Legendary') >= 0 || t.indexOf('Sub-Legendary') >= 0;
		case 'mythical': return tagsOf(ctx, sp).indexOf('Mythical') >= 0;
		case 'paradox': return tagsOf(ctx, sp).indexOf('Paradox') >= 0;
		// Can Gigantamax, or is a Gigantamax forme.
		case 'gmax': return !!sp.canGigantamax || sp.forme === 'Gmax';
		// Needs a held item to be this forme (Megas, Primals, Arceus, Origin formes...).
		case 'requireditem': return !!(sp.requiredItems && sp.requiredItems.length) || !!sp.requiredItem;
		case 'regional': return !!regionOf(sp);
		// Syntax-only groups (no Show button).
		case 'ultrabeast': return tagsOf(ctx, sp).indexOf('Ultra Beast') >= 0;
		case 'restricted': return tagsOf(ctx, sp).indexOf('Restricted Legendary') >= 0;
		case 'sublegendary': return tagsOf(ctx, sp).indexOf('Sub-Legendary') >= 0;
		case 'mega': return !!sp.isMega;
		case 'canmega': return !sp.isMega && !!ctx.canMega[sp.id];
		// GUESS: by evolution stage, so it works in every format. NFE = middle
		// stage (evolves and has a pre-evolution); Little Cup = first stage that
		// can still evolve.
		case 'nfe': return !!sp.nfe && !!sp.prevo;
		case 'lc': return !!sp.nfe && !sp.prevo;
		}
		if (key.indexOf('my:') === 0) return customFlag(ctx, sp, key);
		return false;
	}

	// A custom Show flag: its saved syntax query, parsed once per format.
	var customDepth = 0;
	function customFlag(ctx, sp, key) {
		var cache = ctx.custom || (ctx.custom = {});
		if (!(key in cache)) {
			var flag = null;
			for (var i = 0; i < settings.custom.length; i++) if (customKey(settings.custom[i].name) === key) flag = settings.custom[i];
			cache[key] = flag ? parseSyntax(ctx, flag.query).node : false;
		}
		var node = cache[key];
		if (node === false) return false;   // flag was deleted
		if (!node) return true;              // empty query
		if (customDepth > 4) return false;   // a flag that uses itself
		customDepth++;
		try { return evalNode(ctx, node, sp); } finally { customDepth--; }
	}

	// Include/exclude list with match ALL / ANY for the included items.
	function triMatch(group, has) {
		var exc = keysWith(group.items, -1);
		for (var i = 0; i < exc.length; i++) if (has(exc[i])) return false;
		var inc = keysWith(group.items, 1);
		if (!inc.length) return true;
		if (group.mode === 'any') {
			for (var j = 0; j < inc.length; j++) if (has(inc[j])) return true;
			return false;
		}
		for (var k = 0; k < inc.length; k++) if (!has(inc[k])) return false;
		return true;
	}

	function compare(a, cmp, b) {
		switch (cmp) {
		case '>=': return a >= b;
		case '>': return a > b;
		case '=': return a === b;
		case '<=': return a <= b;
		case '<': return a < b;
		}
		return true;
	}

	function matches(ctx, q, sp) {
		var qName = id(q.name);
		if (qName && id(sp.name).indexOf(qName) < 0) return false;

		// Ticked ("must be") categories: all of them, or any one with
		// catMode 'any'. Crossed ones always hide.
		var mustAny = q.catMode === 'any', mustCount = 0, mustHit = false;
		for (var key in q.cats) {
			var want = q.cats[key];
			if (!want) continue;
			var flag = categoryFlag(ctx, sp, key);
			if (want === -1 && flag) return false;
			if (want === 1) {
				mustCount++;
				if (flag) mustHit = true;
				else if (!mustAny) return false;
			}
			// Hiding "Can Mega Evolve" also hides the Mega formes themselves.
			if (key === 'canmega' && want === -1 && sp.isMega) return false;
		}
		if (mustAny && mustCount && !mustHit) return false;

		if ((q.tierBest || q.tierWorst) && !EVO_TIERS[normTier(ctx.tierOf[sp.id])]) {
			var r = tierRank(ctx.tierOf[sp.id]);
			if (q.tierBest && r < tierRank(q.tierBest)) return false;
			if (q.tierWorst && r > tierRank(q.tierWorst)) return false;
		}

		for (var i = 0; i < q.stats.length; i++) {
			var row = q.stats[i];
			if (row.value === '' || row.value === null || isNaN(+row.value)) continue;
			if (!compare(statValue(ctx, sp, row.stat), row.cmp, +row.value)) return false;
		}

		if (!triMatch(q.types, function (t) { return sp.types.indexOf(t) >= 0; })) return false;

		if (!triMatch(q.abilities, function (a) {
			for (var slot in sp.abilities) if (sp.abilities[slot] === a) return true;
			return false;
		})) return false;

		// Moves last: learnset lookups are the slowest check.
		if (!triMatch(q.moves, function (m) { return canLearn(ctx, sp.id, m); })) return false;

		return true;
	}

	/**
	 * Runs a query against a format context.
	 * Returns { rows: [['header', text] | ['pokemon', id]], count }.
	 * Sorting: every stat row with sort != 0 adds to a combined score. Each stat is
	 * scaled 0..1 over the current matches, "high first" stats are added and "low
	 * first" stats subtracted, highest score first. Ties keep Showdown's order.
	 */
	function runQuery(ctx, q) {
		var groups = [];
		var cur = { header: null, ids: [] };
		groups.push(cur);
		var matched = [];
		for (var i = 0; i < ctx.base.length; i++) {
			var row = ctx.base[i];
			if (row[0] === 'header') {
				cur = { header: row[1], ids: [] };
				groups.push(cur);
				continue;
			}
			var sp = ctx.species[row[1]];
			if (q.pred ? q.pred(sp) : matches(ctx, q, sp)) {
				cur.ids.push(sp.id);
				matched.push(sp.id);
			}
		}

		var sorts = q.stats.filter(function (s) { return s.sort; });
		var score = null;
		if (sorts.length && matched.length) {
			score = {};
			var ranges = sorts.map(function (s) {
				var min = Infinity, max = -Infinity;
				for (var j = 0; j < matched.length; j++) {
					var v = statValue(ctx, ctx.species[matched[j]], s.stat);
					if (v < min) min = v;
					if (v > max) max = v;
				}
				return { min: min, span: (max - min) || 1 };
			});
			for (var j = 0; j < matched.length; j++) {
				var total = 0;
				for (var k = 0; k < sorts.length; k++) {
					var val = statValue(ctx, ctx.species[matched[j]], sorts[k].stat);
					total += sorts[k].sort * (val - ranges[k].min) / ranges[k].span;
				}
				score[matched[j]] = total;
			}
		}
		// A column header sort (like Showdown's own) comes first; the stat row
		// arrows then break ties.
		var col = q.colSort;
		function colCompare(a, b) {
			var sa = ctx.species[a], sb = ctx.species[b];
			if (col.col === 'name') return (sa.name < sb.name ? -1 : sa.name > sb.name ? 1 : 0) * col.dir;
			if (col.col === 'tier') return (tierRank(ctx.tierOf[a]) - tierRank(ctx.tierOf[b])) * col.dir;
			if (col.col === 'type' || col.col === 'ability') {
				var ka = col.col === 'type' ? sa.types.join('/') : (sa.abilities[0] || '');
				var kb = col.col === 'type' ? sb.types.join('/') : (sb.abilities[0] || '');
				return (ka < kb ? -1 : ka > kb ? 1 : 0) * col.dir;
			}
			return (statValue(ctx, sb, col.col) - statValue(ctx, sa, col.col)) * col.dir;
		}
		function sortIds(ids) {
			if (!score && !col) return ids;
			var order = {};
			for (var o = 0; o < ids.length; o++) order[ids[o]] = o;
			return ids.slice().sort(function (a, b) {
				return (col ? colCompare(a, b) : 0) || (score ? score[b] - score[a] : 0) || (order[a] - order[b]);
			});
		}

		var rows = [];
		if (q.group) {
			for (var g = 0; g < groups.length; g++) {
				if (!groups[g].ids.length) continue;
				if (groups[g].header) rows.push(['header', groups[g].header]);
				var ids = sortIds(groups[g].ids);
				for (var n = 0; n < ids.length; n++) rows.push(['pokemon', ids[n]]);
			}
		} else {
			var all = sortIds(matched);
			for (var m = 0; m < all.length; m++) rows.push(['pokemon', all[m]]);
		}
		return { rows: rows, count: matched.length };
	}

	/*********************************************************
	 * 3b. Syntax search: text query -> predicate + sort
	 * Follows the syntax search spec (reviewed by the owner, 17 Dec 2026).
	 *********************************************************/

	var STAT_ALIASES = {
		hp: 'hp', atk: 'atk', attack: 'atk', def: 'def', defense: 'def', defence: 'def',
		spa: 'spa', spatk: 'spa', spattack: 'spa', spd: 'spd', spdef: 'spd', spdefense: 'spd',
		spe: 'spe', speed: 'spe', bst: 'bst', total: 'bst',
	};
	var KEY_ALIASES = {
		n: 'name', name: 'name', t: 'type', type: 'type', a: 'ability', ability: 'ability',
		m: 'move', move: 'move', is: 'is', tier: 'tier', sort: 'sort', group: 'group',
		egg: 'egg', egggroup: 'egg', color: 'color', colour: 'color', gender: 'gender',
		// Preferred: required-item and regional-form (the owner). item: also works;
		// form: is the short form of regional-form. region: is left out on purpose,
		// since it reads like "from Unova".
		'required-item': 'item', requireditem: 'item', item: 'item',
		'regional-form': 'region', regionalform: 'region', form: 'region',
	};
	// Number keys, with the same operators as stats.
	var NUM_KEYS = {
		weight: 'weight', wt: 'weight', height: 'height', ht: 'height',
		gen: 'gen', generation: 'gen', dex: 'num', num: 'num', number: 'num',
	};
	// is: values: the Show categories plus a few syntax-only groups.
	var IS_VALUES = CATEGORIES.map(function (c) { return c[0]; }).concat(['ultrabeast', 'restricted', 'sublegendary']);
	var REGIONS = {
		alola: 'Alola', alolan: 'Alola', galar: 'Galar', galarian: 'Galar',
		hisui: 'Hisui', hisuian: 'Hisui', paldea: 'Paldea', paldean: 'Paldea',
	};
	var GENDERS = {
		male: 'M', m: 'M', female: 'F', f: 'F', genderless: 'N', none: 'N', n: 'N', mixed: '', both: '',
	};
	// Every value of one Pokedex field (egg groups, colours, required items),
	// read once from Showdown's Pokedex.
	var dexValueCache = {};
	function dexValues(ctx, field) {
		if (dexValueCache[field]) return dexValueCache[field];
		var seen = {}, out = [];
		function add(v) { if (v && !seen[v]) { seen[v] = 1; out.push(v); } }
		var dex = window.BattlePokedex || ctx.species;
		for (var k in dex) {
			var e = dex[k];
			if (!e) continue;
			var v = field === 'item' ? (e.requiredItems || (e.requiredItem ? [e.requiredItem] : [])) : e[field];
			if (Array.isArray(v)) v.forEach(add); else add(v);
		}
		out.sort();
		return (dexValueCache[field] = out);
	}
	function numField(sp, field) {
		switch (field) {
		case 'weight': return sp.weightkg;
		case 'height': return sp.heightm;
		case 'gen': return sp.gen;
		case 'num': return sp.num;
		}
		return 0;
	}
	var SORT_COLS = { name: 1, tier: 1, type: 1, ability: 1 };

	// Splits the text into tokens: '(' ')' 'or' 'and' 'not' '-(' and terms.
	// Each token keeps its start/end so errors can be underlined.
	function tokenize(text) {
		var toks = [], i = 0, n = text.length;
		while (i < n) {
			var c = text.charAt(i);
			if (/\s/.test(c)) { i++; continue; }
			if (c === '(' || c === ')' || c === '|') {
				toks.push({ kind: c === '|' ? 'or' : c, start: i, end: i + 1 });
				i++;
				continue;
			}
			if (c === '-' && text.charAt(i + 1) === '(') {
				toks.push({ kind: 'not', start: i, end: i + 1 });
				i++;
				continue;
			}
			var start = i, raw = '', quoted = false, unclosed = false;
			while (i < n) {
				var ch = text.charAt(i);
				if (ch === '"') {
					quoted = true;
					var close = text.indexOf('"', i + 1);
					if (close < 0) { raw += text.slice(i + 1); i = n; unclosed = true; break; }
					raw += text.slice(i + 1, close);
					i = close + 1;
					continue;
				}
				if (/\s/.test(ch) || ch === '(' || ch === ')') break;
				raw += ch;
				i++;
			}
			var word = raw.toLowerCase();
			if (!quoted && (word === 'or' || word === 'and' || word === 'not')) {
				toks.push({ kind: word, start: start, end: i });
			} else {
				toks.push({ kind: 'term', text: text.slice(start, i), raw: raw, quoted: quoted, unclosed: unclosed, start: start, end: i });
			}
		}
		return toks;
	}

	// Finds a value in a list of names: exact id first, then a unique prefix.
	function resolveName(value, exactList, prefixList, what) {
		var v = id(value);
		if (!v) return { error: 'Missing ' + what + '.' };
		for (var i = 0; i < exactList.length; i++) if (id(exactList[i]) === v) return { name: exactList[i] };
		var hits = [];
		for (var j = 0; j < prefixList.length; j++) if (id(prefixList[j]).indexOf(v) === 0) hits.push(prefixList[j]);
		if (hits.length === 1) return { name: hits[0] };
		if (!hits.length) return { error: 'Unknown ' + what + ' "' + value + '".' };
		return { error: '"' + value + '" could be ' + hits.slice(0, 5).join(', ') + (hits.length > 5 ? ', ...' : '.') };
	}

	function allNames(table, fallback) {
		var out = [];
		if (table) for (var k in table) if (table[k] && table[k].name) out.push(table[k].name);
		return out.length ? out : fallback;
	}

	// Turns one term into a node, or { error }.
	function parseTerm(ctx, tok) {
		var raw = tok.raw;
		if (tok.unclosed) tok.warn = 'Unclosed quote: it runs to the end of the box.';
		var m = !tok.quoted || tok.text.charAt(0) !== '"' ? /^([a-z]+(?:-[a-z]+)*)(>=|<=|>|<|=|:)([\s\S]*)$/i.exec(raw) : null;
		if (!m) {
			if (!id(raw)) return { error: 'Empty term.' };
			return { node: { t: 'name', v: id(raw) } };
		}
		var key = m[1].toLowerCase(), op = m[2], value = m[3];
		if (NUM_KEYS[key]) {
			if (op === ':') op = '=';
			if (!/^\d+(\.\d+)?$/.test(value)) return { error: 'Use a number, e.g. ' + key + '>=' + (key.charAt(0) === 'g' ? '8' : '100') + '.' };
			return { node: { t: 'num', field: NUM_KEYS[key], cmp: op, v: +value } };
		}
		if (STAT_ALIASES[key]) {
			if (op === ':') op = '=';
			if (!/^\d+$/.test(value)) return { error: 'Use a whole number, e.g. ' + key + '>=100.' };
			return { node: { t: 'stat', stat: STAT_ALIASES[key], cmp: op, v: +value } };
		}
		var k = KEY_ALIASES[key];
		if (!k) return { error: 'Unknown key "' + m[1] + '".' + (key === 'region' ? ' Use regional-form: (or form:), e.g. form:alola.' : '') };
		if (k === 'tier') return parseTier(ctx, op, value);
		if (op !== ':') return { error: 'Use ' + key + ':value.' };
		var r;
		switch (k) {
		case 'name':
			if (!id(value)) return { error: 'Missing name.' };
			return { node: { t: 'name', v: id(value) } };
		case 'type':
			var typeNames = window.BattleTypeChart ? Object.keys(window.BattleTypeChart).map(function (x) {
				return x.charAt(0).toUpperCase() + x.slice(1);
			}) : ctx.types;
			r = resolveName(value, typeNames, ctx.types.length ? ctx.types : typeNames, 'type');
			return r.error ? r : { node: { t: 'type', v: r.name } };
		case 'ability':
			r = resolveName(value, allNames(window.BattleAbilities, ctx.abilities), ctx.abilities, 'ability');
			return r.error ? r : { node: { t: 'ability', v: r.name } };
		case 'move':
			r = resolveName(value, allNames(window.BattleMovedex, getMoveList(ctx)), getMoveList(ctx), 'move');
			return r.error ? r : { node: { t: 'move', v: r.name } };
		case 'is':
			// Custom flags need their full name, spaces kept: is:"speed control" or
			// is:speed-control, not is:speedcontrol or is:speed (the owner).
			var want = flagWords(value);
			for (var fi = 0; fi < settings.custom.length; fi++) {
				if (flagWords(settings.custom[fi].name) === want) return { node: { t: 'is', v: customKey(settings.custom[fi].name) } };
			}
			r = resolveName(value, IS_VALUES, IS_VALUES, 'is: value');
			if (r.error) return r;
			return { node: { t: 'is', v: r.name } };
		case 'egg':
			r = resolveName(value, dexValues(ctx, 'eggGroups'), dexValues(ctx, 'eggGroups'), 'egg group');
			return r.error ? r : { node: { t: 'egg', v: r.name } };
		case 'color':
			r = resolveName(value, dexValues(ctx, 'color'), dexValues(ctx, 'color'), 'colour');
			return r.error ? r : { node: { t: 'color', v: r.name } };
		case 'item':
			r = resolveName(value, dexValues(ctx, 'item'), dexValues(ctx, 'item'), 'required item');
			return r.error ? r : { node: { t: 'item', v: r.name } };
		case 'gender':
			if (!(id(value) in GENDERS)) return { error: 'Use gender:male, female, genderless or mixed.' };
			return { node: { t: 'gender', v: GENDERS[id(value)] } };
		case 'region':
			var rg = REGIONS[id(value)];
			if (!rg) return { error: 'Use regional-form:alola, galar, hisui or paldea.' };
			return { node: { t: 'region', v: rg } };
		case 'sort': return parseSort(value);
		case 'group':
			var g = id(value);
			if (g === 'tier' || g === 'tiers') return { meta: { group: true } };
			if (g === 'none' || g === 'off') return { meta: { group: false } };
			return { error: 'Use group:tier or group:none.' };
		}
		return { error: 'Unknown key "' + m[1] + '".' };
	}

	function tierNames(ctx) {
		var seen = {}, out = [];
		var all = ctx.tiers.concat(Object.keys(TIER_RANK));
		for (var i = 0; i < all.length; i++) if (!seen[id(all[i])]) { seen[id(all[i])] = 1; out.push(all[i]); }
		return out;
	}

	function parseTier(ctx, op, value) {
		var names = tierNames(ctx);
		var v = id(value), hit = null;
		for (var i = 0; i < names.length; i++) if (id(names[i]) === v) hit = names[i];
		if (!hit) return { error: 'Unknown tier "' + value + '".' };
		if (op === ':' || op === '=') return { node: { t: 'tier', v: hit } };
		if (!(hit in TIER_RANK) || EVO_TIERS[hit]) return { error: 'Tier ' + hit + ' can only be matched exactly (tier:' + v + ').' };
		return { node: { t: 'tierrange', cmp: op, v: hit } };
	}

	function parseSort(value) {
		var parts = value.split(','), out = [];
		for (var i = 0; i < parts.length; i++) {
			var p = parts[i].trim(), dir = 1;
			if (p.charAt(0) === '-') { dir = -1; p = p.slice(1); }
			var k = id(p);
			if (STAT_ALIASES[k]) out.push({ col: STAT_ALIASES[k], dir: dir });
			else if (SORT_COLS[k] && i === 0) out.push({ col: k, dir: dir });
			else if (SORT_COLS[k]) return { error: k + ' can only come first in sort:.' };
			else return { error: 'Can\'t sort by "' + parts[i] + '".' };
		}
		if (!out.length) return { error: 'Missing sort column.' };
		return { meta: { sort: out } };
	}

	/**
	 * Parses a syntax query. Returns { node, sort, group, errors: [{start, end, msg}] }.
	 * Bad terms are left out and the rest still runs (owner's decision).
	 * Precedence: NOT, then AND (space), then OR.
	 */
	function parseSyntax(ctx, text) {
		var toks = tokenize(text || ''), pos = 0;
		var out = { node: null, sort: null, group: null, errors: [] };
		function err(tok, msg) { out.errors.push({ start: tok.start, end: tok.end, msg: msg }); }
		function peek() { return toks[pos]; }
		function parseOr(depth) {
			var kids = [parseAnd(depth)];
			while (peek() && peek().kind === 'or') {
				pos++;
				kids.push(parseAnd(depth));
			}
			kids = kids.filter(Boolean);
			return !kids.length ? null : kids.length === 1 ? kids[0] : { t: 'or', kids: kids };
		}
		function parseAnd(depth) {
			var kids = [];
			while (peek()) {
				var tok = peek();
				if (tok.kind === 'or') break;
				if (tok.kind === ')') {
					if (depth > 0) break;
					err(tok, 'This bracket has no opening bracket.');
					pos++;
					continue;
				}
				if (tok.kind === 'and') { pos++; continue; }
				kids.push(parseUnary(depth));
			}
			kids = kids.filter(Boolean);
			return !kids.length ? null : kids.length === 1 ? kids[0] : { t: 'and', kids: kids };
		}
		function parseUnary(depth) {
			var tok = toks[pos++];
			if (tok.kind === 'not') {
				if (!peek() || peek().kind === 'or' || peek().kind === ')') { err(tok, 'Nothing to negate.'); return null; }
				var inner = parseUnary(depth);
				return inner ? { t: 'not', kid: inner } : null;
			}
			if (tok.kind === '(') {
				var node = parseOr(depth + 1);
				if (peek() && peek().kind === ')') pos++;
				else err(tok, 'This bracket is never closed.');
				return node;
			}
			// a term, maybe with a leading '-'
			var neg = false, t = tok;
			if (t.raw.charAt(0) === '-' && t.text.charAt(0) === '-' && t.raw.length > 1) {
				neg = true;
				t = { raw: t.raw.slice(1), text: t.text.slice(1), quoted: t.quoted, unclosed: t.unclosed };
			}
			var r = parseTerm(ctx, t);
			if (t.warn) err(tok, t.warn);
			if (r.error) { err(tok, r.error); return null; }
			if (r.meta) {
				if (neg) { err(tok, 'sort: and group: can\'t be negated.'); return null; }
				if (r.meta.sort) {
					if (out.sort) { err(tok, 'Only one sort: term counts.'); return null; }
					out.sort = r.meta.sort;
				}
				if ('group' in r.meta) out.group = r.meta.group;
				return null;
			}
			return neg ? { t: 'not', kid: r.node } : r.node;
		}
		out.node = parseOr(0);
		return out;
	}

	function evalNode(ctx, node, sp) {
		switch (node.t) {
		case 'and':
			for (var i = 0; i < node.kids.length; i++) if (!evalNode(ctx, node.kids[i], sp)) return false;
			return true;
		case 'or':
			for (var j = 0; j < node.kids.length; j++) if (evalNode(ctx, node.kids[j], sp)) return true;
			return false;
		case 'not':
			// -is:canmega also hides the Mega formes, like the Show button.
			if (node.kid.t === 'is' && node.kid.v === 'canmega' && sp.isMega) return false;
			return !evalNode(ctx, node.kid, sp);
		case 'name': return id(sp.name).indexOf(node.v) >= 0;
		case 'type': return sp.types.indexOf(node.v) >= 0;
		case 'ability':
			for (var slot in sp.abilities) if (sp.abilities[slot] === node.v) return true;
			return false;
		case 'move': return canLearn(ctx, sp.id, node.v);
		case 'is': return categoryFlag(ctx, sp, node.v);
		case 'num': return compare(numField(sp, node.field), node.cmp, node.v);
		case 'egg': return (sp.eggGroups || []).indexOf(node.v) >= 0;
		case 'color': return sp.color === node.v;
		case 'gender': return (sp.gender || '') === node.v;
		case 'region': return regionOf(sp) === node.v;
		case 'item':
			var items = sp.requiredItems || (sp.requiredItem ? [sp.requiredItem] : []);
			return items.indexOf(node.v) >= 0;
		case 'stat': return compare(statValue(ctx, sp, node.stat), node.cmp, node.v);
		case 'tier': return id(normTier(ctx.tierOf[sp.id])) === id(node.v);
		case 'tierrange':
			// Same as the tier range: NFE and Little Cup tiers aren't ranged.
			if (EVO_TIERS[normTier(ctx.tierOf[sp.id])]) return true;
			// Better tiers have lower ranks, so tier>=uu means rank <= rank(UU).
			return compare(-tierRank(ctx.tierOf[sp.id]), node.cmp, -TIER_RANK[node.v]);
		}
		return true;
	}

	// Builds the query object runQuery takes from a parsed syntax query.
	function syntaxQuery(ctx, parsed, groupDefault) {
		var q = { stats: [], colSort: null, group: parsed.group === null ? groupDefault : parsed.group };
		var node = parsed.node;
		q.pred = node ? function (sp) { return evalNode(ctx, node, sp); } : function () { return true; };
		var sort = parsed.sort || [];
		for (var i = 0; i < sort.length; i++) {
			if (i === 0 && SORT_COLS[sort[i].col]) q.colSort = { col: sort[i].col, dir: sort[i].dir };
			else q.stats.push({ stat: sort[i].col, cmp: '>=', value: '', sort: sort[i].dir });
		}
		return q;
	}

	// Writes the Advanced tab's filters as a syntax query (canonical order:
	// name, types, abilities, moves, is:, tier, stats, sort, group).
	function quoteVal(v) {
		v = ('' + v).toLowerCase();
		return /^[a-z0-9.'-]+$/.test(v) && v.charAt(0) !== '-' ? v : '"' + v.replace(/"/g, '') + '"';
	}
	function stateToSyntax(st) {
		var parts = [];
		if (id(st.name)) {
			var nm = st.name.trim();
			parts.push(/^[a-z0-9]+$/i.test(nm) && !/^(or|and|not)$/i.test(nm) ? nm.toLowerCase() : 'n:' + quoteVal(nm));
		}
		function group(g, key) {
			var inc = keysWith(g.items, 1), exc = keysWith(g.items, -1);
			var terms = inc.map(function (v) { return key + ':' + quoteVal(v); });
			if (g.mode === 'any' && terms.length > 1) parts.push('(' + terms.join(' or ') + ')');
			else parts.push.apply(parts, terms);
			for (var i = 0; i < exc.length; i++) parts.push('-' + key + ':' + quoteVal(exc[i]));
		}
		group(st.types, 't');
		group(st.abilities, 'a');
		group(st.moves, 'm');
		var cats = {};
		for (var c in (st.cats || {})) cats[c.indexOf('my:') === 0 ? customName(c) : c] = st.cats[c];
		group({ mode: st.catMode || 'all', items: cats }, 'is');
		if (st.tierWorst) parts.push('tier>=' + id(st.tierWorst));
		if (st.tierBest) parts.push('tier<=' + id(st.tierBest));
		var sorts = [];
		if (st.colSort) sorts.push((st.colSort.dir === -1 ? '-' : '') + st.colSort.col);
		for (var i = 0; i < st.stats.length; i++) {
			var r = st.stats[i];
			if (r.value !== '' && r.value !== null && !isNaN(+r.value)) parts.push(r.stat + r.cmp + (+r.value));
			if (r.sort && !(st.colSort && st.colSort.col === r.stat)) sorts.push((r.sort === -1 ? '-' : '') + r.stat);
		}
		if (sorts.length) parts.push('sort:' + sorts.join(','));
		if (!st.group) parts.push('group:none');
		return parts.join(' ');
	}

	/*********************************************************
	 * 4. UI
	 *********************************************************/

	var CSS = [
		'.psas-dexlist{list-style:none;margin:0;padding:0}',
		// New client on a narrow screen: the rows are wider than the list and scroll
		// sideways; the panel stays put (fitWidth keeps it to the visible width).
		'.psas-dexlist .psas-root .psas-tabs,.psas-dexlist .psas-root .psas-panel{position:-webkit-sticky;position:sticky;left:0}',
		'.psas-dexlist .psas-panel{z-index:1}',
		'.psas-dexlist .psas-tabs{z-index:2}',
		// Import/Export view: leave room for Showdown's Close button, top right.
		'.closesearch+.psas-dexlist .psas-root{padding-top:30px}',
		'.psas-dexlist .psas-statbox-head b{color:inherit;text-decoration:none}',
		'.psas-root{position:relative;padding:4px 0 0 0;-webkit-text-size-adjust:100%;-moz-text-size-adjust:none;text-size-adjust:100%}',
		'.psas-panel{margin:0 5px 6px 5px;padding:6px 8px;border:1px solid #AAA;border-radius:4px;background:rgba(255,255,255,.55);font-size:9pt}',
		'.dark .psas-panel{background:rgba(30,30,30,.6);border-color:#555}',
		'.psas-tabs{display:flex;align-items:center;gap:4px;margin:0 5px 4px 5px}',
		'.psas-tabs .psas-tab.cur{background:#E0E8F0;box-shadow:inset 0 1px 2px rgba(0,0,0,.25)}',
		'.dark .psas-tabs .psas-tab.cur{background:#555}',
		'.psas-spacer{flex:1}',
		'.psas-count{font-weight:bold;margin-right:6px}',
		'.psas-tabs .button,.psas-count{white-space:nowrap}',
		'.psas-count.ignored{font-size:8pt;margin-right:2px}',
		'.psas-line{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:3px 0}',
		'.psas-line > label.psas-lbl{font-weight:bold;min-width:62px}',
		'.psas-name{flex:1;min-width:0;width:auto}',
		'.psas-panel,.psas-tabs{box-sizing:border-box}',
		'.psas-rowreset{margin-left:auto;padding:1px 5px}',
		'.psas-rowreset i{font-size:8pt}',
		'.psas-groupline{margin-top:8px}',
		'.psas-dd{position:relative;display:inline-block}',
		'.psas-dd-btn{max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;vertical-align:middle}',
		'.psas-line.psas-nowrap{flex-wrap:nowrap;gap:4px}',
		'.psas-nowrap .psas-dd{flex:1 1 0;min-width:0}',
		'.psas-nowrap .psas-dd-btn{width:100%;max-width:none;text-align:left;position:relative;padding:1px 12px 1px 4px}',
		'.psas-nowrap .psas-dd-btn.active{font-weight:normal}',
		'.psas-nowrap .psas-dd-btn .fa-caret-down{position:absolute;right:4px;top:50%;margin-top:-6px}',
		'.psas-nowrap .psas-dd-show{flex:0 0 auto}',
		'.psas-nowrap .psas-dd-show .psas-dd-btn{width:auto}',
		'.psas-showmode{padding-right:3px}',
		'.psas-nowrap .psas-chips{flex:1 1 auto;min-width:0;flex-wrap:nowrap;overflow:hidden}',
		'.psas-chips .button{flex:none;padding:1px 4px}',
		'.psas-dd-btn.active{border-color:#4A7BB5;color:#1D4F8A;font-weight:bold}',
		'.psas-dd-btn img{vertical-align:middle;margin:-3px 0 -2px 0}',
		'.dark .psas-dd-btn.active{color:#9CC1EE}',
		'.psas-infowrap{position:relative;display:inline-block}',
		'.psas-infopop{position:absolute;top:100%;right:0;z-index:50;margin-top:2px;padding:6px 10px;white-space:nowrap;background:#FDFDFD;border:1px solid #888;border-radius:4px;box-shadow:0 3px 8px rgba(0,0,0,.3);color:#000;font-size:9pt}',
		'.dark .psas-infopop{background:#2A2A2A;border-color:#666;color:#DDD}',
		'.psas-infopop p{margin:2px 0}',
		'.psas-about{position:relative;display:flex;align-items:center;gap:10px;padding-right:44px}',
		'.psas-settings{margin-top:6px;border-top:1px solid #CCC;padding-top:4px;white-space:normal;width:0;min-width:100%}',
		'.dark .psas-settings{border-color:#555}',
		'.psas-settoggle{padding:1px 6px}',
		'.psas-sethead{font-weight:bold;margin:6px 0 2px 0}',
		'.psas-sethead small{font-weight:normal;color:#888}',
		'.psas-setflags{display:flex;flex-wrap:wrap;gap:2px 10px}',
		'.psas-setflags label{white-space:nowrap}',
		'.psas-myflag{display:flex;align-items:center;gap:6px;margin:2px 0}',
		'.psas-myflag code{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:8pt}',
		'.psas-myflag .button{padding:0 4px}',
		'.psas-mycopy{cursor:pointer;border-radius:2px}',
		'.psas-mycopy:hover{background:rgba(127,127,127,.2)}',
		'.psas-mycopy.copied{color:#1F6B1F;font-weight:bold}',
		'.dark .psas-mycopy.copied{color:#8E8}',
		'.psas-mynone{color:#888}',
		'.psas-myadd{display:flex;gap:4px;margin-top:4px}',
		'.psas-myname{width:80px}',
		'.psas-myquery{flex:1;min-width:0}',
		'.psas-myerr{color:#B33;font-size:8pt;margin-top:2px}',
		'.psas-avatarbox{flex:none;width:80px;height:80px;border:1px solid #AAA;border-radius:4px;background:rgba(127,127,127,.12)}',
		'.psas-avatarbox img{display:block;width:80px;height:80px}',
		'.psas-links{position:absolute;right:0;bottom:0;display:flex;gap:7px}',
		'.psas-link{font-size:11pt;color:inherit;opacity:.7;text-decoration:none}',
		'.psas-link:hover{opacity:1}',
		'.psas-pop{position:absolute;top:100%;left:0;z-index:50;width:270px;margin-top:2px;padding:5px;background:#FDFDFD;border:1px solid #888;border-radius:4px;box-shadow:0 3px 8px rgba(0,0,0,.3);color:#000}',
		'.dark .psas-pop{background:#2A2A2A;border-color:#666;color:#DDD}',
		'.psas-pop-head{display:flex;gap:4px;margin-bottom:4px}',
		'.psas-pop-search{flex:1;min-width:0}',
		'.psas-pop-list{max-height:260px;overflow-y:auto;border-top:1px solid #DDD;border-bottom:1px solid #DDD}',
		'.dark .psas-pop-list{border-color:#444}',
		'.psas-item{padding:2px 4px;cursor:pointer;user-select:none;white-space:nowrap}',
		'.psas-item:hover{background:rgba(120,150,200,.18)}',
		'.psas-item img{vertical-align:middle}',
		'.psas-mark{display:inline-block;width:16px;text-align:center;font-weight:bold}',
		'.psas-item.inc .psas-mark{color:#2A8A2A}',
		'.psas-item.exc{color:#A33}',
		'.psas-item.exc .psas-mark{color:#C22}',
		'.psas-pop-hint{color:#777;font-size:8pt;margin-top:3px}',
		'.psas-more{color:#777;font-style:italic;padding:2px 4px}',
		'.psas-cat.hide{border-color:#B44;color:#A22;text-decoration:line-through}',
		'.psas-cat.must{border-color:#3A8A3A;color:#1F6B1F;font-weight:bold}',
		'.dark .psas-cat.hide{color:#F88}',
		'.dark .psas-cat.must{color:#8E8}',
		'.psas-chips{display:inline-flex;flex-wrap:wrap;gap:4px}',
		'.psas-chip.hide{border-color:#B44;color:#A22}',
		'.psas-chip.must{border-color:#3A8A3A;color:#1F6B1F;font-weight:bold}',
		'.dark .psas-chip.hide{color:#F88}',
		'.dark .psas-chip.must{color:#8E8}',
		'.psas-chip .fa-times{opacity:.6;margin-left:2px}',
		'.psas-stats{display:flex;flex-direction:column;gap:1px}',
		'.psas-srow{display:flex;align-items:center;gap:4px;height:18px}',
		'.psas-slbl{flex:0 0 26px;font-size:8pt;font-weight:bold}',
		'.psas-sval{flex:none;min-width:54px;display:flex;align-items:center;justify-content:flex-end;font-size:8pt;color:#888;white-space:nowrap}',
		'.psas-sval.on{color:inherit;font-weight:bold}',
		// --r is half a thumb's width: the track, fill and thumbs all use it, so
		// they line up. Selectors are long to beat Showdown's own slider styles
		// (including its :hover/:focus ones).
		'.psas-dual{--r:6px;position:relative;flex:1;min-width:60px;height:16px}',
		'.psas-dual::before{content:"";position:absolute;left:var(--r);right:var(--r);top:50%;margin-top:-1px;height:2px;border-radius:1px;background:#AAA}',
		'.dark .psas-dual::before{background:#777}',
		'.psas-dfill{position:absolute;top:50%;margin-top:-2px;height:4px;border-radius:2px;background:#4A7BB5}',
		'.psas-root .psas-dual input[type=range]{position:absolute;left:0;top:0;width:100%;height:100%;margin:0;padding:0;background:none;pointer-events:none;-webkit-appearance:none;-moz-appearance:none;appearance:none;outline:none}',
		'.psas-root .psas-dual input.top{z-index:3}',
		'.psas-root .psas-dual input[type=range]::-webkit-slider-runnable-track{width:100%;height:100%;background:none;border:0;box-shadow:none}',
		'.psas-root .psas-dual input[type=range]::-moz-range-track{height:100%;background:none;border:0;box-shadow:none}',
		// The circle is drawn as a background, so the thumb can be bigger than it looks on phones.
		'.psas-root .psas-dual input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;box-sizing:border-box;pointer-events:auto;width:calc(2 * var(--r));height:100%;margin:0;border:0;border-radius:0;box-shadow:none;background:radial-gradient(circle,#4A7BB5 4.5px,#FFF 5px,#FFF 5.5px,rgba(0,0,0,.35) 6px,transparent 6.5px);cursor:grab}',
		'.psas-root .psas-dual input[type=range]::-moz-range-thumb{box-sizing:border-box;pointer-events:auto;width:calc(2 * var(--r));height:100%;border:0;border-radius:0;box-shadow:none;background:radial-gradient(circle,#4A7BB5 4.5px,#FFF 5px,#FFF 5.5px,rgba(0,0,0,.35) 6px,transparent 6.5px);cursor:grab}',
		'.psas-root .psas-dual input[type=range]:hover::-webkit-slider-thumb,.psas-root .psas-dual input[type=range]:focus::-webkit-slider-thumb{background:radial-gradient(circle,#2F5F99 4.5px,#FFF 5px,#FFF 5.5px,rgba(0,0,0,.6) 6px,transparent 6.5px)}',
		'.psas-root .psas-dual input[type=range]:active::-webkit-slider-thumb{cursor:grabbing}',
		'.psas-bound{cursor:text;box-sizing:border-box;min-width:21px;padding:0 1px;border-radius:2px;text-align:right}',
		'.psas-bound[data-b="1"]{text-align:left}',
		'.psas-bound:hover{background:rgba(127,127,127,.25)}',
		// No spinner arrows: they would need a wider box, which squeezes the slider.
		'.psas-root .psas-boundin{width:28px;box-sizing:border-box;font-size:8pt;padding:0 2px;margin:0;height:16px;-moz-appearance:textfield;appearance:textfield}',
		'.psas-boundin::-webkit-inner-spin-button,.psas-boundin::-webkit-outer-spin-button{-webkit-appearance:none;margin:0}',
		'.psas-srow .psas-sreset{flex:none;box-sizing:border-box;width:18px;padding:0;text-align:center;font-size:8pt;line-height:14px}',
		'.psas-cols{display:flex;align-items:stretch;gap:8px}',
		'.psas-main{flex:1;min-width:0}',
		'.psas-statbox{position:relative;flex:0 0 206px;min-height:70px;border-left:1px solid #BBB;padding-left:8px}',
		'.dark .psas-statbox{border-color:#555}',
		'.psas-statbox-in{display:flex;flex-direction:column}',
		'.psas-statbox-head{flex:none;display:flex;align-items:center;gap:3px;margin:1px 0 3px 0}',
		// Narrow screens (phones): the base stats box goes under the filters.
		'.psas-narrow .psas-cols{flex-direction:column;gap:4px}',
		'.psas-narrow .psas-statbox{flex:none;min-height:0;border-left:0;border-top:1px solid #BBB;padding:3px 0 0 0}',
		'.dark .psas-narrow .psas-statbox{border-color:#555}',
		// Wider slider thumbs for fingers, but compact rows so the box stays short.
		'.psas-narrow .psas-dual{--r:12px;height:20px}',
		'.psas-narrow .psas-stats{gap:0}',
		'.psas-narrow .psas-statbox-head{margin:0 0 1px 0}',
		'.psas-narrow .psas-srow{height:20px;gap:6px}',
		'.psas-narrow .psas-bound{min-width:28px}',
		'.psas-root.psas-narrow .psas-boundin,.psas-narrow .psas-boundin.textbox{height:18px;width:40px;font-size:10pt;padding-top:0;padding-bottom:0}',
		'.psas-narrow .psas-srow .psas-sreset{width:auto;padding:1px 5px;line-height:normal}',
		'.psas-narrow .psas-sval{line-height:20px}',
		// Tabs on the first line; count and buttons on the second.
		'.psas-narrow .psas-tabs{flex-wrap:wrap}',
		'.psas-narrow .psas-spacer-tabs{flex:0 0 100%;height:0}',
		'.psas-narrow .psas-count{margin-right:auto}',
		// Info and help popups: anchor to the whole row so they stay on screen.
		'.psas-narrow .psas-tabs,.psas-narrow .psas-panel{position:relative}',
		'.psas-narrow .psas-infowrap{position:static}',
		'.psas-narrow .psas-infopop{max-width:100%;box-sizing:border-box;white-space:normal}',
		'.psas-statbox .button{padding:1px 4px;font-size:8pt}',
		'.psas-statbox select.button{padding:0 1px}',
		'.psas-val{width:46px}',
		'.psas-sxwrap{position:relative;flex:1;min-width:0;display:flex}',
		'.psas-sx{flex:1;min-width:0;width:auto}',
		'.psas-sxmark{position:absolute;top:0;bottom:0;left:0;right:0;z-index:2;pointer-events:none;overflow:hidden;display:flex;align-items:center;white-space:pre;color:transparent;box-sizing:border-box}',
		'.psas-sxmark u{text-decoration:underline wavy #D33;text-decoration-skip-ink:none}',
		'.psas-sxerrors{margin:2px 0 0 0;color:#B33;font-size:8pt}',
		'.dark .psas-sxerrors{color:#F88}',
		'.psas-sxerrors div{margin:1px 0}',
		'.psas-sxerrors code{background:rgba(127,127,127,.15);padding:0 3px;border-radius:2px}',
		'.psas-helppop{white-space:normal;width:330px;text-align:left}',
		'.psas-helppop table{border-collapse:collapse;margin:3px 0}',
		'.psas-helppop td{padding:2px 6px 2px 0;vertical-align:top}',
		// A thin line between keys, easier to read (the owner, 17 Dec 2026).
		'.psas-helppop tr + tr td{border-top:1px solid rgba(127,127,127,.3)}',
		'.psas-helppop td code{white-space:nowrap}',
		'.psas-empty{padding:10px 12px;color:#777}',
	].join('\n');

	function injectCSS() {
		if (document.getElementById('psas-style')) return;
		var style = document.createElement('style');
		style.id = 'psas-style';
		style.textContent = CSS;
		document.head.appendChild(style);
	}

	// The mounted panel. One at a time (the teambuilder shows one results area).
	var view = null; // { client, el, scroller, root, ctx, rows, rendered, openDD }

	function statLabel(stat, gen) {
		if (gen === 1 && stat === 'spa') return 'Spc';
		for (var i = 0; i < STATS.length; i++) if (STATS[i][0] === stat) return STATS[i][1];
		return stat;
	}

	// Full text of a dropdown's selection (used for the hover title).
	function ddLabel(key, title) {
		var g = state[key];
		var inc = keysWith(g.items, 1), exc = keysWith(g.items, -1);
		if (key === 'show') {
			return (g.mode === 'any' ? 'Show (+): Pokemon in ANY ticked category' : 'Show (=): Pokemon in ALL ticked categories') +
				(inc.length || exc.length ? '. ' + (inc.length ? 'Ticked: ' + inc.join(', ') + '. ' : '') + (exc.length ? 'Hidden: ' + exc.join(', ') + '.' : '') : '');
		}
		if (!inc.length && !exc.length) return title + ': any';
		var parts = [];
		if (inc.length) parts.push(inc.join(g.mode === 'any' ? ' or ' : ' + '));
		if (exc.length) parts.push('not ' + exc.join(', '));
		return title + ': ' + parts.join('; ');
	}
	function typeIcon(t) {
		return (window.Dex && Dex.getTypeIcon) ? Dex.getTypeIcon(t) : esc(t);
	}
	// Button text (HTML). Types show their icons. More than 2 selections get a
	// short label so the button never grows onto a new line (the owner, 17 Dec 2026).
	function ddButtonHTML(key, title) {
		var g = state[key];
		var inc = keysWith(g.items, 1), exc = keysWith(g.items, -1);
		var total = inc.length + exc.length;
		// The buttons have a fixed width (the owner, 17 Dec 2026: rows must not wrap),
		// so keep the text short; the hover title has the full list.
		// Show: the button is just the match mode, "=" for ALL, "+" for ANY
		// (the owner, 17 Dec 2026); the chips beside it list the choices.
		if (key === 'show') return g.mode === 'any' ? '<span class="psas-showmode"><i class="fa fa-plus"></i></span>' : '<span class="psas-showmode">=</span>';
		if (!total) return esc(title);
		if (key === 'types') {
			// 3+ types that must ALL match is impossible (a Pokemon has at most 2),
			// so show the "???" type icon then; otherwise a count.
			if (g.mode !== 'any' && inc.length > 2) return typeIcon('???');
			if (total > 2) return esc(title + ' (' + total + ')');
			var icons = inc.map(typeIcon).join(g.mode === 'any' ? ' / ' : ' ');
			if (exc.length) icons += (inc.length ? ' ' : '') + '\u2717' + exc.map(typeIcon).join(' ');
			return icons;
		}
		if (total === 1) return (exc.length ? '\u2717 ' + esc(exc[0]) : esc(inc[0]));
		return esc(title + ' (' + total + ')');
	}

	function catClass(v) { return v === -1 ? ' hide' : v === 1 ? ' must' : ''; }
	function catText(label, v) { return (v === -1 ? '\u2717 ' : v === 1 ? '! ' : '') + label; }

	// Slider limits: 0-255 for each stat (no base stat is higher), and the
	// lowest to highest BST in this format for BST.
	function statLimits(ctx, stat) {
		return stat === 'bst' ? [ctx.bstMin, ctx.bstMax] : [0, 255];
	}
	function statRange(ctx, stat) {
		var lim = statLimits(ctx, stat), r = state.ranges[stat] || [null, null];
		var lo = r[0] === null ? lim[0] : Math.max(lim[0], Math.min(lim[1], r[0]));
		var hi = r[1] === null ? lim[1] : Math.max(lim[0], Math.min(lim[1], r[1]));
		return { min: lim[0], max: lim[1], lo: Math.min(lo, hi), hi: Math.max(lo, hi), on: !!state.ranges[stat] };
	}
	function fillStyle(rg) {
		var span = (rg.max - rg.min) || 1;
		// Inset by half a thumb (--r), so the bar ends under the middle of the thumbs.
		return 'left:calc(var(--r) + (100% - 2 * var(--r)) * ' + ((rg.lo - rg.min) / span) + ');' +
			'right:calc(var(--r) + (100% - 2 * var(--r)) * ' + ((rg.max - rg.hi) / span) + ')';
	}
	// Where the thumbs overlap, the one with more room to move goes on top: the
	// low one in the upper half, the high one in the lower half.
	function lowOnTop(lo, rg) {
		return lo > (rg.min + rg.max) / 2;
	}
	function boundHTML(which, value) {
		return '<span class="psas-bound" data-b="' + which + '" title="Click to type the ' +
			(which ? 'highest' : 'lowest') + ' value">' + value + '</span>';
	}
	function statRowHTML(ctx, stat) {
		var rg = statRange(ctx, stat);
		var buf = '<div class="psas-srow" data-stat="' + stat + '">';
		buf += '<span class="psas-slbl">' + statLabel(stat, ctx.gen) + '</span>';
		buf += '<span class="psas-dual"><span class="psas-dfill" style="' + fillStyle(rg) + '"></span>';
		buf += '<input type="range" class="psas-rlo' + (lowOnTop(rg.lo, rg) ? ' top' : '') + '" min="' + rg.min + '" max="' + rg.max + '" step="1" value="' + rg.lo + '" aria-label="' + statLabel(stat, ctx.gen) + ' minimum" />';
		buf += '<input type="range" class="psas-rhi" min="' + rg.min + '" max="' + rg.max + '" step="1" value="' + rg.hi + '" aria-label="' + statLabel(stat, ctx.gen) + ' maximum" />';
		buf += '</span>';
		// Click a number to type an exact value (the owner, 17 Dec 2026).
		buf += '<span class="psas-sval' + (rg.on ? ' on' : '') + '">' +
			boundHTML(0, rg.lo) + '\u2013' + boundHTML(1, rg.hi) + '</span>';
		buf += '<button type="button" class="button psas-sreset" title="Reset this stat"><i class="fa fa-undo"></i></button>';
		buf += '</div>';
		return buf;
	}
	function renderStatRows(ctx) {
		var buf = '';
		for (var s = 0; s < STATS.length; s++) {
			if (ctx.gen === 1 && STATS[s][0] === 'spd') continue;
			buf += statRowHTML(ctx, STATS[s][0]);
		}
		return buf;
	}
	// Turns the sliders and sort buttons into the engine's stat rows.
	function syncStats() {
		var rows = [];
		for (var s = 0; s < STATS.length; s++) {
			var stat = STATS[s][0], rg = state.ranges[stat], so = state.statSort[stat] || 0;
			var first = rows.length;
			if (rg && rg[0] !== null) rows.push({ stat: stat, cmp: '>=', value: rg[0], sort: 0 });
			if (rg && rg[1] !== null) rows.push({ stat: stat, cmp: '<=', value: rg[1], sort: 0 });
			if (so) {
				if (rows.length > first) rows[first].sort = so;
				else rows.push({ stat: stat, cmp: '>=', value: '', sort: so });
			}
		}
		state.stats = rows;
	}
	// Reads one slider row after a drag and updates the state and the row.
	function onSlider(input) {
		var row = input.closest('.psas-srow'), stat = row.getAttribute('data-stat');
		var loIn = row.querySelector('.psas-rlo'), hiIn = row.querySelector('.psas-rhi');
		var lo = +loIn.value, hi = +hiIn.value;
		if (lo > hi) {
			if (input === loIn) { lo = hi; loIn.value = lo; } else { hi = lo; hiIn.value = hi; }
		}
		var lim = statLimits(view.ctx, stat);
		var nlo = lo <= lim[0] ? null : lo, nhi = hi >= lim[1] ? null : hi;
		if (nlo === null && nhi === null) delete state.ranges[stat];
		else state.ranges[stat] = [nlo, nhi];
		refreshStatRow(row);
	}
	// Updates a row in place to match the state. The row's elements are kept, so
	// a click or drag that has just started on one of them still works.
	function refreshStatRow(row) {
		var rg = statRange(view.ctx, row.getAttribute('data-stat'));
		var loIn = row.querySelector('.psas-rlo'), hiIn = row.querySelector('.psas-rhi');
		if (+loIn.value !== rg.lo) loIn.value = rg.lo;
		if (+hiIn.value !== rg.hi) hiIn.value = rg.hi;
		loIn.classList.toggle('top', lowOnTop(rg.lo, rg));
		row.querySelector('.psas-dfill').setAttribute('style', fillStyle(rg));
		var b = row.querySelectorAll('.psas-bound');
		for (var i = 0; i < b.length; i++) b[i].textContent = b[i].getAttribute('data-b') === '1' ? rg.hi : rg.lo;
		row.querySelector('.psas-sval').classList.toggle('on', rg.on);
	}
	// Sets one end of a stat's range from a typed number; the other end moves
	// with it if they would cross.
	function setBound(stat, which, value) {
		var lim = statLimits(view.ctx, stat), rg = statRange(view.ctx, stat);
		var v = Math.round(+value);
		if (value === '' || isNaN(v)) return;
		v = Math.max(lim[0], Math.min(lim[1], v));
		var lo = rg.lo, hi = rg.hi;
		if (which === 0) { lo = v; if (hi < lo) hi = lo; } else { hi = v; if (lo > hi) lo = hi; }
		var nlo = lo <= lim[0] ? null : lo, nhi = hi >= lim[1] ? null : hi;
		if (nlo === null && nhi === null) delete state.ranges[stat];
		else state.ranges[stat] = [nlo, nhi];
	}
	// Turns a clicked number into a small text box.
	function editBound(span) {
		var row = span.closest('.psas-srow'), stat = row.getAttribute('data-stat');
		var lim = statLimits(view.ctx, stat);
		var input = document.createElement('input');
		input.type = 'number';
		input.className = 'textbox psas-boundin';
		input.min = lim[0];
		input.max = lim[1];
		input.value = span.textContent;
		input.setAttribute('data-b', span.getAttribute('data-b'));
		span.parentNode.replaceChild(input, span);
		input.focus();
		input.select();
	}
	function finishBound(input, keep) {
		if (input.psasDone) return;
		input.psasDone = true;
		var row = input.closest('.psas-srow'), which = +input.getAttribute('data-b');
		if (keep) setBound(row.getAttribute('data-stat'), which, input.value);
		input.outerHTML = boundHTML(which, '');
		refreshStatRow(row);
		if (keep) runSearch();
	}

	function tierOptions(ctx, selected, anyLabel) {
		var buf = '<option value="">' + anyLabel + '</option>';
		for (var i = 0; i < ctx.tiers.length; i++) {
			var t = ctx.tiers[i];
			if (tierRank(t) >= 100) continue; // unranked tiers (Illegal, CAP...) can't be ranged
			if (EVO_TIERS[t]) continue;      // NFE / LC are Show buttons instead
			buf += '<option value="' + esc(t) + '"' + (selected === t ? ' selected' : '') + '>' + esc(t) + '</option>';
		}
		return buf;
	}

	function panelHTML(ctx) {
		var buf = '<div class="psas-root">';
		buf += '<div class="psas-tabs">';
		buf += '<button type="button" class="button psas-tab' + (state.tab === 'advanced' ? ' cur' : '') + '" data-tab="advanced">Advanced search</button>';
		buf += '<button type="button" class="button psas-tab' + (state.tab === 'syntax' ? ' cur' : '') + '" data-tab="syntax">Syntax search</button>';
		buf += '<span class="psas-spacer psas-spacer-tabs"></span><span class="psas-count"></span>';
		buf += '<button type="button" class="button psas-reset" title="Clear all filters"><i class="fa fa-undo"></i> Reset All</button>';
		// Copies the current tab's search as syntax.
		buf += '<button type="button" class="button psas-copysx" title="Copy as syntax"><i class="fa fa-clipboard"></i></button>';
		// Info button: project name, version and credits (moved here from the top bar,
		// where Showdown kept redrawing it away).
		buf += '<span class="psas-infowrap"><button type="button" class="button psas-info" title="Showdown Advanced Search ' + esc(VERSION) + '"><i class="fa fa-search"></i></button></span>';
		buf += '</div>';

		buf += '<div class="psas-panel psas-advanced"' + (state.tab !== 'advanced' ? ' style="display:none"' : '') + '>';
		// Two columns: filters on the left, a compact base stats box on the
		// right (experiment, the owner 17 Dec 2026).
		buf += '<div class="psas-cols"><div class="psas-main">';
		// name + dropdowns
		buf += '<div class="psas-line"><label class="psas-lbl">Name</label>';
		buf += '<input type="text" class="textbox psas-name" placeholder="part of a name" value="' + esc(state.name) + '" autocomplete="off" />';
		buf += '</div>';
		buf += '<div class="psas-line psas-nowrap"><label class="psas-lbl">Filters</label>';
		for (var d = 0; d < DROPDOWNS.length; d++) {
			var key = DROPDOWNS[d][0];
			if (key === 'abilities' && (ctx.gen < 3 || !ctx.abilities.length)) continue;
			var g = state[key];
			var active = keysWith(g.items, 1).length || keysWith(g.items, -1).length;
			buf += '<span class="psas-dd" data-dd="' + key + '">';
			buf += '<button type="button" class="button psas-dd-btn' + (active ? ' active' : '') + '" title="' + esc(ddLabel(key, DROPDOWNS[d][1])) + '">' + ddButtonHTML(key, DROPDOWNS[d][1]) + ' <i class="fa fa-caret-down"></i></button>';
			buf += '</span>';
		}
		buf += rowReset('filters') + '</div>';
		// categories: a dropdown (left-click = must be, right-click = hide), with
		// the chosen ones as buttons beside it; click a button to remove it
		// (experiment, the owner 17 Dec 2026).
		var showActive = keysWith(state.show.items, 1).length || keysWith(state.show.items, -1).length;
		buf += '<div class="psas-line psas-nowrap"><label class="psas-lbl">Show</label>';
		buf += '<span class="psas-dd psas-dd-show" data-dd="show">';
		buf += '<button type="button" class="button psas-dd-btn' + (showActive ? ' active' : '') + '" title="' + esc(ddLabel('show', 'Show')) + '">' + ddButtonHTML('show', 'Show') + ' <i class="fa fa-caret-down"></i></button>';
		buf += '</span><span class="psas-chips">' + chipsHTML() + '</span>';
		buf += rowReset('show') + '</div>';
		// tiers
		buf += '<div class="psas-line"><label class="psas-lbl">Tier</label>';
		buf += 'from <select class="button psas-tierbest">' + tierOptions(ctx, state.tierBest, 'highest') + '</select>';
		buf += ' to <select class="button psas-tierworst">' + tierOptions(ctx, state.tierWorst, 'lowest') + '</select>';
		buf += rowReset('tier') + '</div>';
		// Group by tier: its own line at the bottom, no row label (the owner, 17 Dec 2026).
		buf += '<div class="psas-line psas-groupline"><label><input type="checkbox" class="psas-group"' + (state.group ? ' checked' : '') + ' /> Group by tier</label></div>';
		buf += '</div>';
		// stats box: header (reset and + on the right) stays put; only the rows
		// underneath scroll, so adding stats doesn't push the list down.
		buf += '<div class="psas-statbox"><div class="psas-statbox-in">';
		buf += '<div class="psas-statbox-head"><b>Base stats</b><span class="psas-spacer"></span>';
		// Clears every stat at once: an eraser, so it doesn't look like the
		// per-stat reset buttons below it (the owner, 17 Dec 2026).
		buf += '<button type="button" class="button psas-rowreset" data-reset="stats" title="Reset all base stats"><i class="fa fa-eraser"></i></button>';
		buf += '</div>';
		buf += '<div class="psas-stats-scroll"><div class="psas-stats">' + renderStatRows(ctx) + '</div></div>';
		buf += '</div></div></div>';
		buf += '</div>';

		buf += '<div class="psas-panel psas-syntax"' + (state.tab !== 'syntax' ? ' style="display:none"' : '') + '>';
		buf += '<div class="psas-line psas-nowrap"><label class="psas-lbl">Query</label>';
		buf += '<span class="psas-sxwrap"><input type="text" class="textbox psas-sx" placeholder="e.g. t:psychic m:&quot;trick room&quot; sort:spa" value="' + esc(state.syntax) + '" autocomplete="off" spellcheck="false" />';
		buf += '<span class="psas-sxmark"></span></span>';
		buf += '<span class="psas-infowrap"><button type="button" class="button psas-sxhelp" title="Syntax help"><i class="fa fa-question"></i></button></span>';
		buf += '</div>';
		buf += '<div class="psas-sxerrors"></div>';
		// Same Group by tier setting as the Advanced tab (the owner, 17 Dec 2026).
		buf += '<div class="psas-line psas-groupline"><label><input type="checkbox" class="psas-group"' + (state.group ? ' checked' : '') + ' /> Group by tier</label></div>';
		buf += '</div>';

		buf += '<ul class="utilichart psas-results"></ul>';
		buf += '</div>';
		return buf;
	}

	// Small reset button for one row (or the base stats box).
	function rowReset(kind) {
		return '<button type="button" class="button psas-rowreset" data-reset="' + kind + '" title="Reset this row"><i class="fa fa-undo"></i></button>';
	}

	function chipsHTML() {
		var buf = '';
		var cats = allCategories();
		for (var c = 0; c < cats.length; c++) {
			var label = cats[c][1], v = state.show.items[label];
			if (!v) continue;
			buf += '<button type="button" class="button psas-chip' + catClass(v) + '" data-v="' + esc(label) + '" title="' +
				(v === 1 ? 'Only showing: ' : 'Hiding: ') + esc(label) + ' (click to remove)">' +
				(v === 1 ? '\u2713 ' : '\u2717 ') + esc(label) + '</button>';
		}
		return buf + '<button type="button" class="button psas-chipmore" style="display:none" title="More: open the Show list"></button>';
	}
	// Hide the chips that don't fit on the line and show "+N" instead.
	function fitChips() {
		var box = view && view.root.querySelector('.psas-chips');
		if (!box) return;
		var chips = box.querySelectorAll('.psas-chip'), more = box.querySelector('.psas-chipmore');
		for (var i = 0; i < chips.length; i++) chips[i].style.display = '';
		more.style.display = 'none';
		var hidden = 0;
		for (var j = chips.length - 1; j >= 0 && box.scrollWidth > box.clientWidth + 1; j--) {
			chips[j].style.display = 'none';
			hidden++;
			more.textContent = '+' + hidden;
			more.style.display = '';
		}
	}
	// Copy the Show dropdown (labels) into state.cats (keys) for the engine.
	function syncCats() {
		state.catMode = state.show.mode; // ALL (default) or ANY of the ticked categories
		state.cats = {};
		var cats = allCategories();
		for (var c = 0; c < cats.length; c++) {
			var v = state.show.items[cats[c][1]];
			if (v) state.cats[cats[c][0]] = v;
		}
	}

	function optionsFor(ctx, key) {
		if (key === 'show') return allCategories().map(function (c) { return c[1]; });
		if (key === 'types') return ctx.types;
		if (key === 'abilities') return ctx.abilities;
		return getMoveList(ctx);
	}

	var POP_LIMIT = 250;
	function renderPopList(pop, key) {
		var ctx = view.ctx;
		var g = state[key];
		var q = id(pop.querySelector('.psas-pop-search').value);
		var all = optionsFor(ctx, key);
		// selected items first, then the rest
		var chosen = [], rest = [];
		for (var i = 0; i < all.length; i++) {
			if (q && id(all[i]).indexOf(q) < 0) continue;
			(g.items[all[i]] ? chosen : rest).push(all[i]);
		}
		if (q) {
			// Best matches first, so Enter picks what you meant: "tailw" should
			// give Tailwind before Tail Whip.
			var spaced = q.length;
			var rank = function (v) {
				var lower = v.toLowerCase().replace(/[^a-z0-9 ]+/g, '');
				if (id(v) === q) return 0;
				if (lower.slice(0, spaced) === q) return 1;
				if (id(v).indexOf(q) === 0) return 2;
				if ((' ' + lower).indexOf(' ' + q) >= 0) return 3;
				return 4;
			};
			rest.sort(function (a, b) { return (rank(a) - rank(b)) || (a < b ? -1 : a > b ? 1 : 0); });
		}
		var list = chosen.concat(rest);
		var buf = '';
		var n = Math.min(list.length, POP_LIMIT);
		for (var j = 0; j < n; j++) {
			var v = list[j], st = g.items[v] || 0;
			buf += '<div class="psas-item' + (st === 1 ? ' inc' : st === -1 ? ' exc' : '') + '" data-v="' + esc(v) + '">';
			buf += '<span class="psas-mark">' + (st === 1 ? '\u2713' : st === -1 ? '\u2717' : '') + '</span>';
			if (key === 'types' && window.Dex && Dex.getTypeIcon) buf += Dex.getTypeIcon(v) + ' ';
			buf += esc(v) + '</div>';
		}
		if (list.length > n) buf += '<div class="psas-more">' + (list.length - n) + ' more, type to narrow down</div>';
		if (!list.length) buf += '<div class="psas-more">No matches</div>';
		pop.querySelector('.psas-pop-list').innerHTML = buf;
		pop.querySelector('.psas-mode').textContent = g.mode === 'any' ? 'Match ANY' : 'Match ALL';
		pop.querySelector('.psas-mode').title = g.mode === 'any' ?
			'Pokemon need at least one ticked item (click for ALL)' : 'Pokemon need every ticked item (click for ANY)';
	}

	function openDropdown(dd) {
		closeDropdown();
		var key = dd.getAttribute('data-dd');
		var pop = document.createElement('div');
		pop.className = 'psas-pop';
		pop.innerHTML = '<div class="psas-pop-head">' +
			'<input type="text" class="textbox psas-pop-search" placeholder="Filter list" autocomplete="off" />' +
			'<button type="button" class="button psas-mode"></button>' +
			'<button type="button" class="button psas-clear" title="Clear this filter">Clear</button></div>' +
			'<div class="psas-pop-list"></div>' +
			'<div class="psas-pop-hint">' + (key === 'show' ? 'Left-click: show only these \u2713.' : 'Left-click: include \u2713.') +
			' Right-click: exclude \u2717. Click again to clear.</div>' +
			// Custom flags live in the info popup's Settings; say so here (the owner).
			(key === 'show' ? '<div class="psas-pop-hint">Add your own flags or hide these in Settings, under the <i class="fa fa-search"></i> button at the top right.</div>' : '');
		dd.appendChild(pop);
		view.openDD = dd;
		// Keep the popup inside the results pane (it scrolls sideways otherwise).
		var pane = view.scroller.getBoundingClientRect();
		var box = pop.getBoundingClientRect();
		if (box.right > pane.right - 6) {
			pop.style.left = Math.min(0, pane.right - 6 - box.right) + 'px';
		}
		renderPopList(pop, key);
		pop.querySelector('.psas-pop-search').focus();
	}
	function closeDropdown() {
		if (!view || !view.openDD) return;
		var pop = view.openDD.querySelector('.psas-pop');
		if (pop) pop.parentNode.removeChild(pop);
		view.openDD = null;
	}

	function refreshDropdownButton(dd) {
		var key = dd.getAttribute('data-dd');
		var title = '';
		for (var i = 0; i < DROPDOWNS.length; i++) if (DROPDOWNS[i][0] === key) title = DROPDOWNS[i][1];
		if (key === 'show') title = 'Show';
		var g = state[key];
		var btn = dd.querySelector('.psas-dd-btn');
		btn.innerHTML = ddButtonHTML(key, title) + ' <i class="fa fa-caret-down"></i>';
		btn.title = ddLabel(key, title);
		btn.className = 'button psas-dd-btn' + ((keysWith(g.items, 1).length || keysWith(g.items, -1).length) ? ' active' : '');
	}

	// Left click toggles include, right click toggles exclude (the owner, 17 Dec 2026: no cycling in the dropdowns).
	function toggleItem(key, value, toExclude) {
		var items = state[key].items;
		var want = toExclude ? -1 : 1;
		if (items[value] === want) delete items[value];
		else items[value] = want;
	}

	function rowHTML(row, first, index) {
		if (row[0] === 'header') return '<li class="result"><h3>' + esc(row[1]) + '</h3></li>';
		return view.client.rowHTML(row, view.ctx.species[row[1]], first, index);
	}

	// Column headers like Showdown's own list. Click: sort (stats highest first,
	// names A-Z), again: reverse, third time: off.
	function sortRowHTML() {
		var c = state.colSort ? state.colSort.col : null;
		var gen = view.ctx.gen;
		function b(cls, col, label) {
			return '<button class="sortcol ' + cls + (c === col ? ' cur' : '') + '"' + (col ? ' data-sort="' + col + '"' : '') + '>' + label + '</button>';
		}
		var buf = '<li class="result psas-sortrow"><div class="sortrow">';
		buf += b('numsortcol', null, c ? 'Reset' : 'Sort: ');
		buf += b('pnamesortcol', 'name', 'Name');
		buf += b('typesortcol', 'type', 'Types');
		buf += b('abilitysortcol', 'ability', 'Abilities');
		buf += b('statsortcol', 'hp', 'HP') + b('statsortcol', 'atk', 'Atk') + b('statsortcol', 'def', 'Def');
		if (gen >= 2) buf += b('statsortcol', 'spa', 'SpA') + b('statsortcol', 'spd', 'SpD');
		else buf += b('statsortcol', 'spa', 'Spc');
		buf += b('statsortcol', 'spe', 'Spe') + b('statsortcol', 'bst', 'BST');
		buf += '</div></li>';
		return buf;
	}
	function toggleColSort(col) {
		var cs = state.colSort;
		if (!col) state.colSort = null;
		else if (!cs || cs.col !== col) state.colSort = { col: col, dir: 1 };
		else if (cs.dir === 1) cs.dir = -1;
		else state.colSort = null;
	}

	function renderMore() {
		if (!view || !view.rows) return;
		var ul = view.root.querySelector('.psas-results');
		var end = Math.min(view.rows.length, view.rendered + CHUNK);
		var buf = '';
		for (var i = view.rendered; i < end; i++) buf += rowHTML(view.rows[i], i === view.firstPokemon, i);
		ul.insertAdjacentHTML('beforeend', buf);
		view.rendered = end;
	}

	// Does the results box scroll by itself? On narrow screens (phones,
	// under 640px) Showdown scrolls the whole teambuilder room instead, so the
	// box grows with its content and its own scroll position never changes.
	function listScrolls() {
		var oy = window.getComputedStyle ? getComputedStyle(view.scroller).overflowY : 'scroll';
		return oy === 'scroll' || oy === 'auto';
	}
	// Is the end of the rendered list within ~600px of the visible area?
	function nearEnd() {
		var el = view.scroller;
		if (listScrolls()) return el.scrollTop + el.clientHeight > el.scrollHeight - 600;
		var ul = view.root.querySelector('.psas-results');
		return ul.getBoundingClientRect().bottom < (window.innerHeight || 800) + 600;
	}
	// Render rows only until the screen is filled; more come while scrolling.
	// (Before v0.2.2 this rendered every row on phones, because the "box is
	// not filled yet" check never became false there: the main phone slowdown.)
	function fillVisible() {
		var guard = 0;
		while (view.rendered < view.rows.length && nearEnd() && guard++ < 6) renderMore();
	}

	function runSearch() {
		if (!view) return;
		var t0 = performance.now();
		syncCats();
		syncStats();
		var q = state, ignored = 0;
		if (state.tab === 'syntax') {
			var parsed = parseSyntax(view.ctx, state.syntaxRun);
			view.sxParsed = parsed;
			q = syntaxQuery(view.ctx, parsed, state.group);
			if (state.colSort) q.colSort = state.colSort;
			// group: in the query wins over the checkbox; show that on the box.
			var sxGroup = view.root.querySelector('.psas-syntax .psas-group');
			if (sxGroup) {
				sxGroup.disabled = parsed.group !== null;
				sxGroup.checked = parsed.group !== null ? parsed.group : state.group;
				sxGroup.parentNode.title = parsed.group !== null ? 'Set by group: in the query' : '';
			}
			ignored = parsed.errors.length;
		}
		var res = runQuery(view.ctx, q);
		view.rows = view.client.rows(res.rows);
		view.rendered = 0;
		view.firstPokemon = -1;
		for (var i = 0; i < view.rows.length; i++) if (view.rows[i][0] === 'pokemon') { view.firstPokemon = i; break; }
		view.client.afterSearch();
		var ul = view.root.querySelector('.psas-results');
		ul.innerHTML = sortRowHTML() + (res.count ? '' : '<li class="psas-empty">No Pok\u00e9mon match these filters.</li>');
		renderMore();
		fillVisible();
		view.client.afterRender();
		var total = Object.keys(view.ctx.legal).length;
		var countEl = view.root.querySelector('.psas-count');
		countEl.classList.toggle('ignored', !!ignored); // smaller, so the row never wraps
		countEl.textContent = res.count + ' of ' + total + ' Pok\u00e9mon' +
			(ignored ? ' (' + ignored + (ignored === 1 ? ' term' : ' terms') + ' ignored)' : '');
		if (state.tab === 'syntax') drawSyntaxErrors();
		view.lastMs = Math.round(performance.now() - t0);
	}

	// Underlines bad terms in the Syntax box (an overlay with see-through text
	// on top of the input) and lists why under it. Only after Enter.
	function drawSyntaxErrors() {
		var input = view.root.querySelector('.psas-sx');
		var mark = view.root.querySelector('.psas-sxmark');
		var list = view.root.querySelector('.psas-sxerrors');
		if (!input || !mark || !list) return;
		var parsed = view.sxParsed;
		var errs = parsed && input.value === state.syntaxRun ? parsed.errors : [];
		var text = state.syntaxRun, html = '', at = 0;
		var sorted = errs.slice().sort(function (a, b) { return a.start - b.start; });
		for (var i = 0; i < sorted.length; i++) {
			var e = sorted[i];
			if (e.start < at) continue;
			html += esc(text.slice(at, e.start)) + '<u>' + esc(text.slice(e.start, e.end)) + '</u>';
			at = e.end;
		}
		html += esc(text.slice(at));
		var cs = window.getComputedStyle ? getComputedStyle(input) : null;
		if (cs) {
			mark.style.font = cs.font;
			mark.style.letterSpacing = cs.letterSpacing;
			mark.style.paddingLeft = (parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth)) + 'px';
		}
		mark.innerHTML = errs.length ? '<span style="margin-left:' + (-input.scrollLeft) + 'px">' + html + '</span>' : '';
		list.innerHTML = errs.map(function (e) {
			return '<div><code>' + esc(state.syntaxRun.slice(e.start, e.end)) + '</code> ' + esc(e.msg) + '</div>';
		}).join('');
	}
	function clearSyntaxMarks() {
		var mark = view && view.root.querySelector('.psas-sxmark');
		if (mark) mark.innerHTML = '';
	}

	function syntaxHelpHTML() {
		function row(a, b) { return '<tr><td>' + a + '</td><td>' + b + '</td></tr>'; }
		return '<p><strong>Syntax search</strong> \u2013 press Enter to search.</p><table>' +
			row('<code>t:fire</code>', 'type (or <code>type:</code>)') +
			row('<code>a:intimidate</code>', 'ability (or <code>ability:</code>)') +
			row('<code>m:"trick room"</code>', 'learns a move (or <code>move:</code>)') +
			row('<code>garch</code>, <code>n:garch</code>', 'name contains') +
			row('<code>is:canmega</code>', 'legendary, mythical, mega, canmega, nfe, lc, paradox, gmax, requireditem, regional, ultrabeast, restricted, sublegendary') +
			row('<code>egg:dragon</code>, <code>color:red</code>', 'egg group, colour') +
			row('<code>is:myflag</code>', 'one of your own flags (info button \u203a Settings)') +
			row('<code>gender:genderless</code>', 'male, female, genderless, mixed') +
			row('<code>regional-form:alola</code>', 'regional form (short: form:): alola, galar, hisui, paldea') +
			row('<code>required-item:"griseous core"</code>', 'needs this held item') +
			row('<code>gen:8</code>, <code>dex<=151</code>', 'generation, National Dex number') +
			row('<code>weight>=100</code>, <code>height<1</code>', 'weight in kg, height in m') +
			row('<code>tier:ou</code>, <code>tier>=uu</code>', 'exact tier, or UU and better (<code>tier<=ru</code>: RU and lower)') +
			row('<code>spe>=100</code>', 'base stat: hp atk def spa spd spe bst, with >= > = <= <') +
			row('<code>sort:spa,-spe</code>', 'sort, highest first; <code>-</code> for lowest first; also name, tier') +
			row('<code>group:none</code>', 'don\'t group by tier') +
			row('<code>-t:dark</code>, <code>not</code>', 'exclude') +
			row('<code>or</code>, <code>( )</code>', 'either; brackets group. A space means and.') +
			'</table><p>Example: <code>is:canmega t:psychic (m:tailwind or m:"trick room") sort:spa</code></p>';
	}

	// Trainer avatar 120 (Super Nerd) for the info popup.
	function avatarURL() {
		try {
			if (window.Dex && Dex.resolveAvatar) return Dex.resolveAvatar('120');
		} catch (err) {}
		return 'https://play.pokemonshowdown.com/sprites/trainers/supernerd.png';
	}

	function infoHTML() {
		return '<div class="psas-about">' +
			'<div class="psas-avatarbox"><img src="' + esc(avatarURL()) + '" alt="" width="80" height="80" /></div>' +
			'<div class="psas-abouttext"><p><strong>Showdown Advanced Search</strong></p>' +
			'<p>Version ' + esc(VERSION) + '</p><p>Created by rue.swarm</p>' +
			'<p><small>Adds an advanced Pok\u00e9mon search to the teambuilder.</small></p></div>' +
			'<span class="psas-links">' +
			'<a class="psas-link" href="https://github.com/Cxlys" target="_blank" rel="noopener noreferrer" title="GitHub"><i class="fa fa-github"></i></a></span></div>' +
			'<div class="psas-settings"><button type="button" class="button psas-settoggle"><i class="fa fa-caret-right"></i> Settings</button>' +
			'<div class="psas-setbody" style="display:none">' + settingsBodyHTML() + '</div></div>';
	}

	// Settings (collapsed until opened): which built-in Show flags appear, and
	// the user's own flags made from a syntax query.
	function settingsBodyHTML() {
		var buf = '';
		// Only clients that have their own search box above the list offer this.
		if (view && view.client.nativeBox) {
			buf += '<div class="psas-sethead">Showdown</div><div class="psas-setflags"><label><input type="checkbox" class="psas-setnative"' +
				(settings.nativeBox ? ' checked' : '') + ' /> Showdown\'s own search box above the list</label></div>';
		}
		buf += '<div class="psas-sethead">Built-in Show flags</div><div class="psas-setflags">';
		for (var c = 0; c < CATEGORIES.length; c++) {
			var k = CATEGORIES[c][0];
			buf += '<label><input type="checkbox" class="psas-setflag" data-k="' + k + '"' + (settings.hidden.indexOf(k) < 0 ? ' checked' : '') + ' /> ' + esc(CATEGORIES[c][1]) + '</label>';
		}
		buf += '</div><div class="psas-sethead">My flags <small>(made from a syntax query; also usable as <code>is:name</code>, <code>is:"two words"</code> or <code>is:two-words</code>)</small></div><div class="psas-mylist">';
		if (!settings.custom.length) buf += '<div class="psas-mynone">None yet.</div>';
		for (var f = 0; f < settings.custom.length; f++) {
			buf += '<div class="psas-myflag"><b>' + esc(settings.custom[f].name) + '</b> <code class="psas-mycopy" data-i="' + f + '" title="Click to copy: ' + esc(settings.custom[f].query) + '">' + esc(settings.custom[f].query) + '</code>' +
				'<button type="button" class="button psas-mydel" data-i="' + f + '" title="Delete this flag"><i class="fa fa-times"></i></button></div>';
		}
		buf += '</div><div class="psas-myadd"><input type="text" class="textbox psas-myname" maxlength="24" placeholder="Name" autocomplete="off" />' +
			'<input type="text" class="textbox psas-myquery" placeholder="Syntax, e.g. a:drought or a:drizzle" value="' + esc(state.syntaxRun || '') + '" autocomplete="off" spellcheck="false" />' +
			'<button type="button" class="button psas-myaddbtn">Add</button></div><div class="psas-myerr"></div>';
		return buf;
	}
	function refreshSettings(root) {
		var body = root.querySelector('.psas-setbody');
		if (body) body.innerHTML = settingsBodyHTML();
		if (view && view.ctx) view.ctx.custom = {};
		// Drop Show picks that are no longer in the list.
		var labels = allCategories().map(function (c) { return c[1]; });
		for (var lbl in state.show.items) if (labels.indexOf(lbl) < 0) delete state.show.items[lbl];
		var dd = root.querySelector('.psas-dd-show');
		if (dd) afterItemChange(dd); else runSearch();
	}
	// Adding a flag whose name is already one of yours warns first; Add or Enter
	// again (same name and query) replaces it (the owner, 17 Dec 2026).
	var pendingReplace = null;
	function addCustomFlag(root) {
		var name = root.querySelector('.psas-myname').value.trim();
		var query = root.querySelector('.psas-myquery').value.trim();
		var errBox = root.querySelector('.psas-myerr');
		var msg = '';
		var builtIn = CATEGORIES.some(function (c) { return id(c[0]) === id(name) || id(c[1]) === id(name); }) ||
			IS_VALUES.indexOf(id(name)) >= 0;
		var existing = -1;
		for (var i = 0; i < settings.custom.length; i++) if (id(settings.custom[i].name) === id(name)) existing = i;
		if (!id(name)) msg = 'Give the flag a name.';
		else if (builtIn) msg = 'That name is used by a built-in flag.';
		else if (!query) msg = 'Write a syntax query for it.';
		else {
			var parsed = parseSyntax(view.ctx, query);
			if (parsed.errors.length) msg = 'The query has a problem: ' + parsed.errors[0].msg;
			else if (!parsed.node) msg = 'The query needs at least one filter, not just sort: or group:.';
		}
		if (msg) { pendingReplace = null; errBox.textContent = msg; return; }
		if (existing >= 0) {
			var key = id(name) + '\n' + query;
			if (pendingReplace !== key) {
				pendingReplace = key;
				errBox.textContent = 'You already have a flag called "' + settings.custom[existing].name +
					'". Press Add or Enter again to replace it.';
				return;
			}
			settings.custom[existing] = { name: name, query: query };
		} else {
			settings.custom.push({ name: name, query: query });
		}
		pendingReplace = null;
		saveSettings();
		refreshSettings(root);
	}

	// btn is an icon button (its icon turns into a tick), or a function to call once copied.
	function copyText(text, btn) {
		function done() {
			if (typeof btn === 'function') { btn(); return; }
			var icon = btn.querySelector('i');
			icon.className = 'fa fa-check';
			setTimeout(function () { icon.className = 'fa fa-clipboard'; }, 1200);
		}
		// Older way, for when the clipboard API is missing or refused.
		function fallback() {
			var ta = document.createElement('textarea');
			ta.value = text;
			document.body.appendChild(ta);
			ta.select();
			try { if (document.execCommand('copy')) done(); } catch (err) {}
			document.body.removeChild(ta);
		}
		if (navigator.clipboard && navigator.clipboard.writeText) {
			navigator.clipboard.writeText(text).then(done, fallback);
			return;
		}
		fallback();
	}

	var timers = {};
	function debounce(name, fn, ms) {
		clearTimeout(timers[name]);
		timers[name] = setTimeout(fn, ms);
	}

	function bindPanel(root) {
		// Keep the underlines lined up when a long query scrolls in its box
		// (scroll events don't bubble, so listen in the capture phase).
		root.addEventListener('scroll', function (e) {
			if (!e.target.classList || !e.target.classList.contains('psas-sx')) return;
			var marked = root.querySelector('.psas-sxmark span');
			if (marked) marked.style.marginLeft = (-e.target.scrollLeft) + 'px';
		}, true);
		root.addEventListener('click', function (e) {
			var t = e.target;
			var el;
			if ((el = t.closest('.psas-sortrow .sortcol'))) {
				// Ours, not Showdown's: stop it reaching the site's own sort handler.
				e.preventDefault();
				e.stopPropagation();
				toggleColSort(el.getAttribute('data-sort'));
				runSearch();
				return;
			}
			if ((el = t.closest('.psas-item'))) {
				var key = el.closest('.psas-dd').getAttribute('data-dd');
				toggleItem(key, el.getAttribute('data-v'), false);
				afterItemChange(el.closest('.psas-dd'));
				return;
			}
			if ((el = t.closest('.psas-mode'))) {
				var dd = el.closest('.psas-dd'), g = state[dd.getAttribute('data-dd')];
				g.mode = g.mode === 'any' ? 'all' : 'any';
				afterItemChange(dd);
				return;
			}
			if ((el = t.closest('.psas-clear'))) {
				var dd2 = el.closest('.psas-dd');
				state[dd2.getAttribute('data-dd')].items = {};
				afterItemChange(dd2);
				return;
			}
			if ((el = t.closest('.psas-dd-btn'))) {
				var parent = el.closest('.psas-dd');
				if (view.openDD === parent) closeDropdown();
				else openDropdown(parent);
				return;
			}
			if (t.closest('.psas-pop')) return;
			if ((el = t.closest('.psas-tab'))) {
				state.tab = el.getAttribute('data-tab');
				var tabs = root.querySelectorAll('.psas-tab');
				for (var i = 0; i < tabs.length; i++) tabs[i].classList.toggle('cur', tabs[i] === el);
				root.querySelector('.psas-advanced').style.display = state.tab === 'advanced' ? '' : 'none';
				root.querySelector('.psas-syntax').style.display = state.tab === 'syntax' ? '' : 'none';
				runSearch();
				return;
			}
			if ((el = t.closest('.psas-rowreset'))) {
				var kind = el.getAttribute('data-reset');
				if (kind === 'stats') {
					state.ranges = {};
					state.statSort = {};
					rerenderStats();
					runSearch();
					return;
				}
				if (kind === 'filters') {
					for (var f = 0; f < DROPDOWNS.length; f++) state[DROPDOWNS[f][0]] = { mode: 'all', items: {} };
				} else if (kind === 'show') {
					state.show = { mode: 'all', items: {} };
				} else if (kind === 'tier') {
					state.tierBest = '';
					state.tierWorst = '';
				}
				remount();
				return;
			}
			if ((el = t.closest('.psas-sxhelp'))) {
				var hwrap = el.parentNode, hopen = hwrap.querySelector('.psas-infopop');
				if (hopen) { hwrap.removeChild(hopen); return; }
				var hpop = document.createElement('div');
				hpop.className = 'psas-infopop psas-helppop';
				hpop.innerHTML = syntaxHelpHTML();
				hwrap.appendChild(hpop);
				return;
			}
			if ((el = t.closest('.psas-copysx'))) {
				// Syntax tab: the text in the box. Advanced tab: its filters as syntax.
				syncCats();
				syncStats();
				var sxText = state.tab === 'syntax' ? root.querySelector('.psas-sx').value : stateToSyntax(state);
				copyText(sxText, el);
				return;
			}
			if ((el = t.closest('.psas-settoggle'))) {
				var sbody = el.parentNode.querySelector('.psas-setbody');
				var opening = sbody.style.display === 'none';
				sbody.style.display = opening ? '' : 'none';
				el.querySelector('i').className = 'fa fa-caret-' + (opening ? 'down' : 'right');
				return;
			}
			if (t.closest('.psas-myaddbtn')) { addCustomFlag(root); return; }
			// Click a custom flag's query to copy it; long ones are cut off on screen (the owner).
			if ((el = t.closest('.psas-mycopy'))) {
				var flag = settings.custom[+el.getAttribute('data-i')], codeEl = el;
				if (!flag) return;
				copyText(flag.query, function () {
					codeEl.textContent = 'Copied \u2713';
					codeEl.classList.add('copied');
					setTimeout(function () {
						codeEl.textContent = flag.query;
						codeEl.classList.remove('copied');
					}, 1200);
				});
				return;
			}
			if ((el = t.closest('.psas-mydel'))) {
				settings.custom.splice(+el.getAttribute('data-i'), 1);
				saveSettings();
				refreshSettings(root);
				return;
			}
			if ((el = t.closest('.psas-info'))) {
				var wrap = el.parentNode, open = wrap.querySelector('.psas-infopop');
				if (open) { wrap.removeChild(open); return; }
				var pop = document.createElement('div');
				pop.className = 'psas-infopop';
				pop.innerHTML = infoHTML();
				wrap.appendChild(pop);
				return;
			}
			if (t.closest('.psas-reset')) {
				var group = state.group, tab = state.tab;
				state = defaultState();
				state.group = group;
				state.tab = tab;
				remount();
				return;
			}
			if (t.closest('.psas-chipmore')) {
				openDropdown(root.querySelector('.psas-dd-show'));
				return;
			}
			if ((el = t.closest('.psas-chip'))) {
				delete state.show.items[el.getAttribute('data-v')];
				afterItemChange(root.querySelector('.psas-dd-show'));
				return;
			}
			if ((el = t.closest('.psas-cat'))) {
				var ck = el.getAttribute('data-cat');
				var cv = state.cats[ck] || 0;
				cv = cv === 0 ? -1 : cv === -1 ? 1 : 0;
				if (cv) state.cats[ck] = cv; else delete state.cats[ck];
				var label = '';
				var allc = allCategories();
				for (var c = 0; c < allc.length; c++) if (allc[c][0] === ck) label = allc[c][1];
				el.className = 'button psas-cat' + catClass(cv);
				el.textContent = catText(label, cv);
				runSearch();
				return;
			}
			var srow = t.closest('.psas-srow');
			if (srow) {
				var sStat = srow.getAttribute('data-stat');
				if (t.closest('.psas-sreset')) {
					delete state.ranges[sStat];
					refreshStatRow(srow);
					runSearch();
				} else if (t.closest('.psas-bound')) {
					editBound(t.closest('.psas-bound'));
				}
			}
		});
		root.addEventListener('contextmenu', function (e) {
			var el = e.target.closest('.psas-item');
			if (!el) return;
			e.preventDefault();
			toggleItem(el.closest('.psas-dd').getAttribute('data-dd'), el.getAttribute('data-v'), true);
			afterItemChange(el.closest('.psas-dd'));
		});
		root.addEventListener('input', function (e) {
			var t = e.target;
			if (t.classList.contains('psas-sx')) {
				state.syntax = t.value;
				clearSyntaxMarks();
			} else if (t.classList.contains('psas-name')) {
				state.name = t.value;
				debounce('search', runSearch, 120);
			} else if (t.classList.contains('psas-pop-search')) {
				var dd = t.closest('.psas-dd');
				renderPopList(dd.querySelector('.psas-pop'), dd.getAttribute('data-dd'));
			} else if (t.classList.contains('psas-rlo') || t.classList.contains('psas-rhi')) {
				onSlider(t); // moves the bar and numbers only; the search runs on release
			}
		});
		root.addEventListener('change', function (e) {
			var t = e.target;
			if (t.classList.contains('psas-rlo') || t.classList.contains('psas-rhi')) {
				// Fires when the handle is let go (or after arrow keys).
				onSlider(t);
				runSearch();
				return;
			}
			if (t.classList.contains('psas-setnative')) {
				settings.nativeBox = t.checked;
				saveSettings();
				if (view) view.client.nativeBox();
				return;
			}
			if (t.classList.contains('psas-setflag')) {
				var fk = t.getAttribute('data-k'), at = settings.hidden.indexOf(fk);
				if (t.checked && at >= 0) settings.hidden.splice(at, 1);
				if (!t.checked && at < 0) settings.hidden.push(fk);
				saveSettings();
				refreshSettings(root);
				return;
			}
			if (t.classList.contains('psas-tierbest')) {
				state.tierBest = t.value;
				runSearch();
			} else if (t.classList.contains('psas-tierworst')) {
				state.tierWorst = t.value;
				runSearch();
			} else if (t.classList.contains('psas-group')) {
				state.group = t.checked;
				// Keep the Advanced and Syntax tab checkboxes in step.
				var boxes = root.querySelectorAll('.psas-group');
				for (var gi = 0; gi < boxes.length; gi++) if (boxes[gi] !== t) boxes[gi].checked = t.checked;
				runSearch();
			}
		});
		// Pressing anywhere else applies an open number box. Touching a slider
		// doesn't move the focus by itself, so this can't rely on focusout alone.
		root.addEventListener('pointerdown', function (e) {
			var open = root.querySelector('.psas-boundin');
			if (open && e.target !== open) finishBound(open, true);
		});
		root.addEventListener('focusout', function (e) {
			if (e.target.classList && e.target.classList.contains('psas-boundin')) finishBound(e.target, true);
		});
		root.addEventListener('keydown', function (e) {
			if (e.target.classList.contains('psas-boundin') && (e.key === 'Enter' || e.key === 'Escape')) {
				e.preventDefault();
				e.stopPropagation();
				finishBound(e.target, e.key === 'Enter');
				return;
			}
			if (e.key === 'Escape' && view && view.openDD) {
				closeDropdown();
				e.stopPropagation();
				return;
			}
			// Enter in a dropdown's search box includes the top item that isn't ticked or crossed yet,
			// then clears the box so the next item can be typed.
			if (e.key === 'Enter' && e.target.classList.contains('psas-pop-search')) {
				e.preventDefault();
				e.stopPropagation();
				var top = e.target.closest('.psas-pop').querySelector('.psas-item:not(.inc):not(.exc)');
				if (!top) return;
				var ddEl = e.target.closest('.psas-dd');
				var ddKey = ddEl.getAttribute('data-dd');
				var v = top.getAttribute('data-v');
				if (state[ddKey].items[v] !== 1) state[ddKey].items[v] = 1;
				e.target.value = '';
				afterItemChange(ddEl);
				return;
			}
			if (e.key === 'Enter' && (e.target.classList.contains('psas-myname') || e.target.classList.contains('psas-myquery'))) {
				e.preventDefault();
				e.stopPropagation();
				addCustomFlag(root);
				return;
			}
			// Enter in the Syntax box runs the query (it never adds a Pokemon).
			if (e.key === 'Enter' && e.target.classList.contains('psas-sx')) {
				e.preventDefault();
				e.stopPropagation();
				state.syntax = state.syntaxRun = e.target.value;
				runSearch();
				return;
			}
			// Enter in our name box adds the first result, like the site's own box.
			if (e.key === 'Enter' && e.target.classList.contains('psas-name')) {
				e.preventDefault();
				var a = root.querySelector('.psas-results a[data-entry]');
				if (a) a.click();
			}
		});
	}

	function afterItemChange(dd) {
		var pop = dd.querySelector('.psas-pop');
		if (pop) renderPopList(pop, dd.getAttribute('data-dd'));
		refreshDropdownButton(dd);
		var chips = view.root.querySelector('.psas-chips');
		if (chips) chips.innerHTML = chipsHTML();
		fitChips();
		runSearch();
	}

	function rerenderStats() {
		view.root.querySelector('.psas-stats').innerHTML = renderStatRows(view.ctx);
	}

	// Close an open dropdown when clicking anywhere else.
	document.addEventListener('mousedown', function (e) {
		if (view && view.openDD && !view.openDD.contains(e.target)) closeDropdown();
		var pops = view ? view.root.querySelectorAll('.psas-infopop') : [];
		for (var i = 0; i < pops.length; i++) {
			if (!pops[i].parentNode.contains(e.target)) pops[i].parentNode.removeChild(pops[i]);
		}
	}, true);

	// Escape closes an open dropdown or popup wherever the focus is. (Clicking an
	// item takes the focus out of the panel, and the new client then treats
	// Escape as "close the whole editor".)
	window.addEventListener('keydown', function (e) {
		if (e.key !== 'Escape' || !view || !document.contains(view.root)) return;
		var pops = view.root.querySelectorAll('.psas-infopop');
		if (!view.openDD && !pops.length) return;
		closeDropdown();
		for (var i = 0; i < pops.length; i++) pops[i].parentNode.removeChild(pops[i]);
		e.preventDefault();
		e.stopImmediatePropagation();
	}, true);

	/*********************************************************
	 * 5. Hooks into Showdown's teambuilder
	 *********************************************************/

	// Shared by both clients below: window listeners and the panel width.

	// Window-level listeners for the current results box. Showdown makes a new
	// box each time the list reopens, so the old box's listeners are removed
	// first; otherwise they kept every old list in memory (about 1.3 MB each).
	var bound = null;
	function bindWindow(el) {
		if (bound && bound.el === el) return;
		if (bound) {
			window.removeEventListener('scroll', bound.scroll, { capture: true });
			window.removeEventListener('resize', bound.resize);
			if (bound.ro) bound.ro.disconnect();
			bound = null;
		}
		var onScroll = function (e) {
			if (!view || view.el !== el || !view.rows || view.rendered >= view.rows.length) return;
			// Ignore unrelated scrolling (chat, our own dropdown lists).
			if (e.target !== document && !e.target.contains(el)) return;
			fillVisible();
		};
		// Phones: the teambuilder room scrolls, not the results box. Scroll
		// events don't bubble, so listen in the capture phase to get both.
		window.addEventListener('scroll', onScroll, { passive: true, capture: true });
		// Only width changes matter. On phones the box grows taller with every
		// batch of rows, which used to re-run the layout code each time.
		// The window width counts too: under 640px the box is always 640px wide
		// and Showdown scales it to fit.
		var lastW = '';
		var box = view.scroller;
		var onResize = function () {
			if (!view || view.el !== el) return;
			var w = box.clientWidth + '/' + window.innerWidth;
			if (w === lastW) return;
			lastW = w;
			fitWidth();
		};
		var ro = null;
		if (window.ResizeObserver) { ro = new ResizeObserver(onResize); ro.observe(box); }
		window.addEventListener('resize', onResize);
		bound = { el: el, scroll: onScroll, resize: onResize, ro: ro };
	}

	// Fit the panel to the space the client gives it (see panelWidth), and
	// undo Showdown's phone scaling for the panel.
	function fitWidth() {
		if (!view) return;
		var left = view.root.getBoundingClientRect().left + 5; // panel margin
		// On phones (Showdown's narrow layout, under 640px) use the full width.
		var phone = (window.innerWidth || 1000) < 640;
		var limit = view.client.panelWidth(left, phone); // px, or 0 for no limit
		// There Showdown also shrinks the teambuilder (a 640px page scaled to the
		// screen), which makes our text tiny. Undo that for the panel only; the
		// results keep Showdown's own size.
		var scale = view.root.offsetWidth ? view.root.getBoundingClientRect().width / view.root.offsetWidth : 1;
		var zoom = phone && scale > 0 && scale < 0.99 ? String(view.client.phoneZoom(scale)) : '';
		var els = view.root.querySelectorAll('.psas-tabs, .psas-panel');
		for (var i = 0; i < els.length; i++) {
			els[i].style.maxWidth = limit ? limit + 'px' : '';
			els[i].style.zoom = zoom;
		}
		var panelW = view.root.querySelector('.psas-panel').getBoundingClientRect().width;
		view.root.classList.toggle('psas-narrow', phone || (panelW > 0 && panelW < 520));
		fitChips();
	}

	function remount() {
		if (view) view.client.remount();
	}

	/*********************************************************
	 * 5a. Old client (the current play.pokemonshowdown.com teambuilder).
	 * Everything that knows about TeambuilderRoom lives here. If Showdown
	 * drops this client, delete this section and its line in installAny().
	 *********************************************************/

	// What the shared code asks of a client: how to draw a row, extra rows,
	// hooks after a search, the panel's width limit, and how to redraw.
	function oldClient(room) {
		return {
			room: room,
			rowHTML: function (row, sp, first) {
				var attrs = '';
				var classes = [];
				if (room.curSet && id(room.curSet.species) === sp.id) classes.push('cur');
				if (first && state.name) classes.push('hover'); // lets Enter in the name boxes pick it
				if (classes.length) attrs = ' class="' + classes.join(' ') + '"';
				// Showdown's own row renderer: same columns, tier, icons and styling.
				return room.search.renderPokemonRow(sp, 0, 0, '', attrs);
			},
			rows: function (rows) { return rows; },
			afterSearch: function () {},
			afterRender: function () {},
			// Match the set box above the list (it used to stretch to the window
			// edge when the chat rooms are hidden). Phones use the full width.
			panelWidth: function (left, phone) {
				var ref = room.$('.teamchart .setchart')[0];
				var w = ref ? Math.floor(ref.getBoundingClientRect().right - left) : 0;
				return !phone && w > 300 ? w : 0;
			},
			remount: function () { mount(room); },
			// Phones: Showdown shrinks the whole teambuilder. Keep the panel at the
			// same size as the list (the owner found it far too big when it was
			// scaled back up to full size).
			phoneZoom: function () { return 1; },
		};
	}

	function prepareEngine(room) {
		var format = (room.curTeam && room.curTeam.format) || 'gen9';
		var engine = room.search.engine;
		if (!engine.typedSearch || engine.typedSearch.searchType !== 'pokemon' || engine.psasFormat !== format) {
			engine.setType('pokemon', format, '');
			engine.psasFormat = format;
		}
		return buildContext(engine.typedSearch, format);
	}

	function mount(room) {
		var el = room.$chart[0];
		var ctx = prepareEngine(room);
		closeDropdown();
		el.innerHTML = panelHTML(ctx);
		view = { client: oldClient(room), el: el, scroller: el, root: el.querySelector('.psas-root'), ctx: ctx, rows: null, rendered: 0, openDD: null };
		bindPanel(view.root);
		// Keyup already updates us via updateChart; this also catches paste and
		// autocomplete, which fire no keyup.
		var nativeInput = room.$('input[name=pokemon]')[0];
		if (nativeInput && !nativeInput.psasBound) {
			nativeInput.psasBound = true;
			nativeInput.addEventListener('input', function () {
				if (room.curChartType === 'pokemon') room.updateChart();
			});
		}
		bindWindow(el);
		fitWidth();
		fitChips();
		el.scrollTop = 0;
		runSearch();
	}

	// Called instead of Showdown's own Pokemon chart.
	function showPokemonChart(room, pokemonChanged) {
		var search = room.search;
		search.psasActive = true;
		search.renderingDone = true; // stop Showdown's lazy list from appending rows
		search.qName = room.curChartName;
		var nativeVal = room.$('input[name=pokemon]').val() || '';
		var el = room.$chart[0];
		var fresh = !view || view.el !== el || !el.querySelector('.psas-root') || pokemonChanged ||
			view.ctx.format !== ((room.curTeam && room.curTeam.format) || 'gen9');
		if (fresh) {
			// Typing in a new slot starts with an empty name; other filters persist.
			state.name = '';
			mount(room);
			view.nativeVal = nativeVal;
			return;
		}
		if (nativeVal !== view.nativeVal) {
			// Typing in Showdown's own Pokemon box drives our Name filter.
			view.nativeVal = nativeVal;
			state.name = nativeVal;
			var nameBox = view.root.querySelector('.psas-name');
			if (nameBox) nameBox.value = nativeVal;
			runSearch();
		}
	}

	function dataReady() {
		return window.BattlePokedex && window.BattleTeambuilderTable && window.BattleMovedex && window.DexSearch;
	}

	function install() {
		var TR = window.TeambuilderRoom, BS = window.BattleSearch;
		if (!TR || !BS || !TR.prototype.updateChart || TR.prototype.updateChart.psas) return false;
		injectCSS();

		var origFind = BS.prototype.find;
		BS.prototype.find = function () {
			if (this.psasActive) return false;
			return origFind.apply(this, arguments);
		};
		var origScroll = BS.prototype.updateScroll;
		BS.prototype.updateScroll = function () {
			if (this.psasActive) return;
			return origScroll.apply(this, arguments);
		};

		var origUpdateChart = TR.prototype.updateChart;
		var updateChart = function (pokemonChanged) {
			if (this.curChartType === 'pokemon' && this.search && this.$chart && dataReady() && !window.PSAS_DISABLED) {
				try {
					return showPokemonChart(this, pokemonChanged);
				} catch (err) {
					console.error(LOG, 'falling back to the normal list:', err);
				}
			}
			if (this.search && this.search.psasActive) {
				this.search.psasActive = false;
				this.search.qName = null; // force Showdown to redraw its own list
				if (view && view.el === (this.$chart && this.$chart[0])) view = null;
			}
			return origUpdateChart.apply(this, arguments);
		};
		updateChart.psas = true;
		TR.prototype.updateChart = updateChart;

		// Showdown sets the phone scale in show(), which can run after we mount.
		var origShow = TR.prototype.show;
		TR.prototype.show = function () {
			var ret = origShow.apply(this, arguments);
			try {
				if (view && view.client.room === this) fitWidth();
			} catch (err) {
				console.error(LOG, err);
			}
			return ret;
		};

		// Monotype/Monothreat: Showdown pre-filters the list to the team's type when
		// adding a Pokemon. Carry that over as a Type filter.
		var origAdd = TR.prototype.addPokemon;
		TR.prototype.addPokemon = function () {
			var ret = origAdd.apply(this, arguments);
			try {
				var f = this.search && this.search.engine && this.search.engine.filters;
				if (f && view && view.client.room === this) {
					var changed = false;
					for (var i = 0; i < f.length; i++) {
						if (f[i][0] === 'type' && state.types.items[f[i][1]] !== 1) {
							state.types.items[f[i][1]] = 1;
							changed = true;
						}
					}
					this.search.engine.filters = null;
					if (changed) remount();
				}
			} catch (err) {
				console.error(LOG, err);
			}
			return ret;
		};

		// If a teambuilder is already open on a Pokemon chart, redraw it.
		try {
			var tb = window.app && app.rooms && app.rooms.teambuilder;
			if (tb && tb.curChartType === 'pokemon' && tb.curSet) tb.updateChart(true);
		} catch (err) {}

		console.log(LOG, 'v' + VERSION + ' installed');
		return true;
	}

	/*********************************************************
	 * 5b. New client (the Preact one: /beta or the Settings switch).
	 * Its lists are drawn by PSSearchResults, which owns a <ul class="dexlist"> that Preact
	 * leaves alone (updateDOM fills it by hand). For the Pokemon list we draw our
	 * panel inside that <ul> instead, so Preact never meets an unknown node and
	 * the list's own click handler still adds the clicked Pokemon.
	 * Everything that knows about PSSearchResults lives here.
	 *********************************************************/

	function newClient(comp) {
		return {
			comp: comp,
			// Its own row renderer. The row number lets it mark the row the arrow
			// keys are on.
			rowHTML: function (row, sp, first, index) {
				return comp.renderPokemonRowHTML(index, row[1], 0, 0);
			},
			// Like the site's own list: the slot's current Pokemon goes on top until
			// a name is typed, so Enter or Tab in its box keeps that Pokemon.
			rows: function (rows) {
				var own = comp.props.search;
				var named = own.query || (state.tab === 'advanced' && state.name);
				return !named && own.prependResults ? own.prependResults.concat(rows) : rows;
			},
			// Enter in its search box picks search.results[selection], so give it
			// our list (same ['pokemon', id] / ['header', name] rows).
			afterSearch: function () {
				giveResults();
				comp.updateCurrentSet();
			},
			afterRender: function () { comp.updateSelection(); },
			// On a narrow screen the list is wider than what's visible.
			panelWidth: function () {
				var box = view.scroller; // comp.base is already null while the list closes
				return box.clientWidth < view.root.offsetWidth ? box.clientWidth - 10 : 0;
			},
			remount: function () { mountNew(comp); },
			// Show or hide the "Search species or filter by type..." box above the
			// list, per the Settings toggle (the owner, 17 Dec 2026).
			nativeBox: function () { applyNativeBox(comp); },
			// Phones: undo the list's shrinking for the panel (looks right here).
			phoneZoom: function (scale) { return 1 / scale; },
		};
	}
	// The box sits above the list, and the list is placed at a fixed distance
	// from the top. So when hiding the box, move the list up by the box's
	// height, so our panel fills the space (the owner, 17 Dec 2026).
	function nativeWrap(comp) {
		var prev = comp.base && comp.base.previousElementSibling;
		return prev && prev.querySelector('.searchboxwrapper');
	}
	function applyNativeBox(comp) {
		var wrap = nativeWrap(comp), base = comp.base;
		if (!wrap || !base) return;
		if (settings.nativeBox) { restoreNativeBox(comp); return; }
		if (wrap.style.display === 'none') return;
		// Showdown may have redrawn the box (a new, visible one): measure only once.
		if (!base.psasLifted) {
			var h = wrap.offsetHeight;
			var top = parseFloat(getComputedStyle(base).top) || 0;
			if (getComputedStyle(base).position === 'absolute' && h) base.style.top = Math.max(0, top - h) + 'px';
			base.psasLifted = true;
		}
		wrap.style.display = 'none';
	}
	function restoreNativeBox(comp) {
		var wrap = nativeWrap(comp), base = comp.base;
		if (wrap) wrap.style.display = '';
		if (base && base.psasLifted) {
			base.style.top = '';
			base.psasLifted = false;
		}
	}
	function prepareEngineNew(search) {
		var ts = search.typedSearch;
		return buildContext(ts, ts.format || 'gen9');
	}
	function mountNew(comp) {
		var ul = comp.base.querySelector('.dexlist');
		var ctx = prepareEngineNew(comp.props.search);
		closeDropdown();
		ul.classList.add('psas-dexlist');
		ul.innerHTML = panelHTML(ctx);
		view = { client: newClient(comp), el: ul, scroller: comp.base, root: ul.querySelector('.psas-root'), ctx: ctx, rows: null, rendered: 0, openDD: null };
		bindPanel(view.root);
		bindWindow(ul);
		fitWidth();
		fitChips();
		comp.base.scrollTop = 0;
		runSearch();
	}
	function unmountNew(comp) {
		restoreNativeBox(comp);
		var ul = comp.base && comp.base.querySelector('.dexlist.psas-dexlist');
		if (ul) {
			ul.classList.remove('psas-dexlist');
			ul.innerHTML = '';
		}
		if (view && view.client.comp === comp) {
			closeDropdown();
			view = null;
		}
	}
	function giveResults() {
		var search = view.client.comp.props.search;
		search.results = view.given = view.rows.slice();
		search.selection = Math.max(0, view.firstPokemon);
	}
	// Arrow keys in Showdown's boxes: bring the chosen row into view. (Its own
	// version assumes the list starts at the very top, where our panel is.)
	function scrollToSelection(comp) {
		var sel = comp.props.search.selection;
		while (view.rendered <= sel && view.rendered < view.rows.length) renderMore();
		comp.updateSelection();
		var li = view.root.querySelector('.psas-results li.result[value="' + sel + '"]');
		if (li) li.scrollIntoView({ block: 'nearest' });
	}
	// Called instead of PSSearchResults.updateDOM for the Pokemon list.
	function showNewChart(comp) {
		applyNativeBox(comp);
		var search = comp.props.search;
		var nativeVal = search.query || '';
		var ts = search.typedSearch;
		var fresh = !view || view.client.comp !== comp || !comp.base.contains(view.root) ||
			view.ctx.format !== (ts.format || 'gen9');
		if (fresh) {
			// The new client's own search box drives our Name filter.
			state.name = nativeVal;
			mountNew(comp);
			view.nativeVal = nativeVal;
			return;
		}
		if (nativeVal !== view.nativeVal) {
			view.nativeVal = nativeVal;
			state.name = nativeVal;
			var nameBox = view.root.querySelector('.psas-name');
			if (nameBox) nameBox.value = nativeVal;
			runSearch();
		} else if (search.results !== view.given) {
			// Showdown recomputed its own results (another slot, or a change to the
			// set); put ours back, with the right Pokemon marked.
			runSearch();
		}
	}
	function installNew() {
		var PSR = window.PSSearchResults;
		if (!PSR || !PSR.prototype || !PSR.prototype.updateDOM || PSR.prototype.updateDOM.psas) return false;
		injectCSS();
		var origUpdateDOM = PSR.prototype.updateDOM;
		var updateDOM = function () {
			var search = this.props && this.props.search;
			if (search && search.typedSearch && search.typedSearch.searchType === 'pokemon' && this.base &&
				window.BattlePokedex && window.BattleTeambuilderTable && window.BattleMovedex && !window.PSAS_DISABLED) {
				try {
					return showNewChart(this);
				} catch (err) {
					console.error(LOG, 'falling back to the normal list:', err);
				}
			}
			unmountNew(this);
			return origUpdateDOM.apply(this, arguments);
		};
		updateDOM.psas = true;
		PSR.prototype.updateDOM = updateDOM;
		var origScrollSelected = PSR.prototype.scrollSelectedResult;
		PSR.prototype.scrollSelectedResult = function () {
			if (view && view.client.comp === this && view.rows) return scrollToSelection(this);
			return origScrollSelected.apply(this, arguments);
		};
		console.log(LOG, 'v' + VERSION + ' installed (new client)');
		return true;
	}

	// Debug/console access, and the engine for the future syntax tab.
	window.PSAS = {
		version: VERSION,
		getState: function () { return state; },
		runQuery: runQuery,
		defaultState: defaultState,
		parseSyntax: parseSyntax,
		syntaxQuery: syntaxQuery,
		stateToSyntax: stateToSyntax,
		lastSearchMs: function () { return view && view.lastMs; },
	};

	// One script for both clients: whichever one this page has gets hooked.
	function installAny() { return install() || installNew(); }
	if (!installAny()) {
		var tries = 0;
		var timer = setInterval(function () {
			if (installAny() || ++tries > 240) clearInterval(timer);
		}, 500);
	}
})();
