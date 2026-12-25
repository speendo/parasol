#include <stdio.h>
#include <string.h>
#include <stdlib.h>
#include "unity.h"
#include "prsl_store.h"

static prsl_store_t store;

static const char *get_persisted_val(void) {
    return "persisted";
}

static const char *get_persisted_val2(void) {
    return "persisted2";
}

static prsl_field_t make_field(const char *group, const char *k, prsl_type_t t, bool st) {
    prsl_field_t f = {0};
    f.group_id = group;
    f.key = k;
    f.label = "Test";
    f.type = t;
    f.is_status = st;
    f.help = "";
    f.attrs = "";
    f.on_get = NULL;
    f.on_set = NULL;
    f.options = NULL;
    f.option_count = 0;
    return f;
}

void setUp(void) {
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_init(&store));
}

void tearDown(void) {
    prsl_store_deinit(&store);
}

void test_init_deinit(void) {
    prsl_store_t s;
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_init(&s));
    TEST_ASSERT_EQUAL(0, s.count);
    TEST_ASSERT_EQUAL(0, s.group_count);
    TEST_ASSERT_FALSE(s.dirty);
    prsl_store_deinit(&s);
    TEST_ASSERT_EQUAL(0, s.count);
    TEST_ASSERT_EQUAL(0, s.group_count);
}

void test_init_null(void) {
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, prsl_store_init(NULL));
}

void test_add_group_success(void) {
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_add_group(&store, "wifi", "WiFi Settings"));
    TEST_ASSERT_EQUAL(1, store.group_count);
}

void test_add_group_duplicate_same_label(void) {
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_add_group(&store, "wifi", "WiFi Settings"));
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_add_group(&store, "wifi", "WiFi Settings"));
    TEST_ASSERT_EQUAL(1, store.group_count);
}

void test_add_group_duplicate_different_label(void) {
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_add_group(&store, "wifi", "WiFi Settings"));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_STATE, prsl_store_add_group(&store, "wifi", "Network"));
    TEST_ASSERT_EQUAL(1, store.group_count);
}

void test_add_group_null_id(void) {
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, prsl_store_add_group(&store, NULL, "label"));
}

void test_add_group_underscore_rejected(void) {
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, prsl_store_add_group(&store, "_meta", "Meta"));
    TEST_ASSERT_EQUAL(0, store.group_count);
    TEST_ASSERT_FALSE(prsl_store_has_group(&store, "_meta"));
}

void test_has_group_true(void) {
    prsl_store_add_group(&store, "wifi", "WiFi Settings");
    TEST_ASSERT_TRUE(prsl_store_has_group(&store, "wifi"));
}

void test_has_group_false(void) {
    TEST_ASSERT_FALSE(prsl_store_has_group(&store, "unknown"));
}

void test_has_group_null(void) {
    TEST_ASSERT_FALSE(prsl_store_has_group(&store, NULL));
}

void test_add_field_no_group(void) {
    prsl_field_t f = make_field("wifi", "ssid", PRSL_TEXT, false);
    TEST_ASSERT_EQUAL(ESP_ERR_NOT_FOUND, prsl_store_add_field(&store, &f));
    TEST_ASSERT_EQUAL(0, store.count);
}

void test_add_field_after_group(void) {
    prsl_store_add_group(&store, "wifi", "WiFi Settings");
    prsl_field_t f = make_field("wifi", "ssid", PRSL_TEXT, false);
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_add_field(&store, &f));
    TEST_ASSERT_EQUAL(1, store.count);
}

void test_add_field_null_store(void) {
    prsl_field_t f = make_field("x", "y", PRSL_TEXT, false);
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, prsl_store_add_field(NULL, &f));
}

void test_add_field_interleaved(void) {
    prsl_store_add_group(&store, "groupA", "Group A");
    prsl_store_add_group(&store, "groupB", "Group B");
    prsl_field_t f1 = make_field("groupA", "f1", PRSL_TEXT, false);
    prsl_field_t f2 = make_field("groupB", "f1", PRSL_NUMBER, false);
    prsl_field_t f3 = make_field("groupA", "f2", PRSL_SWITCH, false);
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_add_field(&store, &f1));
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_add_field(&store, &f2));
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_add_field(&store, &f3));
    TEST_ASSERT_EQUAL(3, store.count);
}

void test_find_found(void) {
    prsl_store_add_group(&store, "wifi", "WiFi Settings");
    prsl_field_t f = make_field("wifi", "ssid", PRSL_TEXT, false);
    prsl_store_add_field(&store, &f);
    prsl_field_t *found = prsl_store_find(&store, "wifi", "ssid");
    TEST_ASSERT_NOT_NULL(found);
    TEST_ASSERT_EQUAL_STRING("wifi", found->group_id);
    TEST_ASSERT_EQUAL_STRING("ssid", found->key);
}

void test_find_not_found(void) {
    prsl_store_add_group(&store, "wifi", "WiFi Settings");
    prsl_field_t *found = prsl_store_find(&store, "wifi", "nope");
    TEST_ASSERT_NULL(found);
}

void test_find_unknown_group(void) {
    prsl_field_t *found = prsl_store_find(&store, "nope", "nope");
    TEST_ASSERT_NULL(found);
}

void test_find_null_args(void) {
    TEST_ASSERT_NULL(prsl_store_find(NULL, "x", "y"));
    TEST_ASSERT_NULL(prsl_store_find(&store, NULL, "y"));
    TEST_ASSERT_NULL(prsl_store_find(&store, "x", NULL));
}

