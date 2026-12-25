/*
 * Parasol focused Wi-Fi setup example.
 *
 * Keeps a management AP up, scans on request, offers SSIDs in the client's
 * accessible suggestion list, persists credentials on Save, and joins only
 * when Join is pressed. Manual SSID entry is always available; see README.md.
 */
#include "prsl.h"
#include "scan_options.h"
#include "WiFi.h"
#include "ESPAsyncWebServer.h"
#include <nvs.h>
#include <nvs_flash.h>
#include <esp_random.h>
#include <esp_wifi.h>
#include <stdio.h>
#include <string.h>

#define AP_PREFIX              "parasol-wifi-"
#define NVS_NS                 "parasol-wifi"
#define NVS_KEY_AP             "ap_pass"

#define SSID_MAX               32
#define PASS_MIN               8
#define PASS_MAX               63

#define SCAN_START_DELAY_MS    100
#define SCAN_COOLDOWN_MS       3000
#define SCAN_TIMEOUT_MS        15000
#define SCAN_INPUT_MAX         32
#define SCAN_MAX_OPTIONS       16
#define JOIN_START_DELAY_MS    250
#define JOIN_TIMEOUT_MS        10000

static AsyncWebServer g_server(80);
static char g_get_ssid_buf[SSID_MAX + 1];

static char g_ap_ssid[SSID_MAX + 1];
static char g_ap_pass[20];

/* g_pass is the real secret in RAM; the field store holds the same secret. */
static char g_pass[PASS_MAX + 1];
static char g_join_ssid[SSID_MAX + 1];
static char g_join_pass[PASS_MAX + 1];
static bool g_pass_set;
static bool g_pass_pending;

enum {
    WIFI_IDLE,
    WIFI_PENDING,
    WIFI_JOINING,
    WIFI_CONNECTED,
    WIFI_FAILED
};
static int g_wifi_state = WIFI_IDLE;
static unsigned long g_join_start_at;
static unsigned long g_join_attempt_at;
static volatile uint8_t g_disconnect_reason;
static char g_wifi_text[32] = "Idle";
static char g_home_ip[20] = "—";
static bool g_status_dirty;

enum {
    SCAN_IDLE,
    SCAN_PENDING,
    SCAN_RUNNING,
    SCAN_COOLDOWN
};
static int g_scan_state = SCAN_IDLE;
static volatile bool g_scan_start_req;
static volatile bool g_scan_cancel_req;
static unsigned long g_scan_start_at;
static unsigned long g_scan_started_at;
static unsigned long g_scan_cooldown_at;
static unsigned long g_scan_tick_at;
static int g_scan_help_secs;
static volatile bool g_scan_done;
static volatile int g_scan_found;

static void set_wifi_button(const char *key, const char *label, const char *help,
                            prsl_button_variant_t variant, bool enabled);
static void refresh_wifi_buttons(void);
static void wifi_status(int state, const char *text, const char *ip);
static void scan_loop(void);
static void wifi_loop(void);
static esp_err_t on_save(void);
static esp_err_t on_wifi_set(const char *group_id, const char *key,
                             const prsl_val_t *v);
static const char *get_ssid(void);
static const char *get_password(void);
static esp_err_t on_scan_press(void);
static esp_err_t on_join_press(void);

/* ── NVS and small helpers ─────────────────────────────────────────────── */

static bool nvs_read(const char *key, char *out, size_t out_sz) {
    nvs_handle_t h;
    if (nvs_open(NVS_NS, NVS_READONLY, &h) != ESP_OK) return false;
    size_t len = out_sz;
    esp_err_t err = nvs_get_str(h, key, out, &len);
    nvs_close(h);
    return err == ESP_OK;
}

static bool nvs_write_one(const char *key, const char *value) {
    nvs_handle_t h;
    if (nvs_open(NVS_NS, NVS_READWRITE, &h) != ESP_OK) return false;
    esp_err_t err = nvs_set_str(h, key, value);
    if (err == ESP_OK) err = nvs_commit(h);
    nvs_close(h);
    return err == ESP_OK;
}

static void load_saved_wifi(void) {
    g_pass_set = nvs_read("password", g_pass, sizeof g_pass) && g_pass[0];
    if (!g_pass_set) g_pass[0] = '\0';
    g_pass_pending = false;
}

