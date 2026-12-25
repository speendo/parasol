/*
 * Parasol demo — an ESP32 control panel that joins Wi-Fi, drives a mono PWM or
 * RGB WS2812 LED, keeps /notes.txt in LittleFS, and shows live device status.
 *
 * ┌─ How a browser change flows through Parasol ─────────────────────────────┐
 * │ 1. Browser edit ──▶ WebSocket "apply" ──▶ on_set() validates/stores.     │
 * │ 2. on_set() marks the form dirty so the browser shows Save.              │
 * │ 3. Browser Save ──▶ HTTP POST ──▶ on_save() persists to NVS/LittleFS,   │
 * │    Parasol clears dirty, and pushes the saved values back.               │
 * │ 4. Browser Reset ──▶ on_reset() reloads persisted values and pushes.     │
 * │ 5. Browser Reboot ──▶ on_reboot() schedules esp_restart().               │
 * └───────────────────────────────────────────────────────────────────────────┘
 *
 * What this example teaches:
 *   - Register all groups/fields BEFORE prsl_init().
 *   - on_get callbacks load saved values (init and Reset).
 *   - on_set callbacks validate live edits, update the store, and mark dirty.
 *     Returning an error rejects the field ("Rejected: <label>" in the UI);
 *     returning ESP_OK without writing discards the value so the widget snaps
 *     back. Both patterns are used in this file.
 *   - on_save persists; on_reset reloads; on_reboot schedules a restart.
 *   - Callbacks run inside web/upload tasks: keep them quick, and only call
 *     prsl_stop() from loop() (see the serial "stop" test hook).
 *
 * Reading guide:
 *   TOP     Parasol-facing code — field registration first (the schema map),
 *           then getters/setters, upload, and Save/Reset/Reboot callbacks.
 *   MIDDLE  Demo implementation details: storage, value checks, LED, Wi-Fi,
 *           status rows, and the serial console.
 *   BOTTOM  setup() and loop(), where Parasol is initialized and serviced.
 *
 * Naming note:
 *   Functions defined in this file are demo helpers, even when they use an
 *   nvs_* or wifi_* name. The vendor/library APIs keep their own names:
 *   prsl_* is Parasol, nvs_* (nvs_open/nvs_get_str/nvs_set_str/nvs_commit/
 *   nvs_close) is ESP-IDF NVS, WiFi.* and LittleFS.* are Arduino-ESP32 core,
 *   and ledc_* / rmt_* are Arduino core helpers. Our local wrappers are
 *   explicitly marked "Local helper" below.
 *
 * See ../../API_REFERENCE.md for the full Parasol library contract.
 */
#include "prsl.h"
#include "scan_options.h"
#include "WiFi.h"
#include "ESPAsyncWebServer.h"
#include <LittleFS.h>
#include <nvs.h>
#include <nvs_flash.h>
#include <esp_random.h>
#include <esp_system.h>
#include <esp_wifi.h>
#include <esp32-hal-rmt.h>
#include <stdarg.h>
#include <stdio.h>
#include <string.h>

/* ═══════════════════════════════════════════════════════════════════════════
 *  CONFIGURATION
 *  All pins, limits, timings, storage names, and defaults live here.
 * ═══════════════════════════════════════════════════════════════════════════ */

/* Management AP and NVS namespace. */
#define AP_PREFIX              "parasol-demo-"
#define NVS_NS                 "parasol-demo"
#define NVS_KEY_AP             "ap_pass"

/* The Wi-Fi password is write-only: the store keeps the real secret and
 * serializes only its set state; firmware keeps a copy in RAM for joins and
 * writes/erases the saved NVS copy on Save. */

/* Note file and field limits. */
#define NOTES_PATH             "/notes.txt"
#define FILE_MAX               2048
#define SSID_MAX               32
#define PASS_MIN               8
#define PASS_MAX               63
/* Board-specific GPIO limit: classic ESP32 0-33, ESP32-S3 0-48. */
#ifdef DEMO_TARGET_ESP32S3
#define PIN_MAX                48
#define PIN_INPUT_ATTR         "{'min':0,'max':48,'step':1}"
#else
#define PIN_MAX                33
#define PIN_INPUT_ATTR         "{'min':0,'max':33,'step':1}"
#endif
#define BRIGHT_MAX             255
#define PHONE_MAX              20
#define EMAIL_MAX              128
#define URL_MAX                256
#define DEFAULT_NOTE           "Hello from the demo note.\nEdit me and Save."

/* LED defaults and PWM timing. On an ESP32-S3 DevKitC-1 the onboard WS2812 is
 * usually GPIO48; the classic ESP32 default is GPIO4. */
#define DEF_MONO_PIN           2
#ifdef DEMO_TARGET_ESP32S3
#define DEF_RGB_PIN            48
#else
#define DEF_RGB_PIN            4
#endif
#define DEF_BRIGHTNESS         128
#define DEF_COLOR              "#ff9500"
#define LED_PWM_CHANNEL        0
#define LED_PWM_FREQ           5000
#define LED_PWM_BITS           8
#define BLINK_MS               500

/* Wi-Fi join/retry timings. */
#define BOOT_SETTLE_MS         1000
#define JOIN_COUNTDOWN_START   5
#define JOIN_COUNTDOWN_STEP_MS 1000
#define JOIN_RETRY_COUNT       3
#define JOIN_RETRY_MS          10000
#define JOIN_TIMEOUT_MS        10000

/* Wi-Fi scan timings and bounds. */
#define SCAN_START_DELAY_MS    100
#define SCAN_COOLDOWN_MS       3000
#define SCAN_TIMEOUT_MS        15000
#define SCAN_INPUT_MAX         32
#define SCAN_MAX_OPTIONS       16

/* Periodic status and lifecycle timings. */
#define STATUS_TICK_MS         3000
#define REBOOT_DELAY_MS        500
#define STOP_REBOOT_MS         2000
#define DEMO_DIRTY_DELAY_MS    250
#define UPLOAD_IDLE_MS         15000

/* Serial console line buffer. */
#define CONSOLE_MAX            256

/* Serial log levels: warnings and errors always print; info/debug chatter is
 * gated by the Advanced -> Log level field. */
enum { LOG_ERROR, LOG_WARN, LOG_INFO, LOG_DEBUG };
#define DEF_LOG_LEVEL LOG_INFO

/* ═══════════════════════════════════════════════════════════════════════════
 *  RUNTIME STATE
 * ═══════════════════════════════════════════════════════════════════════════ */

/* Parasol's web server. A global keeps it alive for the whole sketch. */
static AsyncWebServer g_server(80);

/* Shared scratch buffer for on_get callbacks. Parasol copies the returned
 * string immediately, so one reusable buffer is enough. */
static char g_get_buf[FILE_MAX + 1];

/* Note state: g_saved_note is the last committed /notes.txt contents (or the
 * default sample before first save); g_upload_buf holds a pending upload in
 * RAM only until Save writes it to LittleFS. */
static char g_saved_note[FILE_MAX + 1];
static char g_upload_buf[FILE_MAX + 1];
static size_t g_upload_len;
static bool g_note_exists;

/* Management AP identity (SSID derives from MAC; passphrase is in NVS). */
static char g_ap_ssid[SSID_MAX + 1];
static char g_ap_pass[20];

/* Wi-Fi credentials. g_pass is the real secret held in RAM and in the field
 * store. g_pass_pending means "password set or cleared on apply, not yet
 * persisted by Save". */
static char g_pass[PASS_MAX + 1];
static char g_saved_pass[PASS_MAX + 1];
static char g_join_pass[PASS_MAX + 1];
static char g_saved_ssid[SSID_MAX + 1];
static char g_join_ssid[SSID_MAX + 1];
static char g_active_ssid[SSID_MAX + 1];
static char g_active_pass[PASS_MAX + 1];
static bool g_pass_set;
static bool g_pass_pending;

/* LED driver state: 0 = detached, 1 = mono PWM (LEDC), 2 = RGB (RMT). */
static int g_led_driver;
static int g_led_pin = -1;
static bool g_blink_off;
static unsigned long g_blink_ms;
static rmt_obj_t *g_rgb_rmt;
static int g_rgb_rmt_pin = -1;

/* Wi-Fi state machine state. */
enum {
    WIFI_IDLE,        /* no saved network, or auto-join disabled */
    WIFI_COUNTDOWN,   /* waiting to start a join (boot settle or Save countdown) */
    WIFI_JOINING,     /* WiFi.begin() called; waiting for success/failure */
    WIFI_RETRY_WAIT,  /* waiting 10 s before the next of 3 attempts */
    WIFI_CONNECTED,   /* joined and has an IP address */
    WIFI_FAILED       /* all attempts failed; next Save or reboot retries */
};
static int g_wifi_state = WIFI_IDLE;
static int g_join_attempts;
static int g_countdown;
static char g_wifi_text[32] = "Idle";
static char g_home_ip[20] = "—";
static unsigned long g_join_begin_at;
static unsigned long g_join_print_at;
static unsigned long g_attempt_at;
static volatile uint8_t g_disconnect_reason;
static bool g_reconnect_pending;

/* Async Wi-Fi scan state. Loop owns all WiFi scan calls; callbacks only set
 * request flags and update button presentation. */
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
static bool g_scan_serial;
static volatile bool g_scan_done;
static volatile int g_scan_found;

/* Status, logging, reboot, and Demo state. */
static int g_log_level = DEF_LOG_LEVEL;
static unsigned long g_last_status_ms;
static unsigned long g_reboot_at;
static volatile bool g_status_dirty;
static bool g_stopped;
static int g_change_count;
static volatile bool g_demo_dirty_pending;
static unsigned long g_demo_dirty_at;

/* Serial console input state. */
static char g_console[CONSOLE_MAX];
static size_t g_console_len;
static bool g_console_long;

/* Local helper prototypes used by the Parasol callbacks below. Their
 * definitions live in the "Demo internals" part of the file; these prototypes
 * let the Parasol-facing code stay near the top for readability. */
static void log_line(int level, const char *fmt, ...);
static const char *nvs_get_or(const char *key, const char *def);
static int parse_log_level(const char *s);
static bool set_str_changed(const char *path, const char *value);
static bool set_int_changed(const char *path, int value);
static bool set_bool_changed(const char *path, bool value);
static bool valid_pin(double v, int *out);
static void led_apply(void);
static void load_typed_settings(void);
static bool nvs_save_all(bool clear_wifi);
static bool write_note_to_fs(const char *text);
static void load_note_from_fs(void);
static void load_saved_wifi(void);
static void cancel_join(void);
static void schedule_join(const char *ssid, bool countdown);
static void wifi_status(int state, const char *text, const char *ip);
static void refresh_wifi_buttons(void);
static void scan_loop(void);

/* Button callbacks referenced by the schema registration below. */
static esp_err_t on_scan_press(void);
static esp_err_t on_join_press(void);

/* Field callbacks referenced by the schema registration below. */
static const char *get_ssid(void);
static const char *get_password(void);
static const char *get_output(void);
static const char *get_color(void);
static const char *get_mode(void);
static const char *get_email(void);
static const char *get_phone(void);
static const char *get_log_level_s(void);
static const char *get_manifest(void);
static const char *get_level(void);
static const char *get_text(void);
static const char *get_contents(void);
static const char *get_notes_label(void);
static esp_err_t on_wifi_set(const char *group_id, const char *key, const prsl_val_t *v);
static esp_err_t on_led_set(const char *group_id, const char *key, const prsl_val_t *v);
static esp_err_t on_misc_set(const char *group_id, const char *key, const prsl_val_t *v);
static esp_err_t on_notes_upload(prsl_upload_t *u);

