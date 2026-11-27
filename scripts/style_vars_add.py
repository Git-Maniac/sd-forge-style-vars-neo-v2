# Extra feature for the Style Variables extension:
# "++name" in the prompt is replaced by the text of the file "name.txt"
# from the folder  extensions/sd-dynamic-prompts-neo/wildcards
#
# Examples:
#   ++name          file without spaces in its name
#   ++(my name)     file with spaces in its name
#   ++folder/name   file in a subfolder
#
# This runs before the style variables ("$style") and before Dynamic Prompts,
# so the file may contain "$style" or "{a|b}" as well.
#
# The file is split into small steps (functions) that each do one thing:
#   list_wildcards()      -> which files exist?
#   read_wildcard()       -> what is written in one file?
#   replace_wildcards()   -> put the file texts into a prompt
#   get_wildcards_route() / get_wildcard_text_route()
#                         -> answers for the browser (the suggestion list)
#   StyleVarsWildcards    -> the part that Forge calls before every generation

import re
from pathlib import Path

from modules import script_callbacks, scripts, shared


# ---------------------------------------------------------------------------
# Settings: every value is written only here, change it here if needed
# ---------------------------------------------------------------------------

# the key characters in the prompt, for example "++name"
# (the javascript file javascript/style_vars_wildcards.js has the same value in PREFIX)
PREFIX = "++"

# the folder with the wildcard files:
# __file__ is this file, parents[2] goes two folders up (to "extensions")
WILDCARD_DIR = Path(__file__).resolve().parents[2] / "sd-dynamic-prompts-neo" / "wildcards"

# how many times a file may contain another "++name" that is replaced again
MAX_ROUNDS = 5


# ---------------------------------------------------------------------------
# Step 1: which wildcard files exist?
# ---------------------------------------------------------------------------

# returns all file names without ".txt", for example ["CFGScale4-6", "folder/name"]
def list_wildcards():
    names = []

    # rglob("*.txt") finds all .txt files, also in subfolders
    for file in WILDCARD_DIR.rglob("*.txt"):
        # the path inside the wildcards folder, with "/" as separator
        name = file.relative_to(WILDCARD_DIR).as_posix()
        # cut off the last 4 characters (".txt")
        name = name[:-4]
        names.append(name)

    return names


# ---------------------------------------------------------------------------
# Step 2: read the text of one file
# ---------------------------------------------------------------------------

# returns the text of the file "name.txt"
#   separator      what is written between the lines (", " = one line, "\n" = keep line breaks)
#   keep_comments  False = skip the lines that start with #, True = keep them
# empty lines are always skipped
def read_wildcard(name, separator=", ", keep_comments=False):
    file = WILDCARD_DIR / (name + ".txt")
    content = file.read_text(encoding="utf-8", errors="replace")

    lines = []
    for line in content.splitlines():
        # remove spaces at the start and the end of the line
        line = line.strip()

        # skip empty lines
        if line == "":
            continue

        # skip comment lines (only if we do not want to keep them)
        if line.startswith("#") and not keep_comments:
            continue

        lines.append(line)

    # put all lines together into one text
    return separator.join(lines)


# ---------------------------------------------------------------------------
# Step 3: replace "++name" in a prompt with the file text
# ---------------------------------------------------------------------------

# replaces every "++name" and "++(name)" in the prompt with the text of the file
def replace_wildcards(prompt):
    # nothing to do if the prompt is not a text or has no "++" in it
    if not isinstance(prompt, str) or PREFIX not in prompt:
        return prompt

    # longest names first, so "++abc" is not mistaken for "++ab"
    names = sorted(list_wildcards(), key=len, reverse=True)

    # a file can contain "++other" itself, so we go through the names several times
    for round_number in range(MAX_ROUNDS):
        prompt_before = prompt

        for name in names:
            # the two ways to write it in the prompt: with and without parentheses
            with_parentheses = PREFIX + "(" + name + ")"
            without_parentheses = PREFIX + name

            # upper/lower case does not matter, so we search in lower case
            lower_prompt = prompt.lower()
            if with_parentheses.lower() not in lower_prompt and without_parentheses.lower() not in lower_prompt:
                continue

            # this name is used in the prompt, so read its file
            text = read_wildcard(name)

            # re.escape makes characters like + or ( normal text in the search pattern
            # re.IGNORECASE: "++Name" and "++name" both find the file "name.txt"
            pattern = re.escape(with_parentheses) + "|" + re.escape(without_parentheses)

            # cut the prompt at every place where the pattern is found,
            # then glue the pieces together again with the file text in between
            pieces = re.split(pattern, prompt, flags=re.IGNORECASE)
            prompt = text.join(pieces)

        # nothing changed in this round, so we are done
        if prompt == prompt_before:
            break

    return prompt


# ---------------------------------------------------------------------------
# Step 4: answers for the browser (javascript/style_vars_wildcards.js)
# ---------------------------------------------------------------------------

# the list of all file names for the suggestions, sorted alphabetically
def get_wildcards_route():
    return sorted(list_wildcards(), key=str.lower)


# the text of one file, which is put into the prompt after a selection
def get_wildcard_text_route(name: str):
    # only names of real files are allowed (no paths like "../../secret")
    if name not in list_wildcards():
        return ""

    # keep the line breaks and the # comment lines of the file
    return read_wildcard(name, "\n", keep_comments=True)


# Forge calls this when the web server is started: here we register the two addresses
def on_app_started(demo, app):
    app.add_api_route("/style-vars/wildcards", get_wildcards_route, methods=["GET"])
    app.add_api_route("/style-vars/wildcard", get_wildcard_text_route, methods=["GET"])


script_callbacks.on_app_started(on_app_started)


# ---------------------------------------------------------------------------
# Step 5: the script that Forge runs before every generation
# ---------------------------------------------------------------------------

class StyleVarsWildcards(scripts.Script):
    # the name of the script
    def title(self):
        return "Style Variables Wildcard Files"

    # AlwaysVisible = the script always runs and has no entry in the scripts dropdown
    def show(self, is_img2img):  # type: ignore
        return scripts.AlwaysVisible

    # runs before the prompts are prepared, so we change p.prompt directly
    def before_process(self, p, *args):
        # do nothing if the extension is turned off in the settings
        if shared.opts.style_vars_enabled is not True:
            return

        # remember the original texts
        old_prompt = p.prompt
        old_negative = p.negative_prompt

        # replace the wildcards in the prompt and the negative prompt
        p.prompt = replace_wildcards(p.prompt)
        p.negative_prompt = replace_wildcards(p.negative_prompt)

        # hires prompts (they only exist for txt2img)
        if hasattr(p, "hr_prompt"):
            p.hr_prompt = replace_wildcards(p.hr_prompt)
            p.hr_negative_prompt = replace_wildcards(p.hr_negative_prompt)

        # remember the original text in the image info (same keys as style_vars.py)
        if shared.opts.style_vars_info is True and p.prompt != old_prompt:
            p.extra_generation_params.setdefault("sv_prompt", old_prompt)
            p.extra_generation_params.setdefault("sv_negative", old_negative)
