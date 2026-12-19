/*
 * Parasol demo — an ESP32 control panel that joins Wi-Fi, drives a mono PWM or
 * RGB WS2812 LED, stores /notes.txt in LittleFS, and shows live status.
 * Adapting it: register before prsl_init(); on_set validates and marks dirty
 * (or discards); on_save persists; on_reset reloads persisted state; never call
 * prsl_stop() from a callback. See ../../API_REFERENCE.md.
 */
#include "prsl.h"
#include "WiFi.h"
#include "ESPAsyncWebServer.h"
#include <LittleFS.h>
#include <nvs.h>
#include <nvs_flash.h>
#include <esp_random.h>
#include <esp_system.h>
#include <esp32-hal-rmt.h>
#include <stdarg.h>
#include <stdio.h>
#include <string.h>

/* ── Configuration ─────────────────────────────────────────── */
#define AP_PREFIX              "parasol-demo-"
#define NVS_NS                 "parasol-demo"
#define NVS_KEY_AP             "ap_pass"
#define PASSWORD_MASK          "********"
#define NOTES_PATH             "/notes.txt"
#define FILE_MAX               2048
#define SSID_MAX               32
#define PASS_MIN               8
#define PASS_MAX               63
#define PIN_MAX                33
#define BRIGHT_MAX             255
#define PHONE_MAX              20
#define EMAIL_MAX              128
#define URL_MAX                256
#define DEFAULT_NOTE           "Hello from the demo note.\nEdit me and Save."
#define DEF_MONO_PIN           2
#define DEF_RGB_PIN            4
#define DEF_BRIGHTNESS         128
#define DEF_COLOR              "#ff9500"
#define LED_PWM_CHANNEL        0
#define LED_PWM_FREQ           5000
#define LED_PWM_BITS           8
#define BLINK_MS               500
#define BOOT_SETTLE_MS         1000
#define JOIN_COUNTDOWN_START   5
#define JOIN_COUNTDOWN_STEP_MS 1000
#define JOIN_RETRY_COUNT       3
#define JOIN_RETRY_MS          10000
#define JOIN_TIMEOUT_MS        10000
#define STATUS_TICK_MS         3000
#define REBOOT_DELAY_MS        500
#define STOP_REBOOT_MS         2000
#define DEMO_DIRTY_DELAY_MS    250
#define UPLOAD_IDLE_MS         15000
#define CONSOLE_MAX            256
enum { LOG_ERROR, LOG_WARN, LOG_INFO, LOG_DEBUG };
#define DEF_LOG_LEVEL LOG_INFO

/* ── State ─────────────────────────────────────────────────── */
static AsyncWebServer g_server(80);
static char g_get_buf[FILE_MAX + 1], g_saved_note[FILE_MAX + 1], g_upload_buf[FILE_MAX + 1];
static size_t g_upload_len;
static char g_ap_ssid[SSID_MAX + 1], g_ap_pass[20], g_console[CONSOLE_MAX];
static bool g_note_exists, g_pass_set, g_pass_pending, g_blink_off, g_stopped, g_console_long;
static char g_pass[PASS_MAX + 1], g_saved_pass[PASS_MAX + 1], g_join_pass[PASS_MAX + 1];
static char g_saved_ssid[SSID_MAX + 1], g_join_ssid[SSID_MAX + 1];
static char g_wifi_text[32] = "Idle", g_home_ip[20] = "—";
enum { WIFI_IDLE, WIFI_COUNTDOWN, WIFI_JOINING, WIFI_RETRY_WAIT, WIFI_CONNECTED, WIFI_FAILED };
static int g_log_level = DEF_LOG_LEVEL, g_led_driver, g_led_pin = -1;
static rmt_obj_t *g_rgb_rmt; static int g_rgb_rmt_pin = -1;
static int g_wifi_state = WIFI_IDLE, g_join_attempts, g_countdown, g_change_count;
static unsigned long g_blink_ms, g_join_begin_at, g_join_print_at, g_attempt_at;
static unsigned long g_last_status_ms, g_reboot_at, g_demo_dirty_at;
static size_t g_console_len;
static volatile uint8_t g_disconnect_reason;
static volatile bool g_status_dirty, g_demo_dirty_pending;

