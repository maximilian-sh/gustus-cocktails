#!/usr/bin/env node
/**
 * Compiles the human-edited sources in /data into the published content
 * bundle the app syncs from:
 *
 *   dist/v2/manifest.json            tiny, the only file the app polls
 *   dist/v2/catalog.<hash>.json      everything textual, both languages
 *   dist/v2/img/<id>.<hash>.webp     full-size image
 *   dist/v2/img/<id>.<hash>.t.webp   thumbnail
 *
 * Every file except manifest.json carries a content hash in its name, so it
 * never changes once published: the app can keep it forever and only ever
 * downloads names it has not seen.
 *
 *   node scripts/build.js            build dist/
 *   node scripts/build.js --check    validate the sources only, write nothing
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const DATA = path.join(ROOT, "data");
const SCHEMA = 2;
const OUT = path.join(ROOT, "dist", `v${SCHEMA}`);
const CHECK_ONLY = process.argv.includes("--check");

// Bump when the image settings below change, so every image gets a new name.
const IMAGE_PIPELINE = "1";
const COCKTAIL_SIZES = { full: { height: 1200, quality: 84 }, thumb: { height: 520, quality: 80 } };
const STORY_SIZES = { full: { width: 1600, quality: 80 }, thumb: { width: 720, quality: 76 } };

const LANGS = ["en", "de"];
const CATEGORIES = ["spirit", "liqueur", "wine", "bitters", "mixer", "juice", "syrup", "fresh", "pantry"];
const METHODS = ["shaken", "stirred", "built", "blended", "muddled"];
// Water an average drink of this method picks up from ice, as a share of its liquid volume.
const DILUTION = { shaken: 0.25, stirred: 0.2, built: 0.1, blended: 0.35, muddled: 0.15 };

const errors = [];
const fail = (msg) => errors.push(msg);
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

function bothLangs(value, where) {
    if (!value || typeof value !== "object") return fail(`${where}: needs { en, de }`);
    for (const lang of LANGS) {
        if (typeof value[lang] !== "string" || !value[lang].trim()) fail(`${where}: missing "${lang}"`);
    }
}

// "1. Do this\n2. Do that" -> ["Do this", "Do that"]
function parseSteps(text) {
    return String(text || "")
        .split(/\r?\n/)
        .map((line) => line.trim().replace(/^(\d+[.)]|Step\s+\d+:)\s*/i, ""))
        .filter(Boolean);
}

function loadRegistry() {
    const file = path.join(DATA, "ingredients.json");
    if (!fs.existsSync(file)) {
        fail("data/ingredients.json is missing");
        return { items: {}, ingredients: {} };
    }
    const registry = readJson(file);
    const items = registry.items || {};
    const ingredients = registry.ingredients || {};

    for (const [id, item] of Object.entries(items)) {
        const where = `ingredients.json items.${id}`;
        if (!CATEGORIES.includes(item.category)) fail(`${where}: category must be one of ${CATEGORIES.join(", ")}`);
        bothLangs(item.name, `${where}.name`);
        for (const alt of item.alt || []) {
            if (!items[alt]) fail(`${where}: alt "${alt}" is not an item`);
        }
        if (item.abv !== undefined && !(item.abv >= 0 && item.abv <= 100)) fail(`${where}: abv must be 0-100`);
        if (item.pieceMl !== undefined && !(item.pieceMl > 0)) fail(`${where}: pieceMl must be a positive number`);
    }
    for (const [id, ing] of Object.entries(ingredients)) {
        const where = `ingredients.json ingredients.${id}`;
        if (items[id]) fail(`${where}: also listed under items, keep it in one place`);
        if (!items[ing.item]) fail(`${where}: item "${ing.item}" is not an item`);
        bothLangs(ing.name, `${where}.name`);
    }
    return { items, ingredients };
}

