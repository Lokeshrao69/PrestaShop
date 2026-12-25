#!/usr/bin/env python3
"""Proves that HelperLanguageLinksTest notices mistakes: breaks one thing at a time and expects a failure.

Run it in the root of a PrestaShop checkout that has the test database. Every file is put back afterwards.
"""
import glob
import re
import shutil
import subprocess
import sys

TEST = 'tests/Integration/Classes/Helper/HelperLanguageLinksTest.php'
T = 'admin-dev/themes/default/template/'
FORM, OPTIONS, CART_RULE = 'testClickHandlerReadsFormLinks', 'testClickHandlerReadsOptionLinks', 'testClickHandlerReadsCartRuleLinks'
ALL = {FORM, OPTIONS, CART_RULE}
LINK = 'javascript:hideOtherLanguage({$language.id_lang});'
QUOTED = "javascript:hideOtherLanguage('{$language.id_lang}');"
PATTERN = r'/^javascript:hideOtherLanguage\((\d+)\);?$/'


def without_handler(text):
    changed = re.sub(r"// A Content-Security-Policy without .*?\n\}\);\n\n", '', text, flags=re.S)
    assert text.count('\n') - changed.count('\n') == 10, 'expected to remove ten lines'
    return changed


def replace(old, new, number, total):
    def edit(text):
        parts = text.split(old)
        assert len(parts) == total + 1, f'{old} found {len(parts) - 1} times instead of {total}'
        return old.join(parts[:number]) + new + old.join(parts[number:])
    return edit


BREAKS = [
    ('js/admin.js without the ten lines', 'js/admin.js', without_handler, ALL),
    ('the handler reads only one digit', 'js/admin.js', replace(PATTERN, PATTERN.replace(r'\d+', r'\d'), 1, 1), ALL),
    ('the handler does not accept the semicolon', 'js/admin.js', replace(PATTERN, PATTERN.replace(';?', ''), 1, 1), ALL),
    ('form, text: other link', T + 'helpers/form/form.tpl', replace(LINK, QUOTED, 1, 2), {FORM}),
    ('form, text: always the default language', T + 'helpers/form/form.tpl', replace(LINK, 'javascript:hideOtherLanguage({$defaultFormLanguage});', 1, 2), {FORM}),
    ('form, textarea: other link', T + 'helpers/form/form.tpl', replace(LINK, QUOTED, 2, 2), {FORM}),
    ('stores, opening hours: other link', T + 'controllers/stores/helpers/form/form.tpl', replace(LINK, QUOTED, 1, 1), {FORM}),
    ('options, text: other link', T + 'helpers/options/options.tpl', replace(LINK, QUOTED, 1, 2), {OPTIONS}),
    ('options, textarea: other link', T + 'helpers/options/options.tpl', replace(LINK, QUOTED, 2, 2), {OPTIONS}),
    ('cart rule: other link', T + 'controllers/cart_rules/informations.tpl', replace(LINK, QUOTED, 1, 1), {CART_RULE}),
]


def run():
    for folder in glob.glob('var/cache/*/smarty'):
        shutil.rmtree(folder, ignore_errors=True)
    result = subprocess.run(['php', '-d', 'date.timezone=UTC', '-d', 'memory_limit=-1', './vendor/phpunit/phpunit/phpunit',
                             '-c', 'tests/Integration/phpunit.xml', TEST], capture_output=True, text=True)
    failed = set(re.findall(r'^\d+\) .*HelperLanguageLinksTest::(test\w+)', result.stdout, flags=re.M))
    return result.returncode, failed, result.stdout


missed = 0
for name, path, edit, expected in BREAKS:
    with open(path, encoding='utf-8', newline='') as file:
        original = file.read()
    try:
        with open(path, 'w', encoding='utf-8', newline='') as file:
            file.write(edit(original))
        code, failed, output = run()
    finally:
        with open(path, 'w', encoding='utf-8', newline='') as file:
            file.write(original)
    noticed = code != 0 and failed == expected and 'Errors:' not in output
    missed += not noticed
    print(('noticed' if noticed else 'MISSED ') + f' | {name} | failed: {", ".join(sorted(failed)) or "-"}', flush=True)
    if not noticed:
        print(output[-1500:])

code, failed, output = run()
print(f'everything put back: exit code {code}, failed: {sorted(failed) or "-"}')
print(f'{len(BREAKS) - missed} of {len(BREAKS)} mistakes noticed')
sys.exit(1 if missed or code else 0)