/* ── Log, NVS, LittleFS ────────────────────────────────────── */
static void log_line(int level, const char *fmt, ...) {
    if (level > LOG_WARN && level > g_log_level) return;
    char buf[192]; va_list ap; va_start(ap, fmt); vsnprintf(buf, sizeof buf, fmt, ap); va_end(ap); Serial.println(buf);
}
static bool nvs_read(const char *key, char *out, size_t out_sz) {
    nvs_handle_t h; if (nvs_open(NVS_NS, NVS_READONLY, &h) != ESP_OK) return false;
    size_t len = out_sz; esp_err_t err = nvs_get_str(h, key, out, &len); nvs_close(h); return err == ESP_OK;
}
static bool nvs_write_one(const char *key, const char *value) {
    nvs_handle_t h; if (nvs_open(NVS_NS, NVS_READWRITE, &h) != ESP_OK) return false;
    esp_err_t err = nvs_set_str(h, key, value); if (err == ESP_OK) err = nvs_commit(h); nvs_close(h); return err == ESP_OK;
}
static const char *nvs_get_or(const char *key, const char *def) {
    if (!nvs_read(key, g_get_buf, sizeof g_get_buf)) snprintf(g_get_buf, sizeof g_get_buf, "%s", def); return g_get_buf;
}
static int parse_log_level(const char *s) {
    return !strcmp(s, "error") ? LOG_ERROR : !strcmp(s, "warn") ? LOG_WARN : !strcmp(s, "debug") ? LOG_DEBUG : LOG_INFO;
}
static void load_note_from_fs(void) {
    File f = LittleFS.open(NOTES_PATH, "r");
    if (!f) { g_note_exists = false; snprintf(g_saved_note, sizeof g_saved_note, "%s", DEFAULT_NOTE); return; }
    g_saved_note[f.readBytes(g_saved_note, FILE_MAX)] = '\0'; f.close(); g_note_exists = true;
}
static bool write_note_to_fs(const char *text) {
    File f = LittleFS.open(NOTES_PATH, "w"); if (!f) return false;
    size_t n = strlen(text); bool ok = f.write((const uint8_t *)text, n) == n; f.close();
    if (!ok) return false;
    snprintf(g_saved_note, sizeof g_saved_note, "%s", text); g_note_exists = true; return true;
}
static void load_saved_wifi(void) {
    if (!nvs_read("ssid", g_saved_ssid, sizeof g_saved_ssid)) g_saved_ssid[0] = '\0';
    g_pass_set = nvs_read("password", g_pass, sizeof g_pass) && g_pass[0]; if (!g_pass_set) g_pass[0] = '\0';
    snprintf(g_saved_pass, sizeof g_saved_pass, "%s", g_pass); g_pass_pending = false;
}
static int nvs_int_or(const char *key, int def) { return nvs_read(key, g_get_buf, sizeof g_get_buf) ? atoi(g_get_buf) : def; }
static bool nvs_bool_or(const char *key, bool def) { return nvs_read(key, g_get_buf, sizeof g_get_buf) ? g_get_buf[0] == '1' : def; }
static void load_typed_settings(void) {
    prsl_set_bool("wifi.auto_join", nvs_bool_or("auto_join", true));
    prsl_set_int("led.mono_pin", nvs_int_or("mono_pin", DEF_MONO_PIN));
    prsl_set_int("led.rgb_pin", nvs_int_or("rgb_pin", DEF_RGB_PIN));
    prsl_set_int("led.brightness", nvs_int_or("brightness", DEF_BRIGHTNESS));
    prsl_set_bool("led.enabled", nvs_bool_or("enabled", true));
    prsl_set_bool("demo.change", nvs_bool_or("change", false));
    g_log_level = parse_log_level(nvs_get_or("log_level", "info"));
}
static bool nvs_put(nvs_handle_t h, const char *key, const char *value) { return nvs_set_str(h, key, value ? value : "") == ESP_OK; }
static bool nvs_put_int(nvs_handle_t h, const char *key, const char *path) {
    int v = 0; char b[16]; prsl_get_int(path, &v); snprintf(b, sizeof b, "%d", v); return nvs_put(h, key, b);
}
static bool nvs_put_bool(nvs_handle_t h, const char *key, const char *path) {
    bool v = false; prsl_get_bool(path, &v); return nvs_put(h, key, v ? "1" : "0");
}
static bool nvs_save_all(bool clear_wifi) {
    nvs_handle_t h; if (nvs_open(NVS_NS, NVS_READWRITE, &h) != ESP_OK) return false;
    bool ok = true, wrote_pass = false;
    if (clear_wifi) { (void)nvs_erase_key(h, "ssid"); (void)nvs_erase_key(h, "password"); }
    else {
        ok = nvs_put(h, "ssid", prsl_get("wifi.ssid")) && ok;
        if (g_pass_pending) { if (nvs_set_str(h, "password", g_pass) == ESP_OK) wrote_pass = true; else ok = false; }
    }
    ok = nvs_put_bool(h, "auto_join", "wifi.auto_join") && ok; ok = nvs_put(h, "output", prsl_get("led.output")) && ok;
    ok = nvs_put_int(h, "mono_pin", "led.mono_pin") && ok; ok = nvs_put_int(h, "rgb_pin", "led.rgb_pin") && ok;
    ok = nvs_put_int(h, "brightness", "led.brightness") && ok; ok = nvs_put(h, "color", prsl_get("led.color")) && ok;
    ok = nvs_put(h, "mode", prsl_get("led.mode")) && ok; ok = nvs_put_bool(h, "enabled", "led.enabled") && ok;
    ok = nvs_put(h, "email", prsl_get("owner.email")) && ok; ok = nvs_put(h, "phone", prsl_get("owner.phone")) && ok;
    ok = nvs_put(h, "log_level", prsl_get("advanced.log_level")) && ok;
    ok = nvs_put(h, "manifest_url", prsl_get("advanced.manifest_url")) && ok;
    ok = nvs_put(h, "level", prsl_get("demo.level")) && ok; ok = nvs_put(h, "text", prsl_get("demo.text")) && ok;
    ok = nvs_put_bool(h, "change", "demo.change") && ok;
    esp_err_t commit = ok ? nvs_commit(h) : ESP_FAIL; nvs_close(h);
    if (ok && commit == ESP_OK && wrote_pass) g_pass_pending = false;
    return ok && commit == ESP_OK;
}

/* ── Persisted getters and reload ──────────────────────────── */
static const char *get_ssid(void) { return nvs_get_or("ssid", ""); }
static const char *get_password(void) { return g_pass_set ? PASSWORD_MASK : ""; }
static const char *get_output(void) { return nvs_get_or("output", "mono"); }
static const char *get_color(void) { return nvs_get_or("color", DEF_COLOR); }
static const char *get_mode(void) { return nvs_get_or("mode", "solid"); }
static const char *get_email(void) { return nvs_get_or("email", ""); }
static const char *get_phone(void) { return nvs_get_or("phone", ""); }
static const char *get_log_level_s(void) { return nvs_get_or("log_level", "info"); }
static const char *get_manifest(void) { return nvs_get_or("manifest_url", ""); }
static const char *get_level(void) { return nvs_get_or("level", "none"); }
static const char *get_text(void) { return nvs_get_or("text", "Test message"); }
static const char *get_contents(void) { return g_saved_note; }
static const char *get_notes_label(void) { return g_note_exists ? "notes.txt" : "none"; }
static void reload_store_from_nvs(void) {
    prsl_set_str("wifi.ssid", get_ssid()); prsl_set_str("wifi.password", get_password());
    prsl_set_str("led.output", get_output()); prsl_set_str("led.color", get_color());
    prsl_set_str("led.mode", get_mode()); prsl_set_str("file.contents", get_contents());
    prsl_set_str("file.notes", get_notes_label()); prsl_set_str("owner.email", get_email());
    prsl_set_str("owner.phone", get_phone()); prsl_set_str("advanced.log_level", get_log_level_s());
    prsl_set_str("advanced.manifest_url", get_manifest()); prsl_set_str("demo.level", get_level());
    prsl_set_str("demo.text", get_text()); load_typed_settings();
}

/* ── LED ───────────────────────────────────────────────────── */
static int hex_nibble(char c) {
    return c >= '0' && c <= '9' ? c - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : c >= 'A' && c <= 'F' ? c - 'A' + 10 : 0;
}
/* neopixelWrite() keeps a static RMT handle on its first pin; this tiny helper
 * deinits/reinits when the active RGB pin changes. Timing matches WS2812. */
