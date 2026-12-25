#pragma once
#include <stdbool.h>
#include <stddef.h>
#include "esp_err.h"
#include "cJSON.h"
#include "prsl.h"
#ifndef HOST_TEST
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#else
#include "freertos_stub.h"
#endif

#define PRSL_MAX_PATH 128

typedef struct {
    const char *group_id;      /* points to flash string literal */
    const char *key;           /* points to flash string literal */
    const char *label;         /* points to flash string literal */
    prsl_type_t type;
    bool is_status;
    bool clear_disabled;       /* PRSL_PASSWORD settings only */
    const char *help;          /* points to flash string literal, or "" */
    const char *attrs;         /* points to flash string literal, or "" */
    prsl_set_cb_t on_set;
    prsl_get_cb_t on_get;
    prsl_upload_cb_t on_upload;   /* PRSL_FILE only */
    const char *accept;           /* PRSL_FILE only, or "" (registration defaults NULL to "") */
    size_t max_size;              /* PRSL_FILE only; 0 = no limit */
    uint32_t idle_timeout_ms;     /* PRSL_FILE only; 0 = default */
    const char *(*options)[2]; /* static array or store-owned [value,label] pairs */
    int option_count;
    bool options_owned;        /* true when options was allocated by the store */
    int order;                 /* per-group registration order */
    cJSON *parsed_attrs;       /* pre-parsed attrs JSON (RAM), NULL if none */
    cJSON *value;              /* cJSON value node (RAM) */
} prsl_field_t;

typedef struct {
    const char *group_id;
    const char *key;
    char *label;               /* heap copy */
    char *help;                /* heap copy, never NULL */
    prsl_button_cb_t on_press;
    prsl_button_variant_t variant;
    bool outline;
    bool disabled;
    bool running;              /* internal: press in progress */
    int order;                 /* per-group registration order */
} prsl_button_t;

typedef enum {
    PRSL_BUTTON_PRESS_OK,
    PRSL_BUTTON_PRESS_INVALID,
    PRSL_BUTTON_PRESS_UNKNOWN,
    PRSL_BUTTON_PRESS_DISABLED,
    PRSL_BUTTON_PRESS_BUSY,
    PRSL_BUTTON_PRESS_FAILED
} prsl_button_press_t;

typedef struct {
    const char *group_id;
    const char *label;
} prsl_group_meta_t;

typedef struct prsl_store_s {
    prsl_field_t *fields;
    int count;
    int capacity;
    prsl_button_t *buttons;
    int button_count;
    int button_capacity;
    bool dirty;
    prsl_group_meta_t *groups;
    int group_count;
    int group_capacity;
    SemaphoreHandle_t mutex;
} prsl_store_t;

#ifdef __cplusplus
extern "C" {
#endif

esp_err_t prsl_store_init(prsl_store_t *store);
void prsl_store_deinit(prsl_store_t *store);
esp_err_t prsl_store_add_group(prsl_store_t *store, const char *group_id, const char *label);
bool prsl_store_has_group(prsl_store_t *store, const char *group_id);
esp_err_t prsl_store_add_field(prsl_store_t *store, const prsl_field_t *field);
/** @brief Register a PRSL_FILE field. opts and opts->on_upload are required. */
esp_err_t prsl_store_add_file_field(prsl_store_t *store, const char *group_id,
                                    const char *key, const char *label,
                                    const prsl_file_opts_t *opts);
/** @brief Register a button. opts and opts->on_press are required. */
esp_err_t prsl_store_add_button(prsl_store_t *store, const char *group_id,
                                const char *key, const char *label,
                                const prsl_button_opts_t *opts);
/** @brief Replace a field's option list with store-owned copies.
 *  Passing NULL/0 clears the list to an empty, non-owned state. */
esp_err_t prsl_store_set_field_options(prsl_store_t *store, const char *group_id,
                                       const char *key, const char *options[][2],
                                       int option_count);
prsl_button_t *prsl_store_find_button(prsl_store_t *store, const char *group_id,
                                      const char *key);
esp_err_t prsl_store_set_button_state(prsl_store_t *store, const char *group_id,
                                      const char *key,
                                      const prsl_button_state_t *state);
prsl_button_press_t prsl_store_press_button(prsl_store_t *store,
                                            const char *group_id, const char *key);
const char *prsl_store_get_label(prsl_store_t *store, const char *group_id);
prsl_field_t *prsl_store_find(prsl_store_t *store, const char *group_id, const char *key);
/** @brief Store a cJSON value. Takes ownership of @p value (caller must NOT free). */
esp_err_t prsl_store_set_json(prsl_store_t *store, const char *group_id, const char *key, cJSON *value);
/** @brief Store a prsl_val_t with its native cJSON type. Takes ownership
 *  of the created node (via prsl_store_set_json); caller keeps @p value. */
esp_err_t prsl_store_set_val(prsl_store_t *store, const char *group_id,
                             const char *key, const prsl_val_t *value);
/** @brief Read a JSON number into *out. ESP_OK only if the field exists and
 *  is a number; ESP_ERR_NOT_FOUND for missing or wrong type. */
esp_err_t prsl_store_get_number(prsl_store_t *store, const char *group_id,
                                const char *key, double *out);
/** @brief Read a JSON bool into *out. ESP_OK only if the field exists and is
 *  a bool; ESP_ERR_NOT_FOUND for missing or wrong type. */
esp_err_t prsl_store_get_bool(prsl_store_t *store, const char *group_id,
                              const char *key, bool *out);
cJSON *prsl_store_get_value(prsl_store_t *store, const char *group_id, const char *key);
/** @brief True only for a PRSL_PASSWORD field whose stored value is a non-empty string. */
bool prsl_store_password_is_set(const prsl_field_t *f);
bool prsl_store_is_dirty(prsl_store_t *store);
void prsl_store_set_dirty(prsl_store_t *store, bool d);
void prsl_store_clear_dirty(prsl_store_t *store);
prsl_field_t *prsl_store_field_at(prsl_store_t *store, int i);
/** @brief Call on_get on every registered field to populate initial values. */
esp_err_t prsl_store_load_values(prsl_store_t *store);

/** @brief Re-call on_get on every field (for reset). */
esp_err_t prsl_store_reset_values(prsl_store_t *store);

/** @brief Build the full settings WS payload ({type, _meta, data}).
 *  Returns a caller-owned cJSON * (internal helper; not part of the public
 *  API). */
cJSON *prsl_build_settings_payload(prsl_store_t *store);

#ifdef __cplusplus
}
#endif
