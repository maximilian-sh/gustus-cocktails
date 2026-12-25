# Gustus Cocktails Database

The cocktail database behind the Gustus app: recipes, ingredients, stories and images, in English and German.

Everything is hand-edited JSON and PNG files in `data/`. A build script checks those files and compiles them into the bundle the app downloads.

## Structure

```
data/
  ingredients.json           Everything a person can own, and how recipes use it
  base/
    index.json               List of all cocktail IDs, in app order
    <id>.json                Recipe: ingredients, amounts, glass, method, tags
  translations/
    en/<id>.json             Name, tagline, instructions, ingredient names
    en/index.json            Cocktail names in one list
    de/...                   The same in German
  images/<id>.png            Cocktail images
  stories/                   Short articles: index.json, en/, de/, images/
schema/                      JSON schemas for the files above
scripts/
  validate.js                Checks files against the schemas
  build.js                   Checks the content as a whole and builds dist/
dist/                        Build output, not committed
```

Older versions of the app read `data/base` and `data/translations` directly. Adding fields there is safe. Do not rename or remove existing fields, cocktail IDs or ingredient IDs.

## Recipes: `data/base/<id>.json`

```json
{
    "id": "ginTonic",
    "image": "ginTonic.png",
    "ingredients": [
        { "name": "gin", "amount": 50, "unit": "ml" },
        { "name": "tonicWater", "amount": 150, "unit": "ml" },
        { "name": "limeWedge", "amount": 1, "unit": "piece", "optional": true }
    ],
    "glassType": "highball",
    "method": "built",
    "tags": {
        "flavorTags": ["bitter", "sour"],
        "spiritTags": ["gin"]
    }
}
```

| Field | Values |
| --- | --- |
| `ingredients[].name` | An ID from `data/ingredients.json` |
| `ingredients[].unit` | `ml`, `cl`, `dash`, `leaves`, `whole`, `piece`, `pinch` |
| `ingredients[].optional` | `true` for garnishes and anything else the drink can be made without. Leave it out otherwise |
| `glassType` | `highball`, `tumbler`, `martini`, `cocktailCoupe`, `hurricane`, `mug`, `wine` |
| `method` | `shaken`, `stirred`, `built`, `blended`, `muddled`. Must match the instructions |
| `flavorTags` | `fruity`, `sour`, `bitter`, `sweet`, `spicy` |
| `spiritTags` | `rum`, `vodka`, `gin`, `tequila`, `whiskey`, `virgin` |

`optional` decides what the app says a person can make. Lime wedges muddled into a Caipirinha are essential; a lime wedge on the rim of a Gin & Tonic is optional.

## Translations: `data/translations/<lang>/<id>.json`

```json
{
    "id": "ginTonic",
    "name": "Gin & Tonic",
    "tagline": "Made in a minute, bitter and cold to the last sip",
    "instructions": "1. Fill a highball glass with ice\n2. Add gin\n3. Top with tonic water",
    "ingredients": {
        "gin": "Gin",
        "tonicWater": "Tonic Water",
        "limeWedge": "Lime Wedge"
    }
}
```

- `tagline` is one short line shown under the name: about 60 characters at most, no full stop at the end. Say something true and specific about the drink. Write the German fresh instead of translating the English.
- `instructions` is one string of numbered steps separated by `\n`. English and German must have the same number of steps.
- `ingredients` maps ingredient IDs to names. Older app versions read it, so keep it filled in.

## Ingredients: `data/ingredients.json`

The file has two maps. An ID belongs in one of them, never both.

**`items`** are things a person owns and ticks off in the app's bar cabinet: a bottle of gin, limes, salt.

```json
"ryeWhiskey": { "category": "spirit", "name": { "en": "Rye whiskey", "de": "Rye Whiskey" }, "abv": 45, "alt": ["bourbonWhiskey"] }
```