void test_set_get_value_string(void) {
    prsl_store_add_group(&store, "wifi", "WiFi Settings");
    prsl_field_t f = make_field("wifi", "ssid", PRSL_TEXT, false);
    prsl_store_add_field(&store, &f);
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_set_json(&store, "wifi", "ssid", cJSON_CreateString("MyNet")));
    cJSON *v = prsl_store_get_value(&store, "wifi", "ssid");
    TEST_ASSERT_TRUE(cJSON_IsString(v));
    TEST_ASSERT_EQUAL_STRING("MyNet", cJSON_GetStringValue(v));
}

void test_set_value_unknown_field(void) {
    TEST_ASSERT_EQUAL(ESP_ERR_NOT_FOUND, prsl_store_set_json(&store, "nope", "nope", cJSON_CreateString("x")));
}

void test_set_value_overwrite(void) {
    prsl_store_add_group(&store, "wifi", "WiFi Settings");
    prsl_field_t f = make_field("wifi", "ssid", PRSL_TEXT, false);
    prsl_store_add_field(&store, &f);
    prsl_store_set_json(&store, "wifi", "ssid", cJSON_CreateString("first"));
    cJSON *v1 = prsl_store_get_value(&store, "wifi", "ssid");
    TEST_ASSERT_EQUAL_STRING("first", cJSON_GetStringValue(v1));
    prsl_store_set_json(&store, "wifi", "ssid", cJSON_CreateString("second"));
    cJSON *v2 = prsl_store_get_value(&store, "wifi", "ssid");
    TEST_ASSERT_EQUAL_STRING("second", cJSON_GetStringValue(v2));
}

void test_get_value_unknown(void) {
    cJSON *v = prsl_store_get_value(&store, "nope", "nope");
    TEST_ASSERT_NULL(v);
}

void test_load_values_calls_on_get(void) {
    prsl_store_add_group(&store, "wifi", "WiFi");
    prsl_field_t f = make_field("wifi", "ssid", PRSL_TEXT, false);
    f.on_get = get_persisted_val;
    prsl_store_add_field(&store, &f);
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_load_values(&store));
    cJSON *v = prsl_store_get_value(&store, "wifi", "ssid");
    TEST_ASSERT_TRUE(cJSON_IsString(v));
    TEST_ASSERT_EQUAL_STRING("persisted", cJSON_GetStringValue(v));
    TEST_ASSERT_FALSE(prsl_store_is_dirty(&store));
}

void test_reset_values_calls_on_get(void) {
    prsl_store_add_group(&store, "wifi", "WiFi");
    prsl_field_t f = make_field("wifi", "ssid", PRSL_TEXT, false);
    f.on_get = get_persisted_val;
    prsl_store_add_field(&store, &f);
    prsl_store_load_values(&store);
    prsl_store_set_json(&store, "wifi", "ssid", cJSON_CreateString("changed"));
    cJSON *v1 = prsl_store_get_value(&store, "wifi", "ssid");
    TEST_ASSERT_EQUAL_STRING("changed", cJSON_GetStringValue(v1));
    prsl_store_reset_values(&store);
    cJSON *v2 = prsl_store_get_value(&store, "wifi", "ssid");
    TEST_ASSERT_EQUAL_STRING("persisted", cJSON_GetStringValue(v2));
    TEST_ASSERT_FALSE(prsl_store_is_dirty(&store));
}

void test_reset_values_no_on_get_sets_null(void) {
    prsl_store_add_group(&store, "wifi", "WiFi");
    prsl_field_t f = make_field("wifi", "ssid", PRSL_TEXT, false);
    f.on_get = NULL;
    prsl_store_add_field(&store, &f);
    prsl_store_load_values(&store);
    prsl_store_set_json(&store, "wifi", "ssid", cJSON_CreateString("val"));
    prsl_store_reset_values(&store);
    cJSON *v = prsl_store_get_value(&store, "wifi", "ssid");
    TEST_ASSERT_TRUE(cJSON_IsNull(v));
}

void test_load_values_null_store(void) {
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, prsl_store_load_values(NULL));
}

void test_reset_values_null_store(void) {
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, prsl_store_reset_values(NULL));
}

void test_get_label_after_add(void) {
    prsl_store_add_group(&store, "wifi", "WiFi Settings");
    const char *label = prsl_store_get_label(&store, "wifi");
    TEST_ASSERT_NOT_NULL(label);
    TEST_ASSERT_EQUAL_STRING("WiFi Settings", label);
}

void test_get_label_nonexistent(void) {
    TEST_ASSERT_NULL(prsl_store_get_label(&store, "unknown"));
}

void test_field_at_bounds(void) {
    TEST_ASSERT_NULL(prsl_store_field_at(&store, -1));
    TEST_ASSERT_NULL(prsl_store_field_at(&store, 0));
    prsl_store_add_group(&store, "g", "G");
    prsl_field_t f = make_field("g", "k", PRSL_TEXT, false);
    prsl_store_add_field(&store, &f);
    TEST_ASSERT_NULL(prsl_store_field_at(&store, 1));
    TEST_ASSERT_NOT_NULL(prsl_store_field_at(&store, 0));
}

void test_capacity_growth_fields(void) {
    prsl_store_add_group(&store, "g", "G");
    char keys[32][16];
    for (int i = 0; i < 32; i++) {
        snprintf(keys[i], sizeof(keys[i]), "k%d", i);
        prsl_field_t f = make_field("g", keys[i], PRSL_TEXT, false);
        TEST_ASSERT_EQUAL(ESP_OK, prsl_store_add_field(&store, &f));
    }
    TEST_ASSERT_GREATER_OR_EQUAL(32, store.count);
    TEST_ASSERT_GREATER_OR_EQUAL(32, store.capacity);
}