static bool set_str_changed(const char *path, const char *value) {
    const char *old = prsl_get(path);
    if (old && !strcmp(old, value)) return false;
    prsl_set_str(path, value);
    return true;
}

static const char *get_ssid(void) {
    if (!nvs_read("ssid", g_get_ssid_buf, sizeof g_get_ssid_buf))
        g_get_ssid_buf[0] = '\0';
    return g_get_ssid_buf;
}

static const char *get_password(void) {
    return g_pass_set ? g_pass : "";
}

static void init_ap_credentials(void) {
    uint8_t mac[6];
    WiFi.macAddress(mac);
    snprintf(g_ap_ssid, sizeof g_ap_ssid, "%s%02X%02X",
             AP_PREFIX, mac[4], mac[5]);
    if (nvs_read(NVS_KEY_AP, g_ap_pass, sizeof g_ap_pass)) return;

    static const char hex[] = "0123456789abcdef";
    char raw[17];
    for (int i = 0; i < 16; i++) raw[i] = hex[esp_random() & 0xf];
    raw[16] = '\0';
    snprintf(g_ap_pass, sizeof g_ap_pass, "%.4s-%.4s-%.4s-%.4s",
             raw, raw + 4, raw + 8, raw + 12);
    nvs_write_one(NVS_KEY_AP, g_ap_pass);
}

static void print_banner(void) {
    Serial.println();
    Serial.printf("Parasol Wi-Fi example — %s rev %u\n",
                  ESP.getChipModel(), (unsigned)ESP.getChipRevision());
    Serial.printf("AP %s  pass %s\n", g_ap_ssid, g_ap_pass);
    Serial.printf("AP IP %s  STA IP: not connected\n",
                  WiFi.softAPIP().toString().c_str());
    Serial.println("Open http://192.168.4.1/ after joining the AP.");
}

/* ── Schema ───────────────────────────────────────────────────────────── */

static esp_err_t on_wifi_set(const char *group_id, const char *key,
                             const prsl_val_t *v) {
    (void)group_id;
    if (!strcmp(key, "ssid")) {
        if (v->kind != PRSL_VAL_STRING || !v->u.str ||
            strlen(v->u.str) > SSID_MAX)
            return ESP_ERR_INVALID_ARG;
        if (set_str_changed("wifi.ssid", v->u.str)) prsl_set_dirty(true);
        return ESP_OK;
    }
    if (!strcmp(key, "password")) {
        if (v->kind == PRSL_VAL_NULL) {
            bool changed = g_pass_set;
            g_pass[0] = '\0';
            g_pass_set = false;
            if (changed) {
                g_pass_pending = true;
                prsl_set_dirty(true);
            }
            prsl_set_str("wifi.password", "");
            return ESP_OK;
        }
        if (v->kind != PRSL_VAL_STRING || !v->u.str)
            return ESP_ERR_INVALID_ARG;
        const char *raw = v->u.str;
        if (!raw[0]) return ESP_OK;   /* keep: the library skips empty strings */
        size_t n = strlen(raw);
        if (n < PASS_MIN || n > PASS_MAX) return ESP_ERR_INVALID_ARG;
        bool changed = !g_pass_set || strcmp(g_pass, raw) != 0;
        snprintf(g_pass, sizeof g_pass, "%s", raw);
        g_pass_set = true;
        if (changed) {
            g_pass_pending = true;
            prsl_set_dirty(true);
        }
        prsl_set_str("wifi.password", g_pass);
        return ESP_OK;
    }
    return ESP_ERR_INVALID_ARG;
}

