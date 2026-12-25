#include "unity.h"
#include "prsl_store.h"
#include "prsl_body.h"
#include "cJSON.h"
#include <string.h>

static prsl_store_t store;

void setUp(void) {
    prsl_store_init(&store);
    prsl_store_add_group(&store, "wifi", "WiFi");
}
void tearDown(void) { prsl_store_deinit(&store); }

static void add_field_no_cb(const char *g, const char *k) {
    prsl_field_t f = {0};
    f.group_id = g; f.key = k; f.label = k; f.type = PRSL_TEXT;
    f.help = ""; f.attrs = ""; f.on_set = NULL;
    prsl_store_add_field(&store, &f);
}

static esp_err_t reject_cb(const char *g, const char *k, const prsl_val_t *v) {
    (void)g; (void)k; (void)v;
    return ESP_ERR_INVALID_ARG;
}

void test_save_body_no_wrapper_applies(void) {
    add_field_no_cb("wifi", "ssid");
    const char *json = "{\"wifi\":{\"ssid\":[\"text\",\"SSID\",{\"value\":\"MyNet\"}]}}";
    char err[128];
    prsl_save_status_t st = prsl_apply_save_body(json, strlen(json), &store, err, sizeof(err));
    TEST_ASSERT_EQUAL(PRSL_SAVE_APPLIED, st);
    cJSON *v = prsl_store_get_value(&store, "wifi", "ssid");
    TEST_ASSERT_TRUE(cJSON_IsString(v));
    TEST_ASSERT_EQUAL_STRING("MyNet", cJSON_GetStringValue(v));
}

void test_save_body_invalid_json_rejected(void) {
    add_field_no_cb("wifi", "ssid");
    const char *json = "{\"wifi\":{\"ssid\":";
    char err[128];
    prsl_save_status_t st = prsl_apply_save_body(json, strlen(json), &store, err, sizeof(err));
    TEST_ASSERT_EQUAL(PRSL_SAVE_INVALID_JSON, st);
    TEST_ASSERT_EQUAL_STRING("Invalid JSON", err);
}

void test_save_body_truncated_parse_length(void) {
    add_field_no_cb("wifi", "ssid");
    const char *json = "{\"wifi\":{\"ssid\":[\"text\",\"SSID\",{\"value\":\"MyNet\"}]}}";
    char err[128];
    prsl_save_status_t st = prsl_apply_save_body(json, strlen(json) / 2, &store, err, sizeof(err));
    TEST_ASSERT_EQUAL(PRSL_SAVE_INVALID_JSON, st);
    cJSON *v = prsl_store_get_value(&store, "wifi", "ssid");
    TEST_ASSERT_NULL(v);
}

void test_save_body_underscore_group_skipped(void) {
    const char *json = "{\"_meta\":{\"hidden\":[\"text\",\"Hidden\",{\"value\":\"x\"}]}}";
    char err[128];
    prsl_save_status_t st = prsl_apply_save_body(json, strlen(json), &store, err, sizeof(err));
    TEST_ASSERT_EQUAL(PRSL_SAVE_APPLIED, st);
    cJSON *v = prsl_store_get_value(&store, "_meta", "hidden");
    TEST_ASSERT_NULL(v);
}

void test_save_body_on_set_rejection_message(void) {
    prsl_field_t f = {0};
    f.group_id = "wifi"; f.key = "ssid"; f.label = "SSID"; f.type = PRSL_TEXT;
    f.help = ""; f.attrs = ""; f.on_set = reject_cb;
    prsl_store_add_field(&store, &f);
    const char *json = "{\"wifi\":{\"ssid\":[\"text\",\"SSID\",{\"value\":\"MyNet\"}]}}";
    char err[128];
    prsl_save_status_t st = prsl_apply_save_body(json, strlen(json), &store, err, sizeof(err));
    TEST_ASSERT_EQUAL(PRSL_SAVE_REJECTED, st);
    TEST_ASSERT_EQUAL_STRING("on_set rejected wifi.ssid", err);
}

static void add_password_no_cb(const char *g, const char *k) {
    prsl_field_t f = {0};
    f.group_id = g; f.key = k; f.label = k; f.type = PRSL_PASSWORD;
    f.help = ""; f.attrs = "";
    prsl_store_add_field(&store, &f);
}

