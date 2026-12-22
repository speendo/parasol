#include "scan_options.h"

#include <cstdio>
#include <cstring>

static int failures;

static void expect_str(const char *actual, const char *expected,
                       const char *what) {
    if (strcmp(actual, expected) != 0) {
        std::fprintf(stderr, "%s: got %s, expected %s\n", what, actual, expected);
        failures++;
    }
}

static void expect_int(int actual, int expected, const char *what) {
    if (actual != expected) {
        std::fprintf(stderr, "%s: got %d, expected %d\n", what, actual, expected);
        failures++;
    }
}

int main(void) {
    DemoScanInput in[] = {
        {"HomeNet", -67},
        {"", -30},
        {"CafeGuest", -67},
        {"HomeNet", -48},
        {"Neighbours Wi-Fi", -80},
        {"Alpha", -67},
        {"homenet", -55},
    };
    DemoScanOption out[8] = {};
    int n = demo_build_scan_options(in, 7, out, 8);
    expect_int(n, 5, "dedupe count");
    expect_str(out[0].value, "HomeNet", "strongest duplicate");
    expect_str(out[0].label, "HomeNet (-48 dBm)", "label format");
    expect_str(out[1].value, "homenet", "case-sensitive SSID");
    expect_str(out[2].value, "Alpha", "tie-break first");
    expect_str(out[2].label, "Alpha (-67 dBm)", "tie label");
    expect_str(out[3].value, "CafeGuest", "tie-break second");
    expect_str(out[4].value, "Neighbours Wi-Fi", "weakest last");

    DemoScanOption capped[2] = {};
    int capped_n = demo_build_scan_options(in, 7, capped, 2);
    expect_int(capped_n, 2, "max_out cap");
    expect_str(capped[0].value, "HomeNet", "capped first");
    expect_str(capped[1].value, "homenet", "capped second");

    expect_int(demo_build_scan_options(nullptr, 1, out, 3), 0, "null input");
    expect_int(demo_build_scan_options(in, 0, out, 3), 0, "zero input");
    expect_int(demo_build_scan_options(in, 1, nullptr, 3), 0, "null output");
    expect_int(demo_build_scan_options(in, 1, out, 0), 0, "zero cap");

    if (failures) return 1;
    std::printf("demo scan option tests: OK\n");
    return 0;
}