static void rgb_write(int pin, uint8_t r, uint8_t g, uint8_t b) {
    if (g_rgb_rmt && g_rgb_rmt_pin != pin) { rmtDeinit(g_rgb_rmt); g_rgb_rmt = NULL; g_rgb_rmt_pin = -1; }
    if (!g_rgb_rmt) {
        g_rgb_rmt = rmtInit(pin, RMT_TX_MODE, RMT_MEM_64);
        if (!g_rgb_rmt) return;
        rmtSetTick(g_rgb_rmt, 100); g_rgb_rmt_pin = pin;
    }
    rmt_data_t d[24]; uint8_t c[3] = {g, r, b};
    for (int i = 0; i < 24; i++) {
        bool one = (c[i / 8] & (1 << (7 - (i % 8)))) != 0;
        d[i].level0 = 1; d[i].duration0 = one ? 8 : 4;
        d[i].level1 = 0; d[i].duration1 = one ? 4 : 8;
    }
    rmtWriteBlocking(g_rgb_rmt, d, 24);
}
static void rgb_stop(void) {
    if (!g_rgb_rmt) return;
    rgb_write(g_rgb_rmt_pin, 0, 0, 0);
    rmtDeinit(g_rgb_rmt); g_rgb_rmt = NULL; g_rgb_rmt_pin = -1;
}
static void led_detach(void) {
    if (g_led_driver == 1) { ledcWrite(LED_PWM_CHANNEL, 0); ledcDetachPin(g_led_pin); }
    else if (g_led_driver == 2) rgb_stop();
    g_led_driver = 0; g_led_pin = -1;
}
static void led_apply(void) {
    const char *out = prsl_get("led.output");
    bool mono = !out || strcmp(out, "rgb") != 0;
    int mono_pin = DEF_MONO_PIN, rgb_pin = DEF_RGB_PIN, bright = DEF_BRIGHTNESS; bool enabled = true;
    prsl_get_int("led.mono_pin", &mono_pin); prsl_get_int("led.rgb_pin", &rgb_pin);
    prsl_get_int("led.brightness", &bright); prsl_get_bool("led.enabled", &enabled);
    const char *mode = prsl_get("led.mode");
    bool on = enabled && !(mode && !strcmp(mode, "blink") && g_blink_off);
    int want_driver = mono ? 1 : 2, want_pin = mono ? mono_pin : rgb_pin;
    if (g_led_driver && (g_led_driver != want_driver || g_led_pin != want_pin)) led_detach();
    if (mono) {
        if (g_led_driver != 1) {
            ledcSetup(LED_PWM_CHANNEL, LED_PWM_FREQ, LED_PWM_BITS); ledcAttachPin(mono_pin, LED_PWM_CHANNEL);
            g_led_driver = 1; g_led_pin = mono_pin;
        }
        ledcWrite(LED_PWM_CHANNEL, on ? (uint32_t)bright : 0); return;
    }
    if (g_led_driver != 2) { g_led_driver = 2; g_led_pin = rgb_pin; }
    if (!on) { rgb_write(rgb_pin, 0, 0, 0); return; }
    char color[8]; const char *c = prsl_get("led.color"); snprintf(color, sizeof color, "%s", c ? c : DEF_COLOR);
    int r = 0, g = 0, b = 0;
    if (strlen(color) == 7 && color[0] == '#') {
        r = hex_nibble(color[1]) * 16 + hex_nibble(color[2]); g = hex_nibble(color[3]) * 16 + hex_nibble(color[4]);
        b = hex_nibble(color[5]) * 16 + hex_nibble(color[6]);
    }
    rgb_write(rgb_pin, r * bright / 255, g * bright / 255, b * bright / 255);
}

/* ── Field setters ─────────────────────────────────────────── */
static bool valid_pin(double v, int *out) {
    if (!(v >= 0 && v <= PIN_MAX)) return false;
    int p = (int)v;
    if (v != (double)p || p == 0 || (p >= 6 && p <= 11) || p == 12 || p == 15) return false;
    *out = p; return true;
}
static bool set_str_changed(const char *path, const char *value) {
    const char *old = prsl_get(path); if (old && !strcmp(old, value)) return false;
    prsl_set_str(path, value); return true;
}
static bool set_int_changed(const char *path, int value) {
    int old = 0; if (prsl_get_int(path, &old) == ESP_OK && old == value) return false;
    prsl_set_int(path, value); return true;
}
static bool set_bool_changed(const char *path, bool value) {
    bool old = false; if (prsl_get_bool(path, &old) == ESP_OK && old == value) return false;
    prsl_set_bool(path, value); return true;
}
static esp_err_t on_wifi_set(const char *g, const char *key, const prsl_val_t *v) {
    (void)g;
    if (!strcmp(key, "ssid")) {
        if (v->kind != PRSL_VAL_STRING || !v->u.str || strlen(v->u.str) > SSID_MAX) return ESP_ERR_INVALID_ARG;
        if (set_str_changed("wifi.ssid", v->u.str)) prsl_set_dirty(true); return ESP_OK;
    }
    if (!strcmp(key, "password")) {
        const char *raw = (v->kind == PRSL_VAL_STRING && v->u.str) ? v->u.str : "";
        bool mask = raw[0] != '\0';
        for (const char *p = raw; *p; p++) if (*p != '*') mask = false;
        if (!raw[0] || mask) { prsl_set_str("wifi.password", g_pass_set ? PASSWORD_MASK : ""); return ESP_OK; }
        size_t n = strlen(raw);
        if (n < PASS_MIN || n > PASS_MAX) { log_line(LOG_WARN, "wifi.password rejected: need 8-63 characters"); return ESP_ERR_INVALID_ARG; }
        snprintf(g_pass, sizeof g_pass, "%s", raw); g_pass_set = g_pass_pending = true;
        prsl_set_str("wifi.password", PASSWORD_MASK); prsl_set_dirty(true); return ESP_OK;
    }
    if (!strcmp(key, "auto_join")) {
        if (v->kind != PRSL_VAL_BOOL) return ESP_ERR_INVALID_ARG;
        if (set_bool_changed("wifi.auto_join", v->u.b)) prsl_set_dirty(true); return ESP_OK;
    }
    return ESP_ERR_INVALID_ARG;
}
static esp_err_t on_led_set(const char *g, const char *key, const prsl_val_t *v) {
    (void)g;
    if (!strcmp(key, "output")) {
        if (v->kind != PRSL_VAL_STRING || !v->u.str || (strcmp(v->u.str, "mono") && strcmp(v->u.str, "rgb"))) return ESP_ERR_INVALID_ARG;
        if (set_str_changed("led.output", v->u.str)) { prsl_set_dirty(true); led_apply(); } return ESP_OK;
    }
    if (!strcmp(key, "mono_pin") || !strcmp(key, "rgb_pin")) {
        if (v->kind != PRSL_VAL_NUMBER) return ESP_ERR_INVALID_ARG;
        int pin; if (!valid_pin(v->u.num, &pin)) { log_line(LOG_WARN, "led.%s rejected: unsafe GPIO", key); return ESP_ERR_INVALID_ARG; }
        bool is_mono = !strcmp(key, "mono_pin");
        const char *path = is_mono ? "led.mono_pin" : "led.rgb_pin";
        const char *out = prsl_get("led.output");
        bool active = out && ((is_mono && !strcmp(out, "mono")) || (!is_mono && !strcmp(out, "rgb")));
        int old = -1; prsl_get_int(path, &old);
        if (!active) {   /* discard, not reject: Save still succeeds and ack snaps back */
            if (old != pin) {
                char msg[64]; snprintf(msg, sizeof msg, "Switch LED output to %s to change this pin", is_mono ? "Mono" : "RGB");
                prsl_message(PRSL_MSG_INFO, msg); log_line(LOG_INFO, "%s", msg);
            }
            return ESP_OK;
        }
        if (old == pin) return ESP_OK;
        prsl_set_int(path, pin); prsl_set_dirty(true); led_apply(); return ESP_OK;
    }
    if (!strcmp(key, "brightness")) {
        if (v->kind != PRSL_VAL_NUMBER || !(v->u.num >= 0 && v->u.num <= BRIGHT_MAX) || v->u.num != (double)(int)v->u.num) return ESP_ERR_INVALID_ARG;
        if (set_int_changed("led.brightness", (int)v->u.num)) { prsl_set_dirty(true); led_apply(); } return ESP_OK;
    }
    if (!strcmp(key, "color")) {
        if (v->kind != PRSL_VAL_STRING || !v->u.str) return ESP_ERR_INVALID_ARG;
        const char *c = v->u.str;
        if (strlen(c) != 7 || c[0] != '#') return ESP_ERR_INVALID_ARG;
        for (int i = 1; i < 7; i++)
            if (!((c[i] >= '0' && c[i] <= '9') || (c[i] >= 'a' && c[i] <= 'f') || (c[i] >= 'A' && c[i] <= 'F'))) return ESP_ERR_INVALID_ARG;
        if (set_str_changed("led.color", c)) { prsl_set_dirty(true); led_apply(); } return ESP_OK;
    }
    if (!strcmp(key, "mode")) {
        if (v->kind != PRSL_VAL_STRING || !v->u.str || (strcmp(v->u.str, "solid") && strcmp(v->u.str, "blink"))) return ESP_ERR_INVALID_ARG;
        if (!strcmp(v->u.str, "solid")) g_blink_off = false;
        if (set_str_changed("led.mode", v->u.str)) { prsl_set_dirty(true); led_apply(); } return ESP_OK;
    }
    if (!strcmp(key, "enabled")) {
        if (v->kind != PRSL_VAL_BOOL) return ESP_ERR_INVALID_ARG;
        if (set_bool_changed("led.enabled", v->u.b)) { prsl_set_dirty(true); led_apply(); } return ESP_OK;
    }
    return ESP_ERR_INVALID_ARG;
}
static esp_err_t on_misc_set(const char *g, const char *key, const prsl_val_t *v) {
    (void)g;
    if (!strcmp(key, "contents")) {
        if (v->kind != PRSL_VAL_STRING || !v->u.str) return ESP_ERR_INVALID_ARG;
        if (strlen(v->u.str) > FILE_MAX) { log_line(LOG_WARN, "file.contents rejected: over 2 KB"); return ESP_ERR_INVALID_ARG; }
        if (set_str_changed("file.contents", v->u.str)) prsl_set_dirty(true); return ESP_OK;
    }
    if (!strcmp(key, "email") || !strcmp(key, "phone") || !strcmp(key, "manifest_url")) {
        const char *path = !strcmp(key, "email") ? "owner.email" : !strcmp(key, "phone") ? "owner.phone" : "advanced.manifest_url";
        size_t max = !strcmp(key, "email") ? EMAIL_MAX : !strcmp(key, "phone") ? PHONE_MAX : URL_MAX;
        if (v->kind != PRSL_VAL_STRING || !v->u.str || strlen(v->u.str) > max) return ESP_ERR_INVALID_ARG;
        if (set_str_changed(path, v->u.str)) prsl_set_dirty(true); return ESP_OK;
    }
    if (!strcmp(key, "log_level")) {
        if (v->kind != PRSL_VAL_STRING || !v->u.str) return ESP_ERR_INVALID_ARG;
        if (strcmp(v->u.str, "error") && strcmp(v->u.str, "warn") && strcmp(v->u.str, "info") && strcmp(v->u.str, "debug")) return ESP_ERR_INVALID_ARG;
        if (set_str_changed("advanced.log_level", v->u.str)) { g_log_level = parse_log_level(v->u.str); prsl_set_dirty(true); } return ESP_OK;
    }
    if (!strcmp(key, "level")) {
        if (v->kind != PRSL_VAL_STRING || !v->u.str) return ESP_ERR_INVALID_ARG;
        if (strcmp(v->u.str, "none") && strcmp(v->u.str, "info") && strcmp(v->u.str, "warning") && strcmp(v->u.str, "error")) return ESP_ERR_INVALID_ARG;
        if (set_str_changed("demo.level", v->u.str)) prsl_set_dirty(true); return ESP_OK;
    }
    if (!strcmp(key, "text")) {
        if (v->kind != PRSL_VAL_STRING || !v->u.str || strlen(v->u.str) > PRSL_MSG_MAX) return ESP_ERR_INVALID_ARG;
        if (set_str_changed("demo.text", v->u.str)) prsl_set_dirty(true); return ESP_OK;
    }
    if (!strcmp(key, "change")) {
        if (v->kind != PRSL_VAL_BOOL) return ESP_ERR_INVALID_ARG;
        if (set_bool_changed("demo.change", v->u.b)) prsl_set_dirty(true); return ESP_OK;
    }
    return ESP_ERR_INVALID_ARG;
}