/* ═══════════════════════════════════════════════════════════════════════════
 *  PARASOL PART 1 — FIELD REGISTRATION (the UI schema)
 *  Groups first, then fields. Reading this gives the map of the whole demo:
 *  every field, its label/help/attrs, and the callbacks that handle it.
 *
 *  The fields, labels, help text, options, and attrs below are specific to
 *  this demo — they are not mandated by Parasol. What Parasol requires is the
 *  registration sequence: prsl_add_group() before fields in that group, and
 *  all groups/fields registered before prsl_init(). The option structs must
 *  live long enough for registration (static const here).
 *
 *  Parasol's registration functions take a pointer to an options struct, so
 *  each field's options sit immediately above its registration call. They are
 *  `static const` to live for the whole program. platformio.ini selects
 *  `-std=gnu++2a`, so we can use named (designated) initializers instead of
 *  positional fields. PIN_INPUT_ATTR matches the frozen classic max 33 in
 *  demo_schema.json, or max 48 in the optional ESP32-S3 env (onboard RGB is
 *  often GPIO48/38). Keep every prsl_add_* call on ONE line: the drift guard
 *  in scripts/check_demo_schema.py parses these lines against demo_schema.json.
 * ═══════════════════════════════════════════════════════════════════════════ */
static void register_fields(void) {
    /* Groups must all exist before any fields can be added. */
    prsl_add_group("wifi", "Wi-Fi");
    prsl_add_group("led", "LED");
    prsl_add_group("file", "File");
    prsl_add_group("owner", "Owner");
    prsl_add_group("advanced", "Advanced");
    prsl_add_group("demo", "Demo");
    prsl_add_group("device", "Device");

    /* ── Wi-Fi ───────────────────────────────────────────────────────────── */

    /* SSID */
    static const prsl_field_opts_t ssid_opts = {
        .on_get = get_ssid,
        .on_set = on_wifi_set,
        .help   = "Network name (1–32 characters)",
        .attrs  = "{'maxlength':32,'placeholder':'MyNetwork'}",
    };
    prsl_add_field(PRSL_TEXT, "wifi", "ssid", "SSID", &ssid_opts);

    /* Scan */
    static const prsl_button_opts_t scan_btn_opts = {
        .on_press = on_scan_press,
        .help     = "Find nearby 2.4 GHz networks",
        .variant  = PRSL_BUTTON_SECONDARY,
    };
    prsl_add_button("wifi", "scan", "Scan", &scan_btn_opts);

    /* Password */
    static const prsl_field_opts_t password_opts = {
        .on_get = get_password,
        .on_set = on_wifi_set,
        .help   = "8–63 characters; stored write-only; type to replace",
        .attrs  = "{'maxlength':64}",
    };
    prsl_add_field(PRSL_PASSWORD, "wifi", "password", "Password", &password_opts);

    /* Join */
    static const prsl_button_opts_t join_btn_opts = {
        .on_press = on_join_press,
        .help     = "Connect using the SSID and password above",
    };
    prsl_add_button("wifi", "join", "Join", &join_btn_opts);

    /* Auto-join on boot */
    static const prsl_field_opts_t auto_join_opts = {
        .on_set = on_wifi_set,
        .help   = "Join the saved network at boot",
    };
    prsl_add_field(PRSL_CHECKBOX, "wifi", "auto_join", "Auto-join on boot", &auto_join_opts);

    /* ── LED ─────────────────────────────────────────────────────────────── */

    /* Output */
    static const char *output_opts[][2] = {{"mono", "Mono"}, {"rgb", "RGB"}};
    static const prsl_field_opts_t output_f_opts = {
        .on_get = get_output,
        .on_set = on_led_set,
        .help   = "Mono PWM or an RGB (WS2812) pixel",
    };
    prsl_add_field_opts(PRSL_SELECT, "led", "output", "Output", output_opts, 2, &output_f_opts);

    /* Mono pin */
    static const prsl_field_opts_t mono_pin_opts = {
        .on_set = on_led_set,
        .help   = "PWM pin when Output is Mono",
        .attrs  = PIN_INPUT_ATTR,
    };
    prsl_add_field(PRSL_NUMBER, "led", "mono_pin", "Mono pin", &mono_pin_opts);

    /* RGB pin */
    static const prsl_field_opts_t rgb_pin_opts = {
        .on_set = on_led_set,
        .help   = "WS2812 data pin when Output is RGB",
        .attrs  = PIN_INPUT_ATTR,
    };
    prsl_add_field(PRSL_NUMBER, "led", "rgb_pin", "RGB pin", &rgb_pin_opts);

    /* Brightness */
    static const prsl_field_opts_t brightness_opts = {
        .on_set = on_led_set,
        .help   = "PWM duty, or the RGB scale",
        .attrs  = "{'min':0,'max':255,'step':1}",
    };
    prsl_add_field(PRSL_RANGE, "led", "brightness", "Brightness", &brightness_opts);

    /* Color */
    static const prsl_field_opts_t color_opts = {
        .on_get = get_color,
        .on_set = on_led_set,
        .help   = "RGB output only",
    };
    prsl_add_field(PRSL_COLOR, "led", "color", "Color", &color_opts);

    /* Mode */
    static const char *mode_opts[][2] = {{"solid", "Solid"}, {"blink", "Blink"}};
    static const prsl_field_opts_t mode_f_opts = {
        .on_get = get_mode,
        .on_set = on_led_set,
    };
    prsl_add_field_opts(PRSL_RADIO, "led", "mode", "Mode", mode_opts, 2, &mode_f_opts);

    /* Enabled */
    static const prsl_field_opts_t enabled_opts = {
        .on_set = on_led_set,
        .help   = "Turn the LED on or off without changing its settings",
    };
    prsl_add_field(PRSL_SWITCH, "led", "enabled", "Enabled", &enabled_opts);

    /* ── File ────────────────────────────────────────────────────────────── */

    /* Notes (upload label) */
    static const prsl_file_opts_t notes_opts = {
        .on_get          = get_notes_label,
        .on_upload       = on_notes_upload,
        .accept          = ".txt",
        .max_size        = FILE_MAX,
        .idle_timeout_ms = UPLOAD_IDLE_MS,
        .help            = "Text file, up to 2 KB",
    };
    prsl_add_file_field("file", "notes", "Notes", &notes_opts);

    /* Contents */
    static const prsl_field_opts_t contents_opts = {
        .on_get = get_contents,
        .on_set = on_misc_set,
        .help   = "Saved to /notes.txt on Save",
        .attrs  = "{'maxlength':2048}",
    };
    prsl_add_field(PRSL_TEXTAREA, "file", "contents", "Contents", &contents_opts);

    /* ── Owner ───────────────────────────────────────────────────────────── */

    /* Email */
    static const prsl_field_opts_t email_opts = {
        .on_get = get_email,
        .on_set = on_misc_set,
        .help   = "Optional; echoed by status",
    };
    prsl_add_field(PRSL_EMAIL, "owner", "email", "Email", &email_opts);

    /* Phone */
    static const prsl_field_opts_t phone_opts = {
        .on_get = get_phone,
        .on_set = on_misc_set,
        .help   = "Optional; digits, spaces, +, -, ( )",
        .attrs  = "{'inputmode':'tel','pattern':'[0-9+()\\\\-]{7,20}','maxlength':20,'placeholder':'+1 555 0100'}",
    };
    prsl_add_field(PRSL_TEL, "owner", "phone", "Phone", &phone_opts);

    /* ── Advanced ────────────────────────────────────────────────────────── */

    /* Log level */
    static const char *log_opts[][2] = {{"error", "Error"}, {"warn", "Warn"}, {"info", "Info"}, {"debug", "Debug"}};
    static const prsl_field_opts_t log_level_opts = {
        .on_get = get_log_level_s,
        .on_set = on_misc_set,
        .help   = "Gates chatter",
    };
    prsl_add_field_opts(PRSL_SELECT, "advanced", "log_level", "Log level", log_opts, 4, &log_level_opts);

    /* Manifest URL */
    static const prsl_field_opts_t manifest_opts = {
        .on_get = get_manifest,
        .on_set = on_misc_set,
        .help   = "Optional; stored and echoed",
    };
    prsl_add_field(PRSL_URL, "advanced", "manifest_url", "Manifest URL", &manifest_opts);

    /* ── Demo ────────────────────────────────────────────────────────────── */

    /* Message level */
    static const char *demo_level_opts[][2] = {{"none", "None"}, {"info", "Info"}, {"warning", "Warning"}, {"error", "Error"}};
    static const prsl_field_opts_t demo_level_f_opts = {
        .on_get = get_level,
        .on_set = on_misc_set,
        .help   = "Send this message on Save; choose None to stop",
    };
    prsl_add_field_opts(PRSL_RADIO, "demo", "level", "Message level", demo_level_opts, 4, &demo_level_f_opts);

    /* Message text */
    static const prsl_field_opts_t demo_text_opts = {
        .on_get = get_text,
        .on_set = on_misc_set,
        .help   = "Shown in the status row",
    };
    prsl_add_field(PRSL_TEXT, "demo", "text", "Message text", &demo_text_opts);

    /* Simulate server change */
    static const prsl_field_opts_t demo_change_opts = {
        .on_set = on_misc_set,
        .help   = "On Save, changes Owner email once and resets this checkbox",
    };
    prsl_add_field(PRSL_CHECKBOX, "demo", "change", "Simulate server change", &demo_change_opts);

    /* ── Device status ───────────────────────────────────────────────────── */

    /* Chip */
    static const prsl_field_opts_t status_opts = {.is_status = true};
    prsl_add_field(PRSL_TEXT, "device", "chip", "Chip", &status_opts);

    /* MAC */
    prsl_add_field(PRSL_TEXT, "device", "mac", "MAC", &status_opts);

    /* Uptime */
    static const prsl_field_opts_t uptime_opts = {
        .is_status = true,
        .help      = "Refreshed every 3 seconds",
    };
    prsl_add_field(PRSL_TEXT, "device", "uptime", "Uptime", &uptime_opts);

    /* Free heap */
    prsl_add_field(PRSL_TEXT, "device", "heap", "Free heap", &status_opts);

    /* AP IP */
    prsl_add_field(PRSL_TEXT, "device", "ap_ip", "AP IP", &status_opts);

    /* Home IP */
    prsl_add_field(PRSL_TEXT, "device", "home_ip", "Home IP", &status_opts);

    /* Wi-Fi */
    prsl_add_field(PRSL_TEXT, "device", "wifi", "Wi-Fi", &status_opts);

    /* RSSI */
    prsl_add_field(PRSL_NUMBER, "device", "rssi", "RSSI", &status_opts);
}

/* ═══════════════════════════════════════════════════════════════════════════
 *  PARASOL PART 2 — FIELD GETTERS (on_get)
 *  Called at init and on Reset to load persisted values into the store.
 * ═══════════════════════════════════════════════════════════════════════════ */

