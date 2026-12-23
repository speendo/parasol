#include "prsl.h"
#include "ESPAsyncWebServer.h"
#include "Preferences.h"
#include <nvs_flash.h>
#include <string.h>

static AsyncWebServer server(80);
static Preferences prefs;
static char saved_name[33] = "device";
static char load_buf[33];

static bool step(esp_err_t err, const char *what) {
    if (err == ESP_OK) return true;
    Serial.printf("%s failed: %s\n", what, esp_err_to_name(err));
    return false;
}

static const char *load_name(void) {
    if (prefs.getString("name", load_buf, sizeof(load_buf)) == 0)
        strcpy(load_buf, saved_name);
    strcpy(saved_name, load_buf);
    return load_buf;
}

static esp_err_t on_name_set(const char *group, const char *key,
                             const prsl_val_t *v) {
    (void)group; (void)key;
    if (v->kind != PRSL_VAL_STRING || !v->u.str || !v->u.str[0] ||
        strlen(v->u.str) > 32) return ESP_ERR_INVALID_ARG;
    if (prsl_set_val("system.name", v) != ESP_OK) return ESP_FAIL;
    /* One field only: multi-field apps must recompute dirty over all fields. */
    prsl_set_dirty(strcmp(v->u.str, saved_name) != 0);
    return ESP_OK;
}

static esp_err_t on_save(void) {
    const char *v = prsl_get("system.name");
    if (!v || strlen(v) > 32 || !prefs.putString("name", v)) return ESP_FAIL;
    strcpy(saved_name, v);
    return ESP_OK;
}

static esp_err_t on_reset(void) {
    return prsl_set_str("system.name", load_name());
}

static const prsl_field_opts_t name_opts = {
    .on_get = load_name,
    .on_set = on_name_set,
    .help   = "Device name (1-32 characters)",
};

void setup() {
    if (nvs_flash_init() != ESP_OK || !prefs.begin("parasol", false)) {
        Serial.println("storage init failed");
        return;
    }
    load_name();
    if (!step(prsl_add_group("system", "System"), "group") ||
        !step(prsl_add_field(PRSL_TEXT, "system", "name", "Name", &name_opts), "field") ||
        !step(prsl_init(&server, on_save, on_reset, NULL), "init") ||
        !step(prsl_start(), "start")) return;
}

void loop() {}