| Field | Meaning |
| --- | --- |
| `category` | `spirit`, `liqueur`, `wine`, `bitters`, `mixer`, `juice`, `syrup`, `fresh`, `pantry` |
| `name` | What you would write on a shopping list |
| `abv` | Typical bottle strength in percent. Leave it out if there is no alcohol. The build uses it to estimate each drink's strength |
| `staple` | `true` only for what every household has or can make in two minutes: ice, sugar, salt, black pepper, simple syrup. The app assumes these are there and never asks for them |
| `pieceMl` | For fruit that recipes count in pieces: roughly how many ml of juice one piece gives. Only used for the strength estimate |
| `alt` | Items a bartender would accept as a substitute. It works in one direction, so list the swap on both items if it goes both ways |

**`ingredients`** are for recipes that use an item in a particular form. Lime juice and lime wedges both come from limes:

```json
"limeJuice": { "item": "lime", "name": { "en": "Fresh lime juice", "de": "Frischer Limettensaft" } }
```

Here `name` is how it reads in a recipe, next to an amount.

## Stories: `data/stories/<lang>/<id>.json`

A story is a short article that links a few drinks. Its ID is listed in `data/stories/index.json`, and there is one file per language with the same name.

```json
{
    "title": "The Highball",
    "content": "First paragraph.\n\nSecond paragraph.",
    "author": "Maximilian Kallina",
    "date": "2026-12-24",
    "linkedDrinks": ["ginTonic", "paloma"]
}
```

- `content` is plain text. Paragraphs are separated by an empty line (`\n\n`).
- `linkedDrinks`, `author`, `date` and `image` must be the same in both languages. Every linked drink must exist.
- `image` is optional: the file name of a photograph in `data/stories/images/` (JPEG or PNG, landscape, at least 1600 pixels wide). Without it the app heads the story with the pictures of its linked drinks, the first one in front, so put the drink the story is most about first. A story without an image needs at least one linked drink.

Older versions of the app read these files directly. Adding fields is safe. Do not rename or remove existing fields or story IDs.

## Adding a cocktail

1. Pick an ID in camelCase, such as `moscowMule`. Use it for every file name.
2. Create `data/base/<id>.json` and add the ID to `data/base/index.json`.
3. Add any new ingredients to `data/ingredients.json`. Check first whether the item already exists.
4. Create `data/translations/en/<id>.json` and `data/translations/de/<id>.json`, and add the name to `index.json` in both folders.
5. Add the image as `data/images/<id>.png`.
6. Run `npm run validate` and fix what it reports.
7. Open a pull request.

## Image guidelines

- Photoreal render of the finished drink in its glass
- Transparent background
- PNG, portrait, 720×1321 pixels for new images (most existing files are cropped closer to the glass and vary in size)
- Named after the cocktail ID, such as `moscowMule.png`

The build makes the smaller WebP versions the app uses, so commit only the PNG.

## Commands

You need Node.js 22.

```bash
npm install         # once
npm run validate    # check everything, write nothing
npm run build       # check everything, then write dist/
```

`npm run validate` checks each file against its schema, then checks that the content fits together: every ingredient is known, both languages are complete, step counts match and images exist. Some fields, such as `method` and `tagline`, are optional in the schemas but required by this second check.

## What gets published

Every pull request is validated. Every push to `main` is validated, built and deployed to GitHub Pages under `/v2/`:

```
v2/manifest.json              Names the current catalog; the only file the app polls
v2/catalog.<hash>.json        All recipes, ingredients and stories in both languages
v2/img/<id>.<hash>.webp       Full-size image
v2/img/<id>.<hash>.t.webp     Thumbnail
```

Every file except `manifest.json` has a hash of its content in its name. A changed file gets a new name and an unchanged one keeps its name, so the app only downloads what changed.

The build also estimates each drink's strength from the amounts, the `abv` of the items and typical dilution for the `method`. If a value looks wrong, check those first. Ingredients counted in pieces add no volume to the estimate.

## License

This database is licensed under [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/). You are free to use, share, and adapt the content for non-commercial purposes with attribution.

For commercial licensing, contact [mail@maximilian.sh](mailto:mail@maximilian.sh).