/* Parasol calls these getters (on_get callbacks) once at init and again on
 * Reset to load persisted values into its store.
 *
 * THIS IMPLEMENTATION IS DEMO-SPECIFIC: reading from NVS/LittleFS, choosing
 * defaults, returning the real password secret, and loading the sample note
 * are choices made by this project — Parasol does not require NVS or any
 * particular storage.
 * To be compatible with Parasol, a getter must match prsl_get_cb_t:
 *
 *     const char *get_whatever(void);
 *
 * No arguments; return the persisted value as a string, or NULL for "empty"
 * (type-dependent default). Parasol copies the returned string immediately, so
 * it may point to a reusable buffer or static data.
 *
 * Most getters below call nvs_get_or(), which is OUR local helper — not an
 * ESP-IDF or Parasol API — defined in "DEMO INTERNALS — STORAGE AND SMALL
 * HELPERS" below. It wraps nvs_read() and falls back to a supplied default.
 * The password getter returns the real secret (Parasol serializes only its
 * set state); /notes.txt contents are already in g_saved_note. */
static const char *get_ssid(void) { return nvs_get_or("ssid", ""); }
static const char *get_password(void) { return g_pass_set ? g_pass : ""; }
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

/* Reset reloads every settings field from NVS/LittleFS through these helpers,
 * instead of calling the public prsl_reset(), which would also touch status. */
static void reload_store_from_nvs(void) {
    prsl_set_str("wifi.ssid", get_ssid());
    prsl_set_str("wifi.password", get_password());
    prsl_set_str("led.output", get_output());
    prsl_set_str("led.color", get_color());
    prsl_set_str("led.mode", get_mode());
    prsl_set_str("file.contents", get_contents());
    prsl_set_str("file.notes", get_notes_label());
    prsl_set_str("owner.email", get_email());
    prsl_set_str("owner.phone", get_phone());
    prsl_set_str("advanced.log_level", get_log_level_s());
    prsl_set_str("advanced.manifest_url", get_manifest());
    prsl_set_str("demo.level", get_level());
    prsl_set_str("demo.text", get_text());
    load_typed_settings();
}

/* ═══════════════════════════════════════════════════════════════════════════
 *  PARASOL PART 3 — FIELD SETTERS (on_set)
 *  Called when the browser applies a field change (on blur/change, or Save).
 *
 * THIS IMPLEMENTATION IS DEMO-SPECIFIC: validating pins, rejecting short
 * Wi-Fi passwords, capturing the real secret, updating the LED live, etc. are
 * rules owned by this project, not by Parasol. To be compatible with Parasol,
 * an on_set callback must match prsl_set_cb_t:
 *
 *     esp_err_t on_set(const char *group_id, const char *key,
 *                      const prsl_val_t *value);
 *
 * Inspect value->kind (STRING/NUMBER/BOOL/NULL) and value->u.*; the pointer is
 * valid only during the call. Accept by writing the value back with
 * prsl_set_val()/prsl_set_*() (optionally transformed) and mark dirty with
 * prsl_set_dirty(true); discard by writing nothing; or return anything other
 * than ESP_OK to reject the field/batch.
 *
 * prsl_set_*, prsl_set_dirty, prsl_message, and prsl_get are Parasol APIs. The
 * helpers called here are OURS, defined in "DEMO INTERNALS" below:
 * set_*_changed() (dirty only on real changes), valid_pin() (GPIO safety),
 * led_apply() (live LED update), log_line(), and parse_log_level().
 * ═══════════════════════════════════════════════════════════════════════════ */

