<?php
// Only for the temporary test shop: adds two languages, so that the language dropdowns appear.
// Runs inside the shop's container, from a folder in the root of the PrestaShop checkout.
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

$languages = [
    'fr' => ['name' => 'Français (French)', 'locale' => 'fr-FR', 'language_code' => 'fr-fr'],
    'el' => ['name' => 'Ελληνικά (Greek)', 'locale' => 'el-GR', 'language_code' => 'el-gr'],
];
foreach ($languages as $iso => $details) {
    $details += ['date_format_lite' => 'd/m/Y', 'date_format_full' => 'd/m/Y H:i:s', 'is_rtl' => false];
    if (!Language::checkAndAddLanguage($iso, $details)) {
        fwrite(STDERR, "The language $iso could not be added.\n");
        exit(1);
    }
}

foreach (Language::getLanguages(false) as $language) {
    echo $language['id_lang'], ' ', $language['iso_code'], ' ', $language['name'], "\n";
}
