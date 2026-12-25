'use strict';
// Checks the language dropdowns on PrestaShop's old back office pages in real browsers.
//
//   node check.js before          the links are still "javascript:" links
//   node check.js after           the links use the new click handler
//   node check.js before single   the same, for a shop with only one language
//
// Settings come from the environment:
//   URL_BO, BO_EMAIL, BO_PASSWORD   the local test shop and its test login
//   BROWSERS                        default: chromium,firefox,webkit
//   OUT                             folder for the results, default: the current one
//   ONLY                            name of a single page, for a quick look
//   PLAYWRIGHT                      where to load Playwright from
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const playwright = require(process.env.PLAYWRIGHT || 'playwright');

const VARIANT = process.argv[2];
const SINGLE = process.argv[3] === 'single';
const NAME = SINGLE ? `${VARIANT}-single` : VARIANT;
const URL_BO = process.env.URL_BO || 'https://localhost:8002/admin-dev/';
const BROWSERS = (process.env.BROWSERS || 'chromium,firefox,webkit').split(',');
const OUT = process.env.OUT || '.';

if (!['before', 'after'].includes(VARIANT)) throw new Error('Use: node check.js before|after [single]');
if (!['localhost', '127.0.0.1'].includes(new URL(URL_BO).hostname)) throw new Error('Only for a local test shop.');

// One entry per dropdown in the templates. "remembers" means the page saves the last language used.
const PAGES = [
  {name: 'Customer group', path: 'index.php?controller=AdminGroups&addgroup', remembers: true, places: [
    {from: 'helpers/form, text', field: 'name_'},
  ]},
  {name: 'Store', path: 'index.php?controller=AdminStores&addstore', remembers: true, places: [
    {from: 'helpers/form, text', field: 'name_'},
    {from: 'helpers/form, textarea', field: 'note_'},
    {from: 'controllers/stores', field: 'hours[1][', end: ']'},
  ]},
  // This page cancels the Enter key everywhere (cart_rules/form.js), so its menu only opens with the mouse.
  {name: 'Cart rule', path: 'index.php?controller=AdminCartRules&addcart_rule', places: [
    {from: 'controllers/cart_rules', field: 'name_', ignoresEnter: true},
  ]},
  // This template shows its dropdown even when there is only one language.
  {name: 'Customer service', path: 'index.php?controller=AdminCustomerThreads', always: true, places: [
    {from: 'helpers/options, textarea', field: 'PS_CUSTOMER_SERVICE_SIGNATURE_'},
  ]},
  {name: 'Merchandise returns', path: 'index.php?controller=AdminReturn', places: [
    {from: 'helpers/options, text', field: 'PS_RETURN_PREFIX_'},
  ]},
  // This module has its own copy of the old link next to the core ones.
  {name: 'Banner module', path: 'index.php?controller=AdminModules&configure=ps_banner', remembers: true, places: [
    {from: 'helpers/form, text', field: 'BANNER_LINK_'},
    {from: 'the module itself', field: 'BANNER_IMG_'},
  ]},
];

// The policy proposed in PrestaShop pull request #42442, enforced.
const policy = nonce => `default-src 'self'; script-src 'self' 'nonce-${nonce}'; `
  + "style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:";

// Adds that policy to the page the shop sends, and the nonce to its script tags, as #42442 would do.
async function enforcePolicy(context) {
  await context.route(url => url.href.startsWith(URL_BO), async route => {
    const request = route.request();
    if (request.resourceType() !== 'document' || request.method() !== 'GET') return route.continue();
    const response = await route.fetch({maxRedirects: 0}).catch(() => null);
    if (!response || response.status() !== 200) return route.continue();
    const nonce = crypto.randomBytes(16).toString('hex');
    const headers = {...response.headers(), 'content-security-policy': policy(nonce)};
    for (const name of ['content-length', 'content-encoding', 'transfer-encoding']) delete headers[name];
    const body = (await response.text())
      .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, tag => `<script nonce="${nonce}"${tag.slice(7)}`);
    return route.fulfill({response, headers, body});
  });
}