/* Wi-Fi fields: SSID, password, auto-join. */
static esp_err_t on_wifi_set(const char *group_id, const char *key,
                             const prsl_val_t *v) {
    (void)group_id;

    if (!strcmp(key, "ssid")) {
        if (v->kind != PRSL_VAL_STRING || !v->u.str || strlen(v->u.str) > SSID_MAX)
            return ESP_ERR_INVALID_ARG;
        if (set_str_changed("wifi.ssid", v->u.str)) prsl_set_dirty(true);
        return ESP_OK;
    }

    if (!strcmp(key, "password")) {
        /* Explicit null clears; the UI Clear button sends it. */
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

        /* WPA2 passphrases are 8-63 characters. A rejection here shows
         * "Rejected: Password" in the browser; log the reason on serial. */
        size_t n = strlen(raw);
        if (n < PASS_MIN || n > PASS_MAX) {
            log_line(LOG_WARN, "wifi.password rejected: need 8-63 characters");
            return ESP_ERR_INVALID_ARG;
        }

        /* Keep the real secret in RAM and in the store; on_save writes or
         * erases the NVS copy only after the user commits. */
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

    if (!strcmp(key, "auto_join")) {
        if (v->kind != PRSL_VAL_BOOL) return ESP_ERR_INVALID_ARG;
        if (set_bool_changed("wifi.auto_join", v->u.b)) prsl_set_dirty(true);
        return ESP_OK;
    }

    return ESP_ERR_INVALID_ARG;
}

/* LED fields: output, pins, brightness, color, mode, enabled. */
static esp_err_t on_led_set(const char *group_id, const char *key,
                            const prsl_val_t *v) {
    (void)group_id;

    if (!strcmp(key, "output")) {
        if (v->kind != PRSL_VAL_STRING || !v->u.str ||
            (strcmp(v->u.str, "mono") && strcmp(v->u.str, "rgb")))
            return ESP_ERR_INVALID_ARG;
        if (set_str_changed("led.output", v->u.str)) {
            prsl_set_dirty(true);
            led_apply();   /* switches live */
        }
        return ESP_OK;
    }

    if (!strcmp(key, "mono_pin") || !strcmp(key, "rgb_pin")) {
        if (v->kind != PRSL_VAL_NUMBER) return ESP_ERR_INVALID_ARG;
        int pin;
        if (!valid_pin(v->u.num, &pin)) {
            log_line(LOG_WARN, "led.%s rejected: unsafe GPIO", key);
            return ESP_ERR_INVALID_ARG;
        }

        bool is_mono = !strcmp(key, "mono_pin");
        const char *path = is_mono ? "led.mono_pin" : "led.rgb_pin";
        const char *out = prsl_get("led.output");
        bool active = out && ((is_mono && !strcmp(out, "mono")) ||
                              (!is_mono && !strcmp(out, "rgb")));
        int old = -1;
        prsl_get_int(path, &old);

        if (!active) {
            /* Discard, not reject: writing nothing returns ESP_OK, so a Save
             * body still succeeds and the ack snaps the widget back to the
             * stored pin. An unchanged value stays silent. */
            if (old != pin) {
                char msg[64];
                snprintf(msg, sizeof msg,
                         "Switch LED output to %s to change this pin",
                         is_mono ? "Mono" : "RGB");
                prsl_message(PRSL_MSG_INFO, msg);
                log_line(LOG_INFO, "%s", msg);
            }
            return ESP_OK;
        }

        if (old == pin) return ESP_OK;
        prsl_set_int(path, pin);
        prsl_set_dirty(true);
        led_apply();
        return ESP_OK;
    }

    if (!strcmp(key, "brightness")) {
        if (v->kind != PRSL_VAL_NUMBER ||
            !(v->u.num >= 0 && v->u.num <= BRIGHT_MAX) ||
            v->u.num != (double)(int)v->u.num)
            return ESP_ERR_INVALID_ARG;
        if (set_int_changed("led.brightness", (int)v->u.num)) {
            prsl_set_dirty(true);
            led_apply();
        }
        return ESP_OK;
    }

    if (!strcmp(key, "color")) {
        if (v->kind != PRSL_VAL_STRING || !v->u.str) return ESP_ERR_INVALID_ARG;
        const char *c = v->u.str;
        if (strlen(c) != 7 || c[0] != '#') return ESP_ERR_INVALID_ARG;
        for (int i = 1; i < 7; i++) {
            if (!((c[i] >= '0' && c[i] <= '9') ||
                  (c[i] >= 'a' && c[i] <= 'f') ||
                  (c[i] >= 'A' && c[i] <= 'F')))
                return ESP_ERR_INVALID_ARG;
        }
        if (set_str_changed("led.color", c)) {
            prsl_set_dirty(true);
            led_apply();
        }
        return ESP_OK;
    }

    if (!strcmp(key, "mode")) {
        if (v->kind != PRSL_VAL_STRING || !v->u.str ||
            (strcmp(v->u.str, "solid") && strcmp(v->u.str, "blink")))
            return ESP_ERR_INVALID_ARG;
        if (!strcmp(v->u.str, "solid")) g_blink_off = false;
        if (set_str_changed("led.mode", v->u.str)) {
            prsl_set_dirty(true);
            led_apply();
        }
        return ESP_OK;
    }

    if (!strcmp(key, "enabled")) {
        if (v->kind != PRSL_VAL_BOOL) return ESP_ERR_INVALID_ARG;
        if (set_bool_changed("led.enabled", v->u.b)) {
            prsl_set_dirty(true);
            led_apply();
        }
        return ESP_OK;
    }

    return ESP_ERR_INVALID_ARG;
}

/* File contents, Owner, Advanced, and Demo text fields. */
static esp_err_t on_misc_set(const char *group_id, const char *key,
                             const prsl_val_t *v) {
    (void)group_id;

    if (!strcmp(key, "contents")) {
        if (v->kind != PRSL_VAL_STRING || !v->u.str) return ESP_ERR_INVALID_ARG;
        if (strlen(v->u.str) > FILE_MAX) {
            log_line(LOG_WARN, "file.contents rejected: over 2 KB");
            return ESP_ERR_INVALID_ARG;
        }
        /* Stored in RAM now; on_save writes /notes.txt to LittleFS. */
        if (set_str_changed("file.contents", v->u.str)) prsl_set_dirty(true);
        return ESP_OK;
    }

    if (!strcmp(key, "email") || !strcmp(key, "phone") ||
        !strcmp(key, "manifest_url")) {
        const char *path = !strcmp(key, "email") ? "owner.email" :
                           !strcmp(key, "phone") ? "owner.phone" :
                           "advanced.manifest_url";
        size_t max = !strcmp(key, "email") ? EMAIL_MAX :
                     !strcmp(key, "phone") ? PHONE_MAX : URL_MAX;
        if (v->kind != PRSL_VAL_STRING || !v->u.str || strlen(v->u.str) > max)
            return ESP_ERR_INVALID_ARG;
        if (set_str_changed(path, v->u.str)) prsl_set_dirty(true);
        return ESP_OK;
    }

    if (!strcmp(key, "log_level")) {
        if (v->kind != PRSL_VAL_STRING || !v->u.str) return ESP_ERR_INVALID_ARG;
        if (strcmp(v->u.str, "error") && strcmp(v->u.str, "warn") &&
            strcmp(v->u.str, "info") && strcmp(v->u.str, "debug"))
            return ESP_ERR_INVALID_ARG;
        if (set_str_changed("advanced.log_level", v->u.str)) {
            g_log_level = parse_log_level(v->u.str);
            prsl_set_dirty(true);
        }
        return ESP_OK;
    }

    if (!strcmp(key, "level")) {
        if (v->kind != PRSL_VAL_STRING || !v->u.str) return ESP_ERR_INVALID_ARG;
        if (strcmp(v->u.str, "none") && strcmp(v->u.str, "info") &&
            strcmp(v->u.str, "warning") && strcmp(v->u.str, "error"))
            return ESP_ERR_INVALID_ARG;
        if (set_str_changed("demo.level", v->u.str)) prsl_set_dirty(true);
        return ESP_OK;
    }

    if (!strcmp(key, "text")) {
        if (v->kind != PRSL_VAL_STRING || !v->u.str ||
            strlen(v->u.str) > PRSL_MSG_MAX)
            return ESP_ERR_INVALID_ARG;
        if (set_str_changed("demo.text", v->u.str)) prsl_set_dirty(true);
        return ESP_OK;
    }

    if (!strcmp(key, "change")) {
        if (v->kind != PRSL_VAL_BOOL) return ESP_ERR_INVALID_ARG;
        if (set_bool_changed("demo.change", v->u.b)) prsl_set_dirty(true);
        return ESP_OK;
    }

    return ESP_ERR_INVALID_ARG;
}

/* ═══════════════════════════════════════════════════════════════════════════
 *  PARASOL PART 4 — FILE UPLOAD CALLBACK (on_upload)
 *  Uploads stay in RAM; Save writes /notes.txt to LittleFS.
 *
 * THIS IMPLEMENTATION IS DEMO-SPECIFIC: accepting only .txt up to 2 KB,
 * buffering in RAM until Save, and writing /notes.txt are choices of this
 * project, not Parasol requirements. To be compatible with Parasol, an upload
 * callback must match prsl_upload_cb_t:
 *
 *     esp_err_t on_upload(prsl_upload_t *u);
 *
 * Switch on u->event: META (validate metadata before bytes), CHUNK (consume
 * u->data/u->len during the call), END (commit), or ABORT (cleanup, exactly
 * once). Return ESP_OK on success or an error to reject (write a reason into
 * u->err/u->status where useful).
 *
 * Note on validation: notes_opts below already declares accept = ".txt" and
 * max_size = FILE_MAX, which Parasol enforces before calling META and while
 * receiving chunks. The explicit checks in on_notes_upload() are therefore
 * defensive/demonstrative; a project can also add content rules that
 * accept/max_size cannot express by rejecting from META/CHUNK/END with an
 * error (Parasol guarantees one ABORT for cleanup).
 *
 * on_notes_upload() is the Parasol upload callback; prsl_set_*, prsl_push,
 * and prsl_message are Parasol APIs. ends_with_txt() is our local helper just
 * below. write_note_to_fs() (called later by on_save) is a local LittleFS
 * helper in "DEMO INTERNALS — STORAGE AND SMALL HELPERS" below.
 * ═══════════════════════════════════════════════════════════════════════════ */

static bool ends_with_txt(const char *name) {
    size_t n = strlen(name);
    if (n < 4) return false;
    const char *e = name + n - 4;
    return e[0] == '.' &&
           (e[1] == 't' || e[1] == 'T') &&
           (e[2] == 'x' || e[2] == 'X') &&
           (e[3] == 't' || e[3] == 'T');
}

/* Parasol streams META -> CHUNK* -> END (or ABORT). The note field is special:
 * uploads stay in g_upload_buf and never touch /notes.txt until Save commits
 * the textarea value. ABORT fires exactly once for every upload that reached
 * META; END and ABORT are mutually exclusive. */
static esp_err_t on_notes_upload(prsl_upload_t *u) {
    switch (u->event) {
    case PRSL_UPLOAD_META:
        /* Parasol already checked .txt/size from notes_opts before META; this
         * explicit check also documents the callback rejection path. */
        g_upload_len = 0;
        if (!ends_with_txt(u->name)) {
            snprintf(u->err, u->err_len, "Only .txt files");
            return ESP_ERR_INVALID_ARG;
        }
        if (u->size > FILE_MAX) {
            snprintf(u->err, u->err_len, "File too large (max 2 KB)");
            u->status = 413;
            return ESP_ERR_INVALID_ARG;
        }
        break;

    case PRSL_UPLOAD_CHUNK:
        /* Parasol enforces max_size per chunk; keep the RAM-buffer bound too
         * so this callback stays safe if reused with different options. */
        if (u->len > FILE_MAX - g_upload_len) {
            snprintf(u->err, u->err_len, "File too large (max 2 KB)");
            u->status = 413;
            return ESP_ERR_INVALID_ARG;
        }
        memcpy(g_upload_buf + g_upload_len, u->data, u->len);
        g_upload_len += u->len;
        break;

    case PRSL_UPLOAD_END: {
        size_t n = g_upload_len;
        g_upload_buf[n] = '\0';
        /* Put the upload in the store and mark the label pending. An untouched
         * same-tab upload applies silently; other tabs (or a tab edited during
         * upload) get the server-change dialog. Save writes it to LittleFS. */
        prsl_set_str("file.contents", g_upload_buf);
        prsl_set_str("file.notes", "notes.txt (pending)");
        prsl_set_dirty(true);
        prsl_push();
        prsl_message(PRSL_MSG_INFO, "notes.txt uploaded — Save to keep");
        Serial.printf("Uploaded %s (%u bytes) — Save to keep\n",
                      u->name, (unsigned)n);
        g_upload_len = 0;
        break;
    }

    case PRSL_UPLOAD_ABORT:
        /* Cancel, disconnect, timeout, or prsl_stop(): discard RAM only. */
        g_upload_len = 0;
        Serial.println("Upload ABORT");
        break;
    }
    return ESP_OK;
}

/* ═══════════════════════════════════════════════════════════════════════════
 *  PARASOL PART 5 — SAVE / RESET / REBOOT CALLBACKS
 *
 * THIS IMPLEMENTATION IS DEMO-SPECIFIC: what to persist (NVS/LittleFS), the
 * Wi-Fi join scheduling, the Demo message/server-change simulation, and the
 * delayed restart policy belong to this project, not Parasol. The callback
 * heads expected by Parasol are:
 *
 *     esp_err_t on_save(void);    // persist current values; ESP_OK clears dirty
 *     esp_err_t on_reset(void);   // reload persisted values into the store
 *     esp_err_t on_reboot(void);  // pre-reboot work; returning lets HTTP reply
 *
 * Pass these pointers to prsl_init(&server, on_save, on_reset, on_reboot)
 * (NULL hides Reset/Reboot). Callbacks run inside request tasks: return
 * ESP_OK or an error, and keep them quick.
 *
 * prsl_get, prsl_set_*, and prsl_message are Parasol APIs. The helpers they call
 * are OURS, defined in "DEMO INTERNALS" below: nvs_save_all(), write_note_to_fs(),
 * load_saved_wifi(), load_note_from_fs(), reload_store_from_nvs(), cancel_join(),
 * schedule_join(), wifi_status(), and led_apply().
 * ═══════════════════════════════════════════════════════════════════════════ */

/* Save is the persistence transaction:
 *   1. clear the one-shot Demo checkbox and any stale deferred dirty push;
 *   2. write settings/credentials to NVS (the saved snapshot);
 *   3. write /notes.txt only if it changed;
 *   4. emit messages and echo owner/manifest fields on serial;
 *   5. if Demo "Simulate server change" was checked, change Owner email AFTER
 *      the snapshot, push it once the Save HTTP response has flushed, and stay
 *      dirty so Save remains available; Reset restores the snapshot;
 *   6. persist credentials only; Join is an explicit button action.
 */
static esp_err_t on_save(void) {
    /* A newer Save supersedes an older Demo dirty push still waiting in loop. */
    g_demo_dirty_pending = false;
    g_demo_dirty_at = 0;

    bool simulate = false;
    prsl_get_bool("demo.change", &simulate);
    if (simulate) prsl_set_bool("demo.change", false);   /* before snapshot */

    char ssid[SSID_MAX + 1];
    const char *ps = prsl_get("wifi.ssid");
    snprintf(ssid, sizeof ssid, "%s", ps ? ps : "");
    bool clear_wifi = ssid[0] == '\0';
    bool wifi_changed = strcmp(ssid, g_saved_ssid) != 0 ||
                        strcmp(g_pass, g_saved_pass) != 0;

    if (clear_wifi) {
        /* Empty SSID is the UI equivalent of serial "forget". */
        cancel_join();
        g_scan_cancel_req = true;
        WiFi.disconnect(false, false);
        g_pass[0] = '\0';
        g_active_ssid[0] = '\0';
        g_active_pass[0] = '\0';
        g_pass_set = g_pass_pending = false;
        prsl_set_str("wifi.password", "");
        wifi_status(WIFI_IDLE, "Idle", "—");
    }

    if (!nvs_save_all(clear_wifi)) {
        log_line(LOG_ERROR, "Save failed: NVS");
        return ESP_FAIL;
    }

    const char *contents = prsl_get("file.contents");
    if (!contents) contents = "";
    if (!g_note_exists || strcmp(contents, g_saved_note) != 0) {
        if (strlen(contents) > FILE_MAX || !write_note_to_fs(contents)) {
            log_line(LOG_ERROR, "Save failed: /notes.txt");
            return ESP_FAIL;
        }
        Serial.printf("Saved /notes.txt (%u bytes)\n", (unsigned)strlen(contents));
    }
    prsl_set_str("file.notes", "notes.txt");

    if (clear_wifi) {
        g_saved_ssid[0] = '\0';
        g_saved_pass[0] = '\0';
    } else {
        snprintf(g_saved_ssid, sizeof g_saved_ssid, "%s", ssid);
        snprintf(g_saved_pass, sizeof g_saved_pass, "%s", g_pass);
    }

    /* Echo the stored-only Owner/Manifest fields on serial as documented. */
    char email[EMAIL_MAX + 1], phone[PHONE_MAX + 1], manifest[URL_MAX + 1];
    const char *v = prsl_get("owner.email");
    snprintf(email, sizeof email, "%s", v ? v : "");
    v = prsl_get("owner.phone");
    snprintf(phone, sizeof phone, "%s", v ? v : "");
    v = prsl_get("advanced.manifest_url");
    snprintf(manifest, sizeof manifest, "%s", v ? v : "");
    /* 18 = the 19 registered settings fields minus the file label (the note
     * contents is persisted through file.contents -> /notes.txt). */
    prsl_message(PRSL_MSG_INFO, "Saved 18 settings");
    Serial.printf("Saved 18 settings | email=%s phone=%s manifest=%s\n",
                  email, phone, manifest);

    if (clear_wifi) {
        prsl_message(PRSL_MSG_INFO, "Wi-Fi cleared");
        log_line(LOG_INFO, "Wi-Fi cleared");
    }

    /* Demo -> Message level: emit on every Save while a level is selected.
     * The level itself stays selected; the user chooses None to stop. */
    char level[8], text[PRSL_MSG_MAX + 1];
    v = prsl_get("demo.level");
    snprintf(level, sizeof level, "%s", v ? v : "none");
    v = prsl_get("demo.text");
    snprintf(text, sizeof text, "%s", v ? v : "");
    if (strcmp(level, "none") && text[0]) {
        prsl_msg_level_t lvl = !strcmp(level, "warning") ? PRSL_MSG_WARNING :
                               !strcmp(level, "error") ? PRSL_MSG_ERROR :
                               PRSL_MSG_INFO;
        prsl_message(lvl, text);
    }

    if (simulate) {
        /* Change Owner email only AFTER the NVS snapshot above, so Reset can
         * restore the old email and unchecked checkbox. */
        g_change_count++;
        char changed[32];
        snprintf(changed, sizeof changed, "changed%d@example.com", g_change_count);
        prsl_set_str("owner.email", changed);
        prsl_message(PRSL_MSG_INFO, "Simulated a server change to Owner email");
        Serial.printf("Simulated server change: owner.email=%s\n", changed);

        /* Parasol clears dirty after on_save returns, then pushes settings and
         * sends HTTP 200. Push the simulated email as dirty again from loop()
         * once the response has flushed, so Apply server leaves Save visible. */
        g_demo_dirty_at = millis() + DEMO_DIRTY_DELAY_MS;
        g_demo_dirty_pending = true;
    }

    (void)wifi_changed;
    return ESP_OK;
}

/* Reset is undo, not factory reset: discard the upload buffer, cancel pending
 * Wi-Fi work, reload NVS + /notes.txt, reapply the LED, and report the result. */
static esp_err_t on_reset(void) {
    g_demo_dirty_pending = false;
    g_upload_len = 0;
    cancel_join();
    g_scan_cancel_req = true;
    if (WiFi.status() != WL_CONNECTED) WiFi.disconnect(false, false);
    load_saved_wifi();
    load_note_from_fs();
    reload_store_from_nvs();

    if (WiFi.status() == WL_CONNECTED) {
        char ip[20];
        snprintf(ip, sizeof ip, "%s", WiFi.localIP().toString().c_str());
        wifi_status(WIFI_CONNECTED, "Connected", ip);
    } else {
        wifi_status(WIFI_IDLE, "Idle", "—");
    }
    led_apply();
    prsl_message(PRSL_MSG_INFO,
                 "Changes discarded — Reset is not a factory reset");
    Serial.println("Reset: changes discarded (not a factory reset)");
    return ESP_OK;
}

/* Schedule the reboot after the HTTP response has had time to flush; loop()
 * calls esp_restart(). Never call prsl_stop() from a callback. */
static esp_err_t on_reboot(void) {
    /* Do not emit countdown messages or a deferred demo dirty push while the
     * 500 ms reboot delay is draining. */
    g_demo_dirty_pending = false;
    g_demo_dirty_at = 0;
    cancel_join();
    g_scan_cancel_req = true;
    prsl_message(PRSL_MSG_INFO, "Rebooting…");
    Serial.println("Rebooting…");
    g_reboot_at = millis() + REBOOT_DELAY_MS;
    return ESP_OK;
}

/* ═══════════════════════════════════════════════════════════════════════════
 *  DEMO INTERNALS — STORAGE AND SMALL HELPERS
 *  These are local helpers for the Parasol callbacks above. They wrap the
 *  ESP-IDF NVS API (nvs_open/nvs_get_str/nvs_set_str/nvs_commit/nvs_close) and
 *  Arduino LittleFS API (LittleFS.open/File.readBytes/File.write). The nvs_*
 *  names below are OUR helpers, not ESP-IDF library functions.
 * ═══════════════════════════════════════════════════════════════════════════ */

/* Local helper: print one serial log line through Serial. Warnings/errors
 * always print; info/debug only print when Advanced -> Log level allows. */
static void log_line(int level, const char *fmt, ...) {
    if (level > LOG_WARN && level > g_log_level) return;
    char buf[192];
    va_list ap;
    va_start(ap, fmt);
    vsnprintf(buf, sizeof buf, fmt, ap);
    va_end(ap);
    Serial.println(buf);
}

/* Local helper (ours, not ESP-IDF): read one string key from our NVS namespace
 * using the ESP-IDF nvs_open/nvs_get_str/nvs_close API. */
static bool nvs_read(const char *key, char *out, size_t out_sz) {
    nvs_handle_t h;
    if (nvs_open(NVS_NS, NVS_READONLY, &h) != ESP_OK) return false;
    size_t len = out_sz;
    esp_err_t err = nvs_get_str(h, key, out, &len);
    nvs_close(h);
    return err == ESP_OK;
}

/* Local helper (ours, not ESP-IDF): write one string key and commit it.
 * Used only for the generated AP passphrase. */
static bool nvs_write_one(const char *key, const char *value) {
    nvs_handle_t h;
    if (nvs_open(NVS_NS, NVS_READWRITE, &h) != ESP_OK) return false;
    esp_err_t err = nvs_set_str(h, key, value);
    if (err == ESP_OK) err = nvs_commit(h);
    nvs_close(h);
    return err == ESP_OK;
}

/* Local helper (ours, not ESP-IDF): read a key into the shared getter buffer,
 * falling back to a default when the key is missing. The returned pointer is
 * valid until the next call; Parasol copies the string immediately. */
static const char *nvs_get_or(const char *key, const char *def) {
    if (!nvs_read(key, g_get_buf, sizeof g_get_buf))
        snprintf(g_get_buf, sizeof g_get_buf, "%s", def);
    return g_get_buf;
}

/* Local helper: convert the persisted log-level string to our LOG_* enum. */
static int parse_log_level(const char *s) {
    return !strcmp(s, "error") ? LOG_ERROR :
           !strcmp(s, "warn") ? LOG_WARN :
           !strcmp(s, "debug") ? LOG_DEBUG : LOG_INFO;
}

/* Local helper around LittleFS: load /notes.txt, or the sample note before the
 * first save. */
static void load_note_from_fs(void) {
    File f = LittleFS.open(NOTES_PATH, "r");
    if (!f) {
        g_note_exists = false;
        snprintf(g_saved_note, sizeof g_saved_note, "%s", DEFAULT_NOTE);
        return;
    }
    g_saved_note[f.readBytes(g_saved_note, FILE_MAX)] = '\0';
    f.close();
    g_note_exists = true;
}

/* Local helper around LittleFS: commit a note. The caller validates the 2 KB
 * limit first. */
static bool write_note_to_fs(const char *text) {
    File f = LittleFS.open(NOTES_PATH, "w");
    if (!f) return false;
    size_t n = strlen(text);
    bool ok = f.write((const uint8_t *)text, n) == n;
    f.close();
    if (!ok) return false;
    snprintf(g_saved_note, sizeof g_saved_note, "%s", text);
    g_note_exists = true;
    return true;
}

/* Local helper: load the Wi-Fi credentials previously committed to NVS. */
static void load_saved_wifi(void) {
    if (!nvs_read("ssid", g_saved_ssid, sizeof g_saved_ssid)) g_saved_ssid[0] = '\0';
    g_pass_set = nvs_read("password", g_pass, sizeof g_pass) && g_pass[0];
    if (!g_pass_set) g_pass[0] = '\0';
    snprintf(g_saved_pass, sizeof g_saved_pass, "%s", g_pass);
    g_pass_pending = false;
}

/* Local helper (ours, not ESP-IDF): read an NVS text value as int or default. */
static int nvs_int_or(const char *key, int def) {
    return nvs_read(key, g_get_buf, sizeof g_get_buf) ? atoi(g_get_buf) : def;
}

/* Local helper (ours, not ESP-IDF): read an NVS text value as bool or default. */
static bool nvs_bool_or(const char *key, bool def) {
    return nvs_read(key, g_get_buf, sizeof g_get_buf) ? g_get_buf[0] == '1' : def;
}

/* Local helper: load typed fields (number/bool) directly into the Parasol
 * store. Parasol's on_get callbacks return strings, and these fields need
 * native JSON types for the browser widgets. */
static void load_typed_settings(void) {
    prsl_set_bool("wifi.auto_join", nvs_bool_or("auto_join", true));
    prsl_set_int("led.mono_pin", nvs_int_or("mono_pin", DEF_MONO_PIN));
    prsl_set_int("led.rgb_pin", nvs_int_or("rgb_pin", DEF_RGB_PIN));
    prsl_set_int("led.brightness", nvs_int_or("brightness", DEF_BRIGHTNESS));
    prsl_set_bool("led.enabled", nvs_bool_or("enabled", true));
    prsl_set_bool("demo.change", nvs_bool_or("change", false));
    g_log_level = parse_log_level(nvs_get_or("log_level", "info"));
}

/* Local helpers (ours, not ESP-IDF) used while saving all settings in one NVS
 * transaction. They call the ESP-IDF nvs_set_str API. */
static bool nvs_put(nvs_handle_t h, const char *key, const char *value) {
    return nvs_set_str(h, key, value ? value : "") == ESP_OK;
}

static bool nvs_put_int(nvs_handle_t h, const char *key, const char *path) {
    int v = 0;
    char b[16];
    prsl_get_int(path, &v);
    snprintf(b, sizeof b, "%d", v);
    return nvs_put(h, key, b);
}

static bool nvs_put_bool(nvs_handle_t h, const char *key, const char *path) {
    bool v = false;
    prsl_get_bool(path, &v);
    return nvs_put(h, key, v ? "1" : "0");
}

/* Local helper: persist every settings field (except /notes.txt, which lives
 * in LittleFS) in one NVS open/commit. clear_wifi removes the saved network;
 * the real Wi-Fi password is written or erased only when on_set changed it. */
static bool nvs_save_all(bool clear_wifi) {
    nvs_handle_t h;
    if (nvs_open(NVS_NS, NVS_READWRITE, &h) != ESP_OK) return false;

    bool ok = true;
    bool wrote_pass = false;

    if (clear_wifi) {
        /* Clearing SSID is the UI equivalent of "forget". */
        (void)nvs_erase_key(h, "ssid");
        (void)nvs_erase_key(h, "password");
    } else {
        ok = nvs_put(h, "ssid", prsl_get("wifi.ssid")) && ok;
        if (g_pass_pending) {
            if (g_pass_set) {
                if (nvs_set_str(h, "password", g_pass) == ESP_OK) wrote_pass = true;
                else ok = false;
            } else {
                esp_err_t e = nvs_erase_key(h, "password");
                if (e == ESP_OK || e == ESP_ERR_NVS_NOT_FOUND) wrote_pass = true;
                else ok = false;
            }
        }
    }

    ok = nvs_put_bool(h, "auto_join", "wifi.auto_join") && ok;
    ok = nvs_put(h, "output", prsl_get("led.output")) && ok;
    ok = nvs_put_int(h, "mono_pin", "led.mono_pin") && ok;
    ok = nvs_put_int(h, "rgb_pin", "led.rgb_pin") && ok;
    ok = nvs_put_int(h, "brightness", "led.brightness") && ok;
    ok = nvs_put(h, "color", prsl_get("led.color")) && ok;
    ok = nvs_put(h, "mode", prsl_get("led.mode")) && ok;
    ok = nvs_put_bool(h, "enabled", "led.enabled") && ok;
    ok = nvs_put(h, "email", prsl_get("owner.email")) && ok;
    ok = nvs_put(h, "phone", prsl_get("owner.phone")) && ok;
    ok = nvs_put(h, "log_level", prsl_get("advanced.log_level")) && ok;
    ok = nvs_put(h, "manifest_url", prsl_get("advanced.manifest_url")) && ok;
    ok = nvs_put(h, "level", prsl_get("demo.level")) && ok;
    ok = nvs_put(h, "text", prsl_get("demo.text")) && ok;
    ok = nvs_put_bool(h, "change", "demo.change") && ok;

    esp_err_t commit = ok ? nvs_commit(h) : ESP_FAIL;
    nvs_close(h);
    if (ok && commit == ESP_OK && wrote_pass) g_pass_pending = false;
    return ok && commit == ESP_OK;
}

/* Local helpers: return true when a value actually changed, so on_set marks
 * dirty only for real edits (a Save body includes unchanged fields too). */
static bool set_str_changed(const char *path, const char *value) {
    const char *old = prsl_get(path);
    if (old && !strcmp(old, value)) return false;
    prsl_set_str(path, value);
    return true;
}

static bool set_int_changed(const char *path, int value) {
    int old = 0;
    if (prsl_get_int(path, &old) == ESP_OK && old == value) return false;
    prsl_set_int(path, value);
    return true;
}

static bool set_bool_changed(const char *path, bool value) {
    bool old = false;
    if (prsl_get_bool(path, &old) == ESP_OK && old == value) return false;
    prsl_set_bool(path, value);
    return true;
}

/* Local helper: board-specific GPIO safety check.
 * Classic ESP32: reject boot strapping (0/12/15), SPI flash (6-11), and pins
 * outside 0-33. ESP32-S3: reject boot strapping (0/3/45/46), USB D-/D+ (19/20),
 * and flash/PSRAM/absent pins (22-37) outside 0-48. Pin 2 is allowed (onboard
 * mono LED on classic devkits); S3 RGB defaults to GPIO48 (see config above). */
static bool valid_pin(double v, int *out) {
    if (!(v >= 0 && v <= PIN_MAX)) return false;
    int p = (int)v;
    if (v != (double)p) return false;
#ifdef DEMO_TARGET_ESP32S3
    if (p == 0 || p == 3 || p == 19 || p == 20 || (p >= 22 && p <= 37) ||
        p == 45 || p == 46)
        return false;
#else
    if (p == 0 || (p >= 6 && p <= 11) || p == 12 || p == 15)
        return false;
#endif
    *out = p;
    return true;
}

/* ═══════════════════════════════════════════════════════════════════════════
 *  DEMO INTERNALS — LED DRIVER
 *  Mono PWM via LEDC and RGB WS2812 via RMT; both share led_apply().
 *
 *  ledc_* and rmt* calls are Arduino core APIs. rgb_write(), rgb_stop(),
 *  led_detach(), and led_apply() are our local helpers, called by on_led_set()
 *  and loop() (blink tick).
 * ═══════════════════════════════════════════════════════════════════════════ */

/* Local helper: convert one hex digit (0-15); invalid characters become 0. */
static int hex_nibble(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    return (c >= 'A' && c <= 'F') ? c - 'A' + 10 : 0;
}

/* Local helper using the Arduino core RMT API (rmtInit/rmtSetTick/
 * rmtWriteBlocking/rmtDeinit). neopixelWrite() keeps a static RMT handle on its
 * first pin, so changing the RGB pin at runtime would keep driving the old pin;
 * this helper deinitializes/reinitializes when the pin changes. Timing matches
 * WS2812. */
static void rgb_write(int pin, uint8_t r, uint8_t g, uint8_t b) {
    if (g_rgb_rmt && g_rgb_rmt_pin != pin) {
        rmtDeinit(g_rgb_rmt);
        g_rgb_rmt = NULL;
        g_rgb_rmt_pin = -1;
    }
    if (!g_rgb_rmt) {
        g_rgb_rmt = rmtInit(pin, RMT_TX_MODE, RMT_MEM_64);
        if (!g_rgb_rmt) return;
        rmtSetTick(g_rgb_rmt, 100);
        g_rgb_rmt_pin = pin;
    }
    /* 24 bits GRB: each bit is a high pulse (8 or 4 ticks) then a low pulse. */
    rmt_data_t d[24];
    uint8_t c[3] = {g, r, b};
    for (int i = 0; i < 24; i++) {
        bool one = (c[i / 8] & (1 << (7 - (i % 8)))) != 0;
        d[i].level0 = 1;
        d[i].duration0 = one ? 8 : 4;
        d[i].level1 = 0;
        d[i].duration1 = one ? 4 : 8;
    }
    rmtWriteBlocking(g_rgb_rmt, d, 24);
}

/* Local helper: turn the RGB driver off and release its RMT channel. */
static void rgb_stop(void) {
    if (!g_rgb_rmt) return;
    rgb_write(g_rgb_rmt_pin, 0, 0, 0);
    rmtDeinit(g_rgb_rmt);
    g_rgb_rmt = NULL;
    g_rgb_rmt_pin = -1;
}

/* Local helper: stop whichever LED driver is currently attached. */
static void led_detach(void) {
    if (g_led_driver == 1) {
        ledcWrite(LED_PWM_CHANNEL, 0);
        ledcDetachPin(g_led_pin);
    } else if (g_led_driver == 2) {
        rgb_stop();
    }
    g_led_driver = 0;
    g_led_pin = -1;
}

/* Local helper shared by both outputs and blink ticks. It reads current
 * Parasol store values, switches drivers/pins if needed, and writes the LED. */
static void led_apply(void) {
    const char *out = prsl_get("led.output");
    bool mono = !out || strcmp(out, "rgb") != 0;

    int mono_pin = DEF_MONO_PIN;
    int rgb_pin = DEF_RGB_PIN;
    int bright = DEF_BRIGHTNESS;
    bool enabled = true;
    prsl_get_int("led.mono_pin", &mono_pin);
    prsl_get_int("led.rgb_pin", &rgb_pin);
    prsl_get_int("led.brightness", &bright);
    prsl_get_bool("led.enabled", &enabled);

    const char *mode = prsl_get("led.mode");
    bool blink = mode && !strcmp(mode, "blink");
    bool on = enabled && !(blink && g_blink_off);

    int want_driver = mono ? 1 : 2;
    int want_pin = mono ? mono_pin : rgb_pin;
    if (g_led_driver && (g_led_driver != want_driver || g_led_pin != want_pin))
        led_detach();

    if (mono) {
        if (g_led_driver != 1) {
            ledcSetup(LED_PWM_CHANNEL, LED_PWM_FREQ, LED_PWM_BITS);
            ledcAttachPin(mono_pin, LED_PWM_CHANNEL);
            g_led_driver = 1;
            g_led_pin = mono_pin;
        }
        ledcWrite(LED_PWM_CHANNEL, on ? (uint32_t)bright : 0);
        return;
    }

    if (g_led_driver != 2) {
        g_led_driver = 2;
        g_led_pin = rgb_pin;
    }
    if (!on) {
        rgb_write(rgb_pin, 0, 0, 0);
        return;
    }

    /* Parse #rrggbb and scale each channel by brightness/255. */
    char color[8];
    const char *c = prsl_get("led.color");
    snprintf(color, sizeof color, "%s", c ? c : DEF_COLOR);
    int r = 0, g = 0, b = 0;
    if (strlen(color) == 7 && color[0] == '#') {
        r = hex_nibble(color[1]) * 16 + hex_nibble(color[2]);
        g = hex_nibble(color[3]) * 16 + hex_nibble(color[4]);
        b = hex_nibble(color[5]) * 16 + hex_nibble(color[6]);
    }
    rgb_write(rgb_pin, r * bright / 255, g * bright / 255, b * bright / 255);
}

/* ═══════════════════════════════════════════════════════════════════════════
 *  DEMO INTERNALS — WI-FI STATE MACHINE
 *  The AP stays up; async scans run on request, and joins start at boot or
 *  from the Join button, with three retries.
 *
 *  WiFi.* calls are Arduino-ESP32 APIs. on_wifi_event(), wifi_status(),
 *  cancel_join(), schedule_join(), begin_join_attempt(), take_wifi_fail(), and
 *  wifi_loop() are our local helpers used by on_save(), on_reset(), and loop().
 * ═══════════════════════════════════════════════════════════════════════════ */

/* Local helper: true while the join state machine is running. */
static bool wifi_join_active(void) {
    return g_wifi_state == WIFI_COUNTDOWN ||
           g_wifi_state == WIFI_JOINING ||
           g_wifi_state == WIFI_RETRY_WAIT;
}

/* Local helper: true while a scan (including its pending request or cooldown)
 * is active. */
static bool wifi_scan_active(void) {
    return g_scan_state != SCAN_IDLE || g_scan_start_req;
}

/* Local button helper: prsl_set_button() copies the strings, so short-lived
 * help buffers are safe. Variant/outline are always supplied explicitly. */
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

/* Single source of truth for both Wi-Fi buttons' enabled/help state. */
static void refresh_wifi_buttons(void) {
    bool joining = wifi_join_active();
    bool scanning = wifi_scan_active();
    bool scan_enabled = !joining && !scanning;
    bool join_enabled = !joining && !scanning;

    char scan_help[32] = "Find nearby 2.4 GHz networks";
    if (scanning) {
        if (g_scan_state == SCAN_COOLDOWN) {
            snprintf(scan_help, sizeof scan_help, "Try again in %d s",
                     g_scan_help_secs);
        } else {
            snprintf(scan_help, sizeof scan_help, "%s", "Scanning…");
        }
    }
    set_wifi_button("scan", "Scan", scan_help, PRSL_BUTTON_SECONDARY, scan_enabled);
    set_wifi_button("join", "Join",
                    joining ? "Joining…" : "Connect using the SSID and password above",
                    PRSL_BUTTON_PRIMARY, join_enabled);
}

/* Local helper registered with Arduino WiFi.onEvent: keep the last disconnect
 * reason and scan completion from the Wi-Fi event task. The main loop turns
 * them into the user-facing status and scan results. */
static void on_wifi_event(arduino_event_id_t event, arduino_event_info_t info) {
    if (event == ARDUINO_EVENT_WIFI_SCAN_DONE) {
        g_scan_found = info.wifi_scan_done.status == 0
            ? (int)info.wifi_scan_done.number : -1;
        g_scan_done = true;
    } else if (event == ARDUINO_EVENT_WIFI_STA_DISCONNECTED) {
        g_disconnect_reason = info.wifi_sta_disconnected.reason;
    }
}

/* Local state-machine helper: update cached status text and ask loop() to
 * broadcast the status rows. Also refreshes the Wi-Fi buttons for every join
 * transition (boot auto-join, reconnect, success, failure, reset). */
static void wifi_status(int state, const char *text, const char *ip) {
    g_wifi_state = state;
    snprintf(g_wifi_text, sizeof g_wifi_text, "%s", text);
    snprintf(g_home_ip, sizeof g_home_ip, "%s", ip);
    g_status_dirty = true;
    refresh_wifi_buttons();
}

/* Local state-machine helper: cancel any pending countdown or join attempt. */
static void cancel_join(void) {
    if (g_wifi_state == WIFI_COUNTDOWN || g_wifi_state == WIFI_JOINING ||
        g_wifi_state == WIFI_RETRY_WAIT)
        WiFi.disconnect(false, false);
    g_countdown = 0;
    g_join_attempts = 0;
    g_join_begin_at = 0;
    g_join_pass[0] = '\0';
    g_reconnect_pending = false;
}

/* Local state-machine helper: schedule a join. Save uses a 5-second countdown
 * (with messages) so the HTTP response and WebSocket ack can flush before the
 * AP changes channel. Boot uses a short quiet settle delay. */
static void schedule_join(const char *ssid, bool countdown) {
    cancel_join();
    snprintf(g_join_ssid, sizeof g_join_ssid, "%s", ssid);
    snprintf(g_join_pass, sizeof g_join_pass, "%s", g_pass);

    g_countdown = countdown ? JOIN_COUNTDOWN_START : 0;
    unsigned long now = millis();
    g_join_print_at = now;
    g_join_begin_at = now + (countdown
        ? JOIN_COUNTDOWN_START * JOIN_COUNTDOWN_STEP_MS : BOOT_SETTLE_MS);
    wifi_status(WIFI_COUNTDOWN, "Joining", "—");
}

/* Button callback: scan is accepted as a request; loop() owns the scan. */
static esp_err_t on_scan_press(void) {
    if (g_scan_cancel_req || wifi_scan_active() || wifi_join_active())
        return ESP_ERR_INVALID_STATE;
    g_scan_start_req = true;
    g_scan_serial = false;
    refresh_wifi_buttons();
    return ESP_OK;
}

/* Button callback: join with the current applied credentials, saved or not. */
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
    schedule_join(ssid, true);
    return ESP_OK;
}

