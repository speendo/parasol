#include "unity.h"
#include "prsl_store.h"
#include "prsl_body.h"
#include "prsl_json.h"
#include "cJSON.h"
#include <string.h>
#include <stdio.h>

static prsl_store_t store;
static int set_calls = 0;

static esp_err_t on_set_spy(const char *g, const char *k, const prsl_val_t *v) {
    (void)g; (void)k; (void)v;
    set_calls++;
    return ESP_OK;
}
static esp_err_t on_set_reject(const char *g, const char *k, const prsl_val_t *v) {
    (void)g; (void)k; (void)v;
    return ESP_ERR_INVALID_ARG;
}

static esp_err_t on_upload_spy(prsl_upload_t *u) { (void)u; return ESP_OK; }

static prsl_val_kind_t last_kind;
static double last_num;
static bool   last_bool;
static const char *last_str;
static esp_err_t on_set_capture(const char *g, const char *k, const prsl_val_t *v) {
    (void)g; (void)k;
    last_kind = v->kind;
    last_num = 0; last_bool = false; last_str = NULL;
    if (v->kind == PRSL_VAL_STRING) last_str = v->u.str;
    else if (v->kind == PRSL_VAL_NUMBER) last_num = v->u.num;
    else if (v->kind == PRSL_VAL_BOOL) last_bool = v->u.b;
    return ESP_OK;
}

static void add_field_cb(const char *g, const char *k, prsl_set_cb_t cb) {
    prsl_field_t f = {0};
    f.group_id = g; f.key = k; f.label = k; f.type = PRSL_TEXT;
    f.help = ""; f.attrs = ""; f.on_set = cb;
    prsl_store_add_field(&store, &f);
}

static void add_field_no_cb(const char *g, const char *k) {
    add_field_cb(g, k, NULL);
}

void setUp(void) {
    set_calls = 0;
    prsl_store_init(&store);
    prsl_store_add_group(&store, "wifi", "WiFi");
    prsl_store_add_group(&store, "sys", "Sys");
}

void tearDown(void) {
    prsl_store_deinit(&store);
}

static cJSON *make_body(void) {
    cJSON *body = cJSON_CreateObject();
    cJSON *wifi = cJSON_CreateObject();
    cJSON *arr = cJSON_CreateArray();
    cJSON_AddItemToArray(arr, cJSON_CreateString("text"));
    cJSON_AddItemToArray(arr, cJSON_CreateString("SSID"));
    cJSON *opts = cJSON_CreateObject();
    cJSON_AddStringToObject(opts, "value", "MyNet");
    cJSON_AddItemToArray(arr, opts);
    cJSON_AddItemToObject(wifi, "ssid", arr);
    cJSON_AddItemToObject(body, "wifi", wifi);
    return body;
}

void test_apply_no_on_set_writes_store(void) {
    add_field_no_cb("wifi", "ssid");
    cJSON *body = make_body();
    prsl_rejection_t rej;
    int n = prsl_apply_body(body, &store, &rej);
    TEST_ASSERT_EQUAL(1, n);
    TEST_ASSERT_NULL(rej.group_id);
    cJSON *v = prsl_store_get_value(&store, "wifi", "ssid");
    TEST_ASSERT_TRUE(cJSON_IsString(v));
    TEST_ASSERT_EQUAL_STRING("MyNet", cJSON_GetStringValue(v));
    cJSON_Delete(body);
}

void test_apply_with_on_set_does_not_write_store(void) {
    add_field_cb("wifi", "ssid", on_set_spy);
    cJSON *body = make_body();
    prsl_rejection_t rej;
    int n = prsl_apply_body(body, &store, &rej);
    TEST_ASSERT_EQUAL(1, n);
    TEST_ASSERT_EQUAL(1, set_calls);
    cJSON *v = prsl_store_get_value(&store, "wifi", "ssid");
    TEST_ASSERT_NULL(v);
    cJSON_Delete(body);
}