function loadCocktails(registry) {
    const index = readJson(path.join(DATA, "base", "index.json")).cocktails;
    const cocktails = [];

    for (const id of index) {
        const where = `cocktail ${id}`;
        const baseFile = path.join(DATA, "base", `${id}.json`);
        if (!fs.existsSync(baseFile)) {
            fail(`${where}: listed in base/index.json but data/base/${id}.json is missing`);
            continue;
        }
        const base = readJson(baseFile);
        const tr = {};
        for (const lang of LANGS) {
            const file = path.join(DATA, "translations", lang, `${id}.json`);
            tr[lang] = fs.existsSync(file) ? readJson(file) : {};
            if (!tr[lang].name) fail(`${where}: no ${lang} translation`);
        }

        if (!METHODS.includes(base.method)) fail(`${where}: method must be one of ${METHODS.join(", ")}`);

        const ingredients = (base.ingredients || []).map((ing) => {
            const known = registry.items[ing.name] || registry.ingredients[ing.name];
            if (!known) fail(`${where}: ingredient "${ing.name}" is not in data/ingredients.json`);
            const entry = { id: ing.name, amount: ing.amount, unit: ing.unit };
            if (ing.optional) entry.optional = true;
            return entry;
        });
        if (ingredients.length && ingredients.every((ing) => ing.optional)) fail(`${where}: every ingredient is optional`);

        const steps = {};
        for (const lang of LANGS) steps[lang] = parseSteps(tr[lang].instructions);
        if (steps.en.length !== steps.de.length) fail(`${where}: ${steps.en.length} steps in en, ${steps.de.length} in de`);

        const tagline = {};
        for (const lang of LANGS) tagline[lang] = tr[lang].tagline || "";
        bothLangs(tagline, `${where} tagline`);

        cocktails.push({
            id,
            name: { en: tr.en.name, de: tr.de.name },
            tagline,
            image: base.image || null,
            glass: base.glassType,
            method: base.method,
            abv: estimateAbv(base, registry),
            flavors: base.tags?.flavorTags || [],
            spirits: base.tags?.spiritTags || [],
            ingredients,
            steps,
        });
    }

    const onDisk = fs
        .readdirSync(path.join(DATA, "base"))
        .filter((f) => f.endsWith(".json") && f !== "index.json")
        .map((f) => f.slice(0, -5));
    for (const id of onDisk) {
        if (!index.includes(id)) fail(`data/base/${id}.json exists but is not listed in base/index.json`);
    }
    return cocktails;
}

// Alcohol by volume of the finished drink, from the registry's bottle strengths.
function estimateAbv(base, registry) {
    let volume = 0;
    let alcohol = 0;
    for (const ing of base.ingredients || []) {
        // A garnish sits on the drink, it does not dilute it.
        if (ing.optional && (ing.unit === "piece" || ing.unit === "whole")) continue;
        const itemId = registry.items[ing.name] ? ing.name : registry.ingredients[ing.name]?.item;
        // Fruit counted in pieces still gives juice: a muddled lime wedge is not nothing.
        const perPiece = ing.unit === "piece" || ing.unit === "whole" ? registry.items[itemId]?.pieceMl || 0 : 0;
        const ml = ing.unit === "ml" ? ing.amount : ing.unit === "cl" ? ing.amount * 10 : ing.unit === "dash" ? ing.amount * 0.9 : ing.amount * perPiece;
        if (!ml) continue;
        volume += ml;
        alcohol += (ml * (registry.items[itemId]?.abv || 0)) / 100;
    }
    if (!volume) return 0;
    const served = volume * (1 + (DILUTION[base.method] ?? 0.2));
    return Math.round((alcohol / served) * 100);
}

function loadStories(cocktailIds) {
    const ids = readJson(path.join(DATA, "stories", "index.json")).stories;
    const stories = [];
    for (const id of ids) {
        const where = `story ${id}`;
        const tr = {};
        for (const lang of LANGS) {
            const file = path.join(DATA, "stories", lang, `${id}.json`);
            if (!fs.existsSync(file)) fail(`${where}: no ${lang} version`);
            else tr[lang] = readJson(file);
        }
        if (!tr.en || !tr.de) continue;
        for (const lang of LANGS) {
            for (const field of ["title", "content"]) {
                if (typeof tr[lang][field] !== "string" || !tr[lang][field].trim()) fail(`${where}: no ${field} in ${lang}`);
            }
        }
        const drinks = tr.en.linkedDrinks || [];
        for (const drink of drinks) {
            if (!cocktailIds.has(drink)) fail(`${where}: linked drink "${drink}" does not exist`);
        }
        // Image, author, date and linked drinks are read from the English file, so the German one must agree.
        for (const field of ["image", "author", "date", "linkedDrinks"]) {
            if (JSON.stringify(tr.en[field] ?? null) !== JSON.stringify(tr.de[field] ?? null)) fail(`${where}: "${field}" differs between en and de`);
        }
        // A story without a photograph is headed by the pictures of its drinks, so it needs at least one.
        if (!tr.en.image && !drinks.length) fail(`${where}: has no image, so it needs at least one linked drink`);
        stories.push({
            id,
            title: { en: tr.en.title, de: tr.de.title },
            content: { en: tr.en.content, de: tr.de.content },
            image: tr.en.image || null,
            author: tr.en.author || null,
            date: tr.en.date || null,
            drinks: tr.en.linkedDrinks || [],
        });
    }
    return stories;
}