/* Local scan helper: report a failed scan and restore the buttons. */
static void scan_fail(void) {
    g_scan_state = SCAN_IDLE;
    g_scan_help_secs = 0;
    bool was_serial = g_scan_serial;
    g_scan_serial = false;
    if (was_serial) Serial.println("Scan failed");
    prsl_message(PRSL_MSG_WARNING, "Scan failed");
    log_line(LOG_WARN, "Wi-Fi scan failed");
    refresh_wifi_buttons();
}

/* Local scan helper: enter the 3-second cooldown after a completed scan. */
static void enter_scan_cooldown(void) {
    unsigned long now = millis();
    g_scan_state = SCAN_COOLDOWN;
    g_scan_help_secs = 3;
    g_scan_cooldown_at = now + SCAN_COOLDOWN_MS;
    g_scan_tick_at = now + 1000;
    refresh_wifi_buttons();
}

/* Local scan helper: read completed results, publish options, message, then
 * clear working buffers. prsl_set_field_options() copies the strings during
 * the call; nothing points at these arrays afterwards. */
static void scan_finish(int found) {
    /* Only loop() calls this; keep the scratch arrays off the task stack. */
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
        if (ok) {
            if (g_scan_serial) {
                Serial.printf("Found %d networks:\n", count);
                for (int i = 0; i < count; i++)
                    Serial.printf("  %s\n", out[i].label);
            }
            char msg[48];
            snprintf(msg, sizeof msg, "Found %d networks", count);
            memset(opts, 0, sizeof opts);
            memset(out, 0, sizeof out);
            memset(in, 0, sizeof in);
            prsl_message(PRSL_MSG_INFO, msg);
            g_scan_serial = false;
            enter_scan_cooldown();
            return;
        }
        memset(opts, 0, sizeof opts);
    } else {
        ok = prsl_set_field_options("wifi", "ssid", NULL, 0) == ESP_OK;
        if (ok && g_scan_serial) Serial.println("No networks found");
    }
    memset(out, 0, sizeof out);
    memset(in, 0, sizeof in);
    if (!ok) {
        scan_fail();
        return;
    }
    if (count == 0) {
        prsl_message(PRSL_MSG_INFO, "No networks found");
        g_scan_serial = false;
        enter_scan_cooldown();
    }
}