void test_set_dirty_direct(void) {
    prsl_store_set_dirty(&store, true);
    TEST_ASSERT_TRUE(prsl_store_is_dirty(&store));
    prsl_store_set_dirty(&store, false);
    TEST_ASSERT_FALSE(prsl_store_is_dirty(&store));
}

void test_prsl_set_dirty_sets_flag(void) {
    prsl_store_t s;
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_init(&s));
    TEST_ASSERT_FALSE(prsl_store_is_dirty(&s));
    prsl_store_set_dirty(&s, true);
    TEST_ASSERT_TRUE(prsl_store_is_dirty(&s));
    prsl_store_set_dirty(&s, false);
    TEST_ASSERT_FALSE(prsl_store_is_dirty(&s));
    prsl_store_deinit(&s);
}

void test_prsl_store_set_json_does_not_set_dirty(void) {
    prsl_store_t s;
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_init(&s));
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_add_group(&s, "g", NULL));
    prsl_field_t f = { .group_id = "g", .key = "k", .label = "L", .type = PRSL_TEXT,
                       .is_status = false, .help = "", .attrs = "" };
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_add_field(&s, &f));
    TEST_ASSERT_FALSE(prsl_store_is_dirty(&s));
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_set_json(&s, "g", "k", cJSON_CreateString("hello")));
    TEST_ASSERT_FALSE(prsl_store_is_dirty(&s));
    prsl_store_deinit(&s);
}

void test_recursive_mutex_allows_reentry(void) {
    prsl_store_t s;
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_init(&s));
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_add_group(&s, "g", NULL));
    prsl_field_t f = { .group_id = "g", .key = "k", .label = "L", .type = PRSL_TEXT,
                       .is_status = false, .help = "", .attrs = "" };
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_add_field(&s, &f));

    xSemaphoreTakeRecursive(s.mutex, portMAX_DELAY);
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_set_json(&s, "g", "k", cJSON_CreateString("v")));
    xSemaphoreGiveRecursive(s.mutex);

    cJSON *v = prsl_store_get_value(&s, "g", "k");
    TEST_ASSERT_TRUE(v && cJSON_IsString(v) && strcmp(cJSON_GetStringValue(v), "v") == 0);
    xSemaphoreGiveRecursive(s.mutex);
    prsl_store_deinit(&s);
}

void test_prsl_set_str_roundtrip(void) {
    prsl_store_t store;
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_init(&store));
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_add_group(&store, "g", NULL));
    prsl_field_t f = { .group_id = "g", .key = "k", .label = "L", .type = PRSL_TEXT,
                       .is_status = false, .help = "", .attrs = "" };
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_add_field(&store, &f));

    /* Store as cJSON string, verify prsl_get returns the string */
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_set_json(&store, "g", "k", cJSON_CreateString("hello")));
    cJSON *v = prsl_store_get_value(&store, "g", "k");
    TEST_ASSERT_TRUE(v && cJSON_IsString(v));
    TEST_ASSERT_EQUAL_STRING("hello", cJSON_GetStringValue(v));

    /* Store as cJSON null, verify get_value returns null */
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_set_json(&store, "g", "k", cJSON_CreateNull()));
    v = prsl_store_get_value(&store, "g", "k");
    TEST_ASSERT_TRUE(v && cJSON_IsNull(v));

    prsl_store_deinit(&store);
}

void test_prsl_set_json_typed(void) {
    prsl_store_t store;
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_init(&store));
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_add_group(&store, "g", NULL));
    prsl_field_t f = { .group_id = "g", .key = "k", .label = "L", .type = PRSL_TEXT,
                       .is_status = false, .help = "", .attrs = "" };
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_add_field(&store, &f));

    /* int round-trip */
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_set_json(&store, "g", "k", cJSON_CreateNumber(42)));
    cJSON *v = prsl_store_get_value(&store, "g", "k");
    TEST_ASSERT_TRUE(v && cJSON_IsNumber(v));
    TEST_ASSERT_EQUAL(42, (int)cJSON_GetNumberValue(v));

    /* bool round-trip */
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_set_json(&store, "g", "k", cJSON_CreateBool(true)));
    v = prsl_store_get_value(&store, "g", "k");
    TEST_ASSERT_TRUE(v && cJSON_IsBool(v) && cJSON_IsTrue(v));

    /* float round-trip */
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_set_json(&store, "g", "k", cJSON_CreateNumber(3.14)));
    v = prsl_store_get_value(&store, "g", "k");
    TEST_ASSERT_TRUE(v && cJSON_IsNumber(v));

    /* null round-trip */
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_set_json(&store, "g", "k", NULL));
    v = prsl_store_get_value(&store, "g", "k");
    TEST_ASSERT_TRUE(v && cJSON_IsNull(v));

    prsl_store_deinit(&store);
}

void test_store_set_val_get_number_roundtrip(void) {
    prsl_store_t s;
    prsl_store_init(&s);
    prsl_store_add_group(&s, "g", NULL);
    prsl_field_t f = { .group_id = "g", .key = "k", .label = "L", .type = PRSL_NUMBER,
                       .is_status = false, .help = "", .attrs = "" };
    prsl_store_add_field(&s, &f);

    prsl_val_t v = { .kind = PRSL_VAL_NUMBER, .u.num = 42.5 };
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_set_val(&s, "g", "k", &v));
    double out = 0;
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_get_number(&s, "g", "k", &out));
    TEST_ASSERT_EQUAL_DOUBLE(42.5, out);
    prsl_store_deinit(&s);
}

