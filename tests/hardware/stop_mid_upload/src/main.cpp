/*
 * Stop-mid-upload hardware gate. A file field is enough to start an upload;
 * the serial `stop` command calls prsl_stop() while the upload is live and
 * reboots after 2 s. `msg <text>` exercises prsl_message() from the main loop.
 */
#include "prsl.h"
#include "WiFi.h"
#include "ESPAsyncWebServer.h"
#include <esp_system.h>
#include <string.h>

static AsyncWebServer server(80);
static prsl_file_opts_t fw_opts;
static unsigned long g_bytes;
static bool g_stopping;
static uint32_t g_stop_at;
static char g_line[160];
static size_t g_line_len;

static esp_err_t on_fw(prsl_upload_t *u) {
    switch (u->event) {
    case PRSL_UPLOAD_META:
        g_bytes = 0;
        Serial.printf("META name=%s size=%u\n", u->name, (unsigned)u->size);
        break;
    case PRSL_UPLOAD_CHUNK:
        g_bytes += (unsigned long)u->len;
        break;
    case PRSL_UPLOAD_END:
        Serial.printf("END %lu bytes\n", g_bytes);
        break;
    case PRSL_UPLOAD_ABORT:
        Serial.printf("ABORT after %lu bytes\n", g_bytes);
        break;
    }
    return ESP_OK;
}

static void handle_line(char *s) {
    while (*s == ' ') s++;
    if (strncmp(s, "msg ", 4) == 0) {
        const char *text = s + 4;
        esp_err_t err = prsl_message(PRSL_MSG_INFO, text);
        Serial.printf("msg -> %s\n", esp_err_to_name(err));
        return;
    }
    if (strcmp(s, "stop") == 0) {
        if (!g_stopping) {
            g_stopping = true;
            g_stop_at = millis();
            Serial.println("stopping");
            (void)prsl_stop();
        }
        return;
    }
    if (s[0] != '\0') Serial.println("commands: msg <text> | stop");
}

void setup() {
    Serial.begin(115200);
    WiFi.mode(WIFI_AP);
    WiFi.softAP("parasol-stop");

    fw_opts.on_upload = on_fw;
    fw_opts.accept = ".bin";
    fw_opts.max_size = 4 * 1024 * 1024;

    prsl_add_group("fw", "Firmware");
    prsl_add_file_field("fw", "bin", "Image", &fw_opts);
    prsl_init(&server, NULL, NULL, NULL);
    prsl_start();
    Serial.println("ready: msg <text> | stop");
}

void loop() {
    while (Serial.available()) {
        char c = (char)Serial.read();
        if (c == '\n' || c == '\r') {
            if (g_line_len) {
                g_line[g_line_len] = '\0';
                handle_line(g_line);
                g_line_len = 0;
            }
        } else if (g_line_len < sizeof(g_line) - 1) {
            g_line[g_line_len++] = c;
        }
    }
    if (g_stopping && (uint32_t)(millis() - g_stop_at) >= 2000) {
        esp_restart();
    }
    delay(10);
}