/* Advance the async scan state machine. Loop owns all WiFi scan calls. */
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
        g_scan_serial = false;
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
        if (now >= g_scan_start_at && !prsl_is_uploading()) {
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

/* Local state-machine helper: start one join attempt via Arduino WiFi.begin().
 * The AP stays up; WiFi.begin() may move its channel. */
static void begin_join_attempt(void) {
    g_join_attempts++;
    WiFi.disconnect(false, false);
    g_disconnect_reason = 0;
    g_attempt_at = millis();
    wifi_status(WIFI_JOINING, "Joining", "—");
    WiFi.begin(g_join_ssid, g_join_pass);
    log_line(LOG_INFO, "Wi-Fi attempt %d/%d for %s",
             g_join_attempts, JOIN_RETRY_COUNT, g_join_ssid);
}

/* Local state-machine helper: translate the current Arduino WiFi status/event
 * reason into a short failure reason, or return NULL while still running. */
static const char *take_wifi_fail(void) {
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
    if (millis() - g_attempt_at >= JOIN_TIMEOUT_MS) {
        g_disconnect_reason = 0;
        return "timeout";
    }
    return NULL;
}

/* Local state-machine helper: advance Wi-Fi countdown/join/retry. Called on
 * every loop() tick. */
static void wifi_loop(void) {
    unsigned long now = millis();

    if (g_wifi_state == WIFI_COUNTDOWN) {
        /* Emit one countdown message per second: 5...1, then begin. */
        if (g_countdown > 0 && now >= g_join_print_at) {
            char msg[64];
            snprintf(msg, sizeof msg, "Joining %s in %d s…",
                     g_join_ssid, g_countdown);
            prsl_message(PRSL_MSG_INFO, msg);
            log_line(LOG_INFO, "%s", msg);
            g_countdown--;
            g_join_print_at += JOIN_COUNTDOWN_STEP_MS;
        }
        if (now >= g_join_begin_at) begin_join_attempt();
        return;
    }

    if (g_wifi_state == WIFI_RETRY_WAIT) {
        if (now >= g_join_begin_at) begin_join_attempt();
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
            log_line(LOG_INFO, "%s", msg);
            Serial.printf("STA IP: %s\n", ip);
            snprintf(g_active_ssid, sizeof g_active_ssid, "%s", g_join_ssid);
            snprintf(g_active_pass, sizeof g_active_pass, "%s", g_join_pass);
            g_join_attempts = 0;
            g_join_pass[0] = '\0';
            g_reconnect_pending = false;
            return;
        }

        const char *fail = take_wifi_fail();
        if (fail) {
            WiFi.disconnect(false, false);
            g_disconnect_reason = 0;
            if (g_join_attempts < JOIN_RETRY_COUNT) {
                g_wifi_state = WIFI_RETRY_WAIT;
                g_join_begin_at = millis() + JOIN_RETRY_MS;
                log_line(LOG_WARN, "Wi-Fi attempt failed (%s); retrying", fail);
            } else {
                char status[32], msg[64];
                snprintf(status, sizeof status, "Failed: %s", fail);
                wifi_status(WIFI_FAILED, status, "—");
                if (!strcmp(fail, "authentication"))
                    snprintf(msg, sizeof msg,
                             "Wi-Fi failed: authentication — check the password");
                else
                    snprintf(msg, sizeof msg, "Wi-Fi failed: %s", fail);
                prsl_message(PRSL_MSG_WARNING, msg);
                log_line(LOG_WARN, "%s", msg);
                g_join_pass[0] = '\0';
            }
        }
        return;
    }

    if (g_wifi_state == WIFI_CONNECTED &&
        (WiFi.status() != WL_CONNECTED ||
         WiFi.localIP() == IPAddress(0, 0, 0, 0))) {
        if (!g_reconnect_pending) {
            g_reconnect_pending = true;
            prsl_message(PRSL_MSG_WARNING, "Wi-Fi dropped; reconnecting");
            log_line(LOG_WARN, "Wi-Fi dropped; reconnecting");
        }
        /* Defer reconnect until any scan/cooldown finishes. */
        if (wifi_scan_active() || g_scan_cancel_req) return;
        g_reconnect_pending = false;
        g_join_attempts = 0;
        if (g_active_ssid[0]) {
            snprintf(g_join_ssid, sizeof g_join_ssid, "%s", g_active_ssid);
            snprintf(g_join_pass, sizeof g_join_pass, "%s", g_active_pass);
        } else {
            snprintf(g_join_ssid, sizeof g_join_ssid, "%s", g_saved_ssid);
            snprintf(g_join_pass, sizeof g_join_pass, "%s", g_saved_pass);
        }
        wifi_status(WIFI_RETRY_WAIT, "Joining", "—");
        g_join_begin_at = now;
    }
}