/* ── Upload (RAM only until Save) ──────────────────────────── */
static bool ends_with_txt(const char *name) {
    size_t n = strlen(name); if (n < 4) return false;
    const char *e = name + n - 4;
    return e[0] == '.' && (e[1] == 't' || e[1] == 'T') && (e[2] == 'x' || e[2] == 'X') && (e[3] == 't' || e[3] == 'T');
}
static esp_err_t on_notes_upload(prsl_upload_t *u) {
    switch (u->event) {
    case PRSL_UPLOAD_META:
        g_upload_len = 0;
        if (!ends_with_txt(u->name)) { snprintf(u->err, u->err_len, "Only .txt files"); return ESP_ERR_INVALID_ARG; }
        if (u->size > FILE_MAX) { snprintf(u->err, u->err_len, "File too large (max 2 KB)"); u->status = 413; return ESP_ERR_INVALID_ARG; }
        break;
    case PRSL_UPLOAD_CHUNK:
        if (u->len > FILE_MAX - g_upload_len) { snprintf(u->err, u->err_len, "File too large (max 2 KB)"); u->status = 413; return ESP_ERR_INVALID_ARG; }
        memcpy(g_upload_buf + g_upload_len, u->data, u->len); g_upload_len += u->len; break;
    case PRSL_UPLOAD_END: {
        size_t n = g_upload_len; g_upload_buf[n] = '\0';
        prsl_set_str("file.contents", g_upload_buf); prsl_set_str("file.notes", "notes.txt (pending)");
        prsl_set_dirty(true); prsl_push(); prsl_message(PRSL_MSG_INFO, "notes.txt uploaded — Save to keep");
        Serial.printf("Uploaded %s (%u bytes) — Save to keep\n", u->name, (unsigned)n); g_upload_len = 0; break;
    }
    case PRSL_UPLOAD_ABORT: g_upload_len = 0; Serial.println("Upload ABORT"); break;   /* exactly once */
    }
    return ESP_OK;
}