void test_store_set_val_bool_roundtrip(void) {
    prsl_store_t s;
    prsl_store_init(&s);
    prsl_store_add_group(&s, "g", NULL);
    prsl_field_t f = { .group_id = "g", .key = "k", .label = "L", .type = PRSL_SWITCH,
                       .is_status = false, .help = "", .attrs = "" };
    prsl_store_add_field(&s, &f);
    prsl_val_t v = { .kind = PRSL_VAL_BOOL, .u.b = true };
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_set_val(&s, "g", "k", &v));
    bool b = false;
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_get_bool(&s, "g", "k", &b));
    TEST_ASSERT_TRUE(b);
    prsl_store_deinit(&s);
}

void test_store_set_val_string_roundtrip(void) {
    prsl_store_t s;
    prsl_store_init(&s);
    prsl_store_add_group(&s, "g", NULL);
    prsl_field_t f = { .group_id = "g", .key = "k", .label = "L", .type = PRSL_TEXT,
                       .is_status = false, .help = "", .attrs = "" };
    prsl_store_add_field(&s, &f);
    prsl_val_t v = { .kind = PRSL_VAL_STRING, .u.str = "hello" };
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_set_val(&s, "g", "k", &v));
    cJSON *node = prsl_store_get_value(&s, "g", "k");
    TEST_ASSERT_TRUE(cJSON_IsString(node));
    TEST_ASSERT_EQUAL_STRING("hello", cJSON_GetStringValue(node));
    prsl_store_deinit(&s);
}

void test_store_set_val_null_roundtrip(void) {
    prsl_store_t s;
    prsl_store_init(&s);
    prsl_store_add_group(&s, "g", NULL);
    prsl_field_t f = { .group_id = "g", .key = "k", .label = "L", .type = PRSL_TEXT,
                       .is_status = false, .help = "", .attrs = "" };
    prsl_store_add_field(&s, &f);
    prsl_val_t v = { .kind = PRSL_VAL_NULL };
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_set_val(&s, "g", "k", &v));
    cJSON *node = prsl_store_get_value(&s, "g", "k");
    TEST_ASSERT_TRUE(cJSON_IsNull(node));
    prsl_store_deinit(&s);
}

void test_store_set_val_unknown_kind_stores_null(void) {
    prsl_store_t s;
    prsl_store_init(&s);
    prsl_store_add_group(&s, "g", NULL);
    prsl_field_t f = { .group_id = "g", .key = "k", .label = "L", .type = PRSL_TEXT,
                       .is_status = false, .help = "", .attrs = "" };
    prsl_store_add_field(&s, &f);
    prsl_val_t v = { .kind = (prsl_val_kind_t)99, .u.b = true };
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_set_val(&s, "g", "k", &v));
    cJSON *node = prsl_store_get_value(&s, "g", "k");
    TEST_ASSERT_TRUE(cJSON_IsNull(node));
    prsl_store_deinit(&s);
}

void test_store_get_number_missing_and_wrong_type(void) {
    prsl_store_t s;
    prsl_store_init(&s);
    prsl_store_add_group(&s, "g", NULL);
    prsl_field_t f = { .group_id = "g", .key = "k", .label = "L", .type = PRSL_TEXT,
                       .is_status = false, .help = "", .attrs = "" };
    prsl_store_add_field(&s, &f);
    double out = 0;
    TEST_ASSERT_EQUAL(ESP_ERR_NOT_FOUND, prsl_store_get_number(&s, "g", "missing", &out));
    prsl_store_set_json(&s, "g", "k", cJSON_CreateString("notanumber"));
    TEST_ASSERT_EQUAL(ESP_ERR_NOT_FOUND, prsl_store_get_number(&s, "g", "k", &out));
    prsl_store_deinit(&s);
}

void test_store_get_bool_missing_and_wrong_type(void) {
    prsl_store_t s;
    prsl_store_init(&s);
    prsl_store_add_group(&s, "g", NULL);
    prsl_field_t f = { .group_id = "g", .key = "k", .label = "L", .type = PRSL_TEXT,
                       .is_status = false, .help = "", .attrs = "" };
    prsl_store_add_field(&s, &f);
    bool b = false;
    TEST_ASSERT_EQUAL(ESP_ERR_NOT_FOUND, prsl_store_get_bool(&s, "g", "missing", &b));
    prsl_store_set_json(&s, "g", "k", cJSON_CreateNumber(1));
    TEST_ASSERT_EQUAL(ESP_ERR_NOT_FOUND, prsl_store_get_bool(&s, "g", "k", &b));
    prsl_store_deinit(&s);
}

static int press_calls;
/* Host stub lacks ESP_FAIL; use the same fallback as check_headers.sh. */
#ifndef ESP_FAIL
#define ESP_FAIL (-5)
#endif
static esp_err_t press_ok(void) { press_calls++; return ESP_OK; }
static esp_err_t press_fail(void) { press_calls++; return ESP_FAIL; }

static prsl_button_press_t reentry_result;
static esp_err_t press_reentrant(void) {
    press_calls++;
    reentry_result = prsl_store_press_button(&store, "led", "blink");
    return ESP_OK;
}

static esp_err_t add_button_result;
static esp_err_t press_adds_button(void) {
    press_calls++;
    prsl_button_opts_t o = { .on_press = press_ok };
    add_button_result = prsl_store_add_button(&store, "led", "extra", "Extra", &o);
    return ESP_OK;
}