void test_apply_underscore_group_skipped(void) {
    cJSON *body = cJSON_CreateObject();
    cJSON *meta = cJSON_CreateObject();
    cJSON *arr = cJSON_CreateArray();
    cJSON_AddItemToArray(arr, cJSON_CreateString("text"));
    cJSON_AddItemToArray(arr, cJSON_CreateString("Hidden"));
    cJSON *opts = cJSON_CreateObject();
    cJSON_AddStringToObject(opts, "value", "x");
    cJSON_AddItemToArray(arr, opts);
    cJSON_AddItemToObject(meta, "hidden", arr);
    cJSON_AddItemToObject(body, "_meta", meta);
    prsl_rejection_t rej;
    int n = prsl_apply_body(body, &store, &rej);
    TEST_ASSERT_EQUAL(0, n);
    TEST_ASSERT_NULL(rej.group_id);
    cJSON *v = prsl_store_get_value(&store, "_meta", "hidden");
    TEST_ASSERT_NULL(v);
    cJSON_Delete(body);
}

void test_apply_rejection_populated(void) {
    add_field_cb("wifi", "ssid", on_set_reject);
    cJSON *body = make_body();
    prsl_rejection_t rej;
    int n = prsl_apply_body(body, &store, &rej);
    TEST_ASSERT_EQUAL(0, n);
    TEST_ASSERT_NOT_NULL(rej.group_id);
    TEST_ASSERT_EQUAL_STRING("wifi", rej.group_id);
    TEST_ASSERT_EQUAL_STRING("ssid", rej.key);
    cJSON_Delete(body);
}

void test_apply_short_array_skipped(void) {
    add_field_no_cb("wifi", "ssid");
    cJSON *body = cJSON_CreateObject();
    cJSON *wifi = cJSON_CreateObject();
    cJSON_AddItemToObject(wifi, "ssid", cJSON_CreateString("notarray"));
    cJSON_AddItemToObject(body, "wifi", wifi);
    prsl_rejection_t rej;
    int n = prsl_apply_body(body, &store, &rej);
    TEST_ASSERT_EQUAL(0, n);
    cJSON *v = prsl_store_get_value(&store, "wifi", "ssid");
    TEST_ASSERT_NULL(v);
    cJSON_Delete(body);
}

/* body with one field whose opts.value has a JSON number / bool / null */
static cJSON *make_typed_body(const char *group, const char *key,
                              int kind_of_value /* 0=num 1=true 2=false 3=null */, double num) {
    cJSON *body = cJSON_CreateObject();
    cJSON *grp = cJSON_CreateObject();
    cJSON *arr = cJSON_CreateArray();
    cJSON_AddItemToArray(arr, cJSON_CreateString("text"));
    cJSON_AddItemToArray(arr, cJSON_CreateString(key));
    cJSON *opts = cJSON_CreateObject();
    if (kind_of_value == 0) cJSON_AddNumberToObject(opts, "value", num);
    else if (kind_of_value == 1) cJSON_AddTrueToObject(opts, "value");
    else if (kind_of_value == 2) cJSON_AddFalseToObject(opts, "value");
    else cJSON_AddNullToObject(opts, "value");
    cJSON_AddItemToArray(arr, opts);
    cJSON_AddItemToObject(grp, key, arr);
    cJSON_AddItemToObject(body, group, grp);
    return body;
}

static void add_field_typed(const char *g, const char *k, prsl_type_t t, prsl_set_cb_t cb) {
    prsl_field_t f = {0};
    f.group_id = g; f.key = k; f.label = k; f.type = t;
    f.help = ""; f.attrs = ""; f.on_set = cb;
    prsl_store_add_field(&store, &f);
}

void test_apply_preserves_number_type(void) {
    add_field_typed("wifi", "gain", PRSL_NUMBER, NULL);
    cJSON *body = make_typed_body("wifi", "gain", 0, 42.5);
    prsl_rejection_t rej;
    int n = prsl_apply_body(body, &store, &rej);
    TEST_ASSERT_EQUAL(1, n);
    TEST_ASSERT_NULL(rej.group_id);
    cJSON *v = prsl_store_get_value(&store, "wifi", "gain");
    TEST_ASSERT_TRUE(cJSON_IsNumber(v));
    TEST_ASSERT_EQUAL_DOUBLE(42.5, cJSON_GetNumberValue(v));
    cJSON_Delete(body);
}

