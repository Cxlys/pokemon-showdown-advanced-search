# Advanced Search for Pokémon Showdown

This project is an attempt at creating a more seamless search engine for Pokémon Showdown using filters and syntax-based searching, inspired by syntax-based search systems like Magic: The Gathering's fan-made Scryfall.

<img width="517" height="315" alt="image showing the advanced search layout" src="https://github.com/user-attachments/assets/ca3f21c8-96c7-4036-9db7-bdc0e6f255e9" />

## Declaration of AI Usage

I'd like to take the start of this project to declare that this project was heavily developed using AI, notably Claude Opus 5.5. Most code, including HTML/CSS and logic written in JavaScript was written by Claude with my oversight. Claude was also used in order to help make the syntax for the tool, and for debugging memory issues.

Besides this, all ideas used in this project are mine, including the search functionality, filters, logical UI design and the syntax-based system. I also assisted in keeping Claude in check, mostly to make sure it was staying on the right path and not adding features and bloat that it should not be.

Either way, this project is heavily vibe-coded, but all AI coding efforts went towards logic and UI via CSS. No art was generated for this project, nor any music or any other human-subjective media. All icons were part of the Font Awesome pack, and any avatars used were included in the Pokémon Showdown pack.

## How it works

When Pokémon Showdown is launched, it sends a set of files to the browser to provide it with the information it needs to run on the client-side. For this case, we use the two files `pokedex.js` and `teambuilder-tables.js`, which represent the list of Pokémon and their legality in each of Pokémon Showdown's formats respectively.

This application intercepts these files (or, less intercepts them and more reads them) and uses them to create its own search functionality, removing Pokémon Showdown's search in favour of ours. 

## What it does

The application includes multiple improved ways to search the list of legal Pokémon that were already there before. For example:
- **Types**: You can select one or more types to search from. This may be searched in an ANY or an ALL fashion. ANY searches for any Pokémon that match one or more of the described criteria, whereas ALL matches **every** criterion.
- **Abilities**: Similar to types, you can select one or more abilities to search from, and they may also be searched in an ANY or ALL fashion.
- **Moves**: Same as above, where you can use ANY or ALL to search for Pokémon that have a certain move or a set of moves.

<img width="521" height="363" alt="image showing a test search involving either a bug or a water type with adaptability" src="https://github.com/user-attachments/assets/7e3ca500-64db-4407-a2ef-4e2cc0bab838" />

Furthermore, we also include some new ways to search the list, including:
- **Show tags**: Show tags allow for you to include or exclude certain Pokémon that have specific traits. For example, excluding the Mega trait makes sure that no Mega Pokémon will appear in your search (e.g. searching for a Pokémon that is Grass and Fire type but not Mega will give you regular Scovillain).
- **Tier searching**: Tier search allows you to search for Pokémon greater than or less than a certain tier. For example, you can search for only Pokémon above a certain tier (i.e. all Pokémon above RU), or a range (e.g. all Pokémon that are above RU, but below Ubers).
- **Base stat bounding**: Base stat bounding allows you to set a lower and upper bound for each stat a Pokémon can have. For example, you may want to search for Pokémon with a base SPE below 40, and a SPATK above 120. This search criteria will get you Pokémon like Hatterene, Mega Abomasnow and Drampa.

<img width="518" height="236" alt="image showing a test search involving a pokemon that is legendary and can mega evolve, but must have over 92 speed" src="https://github.com/user-attachments/assets/e9d1d7f6-2d07-4edc-bbec-bd4fed668ab5" />

Finally, the crème de la crème: syntax-based searching. This is based on Scryfall's syntax system, which allows for you to use human written syntax to search for Pokémon in a more advanced manner. 
- For example, `t:fire` searches for only Pokémon that are Fire type. `-t:water` searches only for Pokémon that are NOT Water type.
- `a:drizzle or a:drought` searches for Pokémon that have **either** the ability Drought or the ability Drizzle.
- `(m:"trick room" and spe<=40) or (m:"tailwind" and (a:prankster or spe>=120))` searches for Pokémon that either have the move Trick Room and are below 40 base SPE, or have the move Tailwind and either the ability Prankster or a SPE stat over 120.
- `(t:bug or t:water) and t:fire` searches for Pokémon that are dual Bug/Fire or Water/Fire type, demonstrating the use of ANY searches and ALL at the same time.

<img width="525" height="311" alt="image including the syntax-based search mentioned prior" src="https://github.com/user-attachments/assets/d7603ccf-18ae-4bf3-b58c-bbe8c7f871ea" />

The list goes on. The syntax-based search allows for a sophisticated way of searching the database for any Pokémon you need for your team, whether you need a Grass-type with Trick Room and Aura Sphere or a Tailwind user that gets Quick Guard and has a speed tier higher than Incineroar.