// The shop protects its addresses with a token. Like a person would, this answers its question
// "Do you want to display this page?" once, and then keeps the address it is given.
async function addressOf(page, where) {
  await page.goto(new URL(where, URL_BO).href, {waitUntil: 'load', timeout: 60000});
  const yes = page.locator('#security-compromised-page a.btn-outline-danger');
  return await yes.count() ? new URL(await yes.getAttribute('href'), URL_BO).href : page.url();
}

async function open(page, address, strict) {
  const response = await page.goto(address, {waitUntil: 'load', timeout: 60000});
  const applied = (response.headers()['content-security-policy'] || '').includes("'nonce-");
  if (applied !== strict) throw new Error(strict ? 'The strict policy was not applied' : 'The shop sends a policy of its own');
  // Room to scroll, so a jump to the top of the page can be noticed. Browsers may also shift the page
  // themselves when content is swapped ("scroll anchoring"). That is switched off to keep the two apart.
  await page.evaluate(() => {
    document.documentElement.style.overflowAnchor = 'none';
    document.body.appendChild(document.createElement('div')).style.height = '3000px';
    window.scrollTo(0, 40);
  });
}

// What a person would see: which language is shown, is a menu open, did the page move.
const look = page => page.evaluate(() => {
  const shown = {};
  const languages = [];
  document.querySelectorAll('.translatable-field').forEach(block => {
    const id = /(?:^|\s)lang-(\d+)/.exec(block.className)[1];
    if (!shown[id]) {
      shown[id] = [];
      languages.push(id);
    }
    shown[id].push(getComputedStyle(block).display !== 'none');
  });
  return {
    languages,
    visible: languages.filter(id => shown[id].every(Boolean)),
    partly: languages.filter(id => shown[id].some(Boolean) && !shown[id].every(Boolean)),
    idLanguage: typeof window.id_language === 'undefined' ? null : window.id_language,
    openMenus: document.querySelectorAll('.open > .dropdown-menu').length,
    address: window.location.href,
    scroll: Math.round(document.scrollingElement.scrollTop),
    blocked: window.blockedByPolicy,
  };
});

const blockOf = (page, place, id) => page.locator(`${place.scope || 'body'} .translatable-field.lang-${id}`)
  .filter({has: page.locator(`[name="${place.field}${id}${place.end || ''}"]`)});

// Opens the dropdown of one field, picks a language and returns everything that is not as it should be.
async function pick(page, place, to, how, works, remembers) {
  const first = await look(page);
  const [from] = first.visible;
  const block = blockOf(page, place, from);
  const button = block.locator('button.dropdown-toggle');
  const link = block.locator('ul.dropdown-menu a').nth(first.languages.indexOf(to));

  if (how === 'mouse') {
    await button.click();
  } else {
    await button.focus();
    await page.keyboard.press('Enter');
  }
  await link.waitFor({state: 'visible', timeout: 5000});
  // Reach the link first: Playwright may scroll to do so, and that is not the page jumping.
  if (how === 'mouse') await link.hover(); else await link.focus();

  const before = await look(page);
  // The request leaves during the click, so a short wait is enough. The answer may take longer.
  const sending = page.waitForRequest(
    r => (r.postData() || '').includes('language_iso_code'),
    {timeout: remembers && works ? 1500 : 300}
  ).catch(() => null);
  if (how === 'mouse') await link.click(); else await page.keyboard.press('Enter');
  const request = await sending;
  const response = request && await request.response();
  const after = await look(page);

  const problems = [];
  const wanted = works ? to : from;
  if (after.visible.join() !== wanted || after.partly.length) {
    problems.push(`shows language ${after.visible.join('+') || '-'}${after.partly.length ? ' and part of ' + after.partly.join('+') : ''} instead of ${wanted}`);
  }
  const wantedId = works ? Number(to) : before.idLanguage;
  if (after.idLanguage !== wantedId) problems.push(`id_language is ${JSON.stringify(after.idLanguage)} instead of ${JSON.stringify(wantedId)}`);
  if (after.openMenus) problems.push('the menu stayed open');
  if (after.address !== before.address) problems.push(`the address changed to ...${after.address.slice(-24)}`);
  if (after.scroll !== before.scroll) problems.push(`the page jumped from ${before.scroll} to ${after.scroll}`);
  const blocked = after.blocked.slice(before.blocked.length).filter(line => line.startsWith('script-src'));
  if (works && blocked.length) problems.push(`the policy blocked: ${blocked.join(', ')}`);
  if (!works && !blocked.length) problems.push('nothing was reported as blocked');
  if (request && !(works && remembers)) problems.push('the language was remembered, which is new here');
  if (works && remembers) {
    const iso = (await blockOf(page, place, to).locator('button.dropdown-toggle').textContent()).trim();
    const sent = request && new URLSearchParams(request.postData()).get('language_iso_code');
    if (sent !== iso) problems.push(`remembered language: sent ${sent} instead of ${iso}`);
    if (request && !(response && response.ok())) problems.push(`remembering the language failed: ${response ? response.status() : 'no answer'}`);
  }
  return problems;
}