void test_apply_preserves_bool_type(void) {
    add_field_typed("wifi", "flag", PRSL_SWITCH, NULL);
    cJSON *body = make_typed_body("wifi", "flag", 1, 0);
    prsl_rejection_t rej;
    int n = prsl_apply_body(body, &store, &rej);
    TEST_ASSERT_EQUAL(1, n);
    cJSON *v = prsl_store_get_value(&store, "wifi", "flag");
    TEST_ASSERT_TRUE(cJSON_IsBool(v) && cJSON_IsTrue(v));
    cJSON_Delete(body);
}

void test_apply_preserves_false_type(void) {
    add_field_typed("wifi", "flag", PRSL_SWITCH, NULL);
    cJSON *body = make_typed_body("wifi", "flag", 2, 0);
    prsl_rejection_t rej;
    int n = prsl_apply_body(body, &store, &rej);
    TEST_ASSERT_EQUAL(1, n);
    cJSON *v = prsl_store_get_value(&store, "wifi", "flag");
    TEST_ASSERT_TRUE(cJSON_IsBool(v) && cJSON_IsFalse(v));
    cJSON_Delete(body);
}

void test_apply_preserves_null_type(void) {
    add_field_typed("wifi", "mode", PRSL_TEXT, NULL);
    cJSON *body = make_typed_body("wifi", "mode", 3, 0);
    prsl_rejection_t rej;
    int n = prsl_apply_body(body, &store, &rej);
    TEST_ASSERT_EQUAL(1, n);
    cJSON *v = prsl_store_get_value(&store, "wifi", "mode");
    TEST_ASSERT_TRUE(cJSON_IsNull(v));
    cJSON_Delete(body);
}

void test_on_set_receives_string_kind(void) {
    add_field_typed("wifi", "ssid", PRSL_TEXT, on_set_capture);
    cJSON *body = make_typed_body("wifi", "ssid", 0, 0); /* number! wrong kind path is separate */
    /* rebuild with a string value for this test */
    cJSON_Delete(body);
    body = cJSON_CreateObject();
    cJSON *wifi = cJSON_CreateObject();
    cJSON *arr = cJSON_CreateArray();
    cJSON_AddItemToArray(arr, cJSON_CreateString("text"));
    cJSON_AddItemToArray(arr, cJSON_CreateString("SSID"));
    cJSON *opts = cJSON_CreateObject();
    cJSON_AddStringToObject(opts, "value", "MyNet");
    cJSON_AddItemToArray(arr, opts);
    cJSON_AddItemToObject(wifi, "ssid", arr);
    cJSON_AddItemToObject(body, "wifi", wifi);

    prsl_rejection_t rej;
    int n = prsl_apply_body(body, &store, &rej);
    TEST_ASSERT_EQUAL(1, n);
    TEST_ASSERT_EQUAL(PRSL_VAL_STRING, last_kind);
    TEST_ASSERT_EQUAL_STRING("MyNet", last_str);
    cJSON_Delete(body);
}

void test_on_set_receives_number_kind(void) {
    add_field_typed("wifi", "gain", PRSL_NUMBER, on_set_capture);
    cJSON *body = make_typed_body("wifi", "gain", 0, 7.25);
    prsl_rejection_t rej;
    int n = prsl_apply_body(body, &store, &rej);
    TEST_ASSERT_EQUAL(1, n);
    TEST_ASSERT_EQUAL(PRSL_VAL_NUMBER, last_kind);
    TEST_ASSERT_EQUAL_DOUBLE(7.25, last_num);
    cJSON_Delete(body);
}

void test_on_set_receives_bool_kind(void) {
    add_field_typed("wifi", "flag", PRSL_SWITCH, on_set_capture);
    cJSON *body = make_typed_body("wifi", "flag", 1, 0);
    prsl_rejection_t rej;
    int n = prsl_apply_body(body, &store, &rej);
    TEST_ASSERT_EQUAL(1, n);
    TEST_ASSERT_EQUAL(PRSL_VAL_BOOL, last_kind);
    TEST_ASSERT_TRUE(last_bool);
    cJSON_Delete(body);
}