/* ── Wi-Fi state machine ───────────────────────────────────── */
static void on_wifi_event(arduino_event_id_t event, arduino_event_info_t info) {
    if (event == ARDUINO_EVENT_WIFI_STA_DISCONNECTED) g_disconnect_reason = info.wifi_sta_disconnected.reason;
}
static void wifi_status(int state, const char *text, const char *ip) {
    g_wifi_state = state; snprintf(g_wifi_text, sizeof g_wifi_text, "%s", text);
    snprintf(g_home_ip, sizeof g_home_ip, "%s", ip); g_status_dirty = true;
}
static void cancel_join(void) {
    if (g_wifi_state == WIFI_COUNTDOWN || g_wifi_state == WIFI_JOINING || g_wifi_state == WIFI_RETRY_WAIT) WiFi.disconnect(false, false);
    g_countdown = 0; g_join_attempts = 0; g_join_begin_at = 0; g_join_pass[0] = '\0';
}
static void schedule_join(const char *ssid, bool countdown) {
    cancel_join(); snprintf(g_join_ssid, sizeof g_join_ssid, "%s", ssid);
    snprintf(g_join_pass, sizeof g_join_pass, "%s", g_pass);
    g_countdown = countdown ? JOIN_COUNTDOWN_START : 0;
    unsigned long now = millis(); g_join_print_at = now;
    g_join_begin_at = now + (countdown ? JOIN_COUNTDOWN_START * JOIN_COUNTDOWN_STEP_MS : BOOT_SETTLE_MS);
    wifi_status(WIFI_COUNTDOWN, "Joining", "—");
}
static void begin_join_attempt(void) {
    g_join_attempts++; WiFi.disconnect(false, false); g_disconnect_reason = 0; g_attempt_at = millis();
    wifi_status(WIFI_JOINING, "Joining", "—"); WiFi.begin(g_join_ssid, g_join_pass);
    log_line(LOG_INFO, "Wi-Fi attempt %d/%d for %s", g_join_attempts, JOIN_RETRY_COUNT, g_join_ssid);
}
static const char *take_wifi_fail(void) {
    wl_status_t st = WiFi.status(); uint8_t r = g_disconnect_reason;
    if (st == WL_NO_SSID_AVAIL) { g_disconnect_reason = 0; return "not found"; }
    if (st == WL_CONNECT_FAILED) { g_disconnect_reason = 0; return "password"; }
    if (r == WIFI_REASON_NO_AP_FOUND) { g_disconnect_reason = 0; return "not found"; }
    if (r == WIFI_REASON_AUTH_FAIL || r == WIFI_REASON_AUTH_EXPIRE || r == WIFI_REASON_4WAY_HANDSHAKE_TIMEOUT ||
        r == WIFI_REASON_HANDSHAKE_TIMEOUT || r == WIFI_REASON_MIC_FAILURE || r == WIFI_REASON_ASSOC_FAIL) {
        g_disconnect_reason = 0; return "password";
    }
    if (r == WIFI_REASON_BEACON_TIMEOUT || r == WIFI_REASON_CONNECTION_FAIL || r == WIFI_REASON_TIMEOUT) {
        g_disconnect_reason = 0; return "timeout";
    }
    if (millis() - g_attempt_at >= JOIN_TIMEOUT_MS) { g_disconnect_reason = 0; return "timeout"; }
    return NULL;
}
static void wifi_loop(void) {
    unsigned long now = millis();
    if (g_wifi_state == WIFI_COUNTDOWN) {
        if (g_countdown > 0 && now >= g_join_print_at) {
            char msg[64]; snprintf(msg, sizeof msg, "Joining %s in %d s…", g_join_ssid, g_countdown);
            prsl_message(PRSL_MSG_INFO, msg); log_line(LOG_INFO, "%s", msg);
            g_countdown--; g_join_print_at += JOIN_COUNTDOWN_STEP_MS;
        }
        if (now >= g_join_begin_at) begin_join_attempt(); return;
    }
    if (g_wifi_state == WIFI_RETRY_WAIT) { if (now >= g_join_begin_at) begin_join_attempt(); return; }
    if (g_wifi_state == WIFI_JOINING) {
        if (WiFi.status() == WL_CONNECTED && WiFi.localIP() != IPAddress(0, 0, 0, 0)) {
            char ip[20], msg[64]; snprintf(ip, sizeof ip, "%s", WiFi.localIP().toString().c_str());
            wifi_status(WIFI_CONNECTED, "Connected", ip);
            snprintf(msg, sizeof msg, "Connected to %s", g_join_ssid);
            prsl_message(PRSL_MSG_INFO, msg); log_line(LOG_INFO, "%s", msg);
            Serial.printf("STA IP: %s\n", ip); g_join_attempts = 0; g_join_pass[0] = '\0'; return;
        }
        const char *fail = take_wifi_fail();
        if (fail) {
            WiFi.disconnect(false, false); g_disconnect_reason = 0;
            if (g_join_attempts < JOIN_RETRY_COUNT) {
                g_wifi_state = WIFI_RETRY_WAIT; g_join_begin_at = millis() + JOIN_RETRY_MS;
                log_line(LOG_WARN, "Wi-Fi attempt failed (%s); retrying", fail);
            } else {
                char status[32], msg[64]; snprintf(status, sizeof status, "Failed: %s", fail);
                wifi_status(WIFI_FAILED, status, "—"); snprintf(msg, sizeof msg, "Wi-Fi failed: %s", fail);
                prsl_message(PRSL_MSG_WARNING, msg); log_line(LOG_WARN, "%s", msg); g_join_pass[0] = '\0';
            }
        }
        return;
    }
    if (g_wifi_state == WIFI_CONNECTED && (WiFi.status() != WL_CONNECTED || WiFi.localIP() == IPAddress(0, 0, 0, 0))) {
        g_join_attempts = 0; snprintf(g_join_ssid, sizeof g_join_ssid, "%s", g_saved_ssid);
        snprintf(g_join_pass, sizeof g_join_pass, "%s", g_saved_pass);
        wifi_status(WIFI_RETRY_WAIT, "Joining", "—"); g_join_begin_at = now;
        prsl_message(PRSL_MSG_WARNING, "Wi-Fi dropped; reconnecting"); log_line(LOG_WARN, "Wi-Fi dropped; reconnecting");
    }
}

/* ── Status ────────────────────────────────────────────────── */
static void update_status_fields(void) {
    char up[24], heap[16];
    unsigned long s = millis() / 1000, d = s / 86400, h = (s % 86400) / 3600, m = (s % 3600) / 60;
    if (d) snprintf(up, sizeof up, "%lud %luh %lum %lus", d, h, m, s % 60);
    else if (h) snprintf(up, sizeof up, "%luh %lum %lus", h, m, s % 60);
    else if (m) snprintf(up, sizeof up, "%lum %lus", m, s % 60);
    else snprintf(up, sizeof up, "%lus", s);
    snprintf(heap, sizeof heap, "%u KB", (unsigned)(ESP.getFreeHeap() / 1024));
    prsl_set_str("device.uptime", up); prsl_set_str("device.heap", heap);
    prsl_set_str("device.wifi", g_wifi_text); prsl_set_str("device.home_ip", g_home_ip);
    prsl_set_int("device.rssi", g_wifi_state == WIFI_CONNECTED ? WiFi.RSSI() : 0);
}
static void init_status_fields(void) {
    char chip[48], mac[18], ap_ip[20]; uint8_t m[6];
    snprintf(chip, sizeof chip, "%s rev %u", ESP.getChipModel(), (unsigned)ESP.getChipRevision());
    WiFi.macAddress(m);
    snprintf(mac, sizeof mac, "%02X:%02X:%02X:%02X:%02X:%02X", m[0], m[1], m[2], m[3], m[4], m[5]);
    snprintf(ap_ip, sizeof ap_ip, "%s", WiFi.softAPIP().toString().c_str());
    prsl_set_str("device.chip", chip); prsl_set_str("device.mac", mac);
    prsl_set_str("device.ap_ip", ap_ip); update_status_fields();
}

