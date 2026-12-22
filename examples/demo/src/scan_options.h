#ifndef PARASOL_DEMO_SCAN_OPTIONS_H
#define PARASOL_DEMO_SCAN_OPTIONS_H

#include <cstdio>
#include <cstring>

#define DEMO_SCAN_SSID_MAX 32
#define DEMO_SCAN_LABEL_MAX 48

struct DemoScanInput {
    char ssid[DEMO_SCAN_SSID_MAX + 1];
    int rssi;
};

struct DemoScanOption {
    char value[DEMO_SCAN_SSID_MAX + 1];
    char label[DEMO_SCAN_LABEL_MAX];
};

// Returns 0 for null/empty inputs or max_out <= 0.
inline int demo_build_scan_options(const DemoScanInput *in, int in_count,
                                   DemoScanOption *out, int max_out) {
    if (!in || !out || in_count <= 0 || max_out <= 0) return 0;
    // The demo only needs a small bounded list; keep the helper allocation-free
    // and small enough for the ESP32 loop task stack.
    if (max_out > 16) max_out = 16;

    struct Slot {
        char value[DEMO_SCAN_SSID_MAX + 1];
        int rssi;
    };
    Slot slots[16];
    int count = 0;

    for (int i = 0; i < in_count; i++) {
        if (!in[i].ssid[0]) continue;
        int found = -1;
        for (int j = 0; j < count; j++) {
            if (strcmp(slots[j].value, in[i].ssid) == 0) {
                found = j;
                break;
            }
        }
        if (found >= 0) {
            if (in[i].rssi > slots[found].rssi) slots[found].rssi = in[i].rssi;
            continue;
        }
        int slot = -1;
        if (count < max_out) {
            slot = count++;
        } else {
            int worst = 0;
            for (int j = 1; j < count; j++) {
                bool worse = slots[j].rssi < slots[worst].rssi ||
                    (slots[j].rssi == slots[worst].rssi &&
                     strcmp(slots[j].value, slots[worst].value) > 0);
                if (worse) worst = j;
            }
            bool better = in[i].rssi > slots[worst].rssi ||
                (in[i].rssi == slots[worst].rssi &&
                 strcmp(in[i].ssid, slots[worst].value) < 0);
            if (!better) continue;
            slot = worst;
        }
        std::snprintf(slots[slot].value, sizeof slots[slot].value,
                      "%s", in[i].ssid);
        slots[slot].rssi = in[i].rssi;
    }

    for (int i = 1; i < count; i++) {
        Slot key = slots[i];
        int j = i - 1;
        while (j >= 0) {
            bool after = slots[j].rssi < key.rssi ||
                (slots[j].rssi == key.rssi &&
                 strcmp(slots[j].value, key.value) > 0);
            if (!after) break;
            slots[j + 1] = slots[j];
            j--;
        }
        slots[j + 1] = key;
    }

    for (int i = 0; i < count; i++) {
        std::snprintf(out[i].value, sizeof out[i].value, "%s", slots[i].value);
        std::snprintf(out[i].label, sizeof out[i].label, "%s (%d dBm)",
                      out[i].value, slots[i].rssi);
    }
    return count;
}

#endif