void test_on_set_receives_null_kind(void) {
    add_field_typed("wifi", "mode", PRSL_TEXT, on_set_capture);
    cJSON *body = make_typed_body("wifi", "mode", 3, 0);
    prsl_rejection_t rej;
    int n = prsl_apply_body(body, &store, &rej);
    TEST_ASSERT_EQUAL(1, n);
    TEST_ASSERT_EQUAL(PRSL_VAL_NULL, last_kind);
    cJSON_Delete(body);
}

static cJSON *make_file_body(void) {
    cJSON *body = cJSON_CreateObject();
    cJSON *grp = cJSON_CreateObject();
    cJSON *arr = cJSON_CreateArray();
    cJSON_AddItemToArray(arr, cJSON_CreateString("file"));
    cJSON_AddItemToArray(arr, cJSON_CreateString("Clip"));
    cJSON *opts = cJSON_CreateObject();
    cJSON_AddStringToObject(opts, "value", "evil.mp3");
    cJSON_AddItemToArray(arr, opts);
    cJSON_AddItemToObject(grp, "clip", arr);
    cJSON_AddItemToObject(body, "audio", grp);
    return body;
}

static void add_file_field(void) {
    prsl_store_add_group(&store, "audio", "Audio");
    prsl_field_t f = {0};
    f.group_id = "audio"; f.key = "clip"; f.label = "Clip";
    f.type = PRSL_FILE; f.on_upload = on_upload_spy;
    f.on_set = on_set_spy;  /* the guard must win over on_set too */
    prsl_store_add_field(&store, &f);
    prsl_store_set_json(&store, "audio", "clip", cJSON_CreateString("old.mp3"));
}

void test_apply_skips_file_field(void) {
    add_file_field();

    cJSON *body = make_file_body();
    prsl_rejection_t rej;
    TEST_ASSERT_EQUAL(0, prsl_apply_body(body, &store, &rej));
    TEST_ASSERT_EQUAL(0, set_calls);
    cJSON *v = prsl_store_get_value(&store, "audio", "clip");
    TEST_ASSERT_EQUAL_STRING("old.mp3", cJSON_GetStringValue(v));
    cJSON_Delete(body);
}

void test_apply_save_skips_file_field(void) {
    add_file_field();

    const char *json =
        "{\"audio\":{\"clip\":[\"file\",\"Clip\",{\"value\":\"evil.mp3\"}]}}";
    char err[128];
    prsl_save_status_t st = prsl_apply_save_body(json, strlen(json), &store,
                                                 err, sizeof(err));
    TEST_ASSERT_EQUAL(PRSL_SAVE_APPLIED, st);
    TEST_ASSERT_EQUAL(0, set_calls);
    cJSON *v = prsl_store_get_value(&store, "audio", "clip");
    TEST_ASSERT_EQUAL_STRING("old.mp3", cJSON_GetStringValue(v));
}

void test_apply_save_still_applies_normal_field(void) {
    add_field_no_cb("wifi", "ssid");
    const char *json =
        "{\"wifi\":{\"ssid\":[\"text\",\"SSID\",{\"value\":\"MyNet\"}]}}";
    char err[128];
    prsl_save_status_t st = prsl_apply_save_body(json, strlen(json), &store,
                                                 err, sizeof(err));
    TEST_ASSERT_EQUAL(PRSL_SAVE_APPLIED, st);
    cJSON *v = prsl_store_get_value(&store, "wifi", "ssid");
    TEST_ASSERT_EQUAL_STRING("MyNet", cJSON_GetStringValue(v));
}

static esp_err_t password_capture(const char *g, const char *k, const prsl_val_t *v) {
    (void)g; (void)k;
    set_calls++;
    last_kind = v->kind;
    last_str = (v->kind == PRSL_VAL_STRING) ? v->u.str : NULL;
    return ESP_OK;
}

static void add_password_field(const char *g, const char *k, prsl_set_cb_t cb) {
    add_field_typed(g, k, PRSL_PASSWORD, cb);
    prsl_store_set_json(&store, g, k, cJSON_CreateString("old"));
}

