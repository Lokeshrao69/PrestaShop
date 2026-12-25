'use strict';
// A tiny stand-in for the PrestaShop back office, only for trying out check.js without a real shop.
// The language links and the scripts come from a PrestaShop folder, everything around them is simplified.
//
//   node stand-in-shop.js <folder with PrestaShop files> <port> [number of languages]
const fs = require('fs');
const http = require('http');
const path = require('path');

const ROOT = process.argv[2];
const PORT = Number(process.argv[3]);
const LANGUAGES = [[1, 'en', 'English'], [2, 'fr', 'Français'], [3, 'el', 'Ελληνικά']].slice(0, Number(process.argv[4] || 3));
const TEMPLATES = 'admin-dev/themes/default/template/';
const SCRIPTS = ['js/jquery/jquery-3.7.1.min.js', 'admin-dev/themes/default/js/vendor/bootstrap.min.js', 'js/tools.js', 'js/admin.js'];

// Takes the opening tags of the language links from the real template, in the order they appear.
function links(template) {
  const text = fs.readFileSync(path.join(ROOT, TEMPLATES, template), 'utf8');
  return [...text.matchAll(/<a\s[^>]*?(?:hideOtherLanguage|data-hide-other-language)[^>]*>(?=\{\$language\.name\})/g)].map(m => m[0]);
}
const form = links('helpers/form/form.tpl');
const options = links('helpers/options/options.tpl');
const [store] = links('controllers/stores/helpers/form/form.tpl');
const [cartRule] = links('controllers/cart_rules/informations.tpl');
const moduleLink = '<a href="javascript:hideOtherLanguage({$language.id_lang});" tabindex="-1">';
if (form.length !== 2 || options.length !== 2 || !store || !cartRule) throw new Error('The six links were not found.');

// The real cart rule page does this too, in controllers/cart_rules/form.js.
const CANCEL_ENTER = "<script>$(window).on('keydown', event => { if (event.keyCode == 13) { event.preventDefault(); return false; } });</script>";

const TOKEN = 'token=stand-in';
const groups = {};
let nextGroup = 4;

function field(link, name, end = '', kind = 'text', values = {}, always = false) {
  const input = id => (kind === 'textarea'
    ? `<textarea name="${name}${id}${end}">${values[id] || ''}</textarea>`
    : `<input type="${kind}" name="${name}${id}${end}" value="${values[id] || ''}">`);
  if (LANGUAGES.length === 1 && !always) return `<div>${input(1)}</div>`;
  const menu = LANGUAGES.map(([id, , title]) => `<li>${link.replace(/\{\$language\.id_lang(\|intval)?\}/g, id)}${title}</a></li>`).join('');
  return LANGUAGES.map(([id, iso]) => `<div class="translatable-field lang-${id}"${id === current ? '' : ' style="display:none"'}>
    <div class="col-lg-9">${input(id)}</div>
    <div class="col-lg-2 dropdown-holder"><button type="button" class="btn dropdown-toggle" tabindex="-1" data-toggle="dropdown">${iso} <i></i></button>
    <ul class="dropdown-menu">${menu}</ul></div></div>`).join('');
}

let current = 1;
const fields = {
  AdminGroups: query => field(form[0], 'name_', '', 'text', groups[query.get('id_group')]),
  AdminStores: () => field(form[0], 'name_') + field(form[1], 'note_', '', 'textarea') + field(store, 'hours[1][', ']'),
  AdminCartRules: () => field(cartRule, 'name_'),
  AdminReturn: () => field(options[0], 'PS_RETURN_PREFIX_'),
  AdminCustomerThreads: () => field(options[1], 'PS_CUSTOMER_SERVICE_SIGNATURE_', '', 'textarea', {}, true),
  AdminModules: () => field(moduleLink, 'BANNER_IMG_', '', 'file') + field(form[0], 'BANNER_LINK_'),
};

function page(controller, query) {
  const remembers = ['AdminGroups', 'AdminStores', 'AdminModules'].includes(controller);
  return `<!doctype html><meta charset="utf-8"><title>${controller}</title>
<style>.dropdown-menu{display:none;position:absolute;z-index:1000;background:#fff}.open>.dropdown-menu{display:block}.dropdown-holder{position:relative}</style>
<script>var id_language = ${current};
${remembers ? `var languages = ${JSON.stringify(LANGUAGES.map(([id, iso, name]) => ({id_lang: id, iso_code: iso, name})))}, allowEmployeeFormLang = 1;` : ''}
var changeFormLanguageUrl = '/admin-dev/remember';</script>
${SCRIPTS.map(file => `<script src="/${file}"></script>`).join('\n')}
${controller === 'AdminCartRules' ? CANCEL_ENTER : ''}
<form method="post" action="/admin-dev/save">${fields[controller](query)}
<button type="submit" name="submitAddgroup" value="1">Save</button></form>`;
}

const body = request => new Promise(resolve => {
  let text = '';
  request.on('data', part => { text += part; });
  request.on('end', () => resolve(new URLSearchParams(text)));
});

http.createServer(async (request, response) => {
  const url = new URL(request.url, `http://localhost:${PORT}`);
  const send = (status, headers, text = '') => response.writeHead(status, headers).end(text);
  const html = text => send(200, {'content-type': 'text/html; charset=utf-8'}, text);
  if (request.method === 'POST') {
    const data = await body(request);
    if (url.pathname.endsWith('/login')) return send(302, {location: '/admin-dev/home'});
    if (url.pathname.endsWith('/remember')) {
      const [id] = LANGUAGES.find(language => language[1] === data.get('language_iso_code'));
      return send(204, {'set-cookie': `form_language=${id}; path=/`});
    }
    const escape = text => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    groups[nextGroup] = Object.fromEntries(LANGUAGES.map(([id]) => [id, escape(data.get(`name_${id}`) || '')]));
    nextGroup += 1;
    return send(302, {location: `/admin-dev/index.php?controller=AdminGroups&conf=3&${TOKEN}`});
  }
  if (SCRIPTS.includes(url.pathname.slice(1))) {
    return send(200, {'content-type': 'text/javascript; charset=utf-8'}, fs.readFileSync(path.join(ROOT, url.pathname.slice(1))));
  }
  if (url.pathname === '/admin-dev/') {
    return html('<!doctype html><title>Login</title><form method="post" action="/admin-dev/login"><input id="email"><input id="passwd"><button id="submit_login">Log in</button></form>');
  }
  current = Number((/form_language=(\d+)/.exec(request.headers.cookie || '') || [])[1] || 1);
  const controller = url.searchParams.get('controller');
  if (controller && !request.url.includes(TOKEN)) {
    return html(`<!doctype html><title>Invalid token</title><div id="security-compromised-page"><a class="btn-outline-danger" href="${request.url.replace(/&/g, '&amp;')}&amp;${TOKEN}">Yes</a></div>`);
  }
  if (url.searchParams.has('conf')) {
    const row = id => `<tr><td>${id}</td><td>${groups[id][1]}</td><td><a href="index.php?controller=AdminGroups&amp;updategroup&amp;id_group=${id}&amp;${TOKEN}">Edit</a></td></tr>`;
    return html(`<!doctype html><title>Groups</title><table>${Object.keys(groups).map(row).join('')}</table>`);
  }
  if (fields[controller]) return html(page(controller, url.searchParams));
  return html('<!doctype html><title>Home</title>');
}).listen(PORT, '127.0.0.1', () => console.log(`stand-in shop on port ${PORT}`));