void test_button_add_and_order(void) {
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_add_group(&store, "led", "LED"));
    prsl_field_t f = make_field("led", "pin", PRSL_NUMBER, false);
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_add_field(&store, &f));
    prsl_button_opts_t o = { .on_press = press_ok, .help = "Blink" };
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_add_button(&store, "led", "blink", "Blink", &o));
    TEST_ASSERT_EQUAL(1, store.buttons[0].order);
    TEST_ASSERT_EQUAL_STRING("Blink", store.buttons[0].label);
    TEST_ASSERT_FALSE(store.buttons[0].disabled);
    /* duplicate key against a field or button is rejected */
    prsl_button_opts_t o2 = { .on_press = press_ok };
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_STATE,
        prsl_store_add_button(&store, "led", "pin", "Dup", &o2));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_STATE,
        prsl_store_add_button(&store, "led", "blink", "Dup", &o2));
    /* buttons and fields cannot collide in the other direction */
    prsl_field_t fdup = make_field("led", "blink", PRSL_TEXT, false);
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_STATE, prsl_store_add_field(&store, &fdup));
}

void test_button_state_copies_strings(void) {
    prsl_store_add_group(&store, "led", "LED");
    prsl_button_opts_t o = { .on_press = press_ok, .help = "start" };
    prsl_store_add_button(&store, "led", "blink", "Blink", &o);
    char label[16] = "Pause", help[16] = "wait";
    prsl_button_state_t s = { label, help, PRSL_BUTTON_SECONDARY, true, false };
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_set_button_state(&store, "led", "blink", &s));
    label[0] = 'X'; help[0] = 'X';
    prsl_button_t *b = prsl_store_find_button(&store, "led", "blink");
    TEST_ASSERT_EQUAL_STRING("Pause", b->label);
    TEST_ASSERT_EQUAL_STRING("wait", b->help);
    TEST_ASSERT_TRUE(b->disabled);
    TEST_ASSERT_EQUAL(PRSL_BUTTON_SECONDARY, b->variant);
}

void test_button_press_states(void) {
    prsl_store_add_group(&store, "led", "LED");
    prsl_button_opts_t o = { .on_press = press_ok, .disabled = true };
    prsl_store_add_button(&store, "led", "blink", "Blink", &o);
    TEST_ASSERT_EQUAL(PRSL_BUTTON_PRESS_DISABLED,
        prsl_store_press_button(&store, "led", "blink"));
    prsl_button_state_t s = { "Blink", "", PRSL_BUTTON_PRIMARY, false, true };
    prsl_store_set_button_state(&store, "led", "blink", &s);
    press_calls = 0;
    TEST_ASSERT_EQUAL(PRSL_BUTTON_PRESS_OK,
        prsl_store_press_button(&store, "led", "blink"));
    TEST_ASSERT_EQUAL(1, press_calls);
    TEST_ASSERT_EQUAL(PRSL_BUTTON_PRESS_UNKNOWN,
        prsl_store_press_button(&store, "led", "nope"));
}

void test_button_press_reentrant_busy(void) {
    prsl_store_add_group(&store, "led", "LED");
    prsl_button_opts_t o = { .on_press = press_reentrant };
    prsl_store_add_button(&store, "led", "blink", "Blink", &o);
    press_calls = 0;
    reentry_result = PRSL_BUTTON_PRESS_UNKNOWN;
    TEST_ASSERT_EQUAL(PRSL_BUTTON_PRESS_OK,
        prsl_store_press_button(&store, "led", "blink"));
    TEST_ASSERT_EQUAL(1, press_calls);
    TEST_ASSERT_EQUAL(PRSL_BUTTON_PRESS_BUSY, reentry_result);
}

void test_button_press_failed_clears_running(void) {
    prsl_store_add_group(&store, "led", "LED");
    prsl_button_opts_t o = { .on_press = press_fail };
    prsl_store_add_button(&store, "led", "blink", "Blink", &o);
    press_calls = 0;
    TEST_ASSERT_EQUAL(PRSL_BUTTON_PRESS_FAILED,
        prsl_store_press_button(&store, "led", "blink"));
    TEST_ASSERT_EQUAL(1, press_calls);
    prsl_button_t *b = prsl_store_find_button(&store, "led", "blink");
    TEST_ASSERT_FALSE(b->running);
    b->on_press = press_ok;
    TEST_ASSERT_EQUAL(PRSL_BUTTON_PRESS_OK,
        prsl_store_press_button(&store, "led", "blink"));
    TEST_ASSERT_EQUAL(2, press_calls);
}

void test_button_press_survives_reentrant_add(void) {
    prsl_store_add_group(&store, "led", "LED");
    prsl_button_opts_t o = { .on_press = press_adds_button };
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_add_button(&store, "led", "blink", "Blink", &o));
    /* Fill the initial 4-slot button array so the callback's add reallocates it. */
    prsl_button_opts_t fill = { .on_press = press_ok };
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_add_button(&store, "led", "f1", "F1", &fill));
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_add_button(&store, "led", "f2", "F2", &fill));
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_add_button(&store, "led", "f3", "F3", &fill));
    press_calls = 0;
    add_button_result = ESP_FAIL;
    TEST_ASSERT_EQUAL(PRSL_BUTTON_PRESS_OK,
        prsl_store_press_button(&store, "led", "blink"));
    TEST_ASSERT_EQUAL(1, press_calls);
    TEST_ASSERT_EQUAL(ESP_OK, add_button_result);
    TEST_ASSERT_NOT_NULL(prsl_store_find_button(&store, "led", "extra"));
    prsl_button_t *b = prsl_store_find_button(&store, "led", "blink");
    TEST_ASSERT_NOT_NULL(b);
    TEST_ASSERT_FALSE(b->running);
    /* The moved button must accept a second press instead of reporting BUSY. */
    add_button_result = ESP_OK;
    TEST_ASSERT_EQUAL(PRSL_BUTTON_PRESS_OK,
        prsl_store_press_button(&store, "led", "blink"));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_STATE, add_button_result);
    TEST_ASSERT_EQUAL(2, press_calls);
}