/* ── Save / Reset / Reboot ─────────────────────────────────── */
static esp_err_t on_save(void) {
    g_demo_dirty_pending = false; g_demo_dirty_at = 0;   /* newer Save supersedes */
    bool simulate = false; prsl_get_bool("demo.change", &simulate);
    if (simulate) prsl_set_bool("demo.change", false);   /* before snapshot */
    char ssid[SSID_MAX + 1]; const char *ps = prsl_get("wifi.ssid"); snprintf(ssid, sizeof ssid, "%s", ps ? ps : "");
    bool clear_wifi = ssid[0] == '\0';
    bool wifi_changed = strcmp(ssid, g_saved_ssid) != 0 || strcmp(g_pass, g_saved_pass) != 0;
    if (clear_wifi) {
        cancel_join(); WiFi.disconnect(false, false);
        g_pass[0] = '\0'; g_pass_set = g_pass_pending = false; prsl_set_str("wifi.password", "");
        wifi_status(WIFI_IDLE, "Idle", "—");
    }
    if (!nvs_save_all(clear_wifi)) { log_line(LOG_ERROR, "Save failed: NVS"); return ESP_FAIL; }
    const char *contents = prsl_get("file.contents"); if (!contents) contents = "";
    if (!g_note_exists || strcmp(contents, g_saved_note) != 0) {
        if (strlen(contents) > FILE_MAX || !write_note_to_fs(contents)) { log_line(LOG_ERROR, "Save failed: /notes.txt"); return ESP_FAIL; }
        Serial.printf("Saved /notes.txt (%u bytes)\n", (unsigned)strlen(contents));
    }
    prsl_set_str("file.notes", "notes.txt");
    if (clear_wifi) g_saved_ssid[0] = g_saved_pass[0] = '\0';
    else { snprintf(g_saved_ssid, sizeof g_saved_ssid, "%s", ssid); snprintf(g_saved_pass, sizeof g_saved_pass, "%s", g_pass); }
    char email[EMAIL_MAX + 1], phone[PHONE_MAX + 1], manifest[URL_MAX + 1];
    const char *v = prsl_get("owner.email"); snprintf(email, sizeof email, "%s", v ? v : "");
    v = prsl_get("owner.phone"); snprintf(phone, sizeof phone, "%s", v ? v : "");
    v = prsl_get("advanced.manifest_url"); snprintf(manifest, sizeof manifest, "%s", v ? v : "");
    prsl_message(PRSL_MSG_INFO, "Saved 18 settings");
    Serial.printf("Saved 18 settings | email=%s phone=%s manifest=%s\n", email, phone, manifest);
    if (clear_wifi) { prsl_message(PRSL_MSG_INFO, "Wi-Fi cleared"); log_line(LOG_INFO, "Wi-Fi cleared"); }
    char level[8], text[PRSL_MSG_MAX + 1];
    v = prsl_get("demo.level"); snprintf(level, sizeof level, "%s", v ? v : "none");
    v = prsl_get("demo.text"); snprintf(text, sizeof text, "%s", v ? v : "");
    if (strcmp(level, "none") && text[0]) {
        prsl_msg_level_t lvl = !strcmp(level, "warning") ? PRSL_MSG_WARNING : !strcmp(level, "error") ? PRSL_MSG_ERROR : PRSL_MSG_INFO;
        prsl_message(lvl, text);
    }
    if (simulate) {
        g_change_count++; char changed[32]; snprintf(changed, sizeof changed, "changed%d@example.com", g_change_count);
        prsl_set_str("owner.email", changed); prsl_message(PRSL_MSG_INFO, "Simulated a server change to Owner email");
        Serial.printf("Simulated server change: owner.email=%s\n", changed);
        /* Library clears dirty after on_save; push again once HTTP flushed. */
        g_demo_dirty_at = millis() + DEMO_DIRTY_DELAY_MS; g_demo_dirty_pending = true;
    }
    if (!clear_wifi) {
        if (!(g_pass_set && strlen(g_pass) >= PASS_MIN)) {
            prsl_message(PRSL_MSG_WARNING, "Enter a Wi-Fi password"); log_line(LOG_WARN, "Wi-Fi not joined: password required");
        } else if (wifi_changed || g_wifi_state == WIFI_FAILED) schedule_join(ssid, true);
    }
    return ESP_OK;
}
static esp_err_t on_reset(void) {
    g_demo_dirty_pending = false; g_upload_len = 0; cancel_join();
    if (WiFi.status() != WL_CONNECTED) WiFi.disconnect(false, false);
    load_saved_wifi(); load_note_from_fs(); reload_store_from_nvs();
    if (WiFi.status() == WL_CONNECTED && g_saved_ssid[0]) {
        char ip[20]; snprintf(ip, sizeof ip, "%s", WiFi.localIP().toString().c_str());
        wifi_status(WIFI_CONNECTED, "Connected", ip);
    } else wifi_status(WIFI_IDLE, "Idle", "—");
    led_apply(); prsl_message(PRSL_MSG_INFO, "Changes discarded — Reset is not a factory reset");
    Serial.println("Reset: changes discarded (not a factory reset)"); return ESP_OK;
}
static esp_err_t on_reboot(void) {
    prsl_message(PRSL_MSG_INFO, "Rebooting…"); Serial.println("Rebooting…");
    g_reboot_at = millis() + REBOOT_DELAY_MS; return ESP_OK;
}