static void register_fields(void) {
    prsl_add_group("wifi", "Wi-Fi");
    prsl_add_group("status", "Status");

    static const prsl_field_opts_t ssid_opts = {
        .on_get = get_ssid,
        .on_set = on_wifi_set,
        .help   = "Network name (1–32 characters)",
        .attrs  = "{'maxlength':32,'placeholder':'MyNetwork'}",
    };
    prsl_add_field(PRSL_TEXT, "wifi", "ssid", "SSID", &ssid_opts);

    static const prsl_button_opts_t scan_btn_opts = {
        .on_press = on_scan_press,
        .help     = "Find nearby 2.4 GHz networks",
        .variant  = PRSL_BUTTON_SECONDARY,
    };
    prsl_add_button("wifi", "scan", "Scan", &scan_btn_opts);

    static const prsl_field_opts_t password_opts = {
        .on_get = get_password,
        .on_set = on_wifi_set,
        .help   = "8–63 characters; stored write-only; type to replace",
        .attrs  = "{'maxlength':64}",
    };
    prsl_add_field(PRSL_PASSWORD, "wifi", "password", "Password", &password_opts);

    static const prsl_button_opts_t join_btn_opts = {
        .on_press = on_join_press,
        .help     = "Connect using the SSID and password above",
    };
    prsl_add_button("wifi", "join", "Join", &join_btn_opts);

    static const prsl_field_opts_t status_opts = {.is_status = true};
    prsl_add_field(PRSL_TEXT, "status", "wifi", "Wi-Fi", &status_opts);
    prsl_add_field(PRSL_TEXT, "status", "home_ip", "Home IP", &status_opts);
}

/* ── Save ─────────────────────────────────────────────────────────────── */

static void cancel_join(void) {
    if (g_wifi_state == WIFI_PENDING || g_wifi_state == WIFI_JOINING)
        WiFi.disconnect(false, false);
    g_join_start_at = 0;
    g_join_attempt_at = 0;
    g_join_pass[0] = '\0';
}

static esp_err_t on_save(void) {
    char ssid[SSID_MAX + 1];
    const char *ps = prsl_get("wifi.ssid");
    snprintf(ssid, sizeof ssid, "%s", ps ? ps : "");
    bool clear_wifi = ssid[0] == '\0';

    nvs_handle_t h;
    if (nvs_open(NVS_NS, NVS_READWRITE, &h) != ESP_OK) return ESP_FAIL;
    bool ok = true;
    if (clear_wifi) {
        (void)nvs_erase_key(h, "ssid");
        (void)nvs_erase_key(h, "password");
    } else {
        ok = nvs_set_str(h, "ssid", ssid) == ESP_OK && ok;
        if (g_pass_pending) {
            if (g_pass_set) {
                if (nvs_set_str(h, "password", g_pass) != ESP_OK) ok = false;
            } else {
                esp_err_t e = nvs_erase_key(h, "password");
                if (e != ESP_OK && e != ESP_ERR_NVS_NOT_FOUND) ok = false;
            }
        }
    }
    esp_err_t commit = ok ? nvs_commit(h) : ESP_FAIL;
    nvs_close(h);
    if (!ok || commit != ESP_OK) return ESP_FAIL;

    if (clear_wifi) {
        cancel_join();
        g_scan_cancel_req = true;
        WiFi.disconnect(false, false);
        g_pass[0] = '\0';
        g_pass_set = g_pass_pending = false;
        prsl_set_str("wifi.password", "");
        wifi_status(WIFI_IDLE, "Idle", "—");
    } else if (g_pass_pending) {
        g_pass_pending = false;
    }
    prsl_message(PRSL_MSG_INFO, clear_wifi ? "Wi-Fi cleared" : "Saved Wi-Fi credentials");
    Serial.println(clear_wifi ? "Wi-Fi cleared" : "Saved Wi-Fi credentials");
    return ESP_OK;
}

/* ── Buttons and scan state ───────────────────────────────────────────── */

static bool wifi_join_active(void) {
    return g_wifi_state == WIFI_PENDING || g_wifi_state == WIFI_JOINING;
}

static bool wifi_scan_active(void) {
    return g_scan_state != SCAN_IDLE || g_scan_start_req;
}

static void set_wifi_button(const char *key, const char *label, const char *help,
                            prsl_button_variant_t variant, bool enabled) {
    prsl_button_state_t state = {
        .label = label,
        .help = help,
        .variant = variant,
        .outline = false,
        .enabled = enabled,
    };
    prsl_set_button("wifi", key, &state);
}