void test_password_omitted_or_empty_keeps_secret(void) {
    add_password_field("wifi", "pass", password_capture);
    const char *bodies[] = {
        "{\"wifi\":{}}",
        "{\"wifi\":{\"pass\":[\"password\",\"Pass\",{}]}}",
        "{\"wifi\":{\"pass\":[\"password\",\"Pass\",3]}}",
        "{\"wifi\":{\"pass\":[\"password\",\"Pass\",{\"value\":\"\"}]}}",
    };
    for (size_t i = 0; i < sizeof(bodies) / sizeof(bodies[0]); i++) {
        cJSON *body = cJSON_Parse(bodies[i]);
        prsl_rejection_t rej;
        int n = prsl_apply_body(body, &store, &rej);
        TEST_ASSERT_EQUAL(0, n);
        TEST_ASSERT_NULL(rej.group_id);
        TEST_ASSERT_EQUAL(0, set_calls);
        cJSON *v = prsl_store_get_value(&store, "wifi", "pass");
        TEST_ASSERT_EQUAL_STRING("old", cJSON_GetStringValue(v));
        cJSON_Delete(body);
    }
}

void test_password_string_sets_secret(void) {
    add_password_field("wifi", "pass", password_capture);
    const char *json =
        "{\"wifi\":{\"pass\":[\"password\",\"Pass\",{\"value\":\"newpass\"}]}}";
    cJSON *body = cJSON_Parse(json);
    prsl_rejection_t rej;
    int n = prsl_apply_body(body, &store, &rej);
    TEST_ASSERT_EQUAL(1, n);
    TEST_ASSERT_NULL(rej.group_id);
    TEST_ASSERT_EQUAL(1, set_calls);
    TEST_ASSERT_EQUAL(PRSL_VAL_STRING, last_kind);
    TEST_ASSERT_EQUAL_STRING("newpass", last_str);
    cJSON_Delete(body);
}

void test_password_null_clears_secret(void) {
    add_password_field("wifi", "pass", password_capture);
    const char *json =
        "{\"wifi\":{\"pass\":[\"password\",\"Pass\",{\"value\":null}]}}";
    cJSON *body = cJSON_Parse(json);
    prsl_rejection_t rej;
    int n = prsl_apply_body(body, &store, &rej);
    TEST_ASSERT_EQUAL(1, n);
    TEST_ASSERT_NULL(rej.group_id);
    TEST_ASSERT_EQUAL(1, set_calls);
    TEST_ASSERT_EQUAL(PRSL_VAL_NULL, last_kind);
    cJSON_Delete(body);
}

void test_password_non_string_rejected(void) {
    const char *values[] = { "42", "true", "[1]", "{\"x\":1}" };
    const char *fmt =
        "{\"wifi\":{\"pass\":[\"password\",\"Pass\",{\"value\":%s}],"
        "\"after\":[\"text\",\"After\",{\"value\":\"applied\"}]},"
        "\"sys\":{\"later\":[\"text\",\"Later\",{\"value\":\"applied\"}]}}";
    for (size_t i = 0; i < sizeof(values) / sizeof(values[0]); i++) {
        for (int pass_rej = 0; pass_rej < 2; pass_rej++) {
            prsl_store_deinit(&store);
            prsl_store_init(&store);
            prsl_store_add_group(&store, "wifi", "WiFi");
            prsl_store_add_group(&store, "sys", "Sys");
            add_password_field("wifi", "pass", password_capture);
            add_field_no_cb("wifi", "after");
            add_field_no_cb("sys", "later");

            char json[256];
            snprintf(json, sizeof(json), fmt, values[i]);
            cJSON *body = cJSON_Parse(json);
            prsl_rejection_t rej;
            prsl_rejection_t *rejp = pass_rej ? &rej : NULL;
            int n = prsl_apply_body(body, &store, rejp);
            TEST_ASSERT_EQUAL(0, n);
            TEST_ASSERT_EQUAL(0, set_calls);
            if (rejp) {
                TEST_ASSERT_EQUAL_STRING("wifi", rej.group_id);
                TEST_ASSERT_EQUAL_STRING("pass", rej.key);
            }
            TEST_ASSERT_NULL(prsl_store_get_value(&store, "wifi", "after"));
            TEST_ASSERT_NULL(prsl_store_get_value(&store, "sys", "later"));
            cJSON_Delete(body);
        }
    }
}