With the syntax-based searching, another thing you can do is to create **custom Show tags for your own client**. I've included a list of preset tags that come with the application, including whether or not a Pokémon is a Mega, a Legendary, a Mythical or an NFE. However, I understand that this can sometimes be insufficient. As such, not only do you have the ability to turn each of these off, but you can also create your own custom tags.

For example, you can create a Show tag called 'Weather Setter' that includes the following syntax: 
```
(a:drought or a:drizzle or a:"sand stream" or a:"snow warning" or a:"delta stream" or a:"desolate land" or a:"primordial sea") or ((a:prankster or spe>=110) and (m:"rain dance" or m:"sandstorm" or m:"sunny day" or m:"snowscape")) or m:"chilly reception"
```

...which will search for all Pokémon that meet that criteria, and if you want to re-use that syntax, you can simply use it in the Show dropdown in the Advanced search menu, or call it using `is:"weather setter"` (or `is:weather-setter`).

<img width="517" height="326" alt="image including a search using a custom weather setters tag, that searches for all pokemon with a weather setting ability (i.e. drought)" src="https://github.com/user-attachments/assets/ee5aa5c9-9784-4ae3-b329-c57f9f3d6e18" />

Finally, with the syntax-based searching, this also allows you to **export and save your searches**. There is a button that allows you to copy to clipboard your Advanced Search, which can be re-used later or turned into a custom Show tag.

If you'd like to learn how to write the syntax-based searches, there is a ? icon to the right of the textbox which explains each tag and how to use it.

## Compatibility

This project has been tested on Google Chrome (159.0.8154.59, if that matters) and on Firefox Android with no issues. Please let me know if you have any issues on your browser and I'll be happy to work on it. iOS Safari is currently untested.

It should work on both the old and new clients. In the new client, if you want to remove Showdown's own filters, you can do this in the Settings menu, under the magnifying glass icon.

## Install

### Desktop (Chrome, Edge, Firefox)
1. Install the [Tampermonkey](https://www.tampermonkey.net/) extension.
2. In Chrome or Edge, open the extension's details and turn on **Allow user scripts** (on older versions, enable Developer mode in `chrome://extensions` instead).
3. Open [the script](https://gist.githubusercontent.com/Cxlys/d050fb551752967102db71c5262be77e/raw/showdown-advanced-search.user.js). Tampermonkey shows an install page, so click **Install**.
4. Open or reload [Pokémon Showdown](https://play.pokemonshowdown.com), go to the Teambuilder and pick a Pokémon slot. The advanced search panel appears above the list.

### Mobile
1. Use a browser that supports extensions, such as Microsoft Edge, Firefox, or Safari (untested) with the Tampermonkey app on iOS.
2. Install Tampermonkey, then open [the script](https://gist.githubusercontent.com/Cxlys/d050fb551752967102db71c5262be77e/raw/showdown-advanced-search.user.js) and tap **Install**.

### Updating
Tampermonkey checks for updates automatically. To update straight away, open the Tampermonkey menu and choose **Check for userscript updates**, then reload Showdown.

### Manual install
If the install page doesn't appear, copy the script's contents, open the Tampermonkey Dashboard, click **+** (Create a new script), paste over the template and save.

## Planned Additional Features
I'm happy with how it is currently, however, I'm more than happy to be proven wrong. 
- One thing I had thought about adding is experimental features like Pikalytics rankings, so you can search for only Pokémon that are lower than 5% usage, for example. However, that would involve introducing a new endpoint to the project, so I don't want to do this just yet.
- Another thing I thought about is 'resists' and 'weak to' flags, however, this can be effectively done using syntax, so I haven't implemented this for now.
- Finally, I also thought about implementation with the damage calculator, perhaps allowing for searches where you can look for a Pokémon that lives a certain hit (i.e. Kingambit's Sucker Punch with Black Glasses). However, there are a few things that make this complex (i.e. EVs, IVs \[in older formats\], extra endpoints) so I haven't done this just yet.

## Credits
- **[Pokémon Showdown](https://github.com/smogon/pokemon-showdown-client)** by Guangcong Luo and contributors. This script builds on Showdown's client and its data (Pokédex, learnsets and teambuilder tables).
- **[Smogon](https://www.smogon.com/)** for the tiers and formats used throughout.
- **[Tampermonkey](https://www.tampermonkey.net/)** for running the script.

Pokémon and all related names are trademarks of Nintendo, Game Freak and The Pokémon Company. This project is unofficial and not affiliated with or endorsed by Smogon, Pokémon Showdown or The Pokémon Company.

## License
Released under the [MIT License](LICENSE). You're free to use, modify and share it, as long as the copyright notice is kept.