/* ═══════════════════════════════════════════════════════════════════════════
 *  DEMO INTERNALS — STATUS ROWS
 *  These source values (chip/MAC/uptime/heap/IPs/Wi-Fi/RSSI) are specific to
 *  this demo, not Parasol requirements. To make fields status rows in Parasol,
 *  set .is_status = true in prsl_field_opts_t and write values with
 *  prsl_set_str()/prsl_set_int() followed by prsl_broadcast_status().
 *
 *  update_status_fields() and init_status_fields() are our local helpers.
 *  loop() is what broadcasts the refreshed status rows.
 * ═══════════════════════════════════════════════════════════════════════════ */

/* Local helper: refresh the changing Device rows through Parasol's store:
 * uptime, free heap, Wi-Fi state, Home IP, and RSSI (0 while not joined).
 * Hardware identity is set once in init. */
static void update_status_fields(void) {
    char up[24], heap[16];
    unsigned long s = millis() / 1000;
    unsigned long d = s / 86400, h = (s % 86400) / 3600, m = (s % 3600) / 60;
    if (d) snprintf(up, sizeof up, "%lud %luh %lum %lus", d, h, m, s % 60);
    else if (h) snprintf(up, sizeof up, "%luh %lum %lus", h, m, s % 60);
    else if (m) snprintf(up, sizeof up, "%lum %lus", m, s % 60);
    else snprintf(up, sizeof up, "%lus", s);

    snprintf(heap, sizeof heap, "%u KB", (unsigned)(ESP.getFreeHeap() / 1024));
    prsl_set_str("device.uptime", up);
    prsl_set_str("device.heap", heap);
    prsl_set_str("device.wifi", g_wifi_text);
    prsl_set_str("device.home_ip", g_home_ip);
    prsl_set_int("device.rssi", g_wifi_state == WIFI_CONNECTED ? WiFi.RSSI() : 0);
}

/* Local helper: set the fixed Device rows once at boot. */
static void init_status_fields(void) {
    char chip[48], mac[18], ap_ip[20];
    uint8_t m[6];
    snprintf(chip, sizeof chip, "%s rev %u",
             ESP.getChipModel(), (unsigned)ESP.getChipRevision());
    WiFi.macAddress(m);
    snprintf(mac, sizeof mac, "%02X:%02X:%02X:%02X:%02X:%02X",
             m[0], m[1], m[2], m[3], m[4], m[5]);
    snprintf(ap_ip, sizeof ap_ip, "%s", WiFi.softAPIP().toString().c_str());
    prsl_set_str("device.chip", chip);
    prsl_set_str("device.mac", mac);
    prsl_set_str("device.ap_ip", ap_ip);
    update_status_fields();
}

/* ═══════════════════════════════════════════════════════════════════════════
 *  DEMO INTERNALS — SERIAL CONSOLE
 *  Line-based commands serviced from loop(); replies are never log-gated.
 *
 *  These helpers are OURS. They call Arduino Serial and Parasol APIs (prsl_get,
 *  prsl_set_*, prsl_push, prsl_message, prsl_stop) plus our storage and Wi-Fi
 *  helpers defined above. The "stop" command is the hardware-gate test hook.
 * ═══════════════════════════════════════════════════════════════════════════ */

/* Local serial-console helpers (ours; replies use Arduino Serial directly and
 * are never gated by the log level). */
static void print_help(void) {
    Serial.println("Commands: help | text <line> | msg <info|warning|error> <text>"
                   " | status | ap | forget | scan | stop");
}

/* Local helper: print current settings/status. The Wi-Fi password prints only
 * as set/unset (never the secret); note text is summarized by length. */