static void refresh_wifi_buttons(void) {
    bool joining = wifi_join_active();
    bool scanning = wifi_scan_active();
    bool enabled = !joining && !scanning;

    char scan_help[32] = "Find nearby 2.4 GHz networks";
    if (scanning) {
        if (g_scan_state == SCAN_COOLDOWN) {
            snprintf(scan_help, sizeof scan_help, "Try again in %d s",
                     g_scan_help_secs);
        } else {
            snprintf(scan_help, sizeof scan_help, "%s", "Scanning…");
        }
    }
    set_wifi_button("scan", "Scan", scan_help, PRSL_BUTTON_SECONDARY, enabled);
    set_wifi_button("join", "Join",
                    joining ? "Joining…" : "Connect using the SSID and password above",
                    PRSL_BUTTON_PRIMARY, enabled);
}

static esp_err_t on_scan_press(void) {
    if (g_scan_cancel_req || wifi_scan_active() || wifi_join_active())
        return ESP_ERR_INVALID_STATE;
    g_scan_start_req = true;
    refresh_wifi_buttons();
    return ESP_OK;
}

static void scan_fail(void) {
    g_scan_state = SCAN_IDLE;
    g_scan_help_secs = 0;
    prsl_message(PRSL_MSG_WARNING, "Scan failed");
    Serial.println("Scan failed");
    refresh_wifi_buttons();
}

static void enter_scan_cooldown(void) {
    unsigned long now = millis();
    g_scan_state = SCAN_COOLDOWN;
    g_scan_help_secs = 3;
    g_scan_cooldown_at = now + SCAN_COOLDOWN_MS;
    g_scan_tick_at = now + 1000;
    refresh_wifi_buttons();
}

static void scan_finish(int found) {
    static DemoScanInput in[SCAN_INPUT_MAX];
    static DemoScanOption out[SCAN_MAX_OPTIONS];
    static const char *opts[SCAN_MAX_OPTIONS][2];
    int in_n = 0;
    for (int i = 0; i < found && in_n < SCAN_INPUT_MAX; i++) {
        String ssid = WiFi.SSID(i);
        if (!ssid.length() || ssid.length() > SSID_MAX) continue;
        snprintf(in[in_n].ssid, sizeof in[in_n].ssid, "%s", ssid.c_str());
        in[in_n].rssi = WiFi.RSSI(i);
        in_n++;
    }
    int count = demo_build_scan_options(in, in_n, out, SCAN_MAX_OPTIONS);
    WiFi.scanDelete();

    bool ok = true;
    if (count > 0) {
        for (int i = 0; i < count; i++) {
            opts[i][0] = out[i].value;
            opts[i][1] = out[i].label;
        }
        ok = prsl_set_field_options("wifi", "ssid", opts, count) == ESP_OK;
        memset(opts, 0, sizeof opts);
    } else {
        ok = prsl_set_field_options("wifi", "ssid", NULL, 0) == ESP_OK;
    }
    memset(out, 0, sizeof out);
    memset(in, 0, sizeof in);
    if (!ok) {
        scan_fail();
        return;
    }
    if (count == 0) {
        prsl_message(PRSL_MSG_INFO, "No networks found");
        Serial.println("No networks found");
    } else {
        char msg[48];
        snprintf(msg, sizeof msg, "Found %d networks", count);
        prsl_message(PRSL_MSG_INFO, msg);
        Serial.println(msg);
    }
    enter_scan_cooldown();
}

