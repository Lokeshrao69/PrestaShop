'use strict';
// Copies the few PrestaShop files involved to a new folder and applies one candidate for the change there.
// The PrestaShop folder itself is only read.
//
//   node candidate.js <PrestaShop folder> <new folder> none|templates|script|both|change
//
// "none" and "change" copy the files as they are: "none" before the change, "change" once js/admin.js has it.
const fs = require('fs');
const path = require('path');

const [, , from, to, candidate] = process.argv;
const T = 'admin-dev/themes/default/template/';
const TEMPLATES = ['helpers/form/form.tpl', 'helpers/options/options.tpl', 'controllers/stores/helpers/form/form.tpl', 'controllers/cart_rules/informations.tpl'].map(f => T + f);
const SCRIPTS = ['js/admin.js', 'js/tools.js', 'js/jquery/jquery-3.7.1.min.js', 'admin-dev/themes/default/js/vendor/bootstrap.min.js'];
const read = file => fs.readFileSync(path.join(from, file), 'utf8');
const write = (file, text) => {
  fs.mkdirSync(path.dirname(path.join(to, file)), {recursive: true});
  fs.writeFileSync(path.join(to, file), text);
};

// "templates": the first plan. The six links get "#" and a data attribute.
const newLinks = ['templates', 'both'].includes(candidate);
// "script": the links stay as they are, only js/admin.js learns to handle their click.
const oldLinks = ['script', 'both'].includes(candidate);

let changed = 0;
TEMPLATES.forEach(file => write(file, !newLinks ? read(file) : read(file).replace(/href="javascript:hideOtherLanguage\(\{\$language\.id_lang\}\);"/g, () => {
  changed += 1;
  return 'href="#" data-hide-other-language="{$language.id_lang|intval}"';
})));
if (newLinks && changed !== 6) throw new Error(`${changed} links changed instead of 6`);

const handlers = [];
if (newLinks) {
  handlers.push(`// Language dropdown of a translatable field
$(document).on('click', 'a[data-hide-other-language]', function (e) {
  e.preventDefault();
  hideOtherLanguage(Number($(this).attr('data-hide-other-language')));
});
`);
}
if (oldLinks) {
  handlers.push(`// A Content-Security-Policy without 'unsafe-inline' blocks "javascript:" links, so handle the click here
$(document).on('click', 'a[href^="javascript:hideOtherLanguage("]', function (e) {
  var call = /^javascript:hideOtherLanguage\\((\\d+)\\);?$/.exec($(this).attr('href'));

  if (call && !e.isDefaultPrevented()) {
    e.preventDefault();
    hideOtherLanguage(Number(call[1]));
  }
});
`);
}
const anchor = 'function sendBulkAction(form, action)\n';
SCRIPTS.forEach(file => {
  const text = read(file);
  if (file !== 'js/admin.js') return write(file, text);
  if (text.split(anchor).length !== 2) throw new Error('js/admin.js looks different than expected');
  return write(file, text.replace(anchor, () => handlers.map(h => `${h}\n`).join('') + anchor));
});
console.log(`${candidate}: ${changed} links changed, ${handlers.length} handler(s) added`);