void test_password_no_callback_fallback(void) {
    add_password_field("wifi", "pass", NULL);

    cJSON *body = cJSON_Parse(
        "{\"wifi\":{\"pass\":[\"password\",\"Pass\",{\"value\":\"newpass\"}]}}");
    prsl_rejection_t rej;
    int n = prsl_apply_body(body, &store, &rej);
    TEST_ASSERT_EQUAL(1, n);
    TEST_ASSERT_NULL(rej.group_id);
    TEST_ASSERT_EQUAL_STRING("newpass",
        cJSON_GetStringValue(prsl_store_get_value(&store, "wifi", "pass")));
    cJSON_Delete(body);

    body = cJSON_Parse(
        "{\"wifi\":{\"pass\":[\"password\",\"Pass\",{\"value\":null}]}}");
    n = prsl_apply_body(body, &store, &rej);
    TEST_ASSERT_EQUAL(1, n);
    TEST_ASSERT_NULL(rej.group_id);
    TEST_ASSERT_TRUE(cJSON_IsNull(prsl_store_get_value(&store, "wifi", "pass")));
    cJSON_Delete(body);

    prsl_store_set_json(&store, "wifi", "pass", cJSON_CreateString("old"));
    body = cJSON_Parse("{\"wifi\":{\"pass\":[\"password\",\"Pass\",{}]}}");
    n = prsl_apply_body(body, &store, &rej);
    TEST_ASSERT_EQUAL(0, n);
    TEST_ASSERT_NULL(rej.group_id);
    TEST_ASSERT_EQUAL_STRING("old",
        cJSON_GetStringValue(prsl_store_get_value(&store, "wifi", "pass")));
    cJSON_Delete(body);

    body = cJSON_Parse(
        "{\"wifi\":{\"pass\":[\"password\",\"Pass\",{\"value\":\"\"}]}}");
    n = prsl_apply_body(body, &store, &rej);
    TEST_ASSERT_EQUAL(0, n);
    TEST_ASSERT_NULL(rej.group_id);
    TEST_ASSERT_EQUAL_STRING("old",
        cJSON_GetStringValue(prsl_store_get_value(&store, "wifi", "pass")));
    cJSON_Delete(body);
}

void test_parse_button_request_valid(void) {
    const char *json = "{\"group\":\"wifi\",\"key\":\"scan\"}";
    prsl_button_request_t req;
    TEST_ASSERT_EQUAL(ESP_OK, prsl_parse_button_request(json, strlen(json), &req));
    TEST_ASSERT_EQUAL_STRING("wifi", req.group);
    TEST_ASSERT_EQUAL_STRING("scan", req.key);
}

void test_parse_button_request_rejects_malformed(void) {
    const char *json = "{\"group\":\"wifi\",\"key\":\"scan\"";
    prsl_button_request_t req;
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG,
                      prsl_parse_button_request(json, strlen(json), &req));
}

void test_parse_button_request_rejects_bad_fields(void) {
    prsl_button_request_t req;
    const char *missing_group = "{\"key\":\"scan\"}";
    const char *missing_key = "{\"group\":\"wifi\"}";
    const char *non_string_group = "{\"group\":7,\"key\":\"scan\"}";
    const char *non_string_key = "{\"group\":\"wifi\",\"key\":[\"scan\"]}";
    const char *empty_group = "{\"group\":\"\",\"key\":\"scan\"}";
    const char *empty_key = "{\"group\":\"wifi\",\"key\":\"\"}";

    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG,
        prsl_parse_button_request(missing_group, strlen(missing_group), &req));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG,
        prsl_parse_button_request(missing_key, strlen(missing_key), &req));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG,
        prsl_parse_button_request(non_string_group, strlen(non_string_group), &req));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG,
        prsl_parse_button_request(non_string_key, strlen(non_string_key), &req));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG,
        prsl_parse_button_request(empty_group, strlen(empty_group), &req));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG,
        prsl_parse_button_request(empty_key, strlen(empty_key), &req));
}