void test_add_field_validates_initial_options(void) {
    prsl_store_add_group(&store, "g", "G");
    const char *opts[][2] = {{"a", "A"}, {"b", "B"}};
    prsl_field_t f1 = make_field("g", "select", PRSL_SELECT, false);
    prsl_field_t f2 = make_field("g", "radio", PRSL_RADIO, false);
    prsl_field_t f3 = make_field("g", "text", PRSL_TEXT, false);
    prsl_field_t f4 = make_field("g", "status_select", PRSL_SELECT, true);
    prsl_field_t f5 = make_field("g", "status_radio", PRSL_RADIO, true);
    f1.options = opts; f1.option_count = 2;
    f2.options = opts; f2.option_count = 2;
    f3.options = opts; f3.option_count = 2;
    f4.options = opts; f4.option_count = 2;
    f5.options = opts; f5.option_count = 2;
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_add_field(&store, &f1));
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_add_field(&store, &f2));
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_add_field(&store, &f3));
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_add_field(&store, &f4));
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_add_field(&store, &f5));
    TEST_ASSERT_EQUAL(5, store.count);

    prsl_field_t plain = make_field("g", "plain", PRSL_NUMBER, false);
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_add_field(&store, &plain));
    TEST_ASSERT_EQUAL(6, store.count);
}

void test_add_field_rejects_invalid_initial_options(void) {
    prsl_store_add_group(&store, "g", "G");
    const char *valid[][2] = {{"a", "A"}};
    const char *dup[][2] = {{"a", "A"}, {"a", "B"}};
    const char *null_val[][2] = {{NULL, "A"}};
    const char *null_label[][2] = {{"a", NULL}};

    prsl_field_t status_text = make_field("g", "status_text", PRSL_TEXT, true);
    status_text.options = valid; status_text.option_count = 1;
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG,
        prsl_store_add_field(&store, &status_text));
    TEST_ASSERT_EQUAL(0, store.count);

    prsl_field_t number = make_field("g", "number", PRSL_NUMBER, false);
    number.options = valid; number.option_count = 1;
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG, prsl_store_add_field(&store, &number));
    TEST_ASSERT_EQUAL(0, store.count);

    prsl_field_t dup_field = make_field("g", "dup", PRSL_SELECT, false);
    dup_field.options = dup; dup_field.option_count = 2;
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG,
        prsl_store_add_field(&store, &dup_field));
    TEST_ASSERT_EQUAL(0, store.count);

    prsl_field_t null_value = make_field("g", "null_value", PRSL_RADIO, false);
    null_value.options = null_val; null_value.option_count = 1;
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG,
        prsl_store_add_field(&store, &null_value));
    TEST_ASSERT_EQUAL(0, store.count);

    prsl_field_t null_label_field = make_field("g", "null_label", PRSL_SELECT, false);
    null_label_field.options = null_label; null_label_field.option_count = 1;
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG,
        prsl_store_add_field(&store, &null_label_field));
    TEST_ASSERT_EQUAL(0, store.count);

    prsl_field_t missing_opts = make_field("g", "missing", PRSL_SELECT, false);
    missing_opts.option_count = 1;
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG,
        prsl_store_add_field(&store, &missing_opts));
    TEST_ASSERT_EQUAL(0, store.count);

    prsl_field_t negative = make_field("g", "negative", PRSL_SELECT, false);
    negative.option_count = -1;
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG,
        prsl_store_add_field(&store, &negative));
    TEST_ASSERT_EQUAL(0, store.count);
}

void test_set_options_copies_and_clears(void) {
    prsl_store_add_group(&store, "wifi", "Wi-Fi");
    prsl_field_t f = make_field("wifi", "ssid", PRSL_TEXT, false);
    prsl_store_add_field(&store, &f);
    char v[16] = "home", l[16] = "Home";
    const char *opts[][2] = {{v, l}};
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_set_field_options(&store, "wifi", "ssid", opts, 1));
    prsl_field_t *p = prsl_store_find(&store, "wifi", "ssid");
    v[0] = 'X'; l[0] = 'X';
    TEST_ASSERT_EQUAL_STRING("home", p->options[0][0]);
    TEST_ASSERT_EQUAL_STRING("Home", p->options[0][1]);
    TEST_ASSERT_TRUE(p->options_owned);
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_set_field_options(&store, "wifi", "ssid", NULL, 0));
    TEST_ASSERT_EQUAL(0, p->option_count);
    TEST_ASSERT_TRUE(p->options == NULL);
    TEST_ASSERT_FALSE(p->options_owned);
}

void test_set_options_rejects_duplicates_and_keeps_old(void) {
    prsl_store_add_group(&store, "wifi", "Wi-Fi");
    prsl_field_t f = make_field("wifi", "mode", PRSL_SELECT, false);
    prsl_store_add_field(&store, &f);
    const char *a[][2] = {{"a", "A"}, {"b", "B"}};
    const char *bad[][2] = {{"a", "A"}, {"a", "Again"}};
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_set_field_options(&store, "wifi", "mode", a, 2));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG,
        prsl_store_set_field_options(&store, "wifi", "mode", bad, 2));
    prsl_field_t *p = prsl_store_find(&store, "wifi", "mode");
    TEST_ASSERT_EQUAL(2, p->option_count);
    TEST_ASSERT_EQUAL_STRING("b", p->options[1][0]);
}