void test_save_body_password_set_clear_keep(void) {
    add_password_no_cb("wifi", "pass");
    prsl_store_set_json(&store, "wifi", "pass", cJSON_CreateString("old"));
    char err[128];

    const char *set_json =
        "{\"wifi\":{\"pass\":[\"password\",\"Pass\",{\"value\":\"newpass\"}]}}";
    TEST_ASSERT_EQUAL(PRSL_SAVE_APPLIED,
        prsl_apply_save_body(set_json, strlen(set_json), &store, err, sizeof(err)));
    TEST_ASSERT_EQUAL_STRING("newpass",
        cJSON_GetStringValue(prsl_store_get_value(&store, "wifi", "pass")));

    const char *clear_json =
        "{\"wifi\":{\"pass\":[\"password\",\"Pass\",{\"value\":null}]}}";
    TEST_ASSERT_EQUAL(PRSL_SAVE_APPLIED,
        prsl_apply_save_body(clear_json, strlen(clear_json), &store, err, sizeof(err)));
    TEST_ASSERT_TRUE(cJSON_IsNull(prsl_store_get_value(&store, "wifi", "pass")));

    prsl_store_set_json(&store, "wifi", "pass", cJSON_CreateString("old"));
    const char *missing_json =
        "{\"wifi\":{\"pass\":[\"password\",\"Pass\",{}]}}";
    TEST_ASSERT_EQUAL(PRSL_SAVE_APPLIED,
        prsl_apply_save_body(missing_json, strlen(missing_json), &store, err, sizeof(err)));
    TEST_ASSERT_EQUAL_STRING("old",
        cJSON_GetStringValue(prsl_store_get_value(&store, "wifi", "pass")));

    const char *empty_json =
        "{\"wifi\":{\"pass\":[\"password\",\"Pass\",{\"value\":\"\"}]}}";
    TEST_ASSERT_EQUAL(PRSL_SAVE_APPLIED,
        prsl_apply_save_body(empty_json, strlen(empty_json), &store, err, sizeof(err)));
    TEST_ASSERT_EQUAL_STRING("old",
        cJSON_GetStringValue(prsl_store_get_value(&store, "wifi", "pass")));
}

void test_save_body_password_invalid_type_rejected(void) {
    add_password_no_cb("wifi", "pass");
    add_field_no_cb("wifi", "after");
    prsl_store_add_group(&store, "sys", "Sys");
    add_field_no_cb("sys", "later");
    prsl_store_set_json(&store, "wifi", "pass", cJSON_CreateString("old"));
    const char *json =
        "{\"wifi\":{\"pass\":[\"password\",\"Pass\",{\"value\":42}],"
        "\"after\":[\"text\",\"After\",{\"value\":\"applied\"}]},"
        "\"sys\":{\"later\":[\"text\",\"Later\",{\"value\":\"applied\"}]}}";
    char err[128];
    prsl_save_status_t st =
        prsl_apply_save_body(json, strlen(json), &store, err, sizeof(err));
    TEST_ASSERT_EQUAL(PRSL_SAVE_REJECTED, st);
    TEST_ASSERT_EQUAL_STRING("on_set rejected wifi.pass", err);
    TEST_ASSERT_EQUAL_STRING("old",
        cJSON_GetStringValue(prsl_store_get_value(&store, "wifi", "pass")));
    TEST_ASSERT_NULL(prsl_store_get_value(&store, "wifi", "after"));
    TEST_ASSERT_NULL(prsl_store_get_value(&store, "sys", "later"));
}

int main(void) {
    UNITY_BEGIN();
    RUN_TEST(test_save_body_no_wrapper_applies);
    RUN_TEST(test_save_body_invalid_json_rejected);
    RUN_TEST(test_save_body_truncated_parse_length);
    RUN_TEST(test_save_body_underscore_group_skipped);
    RUN_TEST(test_save_body_on_set_rejection_message);
    RUN_TEST(test_save_body_password_set_clear_keep);
    RUN_TEST(test_save_body_password_invalid_type_rejected);
    return UNITY_END();
}