function revision() {
    try {
        const dirty = execSync("git status --porcelain -- data scripts/build.js", { cwd: ROOT }).toString().trim();
        if (!dirty) {
            return {
                revision: Number(execSync("git log -1 --format=%ct", { cwd: ROOT }).toString().trim()),
                commit: execSync("git rev-parse --short HEAD", { cwd: ROOT }).toString().trim(),
            };
        }
    } catch (_) {}
    return { revision: Math.floor(Date.now() / 1000), commit: "local" };
}

async function renderImage(sharp, source, id, sizes) {
    const input = fs.readFileSync(source);
    const hash = sha(Buffer.concat([input, Buffer.from(IMAGE_PIPELINE + JSON.stringify(sizes))])).slice(0, 10);
    const out = {};
    for (const [variant, size] of Object.entries(sizes)) {
        const name = `${id}.${hash}${variant === "thumb" ? ".t" : ""}.webp`;
        const target = path.join(OUT, "img", name);
        const image = sharp(input).resize({ width: size.width, height: size.height, withoutEnlargement: true });
        const info = await image.webp({ quality: size.quality, alphaQuality: 90, effort: 6 }).toFile(target);
        out[variant] = name;
        out[`${variant}Bytes`] = info.size;
        if (variant === "full") out.ratio = Math.round((info.width / info.height) * 1000) / 1000;
    }
    return out;
}

async function main() {
    const registry = loadRegistry();
    const cocktails = loadCocktails(registry);
    const stories = loadStories(new Set(cocktails.map((c) => c.id)));

    for (const c of cocktails) {
        if (c.image && !fs.existsSync(path.join(DATA, "images", c.image))) fail(`cocktail ${c.id}: image ${c.image} is missing`);
    }
    for (const s of stories) {
        if (s.image && !fs.existsSync(path.join(DATA, "stories", "images", s.image))) fail(`story ${s.id}: image ${s.image} is missing`);
    }

    // An item nobody uses can never be ticked off for anything.
    const used = new Set();
    for (const c of cocktails) {
        for (const ing of c.ingredients) used.add(registry.items[ing.id] ? ing.id : registry.ingredients[ing.id]?.item);
    }
    for (const id of Object.keys(registry.items)) {
        const isAlt = Object.values(registry.items).some((item) => (item.alt || []).includes(id));
        if (!used.has(id) && !isAlt) fail(`ingredients.json items.${id}: not used by any cocktail`);
    }

    if (errors.length) {
        console.error(`${errors.length} problem(s):\n` + errors.map((e) => `  - ${e}`).join("\n"));
        process.exit(1);
    }
    if (CHECK_ONLY) {
        console.log(`ok: ${cocktails.length} cocktails, ${Object.keys(registry.items).length} bar items, ${stories.length} stories`);
        return;
    }

    const sharp = require("sharp");
    fs.rmSync(OUT, { recursive: true, force: true });
    fs.mkdirSync(path.join(OUT, "img"), { recursive: true });

    let imageBytes = 0;
    for (const c of cocktails) {
        if (!c.image) continue;
        c.image = await renderImage(sharp, path.join(DATA, "images", c.image), c.id, COCKTAIL_SIZES);
        imageBytes += c.image.fullBytes + c.image.thumbBytes;
    }
    for (const s of stories) {
        if (!s.image) continue;
        s.image = await renderImage(sharp, path.join(DATA, "stories", "images", s.image), `story-${s.id}`, STORY_SIZES);
        imageBytes += s.image.fullBytes + s.image.thumbBytes;
    }

    const content = { schema: SCHEMA, items: registry.items, ingredients: registry.ingredients, cocktails, stories };
    // The revision is not part of the hashed content: the same content always gets the same file name.
    const catalogHash = sha(JSON.stringify(content)).slice(0, 12);
    const rev = revision();
    const catalog = Buffer.from(JSON.stringify({ ...rev, ...content }));
    const catalogName = `catalog.${catalogHash}.json`;
    fs.writeFileSync(path.join(OUT, catalogName), catalog);

    const manifest = {
        schema: SCHEMA,
        ...rev,
        catalog: { path: catalogName, bytes: catalog.length },
        images: { count: fs.readdirSync(path.join(OUT, "img")).length, bytes: imageBytes },
    };
    fs.writeFileSync(path.join(OUT, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
    fs.writeFileSync(path.join(ROOT, "dist", ".nojekyll"), "");

    console.log(
        `built v${SCHEMA} revision ${rev.revision} (${rev.commit}): ${cocktails.length} cocktails, ${stories.length} stories, ` +
            `catalog ${(catalog.length / 1024).toFixed(1)} KB, ${manifest.images.count} images ${(imageBytes / 1024 / 1024).toFixed(2)} MB`
    );
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