void test_set_options_rejects_unsupported_type(void) {
    prsl_store_add_group(&store, "wifi", "Wi-Fi");
    prsl_field_t f = make_field("wifi", "timeout", PRSL_NUMBER, false);
    prsl_store_add_field(&store, &f);
    const char *opts[][2] = {{"a", "A"}};
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG,
        prsl_store_set_field_options(&store, "wifi", "timeout", opts, 1));
    prsl_field_t *p = prsl_store_find(&store, "wifi", "timeout");
    TEST_ASSERT_EQUAL(0, p->option_count);
    TEST_ASSERT_NULL(p->options);
    TEST_ASSERT_FALSE(p->options_owned);
}

void test_set_options_rejects_status_text(void) {
    prsl_store_add_group(&store, "wifi", "Wi-Fi");
    prsl_field_t f = make_field("wifi", "status", PRSL_TEXT, true);
    prsl_store_add_field(&store, &f);
    const char *opts[][2] = {{"a", "A"}};
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG,
        prsl_store_set_field_options(&store, "wifi", "status", opts, 1));
    prsl_field_t *p = prsl_store_find(&store, "wifi", "status");
    TEST_ASSERT_EQUAL(0, p->option_count);
    TEST_ASSERT_NULL(p->options);
}

void test_set_options_allows_status_select_and_radio(void) {
    prsl_store_add_group(&store, "wifi", "Wi-Fi");
    prsl_field_t fs = make_field("wifi", "state", PRSL_SELECT, true);
    prsl_field_t fr = make_field("wifi", "band", PRSL_RADIO, true);
    prsl_store_add_field(&store, &fs);
    prsl_store_add_field(&store, &fr);
    const char *opts[][2] = {{"a", "A"}, {"b", "B"}};
    TEST_ASSERT_EQUAL(ESP_OK,
        prsl_store_set_field_options(&store, "wifi", "state", opts, 2));
    TEST_ASSERT_EQUAL(ESP_OK,
        prsl_store_set_field_options(&store, "wifi", "band", opts, 2));
    TEST_ASSERT_EQUAL(2, prsl_store_find(&store, "wifi", "state")->option_count);
    TEST_ASSERT_EQUAL(2, prsl_store_find(&store, "wifi", "band")->option_count);
}

void test_set_options_rejects_bad_input_and_unknown_field(void) {
    prsl_store_add_group(&store, "wifi", "Wi-Fi");
    prsl_field_t f = make_field("wifi", "mode", PRSL_SELECT, false);
    prsl_store_add_field(&store, &f);
    const char *null_val[][2] = {{NULL, "A"}};
    const char *null_label[][2] = {{"a", NULL}};
    const char *opts[][2] = {{"a", "A"}};
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG,
        prsl_store_set_field_options(&store, "wifi", "mode", null_val, 1));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG,
        prsl_store_set_field_options(&store, "wifi", "mode", null_label, 1));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG,
        prsl_store_set_field_options(&store, "wifi", "mode", NULL, 1));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG,
        prsl_store_set_field_options(&store, "wifi", "mode", opts, -1));
    TEST_ASSERT_EQUAL(ESP_ERR_NOT_FOUND,
        prsl_store_set_field_options(&store, "wifi", "missing", opts, 1));
    TEST_ASSERT_EQUAL(ESP_ERR_NOT_FOUND,
        prsl_store_set_field_options(&store, "missing", "mode", opts, 1));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG,
        prsl_store_set_field_options(NULL, "wifi", "mode", opts, 1));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG,
        prsl_store_set_field_options(&store, NULL, "mode", opts, 1));
    TEST_ASSERT_EQUAL(ESP_ERR_INVALID_ARG,
        prsl_store_set_field_options(&store, "wifi", NULL, opts, 1));
    prsl_field_t *p = prsl_store_find(&store, "wifi", "mode");
    TEST_ASSERT_EQUAL(0, p->option_count);
    TEST_ASSERT_NULL(p->options);
}

void test_set_options_replaces_owned_list_and_deinit_frees(void) {
    prsl_store_add_group(&store, "wifi", "Wi-Fi");
    prsl_field_t f = make_field("wifi", "mode", PRSL_RADIO, false);
    prsl_store_add_field(&store, &f);
    const char *first[][2] = {{"a", "A"}, {"b", "B"}};
    const char *second[][2] = {{"c", "C"}};
    TEST_ASSERT_EQUAL(ESP_OK,
        prsl_store_set_field_options(&store, "wifi", "mode", first, 2));
    TEST_ASSERT_EQUAL(ESP_OK,
        prsl_store_set_field_options(&store, "wifi", "mode", second, 1));
    prsl_field_t *p = prsl_store_find(&store, "wifi", "mode");
    TEST_ASSERT_EQUAL(1, p->option_count);
    TEST_ASSERT_EQUAL_STRING("c", p->options[0][0]);
    TEST_ASSERT_EQUAL_STRING("C", p->options[0][1]);
    TEST_ASSERT_TRUE(p->options_owned);
}