async function checkPlace(page, place, works, remembers, note) {
  const {languages, visible} = await look(page);
  if (languages.length < 3 || visible.length !== 1) {
    note(place.from, 'starts with one of three languages', [`languages ${languages.join()}, shown ${visible.join() || '-'}`]);
    return;
  }
  const [start] = visible;
  const others = languages.filter(id => id !== start);
  const tour = works
    ? [...others, start].map(to => [to, 'mouse']).concat([[others[0], 'keyboard'], [start, 'keyboard']])
    : [[others[0], 'mouse'], [others[0], 'keyboard']];
  for (const [to, how] of tour.filter(step => step[1] === 'mouse' || !place.ignoresEnter)) {
    note(place.from, `${how}, language ${to}${works ? '' : ', stays blocked'}`, await pick(page, place, to, how, works, remembers));
  }
  if (place.ignoresEnter) {
    await blockOf(page, place, start).locator('button.dropdown-toggle').focus();
    await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
    const after = await look(page);
    note(place.from, 'keyboard: this page ignores the Enter key, as before', [
      ...(after.openMenus ? ['the menu opened, which is new'] : []),
      ...(after.visible.join() === start ? [] : [`shows language ${after.visible.join('+') || '-'} instead of ${start}`]),
    ]);
  }
}

// Same dropdown, but added to the page later and in a second form.
async function checkSecondForm(page, place, works, remembers, note) {
  await page.evaluate(({field}) => {
    const form = document.createElement('form');
    form.id = 'second-form';
    const blocks = [...document.querySelectorAll('.translatable-field')].filter(block => block.querySelector(`[name^="${field}"]`));
    blocks.forEach(block => form.append(block.cloneNode(true)));
    blocks[0].closest('form').after(form);
  }, place);
  await checkPlace(page, {...place, from: 'second form, added later', scope: '#second-form'}, works, remembers, note);
}

async function checkReload(page, group, strict, note) {
  const [place] = group.places;
  const {languages, visible: [start]} = await look(page);
  const to = languages.find(id => id !== start);
  const problems = await pick(page, place, to, 'mouse', true, true);
  await open(page, group.address, strict);
  const {visible} = await look(page);
  if (visible.join() !== to) problems.push(`after a reload the page starts with ${visible.join() || '-'} instead of ${to}`);
  problems.push(...await pick(page, place, start, 'mouse', true, true));
  note(place.from, 'the next page starts with the last language', problems);
}