static void scan_loop(void) {
    unsigned long now = millis();
    if (g_scan_cancel_req) {
        g_scan_cancel_req = false;
        g_scan_start_req = false;
        if (g_scan_state == SCAN_RUNNING) {
            esp_wifi_scan_stop();
            WiFi.scanDelete();
        }
        g_scan_done = false;
        g_scan_state = SCAN_IDLE;
        g_scan_help_secs = 0;
        prsl_set_field_options("wifi", "ssid", NULL, 0);
        refresh_wifi_buttons();
        return;
    }
    if (g_scan_state == SCAN_IDLE && g_scan_start_req) {
        g_scan_start_req = false;
        g_scan_state = SCAN_PENDING;
        g_scan_start_at = now + SCAN_START_DELAY_MS;
        refresh_wifi_buttons();
        return;
    }
    if (g_scan_state == SCAN_PENDING) {
        if (now >= g_scan_start_at) {
            /* Start the scan directly so ESP-IDF reports completion; Arduino's
             * async scanComplete() times out after max_ms_per_chan * 20 (6 s by
             * default), which is too short for a full connected scan. */
            wifi_scan_config_t config = {};
            config.scan_type = WIFI_SCAN_TYPE_ACTIVE;
            config.scan_time.active.min = 100;
            config.scan_time.active.max = 300;
            g_scan_done = false;
            g_scan_found = 0;
            WiFi.scanDelete();
            if (esp_wifi_scan_start(&config, false) == ESP_OK) {
                g_scan_state = SCAN_RUNNING;
                g_scan_started_at = now;
                refresh_wifi_buttons();
            } else {
                WiFi.scanDelete();
                scan_fail();
            }
        }
        return;
    }
    if (g_scan_state == SCAN_RUNNING) {
        if (g_scan_done) {
            g_scan_done = false;
            if (g_scan_found < 0) {
                WiFi.scanDelete();
                scan_fail();
                return;
            }
            scan_finish(g_scan_found);
            return;
        }
        if (now - g_scan_started_at >= SCAN_TIMEOUT_MS) {
            esp_wifi_scan_stop();
            WiFi.scanDelete();
            g_scan_done = false;
            scan_fail();
            return;
        }
        return;
    }
    if (g_scan_state == SCAN_COOLDOWN) {
        if (now >= g_scan_cooldown_at) {
            g_scan_state = SCAN_IDLE;
            g_scan_help_secs = 0;
            refresh_wifi_buttons();
            return;
        }
        if (now >= g_scan_tick_at) {
            unsigned long rem = g_scan_cooldown_at - now;
            int secs = (int)((rem + 999) / 1000);
            if (secs < 1) secs = 1;
            g_scan_help_secs = secs;
            g_scan_tick_at = now + 1000;
            refresh_wifi_buttons();
        }
    }
}

/* ── Join state ───────────────────────────────────────────────────────── */

static void on_wifi_event(arduino_event_id_t event, arduino_event_info_t info) {
    if (event == ARDUINO_EVENT_WIFI_SCAN_DONE) {
        g_scan_found = info.wifi_scan_done.status == 0
            ? (int)info.wifi_scan_done.number : -1;
        g_scan_done = true;
    } else if (event == ARDUINO_EVENT_WIFI_STA_DISCONNECTED) {
        g_disconnect_reason = info.wifi_sta_disconnected.reason;
    }
}

static void publish_status(void) {
    prsl_set_str("status.wifi", g_wifi_text);
    prsl_set_str("status.home_ip", g_home_ip);
    prsl_broadcast_status();
    g_status_dirty = false;
}

static void wifi_status(int state, const char *text, const char *ip) {
    g_wifi_state = state;
    snprintf(g_wifi_text, sizeof g_wifi_text, "%s", text);
    snprintf(g_home_ip, sizeof g_home_ip, "%s", ip);
    g_status_dirty = true;
    refresh_wifi_buttons();
}

static esp_err_t on_join_press(void) {
    if (g_scan_cancel_req || wifi_join_active() || wifi_scan_active())
        return ESP_ERR_INVALID_STATE;
    const char *ssid = prsl_get("wifi.ssid");
    if (!ssid || !ssid[0]) {
        prsl_message(PRSL_MSG_WARNING, "Enter a Wi-Fi network");
        return ESP_OK;
    }
    if (!g_pass_set || strlen(g_pass) < PASS_MIN) {
        prsl_message(PRSL_MSG_WARNING, "Enter a Wi-Fi password");
        return ESP_OK;
    }
    snprintf(g_join_ssid, sizeof g_join_ssid, "%s", ssid);
    snprintf(g_join_pass, sizeof g_join_pass, "%s", g_pass);
    g_join_start_at = millis() + JOIN_START_DELAY_MS;
    wifi_status(WIFI_PENDING, "Joining", "—");
    char msg[64];
    snprintf(msg, sizeof msg, "Joining %s…", g_join_ssid);
    prsl_message(PRSL_MSG_INFO, msg);
    return ESP_OK;
}