void test_deinit_mixed_static_and_owned_options(void) {
    prsl_store_t s;
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_init(&s));
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_add_group(&s, "g", "G"));
    prsl_field_t f1 = make_field("g", "static", PRSL_SELECT, false);
    const char *static_opts[][2] = {{"a", "A"}};
    f1.options = static_opts;
    f1.option_count = 1;
    prsl_field_t f2 = make_field("g", "owned", PRSL_SELECT, false);
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_add_field(&s, &f1));
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_add_field(&s, &f2));
    const char *runtime_opts[][2] = {{"b", "B"}};
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_set_field_options(&s, "g", "owned", runtime_opts, 1));
    prsl_store_deinit(&s);
}

void test_password_is_set(void) {
    prsl_store_add_group(&store, "wifi", "WiFi");
    prsl_field_t pw = make_field("wifi", "pass", PRSL_PASSWORD, false);
    prsl_field_t text = make_field("wifi", "ssid", PRSL_TEXT, false);
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_add_field(&store, &pw));
    TEST_ASSERT_EQUAL(ESP_OK, prsl_store_add_field(&store, &text));
    prsl_field_t *pf = prsl_store_find(&store, "wifi", "pass");
    prsl_field_t *tf = prsl_store_find(&store, "wifi", "ssid");

    TEST_ASSERT_FALSE(prsl_store_password_is_set(pf));
    prsl_store_set_json(&store, "wifi", "pass", cJSON_CreateString("secret"));
    TEST_ASSERT_TRUE(prsl_store_password_is_set(pf));
    prsl_store_set_json(&store, "wifi", "pass", cJSON_CreateString(""));
    TEST_ASSERT_FALSE(prsl_store_password_is_set(pf));
    prsl_store_set_json(&store, "wifi", "pass", cJSON_CreateNull());
    TEST_ASSERT_FALSE(prsl_store_password_is_set(pf));
    prsl_store_set_json(&store, "wifi", "pass", cJSON_CreateNumber(7));
    TEST_ASSERT_FALSE(prsl_store_password_is_set(pf));

    prsl_store_set_json(&store, "wifi", "ssid", cJSON_CreateString("secret"));
    TEST_ASSERT_FALSE(prsl_store_password_is_set(tf));
}

int main(void) {
    UNITY_BEGIN();
    RUN_TEST(test_init_deinit);
    RUN_TEST(test_init_null);
    RUN_TEST(test_add_group_success);
    RUN_TEST(test_add_group_duplicate_same_label);
    RUN_TEST(test_add_group_duplicate_different_label);
    RUN_TEST(test_add_group_null_id);
    RUN_TEST(test_add_group_underscore_rejected);
    RUN_TEST(test_has_group_true);
    RUN_TEST(test_has_group_false);
    RUN_TEST(test_has_group_null);
    RUN_TEST(test_add_field_no_group);
    RUN_TEST(test_add_field_after_group);
    RUN_TEST(test_add_field_null_store);
    RUN_TEST(test_add_field_interleaved);
    RUN_TEST(test_find_found);
    RUN_TEST(test_find_not_found);
    RUN_TEST(test_find_unknown_group);
    RUN_TEST(test_find_null_args);
    RUN_TEST(test_set_get_value_string);
    RUN_TEST(test_set_value_unknown_field);
    RUN_TEST(test_set_value_overwrite);
    RUN_TEST(test_get_value_unknown);
    RUN_TEST(test_load_values_calls_on_get);
    RUN_TEST(test_reset_values_calls_on_get);
    RUN_TEST(test_reset_values_no_on_get_sets_null);
    RUN_TEST(test_load_values_null_store);
    RUN_TEST(test_reset_values_null_store);
    RUN_TEST(test_get_label_after_add);
    RUN_TEST(test_get_label_nonexistent);
    RUN_TEST(test_field_at_bounds);
    RUN_TEST(test_capacity_growth_fields);
    RUN_TEST(test_set_dirty_direct);
    RUN_TEST(test_prsl_set_dirty_sets_flag);
    RUN_TEST(test_prsl_store_set_json_does_not_set_dirty);
    RUN_TEST(test_recursive_mutex_allows_reentry);
    RUN_TEST(test_prsl_set_str_roundtrip);
    RUN_TEST(test_prsl_set_json_typed);
    RUN_TEST(test_store_set_val_get_number_roundtrip);
    RUN_TEST(test_store_set_val_bool_roundtrip);
    RUN_TEST(test_store_set_val_string_roundtrip);
    RUN_TEST(test_store_set_val_null_roundtrip);
    RUN_TEST(test_store_set_val_unknown_kind_stores_null);
    RUN_TEST(test_store_get_number_missing_and_wrong_type);
    RUN_TEST(test_store_get_bool_missing_and_wrong_type);
    RUN_TEST(test_button_add_and_order);
    RUN_TEST(test_button_state_copies_strings);
    RUN_TEST(test_button_press_states);
    RUN_TEST(test_button_press_reentrant_busy);
    RUN_TEST(test_button_press_failed_clears_running);
    RUN_TEST(test_button_press_survives_reentrant_add);
    RUN_TEST(test_add_field_validates_initial_options);
    RUN_TEST(test_add_field_rejects_invalid_initial_options);
    RUN_TEST(test_set_options_copies_and_clears);
    RUN_TEST(test_set_options_rejects_duplicates_and_keeps_old);
    RUN_TEST(test_set_options_rejects_unsupported_type);
    RUN_TEST(test_set_options_rejects_status_text);
    RUN_TEST(test_set_options_allows_status_select_and_radio);
    RUN_TEST(test_set_options_rejects_bad_input_and_unknown_field);
    RUN_TEST(test_set_options_replaces_owned_list_and_deinit_frees);
    RUN_TEST(test_deinit_mixed_static_and_owned_options);
    RUN_TEST(test_password_is_set);
    return UNITY_END();
}