static void print_status(void) {
    static const char *const paths[] = {
        "wifi.ssid", "led.output", "led.color", "led.mode",
        "file.notes", "owner.email", "owner.phone", "advanced.log_level",
        "advanced.manifest_url", "demo.level", "demo.text", "device.chip",
        "device.mac", "device.uptime", "device.heap", "device.ap_ip",
        "device.home_ip", "device.wifi"
    };
    static const char *const bools[] = {
        "wifi.auto_join", "led.enabled", "demo.change"
    };
    static const char *const ints[] = {
        "led.mono_pin", "led.rgb_pin", "led.brightness", "device.rssi"
    };

    Serial.println("-- settings/status --");
    for (size_t i = 0; i < sizeof paths / sizeof paths[0]; i++) {
        const char *v = prsl_get(paths[i]);
        Serial.printf("%s=%s\n", paths[i], v ? v : "");
    }
    const char *pw = prsl_get("wifi.password");
    Serial.printf("wifi.password=%s\n", (pw && pw[0]) ? "set" : "unset");
    for (size_t i = 0; i < sizeof bools / sizeof bools[0]; i++) {
        bool b = false;
        prsl_get_bool(bools[i], &b);
        Serial.printf("%s=%s\n", bools[i], b ? "true" : "false");
    }
    for (size_t i = 0; i < sizeof ints / sizeof ints[0]; i++) {
        int n = 0;
        prsl_get_int(ints[i], &n);
        Serial.printf("%s=%d\n", ints[i], n);
    }
    const char *c = prsl_get("file.contents");
    Serial.printf("file.contents=%u bytes\n", (unsigned)(c ? strlen(c) : 0));
}

/* Local helper: device-originated note change. Writes /notes.txt, updates the
 * Parasol store, pushes, and tells the user to apply it in the browser dialog. */
static void serial_text(const char *line) {
    if (prsl_is_uploading()) {
        Serial.println("Upload in progress");
        return;
    }
    if (strlen(line) > FILE_MAX) {
        Serial.println("Text too long (max 2 KB)");
        return;
    }
    if (!write_note_to_fs(line)) {
        Serial.println("Could not write /notes.txt");
        return;
    }
    g_upload_len = 0;
    prsl_set_str("file.contents", line);
    prsl_set_str("file.notes", "notes.txt");
    prsl_push();
    prsl_message(PRSL_MSG_INFO,
                 "Note updated on serial — click Apply server to load");
    Serial.println("Saved /notes.txt and pushed the new contents");
}

/* Local helper for serial command: msg <info|warning|error> <text> */
static void serial_msg(const char *args) {
    const char *sp = strchr(args, ' ');
    if (!sp) {
        Serial.println("Usage: msg <info|warning|error> <text>");
        return;
    }
    char level[12];
    size_t n = (size_t)(sp - args);
    if (n >= sizeof level) n = sizeof level - 1;
    memcpy(level, args, n);
    level[n] = '\0';

    prsl_msg_level_t lvl;
    if (!strcmp(level, "info")) lvl = PRSL_MSG_INFO;
    else if (!strcmp(level, "warning")) lvl = PRSL_MSG_WARNING;
    else if (!strcmp(level, "error")) lvl = PRSL_MSG_ERROR;
    else {
        Serial.println("Usage: msg <info|warning|error> <text>");
        return;
    }
    Serial.println(prsl_message(lvl, sp + 1) == ESP_OK
                   ? "Message sent" : "Message failed");
}

/* Local helper: erase saved Wi-Fi credentials, disconnect STA, stay AP-only. */
static void serial_forget(void) {
    nvs_handle_t h;
    if (nvs_open(NVS_NS, NVS_READWRITE, &h) == ESP_OK) {
        (void)nvs_erase_key(h, "ssid");
        (void)nvs_erase_key(h, "password");
        (void)nvs_commit(h);
        nvs_close(h);
    }
    cancel_join();
    g_scan_cancel_req = true;
    WiFi.disconnect(false, false);
    g_pass[0] = '\0';
    g_active_ssid[0] = '\0';
    g_active_pass[0] = '\0';
    g_pass_set = g_pass_pending = false;
    g_saved_ssid[0] = g_saved_pass[0] = '\0';
    prsl_set_str("wifi.ssid", "");
    prsl_set_str("wifi.password", "");
    wifi_status(WIFI_IDLE, "Idle", "—");
    prsl_push();
    Serial.println("Wi-Fi credentials forgotten; AP only");
}

/* Local parser: one serial command per line; unknown commands print help.
 * Replies are never gated by the log level. */
static void serial_command(char *line) {
    while (*line == ' ') line++;
    if (!*line) return;

    if (!strcmp(line, "help")) print_help();
    else if (!strncmp(line, "text ", 5)) serial_text(line + 5);
    else if (!strcmp(line, "text")) Serial.println("Usage: text <line>");
    else if (!strncmp(line, "msg ", 4)) serial_msg(line + 4);
    else if (!strcmp(line, "status")) print_status();
    else if (!strcmp(line, "ap")) Serial.printf("AP: %s  pass: %s\n", g_ap_ssid, g_ap_pass);
    else if (!strcmp(line, "forget")) serial_forget();
    else if (!strcmp(line, "scan")) {
        /* Test/troubleshooting helper: uses the same async scan state machine. */
        if (g_scan_cancel_req || wifi_scan_active() || wifi_join_active()) {
            Serial.println("Scan busy");
        } else {
            g_scan_serial = true;
            g_scan_start_req = true;
            refresh_wifi_buttons();
        }
    } else if (!strcmp(line, "stop")) {
        /* Test hook for the hardware gate: stop mid-upload, then reboot.
         * prsl_stop() is only legal from the main loop, which calls this. */
        Serial.println("Stopping library; rebooting in 2 s");
        prsl_stop();
        g_stopped = true;
        g_reboot_at = millis() + STOP_REBOOT_MS;
    } else {
        print_help();
    }
}

/* Local helper: accumulate serial characters until CR/LF, then dispatch. */
static void serial_loop(void) {
    while (Serial.available()) {
        char c = (char)Serial.read();
        if (c == '\r' || c == '\n') {
            if (g_console_long) {
                Serial.println("Line too long");
                g_console_long = false;
                g_console_len = 0;
            } else if (g_console_len) {
                g_console[g_console_len] = '\0';
                serial_command(g_console);
                g_console_len = 0;
            }
        } else if (g_console_len < CONSOLE_MAX - 1) {
            g_console[g_console_len++] = c;
        } else {
            g_console_long = true;
        }
        if (g_stopped) break;
    }
}

/* ═══════════════════════════════════════════════════════════════════════════
 *  ENTRY POINTS — AP CREDENTIALS, setup(), loop()
 *  init_ap_credentials() and print_banner() are local helpers; their nvs_*
 *  calls use our wrappers above. setup() calls Parasol's prsl_init()/prsl_start();
 *  loop() services the demo and calls prsl_broadcast_status()/prsl_push().
 * ═══════════════════════════════════════════════════════════════════════════ */

/* Local helper: build the management AP identity. SSID includes the last two
 * MAC bytes so boards can coexist; the WPA2 passphrase is generated once and
 * stored in NVS through our nvs_* wrappers. */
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

/* Local helper: print the first serial output — identity, AP credentials, and
 * addresses. */
static void print_banner(void) {
    uint8_t m[6];
    WiFi.macAddress(m);
    Serial.println();
    Serial.printf("Parasol demo — %s rev %u\n",
                  ESP.getChipModel(), (unsigned)ESP.getChipRevision());
    Serial.printf("MAC %02X:%02X:%02X:%02X:%02X:%02X\n",
                  m[0], m[1], m[2], m[3], m[4], m[5]);
    Serial.printf("AP %s  pass %s\n", g_ap_ssid, g_ap_pass);
    Serial.printf("AP IP %s  STA IP: not connected\n",
                  WiFi.softAPIP().toString().c_str());
    Serial.println("Open http://192.168.4.1/ after joining; type help for serial commands.");
}

void setup() {
    Serial.begin(115200);
    esp_err_t err = nvs_flash_init();
    if (err == ESP_ERR_NVS_NO_FREE_PAGES || err == ESP_ERR_NVS_NEW_VERSION_FOUND) {
        nvs_flash_erase();
        nvs_flash_init();
    }

    /* 1. Storage and saved secrets before Parasol loads them via on_get. */
    LittleFS.begin(true);
    load_note_from_fs();
    load_saved_wifi();

    /* 2. Wi-Fi stack: AP + STA, with the demo owning retries (no auto-reconnect). */
    WiFi.persistent(false);
    WiFi.setAutoReconnect(false);
    WiFi.onEvent(on_wifi_event);
    init_ap_credentials();

    /* 3. Register the schema, load typed fields, then let Parasol init.
     * load_typed_settings() must run before prsl_init(): on_get callbacks return
     * strings, so number/bool fields are loaded as native JSON types here and
     * prsl_init() leaves fields without an on_get callback untouched. Then
     * prsl_init() calls every on_get() to load the string fields and wires the
     * Save/Reset/Reboot callbacks. */
    register_fields();
    load_typed_settings();
    prsl_init(&g_server, on_save, on_reset, on_reboot);

    /* 4. Management AP stays up for the life of the device. AP and STA share
     * one radio/channel; a successful STA join can briefly move the AP. */
    WiFi.mode(WIFI_AP_STA);
    WiFi.softAPConfig(IPAddress(192, 168, 4, 1), IPAddress(192, 168, 4, 1),
                      IPAddress(255, 255, 255, 0));
    WiFi.softAP(g_ap_ssid, g_ap_pass);

    /* 5. Initial status/LED, boot banner (first serial output), start server. */
    init_status_fields();
    led_apply();
    print_banner();
    prsl_start();

    /* 6. Join the saved network at boot if credentials and auto-join exist. */
    bool auto_join = true;
    char ssid[SSID_MAX + 1];
    prsl_get_bool("wifi.auto_join", &auto_join);
    const char *p = prsl_get("wifi.ssid");
    snprintf(ssid, sizeof ssid, "%s", p ? p : "");
    if (auto_join && ssid[0] && g_pass_set && strlen(g_pass) >= PASS_MIN)
        schedule_join(ssid, false);
    else
        wifi_status(WIFI_IDLE, "Idle", "—");
    g_last_status_ms = millis();
}

void loop() {
    unsigned long now = millis();

    /* Reboot requests from on_reboot or serial "stop" run from the main loop. */
    if (g_reboot_at && now >= g_reboot_at) esp_restart();
    if (g_reboot_at && g_scan_cancel_req) scan_loop();
    if (g_stopped || g_reboot_at) {
        delay(10);
        return;
    }

    /* Push the simulated Demo change as dirty after Save's HTTP response. */
    if (g_demo_dirty_pending && now >= g_demo_dirty_at) {
        g_demo_dirty_pending = false;
        prsl_set_dirty(true);
        prsl_push();
    }

    /* Advance Wi-Fi countdown/join/retry and async scan state. */
    wifi_loop();
    scan_loop();

    /* Status rows update every 3 s, or immediately after a state change. */
    if (g_status_dirty || now - g_last_status_ms >= STATUS_TICK_MS) {
        g_last_status_ms = now;
        update_status_fields();
        prsl_broadcast_status();
        g_status_dirty = false;
    }

    /* Toggle the LED every 500 ms when Mode is Blink. */
    if (now - g_blink_ms >= BLINK_MS) {
        g_blink_ms = now;
        g_blink_off = !g_blink_off;
        const char *mode = prsl_get("led.mode");
        if (mode && !strcmp(mode, "blink")) led_apply();
    }

    /* Read serial console input without blocking the loop. delay(10) yields to
     * the Wi-Fi/AsyncTCP tasks and keeps the loop tick lightweight. */
    serial_loop();
    delay(10);
}