// Some modules listen to the same links and read the language from their address, for example to update
// a preview. They cancel the click and switch the language themselves, or fall back to the default one.
async function checkReader(page, place, note) {
  await page.evaluate(() => {
    const fallback = window.id_language;
    window.readByModule = [];
    window.$(document).on('click', '.translatable-field .dropdown-menu a', function (e) {
      e.preventDefault();
      const found = /^javascript:hideOtherLanguage\((\d+)\);$/.exec(window.$(this).attr('href'));
      window.readByModule.push(found ? found[1] : null);
      window.hideOtherLanguage(found ? Number(found[1]) : fallback);
    });
  });
  const {languages, visible: [start]} = await look(page);
  const to = languages.find(id => id !== start);
  const problems = await pick(page, place, to, 'mouse', true, true);
  const read = await page.evaluate(() => window.readByModule);
  if (read.join() !== to) problems.push(`the module read ${JSON.stringify(read)} instead of ${to}`);
  note(place.from, 'a module that reads the link still works', problems);
}

// Types a different name in every language, saves, and reads the names back from the shop.
async function checkSave(page, group, strict, note) {
  const [place] = group.places;
  await open(page, group.address, strict);
  const {languages, visible} = await look(page);
  const ids = languages.length ? [visible[0], ...languages.filter(id => id !== visible[0])] : ['1'];
  const words = ['Größe – 漢字', 'Événement ñ', 'Ομάδα Ж'];
  const stamp = crypto.randomBytes(3).toString('hex');
  const names = Object.fromEntries(ids.map((id, i) => [id, `${words[i % words.length]} ${stamp}`]));
  const problems = [];
  for (const [i, id] of ids.entries()) {
    if (i > 0) problems.push(...await pick(page, place, id, 'mouse', true, true));
    await page.locator(`[name="name_${id}"]`).fill(names[id]);
  }
  await Promise.all([
    page.waitForURL(url => /[?&]conf=3/.test(url.search), {timeout: 60000}),
    page.locator('button[name="submitAddgroup"]').first().click(),
  ]);
  // Back in the list of groups: open the new one.
  const edit = page.locator('tr', {hasText: stamp}).locator('a[href*="updategroup"]').first();
  await open(page, new URL(await edit.getAttribute('href'), page.url()).href, strict);
  for (const id of ids) {
    const got = await page.locator(`[name="name_${id}"]`).inputValue();
    if (got !== names[id]) problems.push(`language ${id} was saved as "${got}" instead of "${names[id]}"`);
  }
  note(place.from, `saves ${ids.length} name(s) with special characters`, problems);
}

