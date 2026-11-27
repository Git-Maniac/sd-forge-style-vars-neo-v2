// TagComplete add-on: typing "++" shows the wildcard files (.txt) of sd-dynamic-prompts-neo.
// After a selection, the text of the file is written into the prompt in place of "++name".
//
// What happens in this file, step by step:
//   1. The browser asks the Python script (scripts/style_vars_add.py) for the file names.
//   2. TagComplete shows the names in its suggestion list.
//   3. After a click, the browser asks for the text of the file and writes it into the prompt.
//
// Nothing in TagComplete is changed, we only add one more "parser" (makes the list)
// and one more "sanitizer" (makes the text that is inserted).
//
// The whole file is wrapped in "(function () { ... })();" so that our variable names
// do not collide with the variable names of other extensions.

(function () {
    // ------------------------------------------------------------------
    // Settings (the same value is in PREFIX of scripts/style_vars_add.py)
    // ------------------------------------------------------------------

    // the key characters that open the wildcard list
    const PREFIX = "++";

    // the addresses of the Python script
    const URL_NAMES = "style-vars/wildcards";
    const URL_TEXT = "style-vars/wildcard";

    // how long (in milliseconds) the file list is reused before it is loaded again
    const CACHE_TIME = 1000;

    // ------------------------------------------------------------------
    // Step 1: load the file names
    // ------------------------------------------------------------------

    // the last loaded list and the time when it was loaded
    let wildcardNames = [];
    let lastFetch = 0;

    // returns the list of all wildcard file names
    async function getWildcardNames() {
        // reuse the list if it is fresh (the folder can change while the page is open)
        const age = Date.now() - lastFetch;
        if (age < CACHE_TIME && wildcardNames.length > 0) {
            return wildcardNames;
        }

        lastFetch = Date.now();
        try {
            // the number at the end makes the address new, so the browser does not use an old answer
            const response = await fetch(URL_NAMES + "?" + lastFetch);
            if (response.ok) {
                wildcardNames = await response.json();
            }
        } catch (error) {
            console.error("style-vars: could not load wildcard file list: " + error);
        }
        return wildcardNames;
    }

    // ------------------------------------------------------------------
    // Step 2: make the suggestion list
    // ------------------------------------------------------------------

    // returns the names that fit to the typed text
    function filterNames(names, typedText) {
        const matches = [];

        for (const name of names) {
            const lowerName = name.toLowerCase();
            // a space can also be typed as "_", so we check both ways
            const nameWithUnderscore = lowerName.replaceAll(" ", "_");

            if (lowerName.includes(typedText) || nameWithUnderscore.includes(typedText)) {
                matches.push(name);
            }
        }
        return matches;
    }

    // ------------------------------------------------------------------
    // Step 3: make the text that is inserted after a click
    // ------------------------------------------------------------------

    // loads the text of one wildcard file, returns "" if that does not work
    async function loadFileText(name) {
        try {
            const response = await fetch(URL_TEXT + "?name=" + encodeURIComponent(name));
            if (response.ok) {
                return await response.json();
            }
        } catch (error) {
            console.error("style-vars: could not load wildcard file: " + error);
        }
        return "";
    }

    // TagComplete adds its own comma and space after an inserted text (settings
    // "append comma" and "append space"). We write the comma and the line break
    // ourselves, so these settings are switched off for this one insertion.
    // TagComplete reads them right after our function returns, so we can
    // switch them on again one moment later (setTimeout with 0 milliseconds).
    function switchOffAutoSeparators() {
        if (typeof TAC_CFG === "undefined") {
            return;
        }

        // remember the old values
        const oldComma = TAC_CFG.appendComma;
        const oldSpace = TAC_CFG.appendSpace;
        const oldSpaceAtEnd = TAC_CFG.alwaysSpaceAtEnd;

        // switch off
        TAC_CFG.appendComma = false;
        TAC_CFG.appendSpace = false;
        TAC_CFG.alwaysSpaceAtEnd = false;

        // switch on again after this insertion
        setTimeout(function () {
            TAC_CFG.appendComma = oldComma;
            TAC_CFG.appendSpace = oldSpace;
            TAC_CFG.alwaysSpaceAtEnd = oldSpaceAtEnd;
        }, 0);
    }

    // TagComplete calls this after a click on an entry and waits until it is finished.
    // "tagType" is the kind of entry, "text" is the name of the entry.
    // The returned text is written into the prompt in place of the typed "++name".
    async function sanitize(tagType, text) {
        // not our entry: return null, then the other sanitizers of TagComplete are used
        // (our entries are recognized by the typed word, which starts with "++";
        // normal styles start with "$")
        if (tagType !== ResultType.styleName || !tagword.startsWith(PREFIX)) {
            return null;
        }

        const fileText = await loadFileText(text);

        // loading did not work or the file is empty:
        // insert "++name" instead, it is replaced when the image is generated
        if (fileText === "") {
            if (text.includes(" ")) {
                return PREFIX + "(" + text + ")";
            }
            return PREFIX + text;
        }

        // remove spaces, line breaks and commas at the end of the file text ...
        const cleanText = fileText.trimEnd().replace(/,+$/, "");

        switchOffAutoSeparators();

        // ... and add exactly one comma and one line break
        // (so the text after it starts on a new line, even after a "#" comment line)
        return cleanText + ",\n";
    }

    // ------------------------------------------------------------------
    // Step 4: register everything in TagComplete
    // ------------------------------------------------------------------

    function register() {
        // stop if TagComplete is not installed
        if (typeof PARSERS === "undefined" || typeof BaseTagParser === "undefined"
            || typeof QUEUE_SANITIZE === "undefined") {
            console.warn("style-vars: TagComplete not found, wildcard file suggestions disabled");
            return;
        }

        // the parser makes the list of suggestions.
        // It is defined here (and not above) because "BaseTagParser" only exists
        // when TagComplete is installed.
        class WildcardFileVarParser extends BaseTagParser {
            async parse() {
                // the style parser of TagComplete remembers a number for "$1name", we do not need it
                if (typeof lastStyleVarIndex !== "undefined") {
                    lastStyleVarIndex = "";
                }

                // "tagword" is the typed word in lower case, for example "++cfg" or "++(my na"
                // we cut off the "++" at the start and the parentheses
                let typedText = tagword.slice(PREFIX.length);
                typedText = typedText.replace(/^\(/, "");
                typedText = typedText.replace(/\)$/, "");

                const allNames = await getWildcardNames();
                const matchingNames = filterNames(allNames, typedText);

                // make one list entry for each name
                const entries = [];
                for (const name of matchingNames) {
                    // the entry type "styleName" is reused, the grey text on the right says "Wildcard file"
                    const entry = new AutocompleteResult(name, ResultType.styleName);
                    entry.meta = "Wildcard file";
                    entries.push(entry);
                }
                return entries;
            }
        }

        // the parser is only used when the typed word starts with "++"
        PARSERS.push(new WildcardFileVarParser(function () {
            return tagword.startsWith(PREFIX);
        }));

        // "unshift" puts our sanitizer first in the queue: TagComplete uses the first result,
        // otherwise it would turn the name into a style
        QUEUE_SANITIZE.unshift(sanitize);
    }

    // all extension scripts are loaded when the page is loaded
    onUiLoaded(register);
})();