static const char *take_wifi_fail(unsigned long now) {
    wl_status_t st = WiFi.status();
    uint8_t r = g_disconnect_reason;
    if (st == WL_NO_SSID_AVAIL) {
        g_disconnect_reason = 0;
        return "not found";
    }
    if (st == WL_CONNECT_FAILED) {
        g_disconnect_reason = 0;
        return "authentication";
    }
    if (r == WIFI_REASON_NO_AP_FOUND) {
        g_disconnect_reason = 0;
        return "not found";
    }
    if (r == WIFI_REASON_AUTH_FAIL || r == WIFI_REASON_AUTH_EXPIRE ||
        r == WIFI_REASON_4WAY_HANDSHAKE_TIMEOUT ||
        r == WIFI_REASON_HANDSHAKE_TIMEOUT ||
        r == WIFI_REASON_MIC_FAILURE || r == WIFI_REASON_ASSOC_FAIL) {
        g_disconnect_reason = 0;
        return "authentication";
    }
    if (r == WIFI_REASON_BEACON_TIMEOUT ||
        r == WIFI_REASON_CONNECTION_FAIL || r == WIFI_REASON_TIMEOUT) {
        g_disconnect_reason = 0;
        return "timeout";
    }
    if (now - g_join_attempt_at >= JOIN_TIMEOUT_MS) {
        g_disconnect_reason = 0;
        return "timeout";
    }
    return NULL;
}

static void wifi_loop(void) {
    unsigned long now = millis();
    if (g_wifi_state == WIFI_PENDING && now >= g_join_start_at) {
        g_join_attempt_at = now;
        g_disconnect_reason = 0;
        wifi_status(WIFI_JOINING, "Joining", "—");
        WiFi.begin(g_join_ssid, g_join_pass);
        Serial.printf("Joining %s\n", g_join_ssid);
        return;
    }
    if (g_wifi_state == WIFI_JOINING) {
        if (WiFi.status() == WL_CONNECTED &&
            WiFi.localIP() != IPAddress(0, 0, 0, 0)) {
            char ip[20], msg[64];
            snprintf(ip, sizeof ip, "%s", WiFi.localIP().toString().c_str());
            wifi_status(WIFI_CONNECTED, "Connected", ip);
            snprintf(msg, sizeof msg, "Connected to %s", g_join_ssid);
            prsl_message(PRSL_MSG_INFO, msg);
            Serial.printf("%s  IP %s\n", msg, ip);
            g_join_pass[0] = '\0';
            return;
        }
        const char *fail = take_wifi_fail(now);
        if (fail) {
            WiFi.disconnect(false, false);
            g_disconnect_reason = 0;
            char status[32], msg[96];
            snprintf(status, sizeof status, "Failed: %s", fail);
            wifi_status(WIFI_FAILED, status, "—");
            if (!strcmp(fail, "authentication"))
                snprintf(msg, sizeof msg,
                         "Wi-Fi failed: authentication — check the password");
            else
                snprintf(msg, sizeof msg, "Wi-Fi failed: %s", fail);
            prsl_message(PRSL_MSG_WARNING, msg);
            Serial.println(msg);
            g_join_pass[0] = '\0';
        }
        return;
    }
    if (g_wifi_state == WIFI_CONNECTED &&
        (WiFi.status() != WL_CONNECTED ||
         WiFi.localIP() == IPAddress(0, 0, 0, 0))) {
        wifi_status(WIFI_IDLE, "Idle", "—");
        prsl_message(PRSL_MSG_WARNING, "Wi-Fi disconnected");
        Serial.println("Wi-Fi disconnected");
    }
}

void setup() {
    Serial.begin(115200);
    esp_err_t err = nvs_flash_init();
    if (err == ESP_ERR_NVS_NO_FREE_PAGES || err == ESP_ERR_NVS_NEW_VERSION_FOUND) {
        nvs_flash_erase();
        nvs_flash_init();
    }

    load_saved_wifi();
    WiFi.persistent(false);
    WiFi.setAutoReconnect(false);
    WiFi.onEvent(on_wifi_event);
    init_ap_credentials();

    register_fields();
    prsl_init(&g_server, on_save, NULL, NULL);

    WiFi.mode(WIFI_AP_STA);
    WiFi.softAPConfig(IPAddress(192, 168, 4, 1), IPAddress(192, 168, 4, 1),
                      IPAddress(255, 255, 255, 0));
    WiFi.softAP(g_ap_ssid, g_ap_pass);

    print_banner();
    prsl_start();
    wifi_status(WIFI_IDLE, "Idle", "—");
    publish_status();
}

void loop() {
    if (g_status_dirty) publish_status();
    wifi_loop();
    scan_loop();
    delay(10);
}