async function checkBrowser(name, results) {
  const browser = await playwright[name].launch();
  // The test shop makes its own certificate.
  const login = await browser.newContext({ignoreHTTPSErrors: true});
  const page = await login.newPage();
  await page.goto(URL_BO, {waitUntil: 'load', timeout: 60000});
  await page.locator('#email').fill(process.env.BO_EMAIL);
  await page.locator('#passwd').fill(process.env.BO_PASSWORD);
  const address = page.url();
  await Promise.all([
    page.waitForURL(url => url.href !== address, {waitUntil: 'load', timeout: 60000}),
    page.locator('#submit_login').click(),
  ]);
  if (await page.locator('#passwd').count()) throw new Error(`${name}: login did not work`);
  const storageState = await login.storageState();
  const pages = [];
  for (const entry of PAGES.filter(({name: title}) => !process.env.ONLY || title === process.env.ONLY)) {
    pages.push({...entry, address: await addressOf(page, entry.path)});
  }

  for (const strict of [false, true]) {
    const mode = strict ? 'strict policy' : 'no policy';
    const context = await browser.newContext({storageState, ignoreHTTPSErrors: true, viewport: {width: 1400, height: 900}});
    await context.addInitScript(() => {
      window.blockedByPolicy = [];
      document.addEventListener('securitypolicyviolation', e => window.blockedByPolicy.push(`${e.effectiveDirective} ${e.blockedURI}`));
    });
    context.setDefaultTimeout(10000);
    if (strict) await enforcePolicy(context);

    for (const entry of pages) {
      const isGroup = entry.name === 'Customer group';
      const tab = await context.newPage();
      const errors = [];
      tab.on('pageerror', error => errors.push(String(error.message).split('\n')[0]));
      const note = (place, check, problems) => results.push({browser: `${name} ${browser.version()}`, mode, page: entry.name, place, check, problems});
      try {
        await open(tab, entry.address, strict);
        if (SINGLE) {
          const {languages} = await look(tab);
          const links = await tab.locator('a[href*="hideOtherLanguage"], a[data-hide-other-language]').count();
          const field = await tab.locator(`[name^="${entry.places[0].field}"]`).count();
          const wanted = entry.always ? 1 : 0;
          note('whole page', `one language, ${wanted} dropdown(s)`, [
            ...(languages.length === wanted && links === wanted ? [] : [`${languages.length} language(s) and ${links} link(s) found`]),
            ...(field ? [] : ['the field is missing']),
          ]);
          if (entry.always) {
            const works = !strict || VARIANT === 'after';
            note(entry.places[0].from, 'choosing the only language changes nothing', await pick(tab, entry.places[0], languages[0], 'mouse', works, false));
          }
          if (isGroup) await checkSave(tab, entry, strict, note);
        } else {
          for (const place of entry.places) {
            const works = !strict || VARIANT === 'after';
            await checkPlace(tab, place, works, entry.remembers, note);
          }
          if (isGroup) {
            const works = !strict || VARIANT === 'after';
            if (works) await checkReload(tab, entry, strict, note);
            await checkSecondForm(tab, entry.places[0], works, entry.remembers, note);
            if (works) await checkSave(tab, entry, strict, note);
            await open(tab, entry.address, strict);
            await checkReader(tab, entry.places[0], note);
          }
        }
      } catch (error) {
        const text = await tab.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 300)).catch(() => '');
        note('whole page', 'could be checked', [String(error.message).split('\n').slice(0, 3).join(' '), `page: ${tab.url()} "${await tab.title().catch(() => '')}" ${text}`]);
        await tab.screenshot({path: path.join(OUT, `${NAME}-${name}-${strict ? 'strict' : 'plain'}-${entry.name.replace(/ /g, '-')}.png`)}).catch(() => {});
      }
      results.push({browser: `${name} ${browser.version()}`, mode, page: entry.name, scriptErrors: [...new Set(errors)]});
      await tab.close();
    }
    await context.close();
  }
  await browser.close();
}

(async () => {
  const results = [];
  const started = Date.now();
  await Promise.all(BROWSERS.map(name => checkBrowser(name, results).catch(error => {
    results.push({browser: name, mode: '-', page: '-', place: '-', check: 'browser could run', problems: [String(error.message).split('\n')[0]]});
  })));
  fs.mkdirSync(OUT, {recursive: true});
  fs.writeFileSync(path.join(OUT, `result-${NAME}.json`), JSON.stringify(results, null, 1));

  const checks = results.filter(r => r.check);
  const count = {};
  checks.forEach(r => {
    const key = `${r.browser} | ${r.mode} | ${r.page} | ${r.place}`;
    count[key] = count[key] || [0, 0];
    count[key][r.problems.length ? 1 : 0] += 1;
  });
  Object.keys(count).sort().forEach(key => console.log(`${count[key][1] ? 'FAIL' : 'ok  '} ${key}: ${count[key][0]} as expected, ${count[key][1]} not`));
  checks.filter(r => r.problems.length).forEach(r => console.log(`  ! ${r.browser} | ${r.mode} | ${r.page} | ${r.place} | ${r.check}: ${r.problems.join('; ')}`));
  results.filter(r => r.scriptErrors && r.scriptErrors.length).forEach(r => console.log(`  script errors on ${r.page} (${r.browser}, ${r.mode}): ${r.scriptErrors.join(' / ')}`));
  const bad = checks.filter(r => r.problems.length).length;
  console.log(`${NAME}: ${checks.length} checks, ${bad} not as expected, ${Math.round((Date.now() - started) / 1000)} s`);
  process.exitCode = bad || !checks.length ? 1 : 0;
})();