/* ── Serial console ────────────────────────────────────────── */
static void print_help(void) {
    Serial.println("Commands: help | text <line> | msg <info|warning|error> <text> | status | ap | forget | scan | stop");
}
static void print_status(void) {
    static const char *const paths[] = {
        "wifi.ssid", "wifi.password", "led.output", "led.color", "led.mode", "file.notes", "owner.email",
        "owner.phone", "advanced.log_level", "advanced.manifest_url", "demo.level", "demo.text", "device.chip",
        "device.mac", "device.uptime", "device.heap", "device.ap_ip", "device.home_ip", "device.wifi"
    };
    static const char *const bools[] = {"wifi.auto_join", "led.enabled", "demo.change"};
    static const char *const ints[] = {"led.mono_pin", "led.rgb_pin", "led.brightness", "device.rssi"};
    Serial.println("-- settings/status --");
    for (size_t i = 0; i < sizeof paths / sizeof paths[0]; i++) {
        const char *v = prsl_get(paths[i]); Serial.printf("%s=%s\n", paths[i], v ? v : "");
    }
    for (size_t i = 0; i < sizeof bools / sizeof bools[0]; i++) {
        bool b = false; prsl_get_bool(bools[i], &b); Serial.printf("%s=%s\n", bools[i], b ? "true" : "false");
    }
    for (size_t i = 0; i < sizeof ints / sizeof ints[0]; i++) {
        int n = 0; prsl_get_int(ints[i], &n); Serial.printf("%s=%d\n", ints[i], n);
    }
    const char *c = prsl_get("file.contents"); Serial.printf("file.contents=%u bytes\n", (unsigned)(c ? strlen(c) : 0));
}
static void serial_text(const char *line) {
    if (prsl_is_uploading()) { Serial.println("Upload in progress"); return; }
    if (strlen(line) > FILE_MAX) { Serial.println("Text too long (max 2 KB)"); return; }
    if (!write_note_to_fs(line)) { Serial.println("Could not write /notes.txt"); return; }
    g_upload_len = 0; prsl_set_str("file.contents", line); prsl_set_str("file.notes", "notes.txt"); prsl_push();
    prsl_message(PRSL_MSG_INFO, "Note updated on serial — click Apply server to load");
    Serial.println("Saved /notes.txt and pushed the new contents");
}
static void serial_msg(const char *args) {
    const char *sp = strchr(args, ' '); if (!sp) { Serial.println("Usage: msg <info|warning|error> <text>"); return; }
    char level[12]; size_t n = (size_t)(sp - args); if (n >= sizeof level) n = sizeof level - 1;
    memcpy(level, args, n); level[n] = '\0'; prsl_msg_level_t lvl;
    if (!strcmp(level, "info")) lvl = PRSL_MSG_INFO;
    else if (!strcmp(level, "warning")) lvl = PRSL_MSG_WARNING;
    else if (!strcmp(level, "error")) lvl = PRSL_MSG_ERROR;
    else { Serial.println("Usage: msg <info|warning|error> <text>"); return; }
    Serial.println(prsl_message(lvl, sp + 1) == ESP_OK ? "Message sent" : "Message failed");
}
static void serial_forget(void) {
    nvs_handle_t h;
    if (nvs_open(NVS_NS, NVS_READWRITE, &h) == ESP_OK) {
        (void)nvs_erase_key(h, "ssid"); (void)nvs_erase_key(h, "password"); (void)nvs_commit(h); nvs_close(h);
    }
    cancel_join(); WiFi.disconnect(false, false); g_pass[0] = '\0'; g_pass_set = g_pass_pending = false;
    g_saved_ssid[0] = g_saved_pass[0] = '\0'; prsl_set_str("wifi.ssid", ""); prsl_set_str("wifi.password", "");
    wifi_status(WIFI_IDLE, "Idle", "—"); prsl_push(); Serial.println("Wi-Fi credentials forgotten; AP only");
}
static void serial_command(char *line) {
    while (*line == ' ') line++; if (!*line) return;
    if (!strcmp(line, "help")) print_help();
    else if (!strncmp(line, "text ", 5)) serial_text(line + 5);
    else if (!strcmp(line, "text")) Serial.println("Usage: text <line>");
    else if (!strncmp(line, "msg ", 4)) serial_msg(line + 4);
    else if (!strcmp(line, "status")) print_status();
    else if (!strcmp(line, "ap")) Serial.printf("AP: %s  pass: %s\n", g_ap_ssid, g_ap_pass);
    else if (!strcmp(line, "forget")) serial_forget();
    else if (!strcmp(line, "scan")) {
        int n = WiFi.scanNetworks();
        if (n < 0) Serial.println("Scan failed");
        else {
            Serial.printf("Found %d networks:\n", n);
            for (int i = 0; i < n; i++)
                Serial.printf("  %s  RSSI %d  ch %d\n", WiFi.SSID(i).c_str(), (int)WiFi.RSSI(i), (int)WiFi.channel(i));
            WiFi.scanDelete();
        }
    } else if (!strcmp(line, "stop")) {
        Serial.println("Stopping library; rebooting in 2 s"); prsl_stop();
        g_stopped = true; g_reboot_at = millis() + STOP_REBOOT_MS;
    } else print_help();
}
static void serial_loop(void) {
    while (Serial.available()) {
        char c = (char)Serial.read();
        if (c == '\r' || c == '\n') {
            if (g_console_long) { Serial.println("Line too long"); g_console_long = false; g_console_len = 0; }
            else if (g_console_len) { g_console[g_console_len] = '\0'; serial_command(g_console); g_console_len = 0; }
        } else if (g_console_len < CONSOLE_MAX - 1) g_console[g_console_len++] = c;
        else g_console_long = true;
        if (g_stopped) break;
    }
}

/* ── Setup and loop ────────────────────────────────────────── */
static void print_banner(void) {
    uint8_t m[6]; WiFi.macAddress(m);
    Serial.println();
    Serial.printf("Parasol demo — %s rev %u\n", ESP.getChipModel(), (unsigned)ESP.getChipRevision());
    Serial.printf("MAC %02X:%02X:%02X:%02X:%02X:%02X\n", m[0], m[1], m[2], m[3], m[4], m[5]);
    Serial.printf("AP %s  pass %s\n", g_ap_ssid, g_ap_pass);
    Serial.printf("AP IP %s  STA IP: not connected\n", WiFi.softAPIP().toString().c_str());
    Serial.println("Open http://192.168.4.1/ after joining; type help for serial commands.");
}
static const char *output_opts[][2] = {{"mono", "Mono"}, {"rgb", "RGB"}};
static const char *mode_opts[][2] = {{"solid", "Solid"}, {"blink", "Blink"}};
static const char *log_opts[][2] = {{"error", "Error"}, {"warn", "Warn"}, {"info", "Info"}, {"debug", "Debug"}};
static const char *demo_level_opts[][2] = {{"none", "None"}, {"info", "Info"}, {"warning", "Warning"}, {"error", "Error"}};
static const prsl_field_opts_t ssid_opts = {false, get_ssid, on_wifi_set, "Network name (1–32 characters)", "{'maxlength':32,'placeholder':'MyNetwork'}"};
static const prsl_field_opts_t password_opts = {false, get_password, on_wifi_set, "8–63 characters; applied on blur and never shown again", "{'maxlength':64}"};
static const prsl_field_opts_t auto_join_opts = {false, NULL, on_wifi_set, "Join the saved network at boot", NULL};
static const prsl_field_opts_t output_opts_f = {false, get_output, on_led_set, "Mono PWM or an RGB (WS2812) pixel", NULL};
static const prsl_field_opts_t mono_pin_opts = {false, NULL, on_led_set, "PWM pin when Output is Mono", "{'min':0,'max':33,'step':1}"};
static const prsl_field_opts_t rgb_pin_opts = {false, NULL, on_led_set, "WS2812 data pin when Output is RGB", "{'min':0,'max':33,'step':1}"};
static const prsl_field_opts_t brightness_opts = {false, NULL, on_led_set, "PWM duty, or the RGB scale", "{'min':0,'max':255,'step':1}"};
static const prsl_field_opts_t color_opts = {false, get_color, on_led_set, "RGB output only", NULL};
static const prsl_field_opts_t mode_opts_f = {false, get_mode, on_led_set, NULL, NULL};
static const prsl_field_opts_t enabled_opts = {false, NULL, on_led_set, "Turn the LED on or off without changing its settings", NULL};
static const prsl_file_opts_t notes_opts = {get_notes_label, on_notes_upload, ".txt", FILE_MAX, UPLOAD_IDLE_MS, "Text file, up to 2 KB", NULL};
static const prsl_field_opts_t contents_opts = {false, get_contents, on_misc_set, "Saved to /notes.txt on Save", "{'maxlength':2048}"};
static const prsl_field_opts_t email_opts = {false, get_email, on_misc_set, "Optional; echoed by status", NULL};
static const prsl_field_opts_t phone_opts = {false, get_phone, on_misc_set, "Optional; digits, spaces, +, -, ( )", "{'inputmode':'tel','pattern':'[0-9+()\\\\-]{7,20}','maxlength':20,'placeholder':'+1 555 0100'}"};
static const prsl_field_opts_t log_level_opts = {false, get_log_level_s, on_misc_set, "Gates chatter", NULL};
static const prsl_field_opts_t manifest_opts = {false, get_manifest, on_misc_set, "Optional; stored and echoed", NULL};
static const prsl_field_opts_t demo_level_opts_f = {false, get_level, on_misc_set, "Send this message on Save; choose None to stop", NULL};
static const prsl_field_opts_t demo_text_opts = {false, get_text, on_misc_set, "Shown in the status row", NULL};
static const prsl_field_opts_t demo_change_opts = {false, NULL, on_misc_set, "On Save, changes Owner email once and resets this checkbox", NULL};
static const prsl_field_opts_t status_opts = {true, NULL, NULL, NULL, NULL};
static const prsl_field_opts_t uptime_opts = {true, NULL, NULL, "Refreshed every 3 seconds", NULL};

