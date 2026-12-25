#include "prsl.h"
#include "WiFi.h"
#include "ESPAsyncWebServer.h"
#include "nvs_flash.h"
#include <stdio.h>
#include <string.h>

static const char *load_ssid(void) {
    nvs_handle_t h;
    static char buf[64];
    if (nvs_open("parasol", NVS_READONLY, &h) == ESP_OK) {
        size_t len = sizeof(buf);
        if (nvs_get_str(h, "wifi.ssid", buf, &len) == ESP_OK) {
            nvs_close(h);
            return buf;
        }
        nvs_close(h);
    }
    return "MyNetwork";
}

static const char *load_pass(void) {
    nvs_handle_t h;
    static char buf[64];
    if (nvs_open("parasol", NVS_READONLY, &h) == ESP_OK) {
        size_t len = sizeof(buf);
        if (nvs_get_str(h, "wifi.pass", buf, &len) == ESP_OK) {
            nvs_close(h);
            return buf;
        }
        nvs_close(h);
    }
    return "";
}

static esp_err_t on_ssid_change(const char *group_id, const char *key,
                                 const prsl_val_t *value) {
    (void)key;
    printf("%s changed\n", group_id);
    /* Decision 1: on_set OWNS persistence. Accept by writing the value back
     * (typed), then flag dirty so the browser shows Save and save_to_nvs()
     * persists it. Reject (no write) if invalid. */
    if (value->kind != PRSL_VAL_STRING || !value->u.str) return ESP_ERR_INVALID_ARG;
    if (strlen(value->u.str) > 32) return ESP_ERR_INVALID_ARG;
    printf("  wifi.ssid -> %s\n", value->u.str);
    prsl_set_val("wifi.ssid", value);
    prsl_set_dirty(true);
    return ESP_OK;
}

static esp_err_t save_to_nvs(void) {
    nvs_handle_t h;
    if (nvs_open("parasol", NVS_READWRITE, &h) != ESP_OK) return ESP_FAIL;
    const char *ssid = prsl_get("wifi.ssid");
    if (ssid) nvs_set_str(h, "wifi.ssid", ssid);
    const char *pass = prsl_get("wifi.pass");
    if (pass) nvs_set_str(h, "wifi.pass", pass);
    nvs_commit(h);
    nvs_close(h);
    printf("Saved to NVS\n");
    return ESP_OK;
}

static const prsl_field_opts_t ssid_opts = {
    .on_get = load_ssid,
    .on_set = on_ssid_change,
    .help   = "Network name - 1-32 characters",
    .attrs  = "{\"required\":true,\"maxlength\":32}",
};
static const prsl_field_opts_t pass_opts = {
    .on_get = load_pass,
    .help   = "At least 8 characters",
};
static const prsl_field_opts_t uptime_opts = { .is_status = true };

void app_main(void) {
    nvs_flash_init();
    WiFi.mode(WIFI_AP);
    /* Replace CHANGE-ME-AP before use; see examples/secure for an
     * application-level gate. */
    WiFi.softAP("parasol-config", "CHANGE-ME-AP");
    AsyncWebServer server(80);

    prsl_add_group("wifi", "Wi-Fi Setup");
    prsl_add_group("system", "System Status");

    prsl_add_field(PRSL_TEXT, "wifi", "ssid", "SSID", &ssid_opts);

    prsl_add_field(PRSL_PASSWORD, "wifi", "pass", "Password", &pass_opts);

    prsl_add_field(PRSL_TEXT, "system", "uptime", "Uptime", &uptime_opts);

    prsl_init(&server, save_to_nvs, NULL, NULL);
    prsl_start();

    int seconds = 0;
    while (1) {
        vTaskDelay(pdMS_TO_TICKS(3000));
        seconds += 3;
        char buf[64];
        snprintf(buf, sizeof(buf), "%ds", seconds);
        prsl_set_str("system.uptime", buf);
        prsl_broadcast_status();
    }
}