void test_parse_button_request_rejects_oversized_fields(void) {
    char big[PRSL_MAX_PATH + 1];
    char json[PRSL_BUTTON_BODY_MAX + 64];
    prsl_button_request_t req;
    memset(big, 'a', PRSL_MAX_PATH);
    big[PRSL_MAX_PATH] = '\0';

    int n = snprintf(json, sizeof(json), "{\"group\":\"%s\",\"key\":\"scan\"}", big);
    TEST_ASSERT_TRUE(n > 0 && (size_t)n < sizeof(json));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG,
                      prsl_parse_button_request(json, (size_t)n, &req));

    n = snprintf(json, sizeof(json), "{\"group\":\"wifi\",\"key\":\"%s\"}", big);
    TEST_ASSERT_TRUE(n > 0 && (size_t)n < sizeof(json));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG,
                      prsl_parse_button_request(json, (size_t)n, &req));
}

void test_parse_button_request_rejects_oversized_body(void) {
    char json[PRSL_BUTTON_BODY_MAX + 2];
    const char *base = "{\"group\":\"wifi\",\"key\":\"scan\"}";
    prsl_button_request_t req;
    memset(json, ' ', PRSL_BUTTON_BODY_MAX + 1);
    memcpy(json, base, strlen(base));
    json[PRSL_BUTTON_BODY_MAX + 1] = '\0';
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG,
        prsl_parse_button_request(json, PRSL_BUTTON_BODY_MAX + 1, &req));
}

void test_parse_button_request_rejects_non_object(void) {
    prsl_button_request_t req;
    const char *array_json = "[\"wifi\",\"scan\"]";
    const char *string_json = "\"wifi\"";
    const char *null_json = "null";
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG,
        prsl_parse_button_request(array_json, strlen(array_json), &req));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG,
        prsl_parse_button_request(string_json, strlen(string_json), &req));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG,
        prsl_parse_button_request(null_json, strlen(null_json), &req));
}

void test_button_press_status_mapping(void) {
    TEST_ASSERT_EQUAL(200, prsl_button_press_status(PRSL_BUTTON_PRESS_OK));
    TEST_ASSERT_EQUAL(400, prsl_button_press_status(PRSL_BUTTON_PRESS_INVALID));
    TEST_ASSERT_EQUAL(404, prsl_button_press_status(PRSL_BUTTON_PRESS_UNKNOWN));
    TEST_ASSERT_EQUAL(409, prsl_button_press_status(PRSL_BUTTON_PRESS_DISABLED));
    TEST_ASSERT_EQUAL(409, prsl_button_press_status(PRSL_BUTTON_PRESS_BUSY));
    TEST_ASSERT_EQUAL(500, prsl_button_press_status(PRSL_BUTTON_PRESS_FAILED));
}

int main(void) {
    UNITY_BEGIN();
    RUN_TEST(test_apply_no_on_set_writes_store);
    RUN_TEST(test_apply_with_on_set_does_not_write_store);
    RUN_TEST(test_apply_underscore_group_skipped);
    RUN_TEST(test_apply_rejection_populated);
    RUN_TEST(test_apply_short_array_skipped);
    RUN_TEST(test_apply_preserves_number_type);
    RUN_TEST(test_apply_preserves_bool_type);
    RUN_TEST(test_apply_preserves_false_type);
    RUN_TEST(test_apply_preserves_null_type);
    RUN_TEST(test_on_set_receives_string_kind);
    RUN_TEST(test_on_set_receives_number_kind);
    RUN_TEST(test_on_set_receives_bool_kind);
    RUN_TEST(test_on_set_receives_null_kind);
    RUN_TEST(test_apply_skips_file_field);
    RUN_TEST(test_apply_save_skips_file_field);
    RUN_TEST(test_apply_save_still_applies_normal_field);
    RUN_TEST(test_password_omitted_or_empty_keeps_secret);
    RUN_TEST(test_password_string_sets_secret);
    RUN_TEST(test_password_null_clears_secret);
    RUN_TEST(test_password_non_string_rejected);
    RUN_TEST(test_password_no_callback_fallback);
    RUN_TEST(test_parse_button_request_valid);
    RUN_TEST(test_parse_button_request_rejects_malformed);
    RUN_TEST(test_parse_button_request_rejects_bad_fields);
    RUN_TEST(test_parse_button_request_rejects_oversized_fields);
    RUN_TEST(test_parse_button_request_rejects_oversized_body);
    RUN_TEST(test_parse_button_request_rejects_non_object);
    RUN_TEST(test_button_press_status_mapping);
    return UNITY_END();
}