static void register_fields(void) {
    prsl_add_group("wifi", "Wi-Fi");
    prsl_add_group("led", "LED");
    prsl_add_group("file", "File");
    prsl_add_group("owner", "Owner");
    prsl_add_group("advanced", "Advanced");
    prsl_add_group("demo", "Demo");
    prsl_add_group("device", "Device");
    prsl_add_field(PRSL_TEXT, "wifi", "ssid", "SSID", &ssid_opts);
    prsl_add_field(PRSL_PASSWORD, "wifi", "password", "Password", &password_opts);
    prsl_add_field(PRSL_CHECKBOX, "wifi", "auto_join", "Auto-join on boot", &auto_join_opts);
    prsl_add_field_opts(PRSL_SELECT, "led", "output", "Output", output_opts, 2, &output_opts_f);
    prsl_add_field(PRSL_NUMBER, "led", "mono_pin", "Mono pin", &mono_pin_opts);
    prsl_add_field(PRSL_NUMBER, "led", "rgb_pin", "RGB pin", &rgb_pin_opts);
    prsl_add_field(PRSL_RANGE, "led", "brightness", "Brightness", &brightness_opts);
    prsl_add_field(PRSL_COLOR, "led", "color", "Color", &color_opts);
    prsl_add_field_opts(PRSL_RADIO, "led", "mode", "Mode", mode_opts, 2, &mode_opts_f);
    prsl_add_field(PRSL_SWITCH, "led", "enabled", "Enabled", &enabled_opts);
    prsl_add_file_field("file", "notes", "Notes", &notes_opts);
    prsl_add_field(PRSL_TEXTAREA, "file", "contents", "Contents", &contents_opts);
    prsl_add_field(PRSL_EMAIL, "owner", "email", "Email", &email_opts);
    prsl_add_field(PRSL_TEL, "owner", "phone", "Phone", &phone_opts);
    prsl_add_field_opts(PRSL_SELECT, "advanced", "log_level", "Log level", log_opts, 4, &log_level_opts);
    prsl_add_field(PRSL_URL, "advanced", "manifest_url", "Manifest URL", &manifest_opts);
    prsl_add_field_opts(PRSL_RADIO, "demo", "level", "Message level", demo_level_opts, 4, &demo_level_opts_f);
    prsl_add_field(PRSL_TEXT, "demo", "text", "Message text", &demo_text_opts);
    prsl_add_field(PRSL_CHECKBOX, "demo", "change", "Simulate server change", &demo_change_opts);
    prsl_add_field(PRSL_TEXT, "device", "chip", "Chip", &status_opts);
    prsl_add_field(PRSL_TEXT, "device", "mac", "MAC", &status_opts);
    prsl_add_field(PRSL_TEXT, "device", "uptime", "Uptime", &uptime_opts);
    prsl_add_field(PRSL_TEXT, "device", "heap", "Free heap", &status_opts);
    prsl_add_field(PRSL_TEXT, "device", "ap_ip", "AP IP", &status_opts);
    prsl_add_field(PRSL_TEXT, "device", "home_ip", "Home IP", &status_opts);
    prsl_add_field(PRSL_TEXT, "device", "wifi", "Wi-Fi", &status_opts);
    prsl_add_field(PRSL_NUMBER, "device", "rssi", "RSSI", &status_opts);
}
static void init_ap_credentials(void) {
    uint8_t mac[6]; WiFi.macAddress(mac);
    snprintf(g_ap_ssid, sizeof g_ap_ssid, "%s%02X%02X", AP_PREFIX, mac[4], mac[5]);
    if (nvs_read(NVS_KEY_AP, g_ap_pass, sizeof g_ap_pass)) return;
    static const char hex[] = "0123456789abcdef"; char raw[17];
    for (int i = 0; i < 16; i++) raw[i] = hex[esp_random() & 0xf];
    raw[16] = '\0'; snprintf(g_ap_pass, sizeof g_ap_pass, "%.4s-%.4s-%.4s-%.4s", raw, raw + 4, raw + 8, raw + 12);
    nvs_write_one(NVS_KEY_AP, g_ap_pass);
}
void setup() {
    Serial.begin(115200); esp_err_t err = nvs_flash_init();
    if (err == ESP_ERR_NVS_NO_FREE_PAGES || err == ESP_ERR_NVS_NEW_VERSION_FOUND) { nvs_flash_erase(); nvs_flash_init(); }
    LittleFS.begin(true); load_note_from_fs(); load_saved_wifi();
    WiFi.persistent(false); WiFi.setAutoReconnect(false); WiFi.onEvent(on_wifi_event);
    init_ap_credentials(); register_fields(); load_typed_settings();
    prsl_init(&g_server, on_save, on_reset, on_reboot);
    WiFi.mode(WIFI_AP_STA);
    WiFi.softAPConfig(IPAddress(192, 168, 4, 1), IPAddress(192, 168, 4, 1), IPAddress(255, 255, 255, 0));
    WiFi.softAP(g_ap_ssid, g_ap_pass); init_status_fields(); led_apply(); print_banner(); prsl_start();
    bool auto_join = true; char ssid[SSID_MAX + 1]; prsl_get_bool("wifi.auto_join", &auto_join);
    const char *p = prsl_get("wifi.ssid"); snprintf(ssid, sizeof ssid, "%s", p ? p : "");
    if (auto_join && ssid[0] && g_pass_set && strlen(g_pass) >= PASS_MIN) schedule_join(ssid, false);
    else wifi_status(WIFI_IDLE, "Idle", "—");
    g_last_status_ms = millis();
}
void loop() {
    unsigned long now = millis();
    if (g_reboot_at && now >= g_reboot_at) esp_restart();
    if (g_stopped) { delay(10); return; }
    if (g_demo_dirty_pending && now >= g_demo_dirty_at) { g_demo_dirty_pending = false; prsl_set_dirty(true); prsl_push(); }
    wifi_loop();
    if (g_status_dirty || now - g_last_status_ms >= STATUS_TICK_MS) {
        g_last_status_ms = now; update_status_fields(); prsl_broadcast_status(); g_status_dirty = false;
    }
    if (now - g_blink_ms >= BLINK_MS) {
        g_blink_ms = now; g_blink_off = !g_blink_off;
        const char *mode = prsl_get("led.mode"); if (mode && !strcmp(mode, "blink")) led_apply();
    }
    serial_loop(); delay(10);
}
