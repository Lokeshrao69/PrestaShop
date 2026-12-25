<?php
// Only for the temporary test shop: gives it exactly the languages named on the command line.
// Runs inside the shop's container, from a folder in the root of the PrestaShop checkout.
//
//   php prepare-shop.php en fr el
use Symfony\Component\Dotenv\Dotenv;

$root = dirname(__DIR__);
require $root . '/admin-dev/bootstrap.php';
require_once $root . '/autoload.php';
(new Dotenv())->usePutenv(false)->loadEnv($root . '/.env');

// The same start as admin-dev/index.php, without answering a request.
global $kernel;
$kernel = new AdminKernel(_PS_ENV_, _PS_MODE_DEV_);
$kernel->boot();
Context::getContext()->employee = new Employee(1);

$details = [
    'fr' => ['name' => 'Français (French)', 'locale' => 'fr-FR', 'language_code' => 'fr-fr'],
    'el' => ['name' => 'Ελληνικά (Greek)', 'locale' => 'el-GR', 'language_code' => 'el-gr'],
];
$formats = ['date_format_lite' => 'd/m/Y', 'date_format_full' => 'd/m/Y H:i:s', 'is_rtl' => false];
$wanted = array_slice($argv, 1);

foreach (Language::getLanguages(false) as $language) {
    if (!in_array($language['iso_code'], $wanted, true)) {
        (new Language((int) $language['id_lang']))->delete();
    }
}
Language::loadLanguages();
foreach ($wanted as $iso) {
    if (!Language::getIdByIso($iso, true) && !Language::checkAndAddLanguage($iso, $details[$iso] + $formats)) {
        fwrite(STDERR, "The language $iso could not be added.\n");
        exit(1);
    }
}
Language::loadLanguages();

$found = array_column(Language::getLanguages(false), 'iso_code', 'id_lang');
echo 'Languages of the shop: ', json_encode($found), "\n";
exit(array_diff($wanted, $found) || array_diff($found, $wanted) ? 1 : 0);
