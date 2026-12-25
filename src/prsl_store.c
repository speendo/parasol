#include "prsl_store.h"
#include "prsl_json.h"
#include <stdlib.h>
#include <string.h>

static char *dup_string(const char *s) {
    size_t len = strlen(s) + 1;
    char *copy = malloc(len);
    if (copy) memcpy(copy, s, len);
    return copy;
}

static void free_new_options(const char *(*options)[2], int count) {
    if (!options) return;
    for (int i = 0; i < count; i++) {
        free((void *)options[i][0]);
        free((void *)options[i][1]);
    }
    free((void *)options);
}

static void free_owned_options(prsl_field_t *f) {
    if (!f->options_owned) return;
    free_new_options(f->options, f->option_count);
    f->options = NULL;
    f->option_count = 0;
    f->options_owned = false;
}

static bool valid_button_variant(prsl_button_variant_t variant) {
    return variant == PRSL_BUTTON_PRIMARY ||
           variant == PRSL_BUTTON_SECONDARY ||
           variant == PRSL_BUTTON_CONTRAST;
}

/* Caller holds the store mutex. */
static bool control_key_exists(prsl_store_t *store, const char *group_id,
                               const char *key) {
    for (int i = 0; i < store->count; i++) {
        if (strcmp(store->fields[i].group_id, group_id) == 0 &&
            strcmp(store->fields[i].key, key) == 0)
            return true;
    }
    for (int i = 0; i < store->button_count; i++) {
        if (strcmp(store->buttons[i].group_id, group_id) == 0 &&
            strcmp(store->buttons[i].key, key) == 0)
            return true;
    }
    return false;
}

/* Caller holds the store mutex. */
static int next_control_order(prsl_store_t *store, const char *group_id) {
    int next = 0;
    for (int i = 0; i < store->count; i++) {
        if (strcmp(store->fields[i].group_id, group_id) == 0 &&
            store->fields[i].order >= next)
            next = store->fields[i].order + 1;
    }
    for (int i = 0; i < store->button_count; i++) {
        if (strcmp(store->buttons[i].group_id, group_id) == 0 &&
            store->buttons[i].order >= next)
            next = store->buttons[i].order + 1;
    }
    return next;
}

esp_err_t prsl_store_init(prsl_store_t *store) {
    if (!store) return ESP_ERR_INVALID_ARG;
    memset(store, 0, sizeof(*store));
    store->capacity = 16;
    store->fields = calloc(store->capacity, sizeof(prsl_field_t));
    if (!store->fields) return ESP_ERR_NO_MEM;
    store->button_capacity = 4;
    store->buttons = calloc(store->button_capacity, sizeof(prsl_button_t));
    if (!store->buttons) {
        free(store->fields);
        return ESP_ERR_NO_MEM;
    }
    store->group_capacity = 4;
    store->groups = calloc(store->group_capacity, sizeof(prsl_group_meta_t));
    if (!store->groups) {
        free(store->buttons);
        free(store->fields);
        return ESP_ERR_NO_MEM;
    }
    store->mutex = xSemaphoreCreateRecursiveMutex();
    if (!store->mutex) {
        free(store->groups);
        free(store->buttons);
        free(store->fields);
        return ESP_ERR_NO_MEM;
    }
    return ESP_OK;
}

void prsl_store_deinit(prsl_store_t *store) {
    if (!store) return;
    for (int i = 0; i < store->count; i++) {
        cJSON_Delete(store->fields[i].value);
        cJSON_Delete(store->fields[i].parsed_attrs);
        free_owned_options(&store->fields[i]);
    }
    for (int i = 0; i < store->button_count; i++) {
        free(store->buttons[i].label);
        free(store->buttons[i].help);
    }
    if (store->mutex) {
        vSemaphoreDelete(store->mutex);
        store->mutex = NULL;
    }
    free(store->fields);
    free(store->buttons);
    free(store->groups);
    memset(store, 0, sizeof(*store));
}

esp_err_t prsl_store_add_field(prsl_store_t *store, const prsl_field_t *field) {
    if (!store || !field) return ESP_ERR_INVALID_ARG;
    if (!field->group_id || !field->key) return ESP_ERR_INVALID_ARG;
    if (field->type == PRSL_FILE && !field->on_upload) return ESP_ERR_INVALID_ARG;
    if (!prsl_store_has_group(store, field->group_id)) return ESP_ERR_NOT_FOUND;
    if (field->option_count < 0) return ESP_ERR_INVALID_ARG;
    if (field->option_count > 0) {
        if (!field->options) return ESP_ERR_INVALID_ARG;
        if (field->type != PRSL_SELECT && field->type != PRSL_RADIO &&
            !(field->type == PRSL_TEXT && !field->is_status))
            return ESP_ERR_INVALID_ARG;
        for (int i = 0; i < field->option_count; i++) {
            if (!field->options[i][0] || !field->options[i][1])
                return ESP_ERR_INVALID_ARG;
            for (int j = 0; j < i; j++) {
                if (strcmp(field->options[i][0], field->options[j][0]) == 0)
                    return ESP_ERR_INVALID_ARG;
            }
        }
    }
    xSemaphoreTakeRecursive(store->mutex, portMAX_DELAY);
    if (control_key_exists(store, field->group_id, field->key)) {
        xSemaphoreGiveRecursive(store->mutex);
        return ESP_ERR_INVALID_STATE;
    }
    if (store->count >= store->capacity) {
        int new_cap = store->capacity * 2;
        prsl_field_t *new_fields = realloc(store->fields, new_cap * sizeof(prsl_field_t));
        if (!new_fields) {
            xSemaphoreGiveRecursive(store->mutex);
            return ESP_ERR_NO_MEM;
        }
        store->fields = new_fields;
        store->capacity = new_cap;
    }
    store->fields[store->count] = *field;
    store->fields[store->count].order = next_control_order(store, field->group_id);
    store->fields[store->count].value = NULL;
    store->fields[store->count].options_owned = false;

    /* Parse attrs once, cache for serialization */
    store->fields[store->count].parsed_attrs = NULL;
    if (field->attrs && field->attrs[0]) {
        char *fixed = prsl_json_fix_attrs_quotes(field->attrs);
        cJSON *parsed = cJSON_Parse(fixed);
        free(fixed);
        if (parsed && cJSON_IsObject(parsed)) {
            store->fields[store->count].parsed_attrs = parsed;
        } else {
            if (parsed) cJSON_Delete(parsed);
        }
    }

    store->count++;
    xSemaphoreGiveRecursive(store->mutex);
    return ESP_OK;
}

esp_err_t prsl_store_set_field_options(prsl_store_t *store, const char *group_id,
                                       const char *key, const char *options[][2],
                                       int option_count) {
    if (!store || !group_id || !key || option_count < 0)
        return ESP_ERR_INVALID_ARG;
    if (option_count > 0 && !options) return ESP_ERR_INVALID_ARG;
    for (int i = 0; i < option_count; i++) {
        if (!options[i][0] || !options[i][1]) return ESP_ERR_INVALID_ARG;
        for (int j = 0; j < i; j++) {
            if (strcmp(options[i][0], options[j][0]) == 0)
                return ESP_ERR_INVALID_ARG;
        }
    }
    prsl_field_t *target = NULL;
    for (int i = 0; i < store->count; i++) {
        if (strcmp(store->fields[i].group_id, group_id) == 0 &&
            strcmp(store->fields[i].key, key) == 0) {
            target = &store->fields[i];
            break;
        }
    }
    if (!target) return ESP_ERR_NOT_FOUND;
    if (target->type != PRSL_SELECT && target->type != PRSL_RADIO &&
        !(target->type == PRSL_TEXT && !target->is_status))
        return ESP_ERR_INVALID_ARG;

    const char *(*new_opts)[2] = NULL;
    if (option_count > 0) {
        new_opts = calloc((size_t)option_count, sizeof(*new_opts));
        if (!new_opts) return ESP_ERR_NO_MEM;
        for (int i = 0; i < option_count; i++) {
            new_opts[i][0] = dup_string(options[i][0]);
            new_opts[i][1] = dup_string(options[i][1]);
            if (!new_opts[i][0] || !new_opts[i][1]) {
                free_new_options(new_opts, i + 1);
                return ESP_ERR_NO_MEM;
            }
        }
    }

    xSemaphoreTakeRecursive(store->mutex, portMAX_DELAY);
    prsl_field_t *f = NULL;
    for (int i = 0; i < store->count; i++) {
        if (strcmp(store->fields[i].group_id, group_id) == 0 &&
            strcmp(store->fields[i].key, key) == 0) {
            f = &store->fields[i];
            break;
        }
    }
    if (!f) {
        free_new_options(new_opts, option_count);
        xSemaphoreGiveRecursive(store->mutex);
        return ESP_ERR_NOT_FOUND;
    }
    free_owned_options(f);
    f->options = new_opts;
    f->option_count = option_count;
    f->options_owned = option_count > 0;
    xSemaphoreGiveRecursive(store->mutex);
    return ESP_OK;
}

esp_err_t prsl_store_add_file_field(prsl_store_t *store, const char *group_id,
                                    const char *key, const char *label,
                                    const prsl_file_opts_t *opts) {
    if (!store || !group_id || !key || !label || !opts || !opts->on_upload)
        return ESP_ERR_INVALID_ARG;
    if (!prsl_store_has_group(store, group_id)) return ESP_ERR_NOT_FOUND;
    if (prsl_store_find(store, group_id, key)) return ESP_ERR_INVALID_STATE;
    prsl_field_t f = {0};
    f.group_id = group_id;
    f.key = key;
    f.label = label;
    f.type = PRSL_FILE;
    f.on_upload = opts->on_upload;
    f.on_get = opts->on_get;
    f.accept = opts->accept ? opts->accept : "";
    f.max_size = opts->max_size;
    f.idle_timeout_ms = opts->idle_timeout_ms;
    f.help = opts->help ? opts->help : "";
    f.attrs = opts->attrs ? opts->attrs : "";
    return prsl_store_add_field(store, &f);
}

esp_err_t prsl_store_add_button(prsl_store_t *store, const char *group_id,
                                const char *key, const char *label,
                                const prsl_button_opts_t *opts) {
    if (!store || !group_id || !group_id[0] || !key || !key[0] ||
        !label || !label[0] || !opts || !opts->on_press)
        return ESP_ERR_INVALID_ARG;
    if (!valid_button_variant(opts->variant)) return ESP_ERR_INVALID_ARG;
    if (!prsl_store_has_group(store, group_id)) return ESP_ERR_NOT_FOUND;
    const char *help_src = opts->help ? opts->help : "";
    xSemaphoreTakeRecursive(store->mutex, portMAX_DELAY);
    if (control_key_exists(store, group_id, key)) {
        xSemaphoreGiveRecursive(store->mutex);
        return ESP_ERR_INVALID_STATE;
    }
    char *label_copy = dup_string(label);
    char *help_copy = dup_string(help_src);
    if (!label_copy || !help_copy) {
        free(label_copy);
        free(help_copy);
        xSemaphoreGiveRecursive(store->mutex);
        return ESP_ERR_NO_MEM;
    }
    if (store->button_count >= store->button_capacity) {
        int new_cap = store->button_capacity * 2;
        prsl_button_t *new_buttons = realloc(store->buttons,
                                             new_cap * sizeof(prsl_button_t));
        if (!new_buttons) {
            free(label_copy);
            free(help_copy);
            xSemaphoreGiveRecursive(store->mutex);
            return ESP_ERR_NO_MEM;
        }
        store->buttons = new_buttons;
        store->button_capacity = new_cap;
    }
    prsl_button_t *b = &store->buttons[store->button_count];
    memset(b, 0, sizeof(*b));
    b->group_id = group_id;
    b->key = key;
    b->label = label_copy;
    b->help = help_copy;
    b->on_press = opts->on_press;
    b->variant = opts->variant;
    b->outline = opts->outline;
    b->disabled = opts->disabled;
    b->order = next_control_order(store, group_id);
    store->button_count++;
    xSemaphoreGiveRecursive(store->mutex);
    return ESP_OK;
}

prsl_button_t *prsl_store_find_button(prsl_store_t *store, const char *group_id,
                                      const char *key) {
    if (!store || !group_id || !key) return NULL;
    xSemaphoreTakeRecursive(store->mutex, portMAX_DELAY);
    prsl_button_t *found = NULL;
    for (int i = 0; i < store->button_count; i++) {
        if (strcmp(store->buttons[i].group_id, group_id) == 0 &&
            strcmp(store->buttons[i].key, key) == 0) {
            found = &store->buttons[i];
            break;
        }
    }
    xSemaphoreGiveRecursive(store->mutex);
    return found;
}

esp_err_t prsl_store_set_button_state(prsl_store_t *store, const char *group_id,
                                      const char *key,
                                      const prsl_button_state_t *state) {
    if (!store || !group_id || !key || !state || !state->label)
        return ESP_ERR_INVALID_ARG;
    if (!valid_button_variant(state->variant)) return ESP_ERR_INVALID_ARG;
    const char *help_src = state->help ? state->help : "";
    char *label_copy = dup_string(state->label);
    char *help_copy = dup_string(help_src);
    if (!label_copy || !help_copy) {
        free(label_copy);
        free(help_copy);
        return ESP_ERR_NO_MEM;
    }
    xSemaphoreTakeRecursive(store->mutex, portMAX_DELAY);
    prsl_button_t *b = NULL;
    for (int i = 0; i < store->button_count; i++) {
        if (strcmp(store->buttons[i].group_id, group_id) == 0 &&
            strcmp(store->buttons[i].key, key) == 0) {
            b = &store->buttons[i];
            break;
        }
    }
    if (!b) {
        free(label_copy);
        free(help_copy);
        xSemaphoreGiveRecursive(store->mutex);
        return ESP_ERR_NOT_FOUND;
    }
    char *old_label = b->label;
    char *old_help = b->help;
    b->label = label_copy;
    b->help = help_copy;
    b->variant = state->variant;
    b->outline = state->outline;
    b->disabled = !state->enabled;
    free(old_label);
    free(old_help);
    xSemaphoreGiveRecursive(store->mutex);
    return ESP_OK;
}

prsl_button_press_t prsl_store_press_button(prsl_store_t *store,
                                            const char *group_id, const char *key) {
    if (!store || !group_id || !key) return PRSL_BUTTON_PRESS_INVALID;
    xSemaphoreTakeRecursive(store->mutex, portMAX_DELAY);
    prsl_button_t *b = NULL;
    for (int i = 0; i < store->button_count; i++) {
        if (strcmp(store->buttons[i].group_id, group_id) == 0 &&
            strcmp(store->buttons[i].key, key) == 0) {
            b = &store->buttons[i];
            break;
        }
    }
    if (!b) {
        xSemaphoreGiveRecursive(store->mutex);
        return PRSL_BUTTON_PRESS_UNKNOWN;
    }
    if (b->disabled) {
        xSemaphoreGiveRecursive(store->mutex);
        return PRSL_BUTTON_PRESS_DISABLED;
    }
    if (b->running) {
        xSemaphoreGiveRecursive(store->mutex);
        return PRSL_BUTTON_PRESS_BUSY;
    }
    b->running = true;
    prsl_button_cb_t cb = b->on_press;
    xSemaphoreGiveRecursive(store->mutex);
    esp_err_t err = cb ? cb() : ESP_ERR_INVALID_STATE;
    xSemaphoreTakeRecursive(store->mutex, portMAX_DELAY);
    /* The callback may have grown/moved the button array; re-resolve before clearing. */
    for (int i = 0; i < store->button_count; i++) {
        if (strcmp(store->buttons[i].group_id, group_id) == 0 &&
            strcmp(store->buttons[i].key, key) == 0) {
            store->buttons[i].running = false;
            break;
        }
    }
    xSemaphoreGiveRecursive(store->mutex);
    return err == ESP_OK ? PRSL_BUTTON_PRESS_OK : PRSL_BUTTON_PRESS_FAILED;
}

prsl_field_t *prsl_store_find(prsl_store_t *store, const char *group_id, const char *key) {
    if (!store || !group_id || !key) return NULL;
    xSemaphoreTakeRecursive(store->mutex, portMAX_DELAY);
    for (int i = 0; i < store->count; i++) {
        if (strcmp(store->fields[i].group_id, group_id) == 0 &&
            strcmp(store->fields[i].key, key) == 0) {
            xSemaphoreGiveRecursive(store->mutex);
            return &store->fields[i];
        }
    }
    xSemaphoreGiveRecursive(store->mutex);
    return NULL;
}

prsl_field_t *prsl_store_field_at(prsl_store_t *store, int i) {
    if (!store || i < 0 || i >= store->count) return NULL;
    return &store->fields[i];
}

esp_err_t prsl_store_set_json(prsl_store_t *store, const char *group_id,
                               const char *key, cJSON *value) {
    if (!store || !group_id || !key) return ESP_ERR_INVALID_ARG;
    xSemaphoreTakeRecursive(store->mutex, portMAX_DELAY);

    prsl_field_t *f = NULL;
    for (int i = 0; i < store->count; i++) {
        if (strcmp(store->fields[i].group_id, group_id) == 0 &&
            strcmp(store->fields[i].key, key) == 0) {
            f = &store->fields[i];
            break;
        }
    }
    if (!f) {
        if (value) cJSON_Delete(value);
        xSemaphoreGiveRecursive(store->mutex);
        return ESP_ERR_NOT_FOUND;
    }

    cJSON_Delete(f->value);
    f->value = value ? value : cJSON_CreateNull();

    xSemaphoreGiveRecursive(store->mutex);
    return ESP_OK;
}

esp_err_t prsl_store_set_val(prsl_store_t *store, const char *group_id,
                             const char *key, const prsl_val_t *value) {
    cJSON *node;
    if (!value || value->kind == PRSL_VAL_NULL) {
        node = cJSON_CreateNull();
    } else {
        /* Explicit kind map — unknown/out-of-range kinds store null. */
        switch (value->kind) {
        case PRSL_VAL_STRING:
            node = (value->u.str) ? cJSON_CreateString(value->u.str) : cJSON_CreateNull();
            break;
        case PRSL_VAL_NUMBER:
            node = cJSON_CreateNumber(value->u.num);
            break;
        case PRSL_VAL_BOOL:
            node = cJSON_CreateBool(value->u.b);
            break;
        default:
            node = cJSON_CreateNull();
            break;
        }
    }
    return prsl_store_set_json(store, group_id, key, node);
}

esp_err_t prsl_store_get_number(prsl_store_t *store, const char *group_id,
                                const char *key, double *out) {
    if (!store || !group_id || !key || !out) return ESP_ERR_INVALID_ARG;
    xSemaphoreTakeRecursive(store->mutex, portMAX_DELAY);
    esp_err_t e = ESP_ERR_NOT_FOUND;
    for (int i = 0; i < store->count; i++) {
        if (strcmp(store->fields[i].group_id, group_id) == 0 &&
            strcmp(store->fields[i].key, key) == 0) {
            cJSON *v = store->fields[i].value;
            if (v && cJSON_IsNumber(v)) { *out = cJSON_GetNumberValue(v); e = ESP_OK; }
            break;
        }
    }
    xSemaphoreGiveRecursive(store->mutex);
    return e;
}

esp_err_t prsl_store_get_bool(prsl_store_t *store, const char *group_id,
                              const char *key, bool *out) {
    if (!store || !group_id || !key || !out) return ESP_ERR_INVALID_ARG;
    xSemaphoreTakeRecursive(store->mutex, portMAX_DELAY);
    esp_err_t e = ESP_ERR_NOT_FOUND;
    for (int i = 0; i < store->count; i++) {
        if (strcmp(store->fields[i].group_id, group_id) == 0 &&
            strcmp(store->fields[i].key, key) == 0) {
            cJSON *v = store->fields[i].value;
            if (v && cJSON_IsBool(v)) { *out = cJSON_IsTrue(v) ? true : false; e = ESP_OK; }
            break;
        }
    }
    xSemaphoreGiveRecursive(store->mutex);
    return e;
}

cJSON *prsl_store_get_value(prsl_store_t *store, const char *group_id, const char *key) {
    if (!store || !group_id || !key) return NULL;
    xSemaphoreTakeRecursive(store->mutex, portMAX_DELAY);
    /* Inline find to avoid re-entrant mutex */
    prsl_field_t *f = NULL;
    for (int i = 0; i < store->count; i++) {
        if (strcmp(store->fields[i].group_id, group_id) == 0 &&
            strcmp(store->fields[i].key, key) == 0) {
            f = &store->fields[i];
            break;
        }
    }
    cJSON *v = f ? f->value : NULL;
    xSemaphoreGiveRecursive(store->mutex);
    return v;
}

bool prsl_store_password_is_set(const prsl_field_t *f) {
    if (!f || f->type != PRSL_PASSWORD) return false;
    if (!f->value || !cJSON_IsString(f->value)) return false;
    const char *s = cJSON_GetStringValue(f->value);
    return s && s[0] != '\0';
}

bool prsl_store_is_dirty(prsl_store_t *store) {
    return store ? store->dirty : false;
}

void prsl_store_set_dirty(prsl_store_t *store, bool d) {
    if (store) store->dirty = d;
}

void prsl_store_clear_dirty(prsl_store_t *store) {
    if (store) store->dirty = false;
}

esp_err_t prsl_store_add_group(prsl_store_t *store, const char *group_id, const char *label) {
    if (!store || !group_id) return ESP_ERR_INVALID_ARG;
    if (group_id[0] == '_') return ESP_ERR_INVALID_ARG;  /* reserved for meta keys */
    xSemaphoreTakeRecursive(store->mutex, portMAX_DELAY);
    for (int i = 0; i < store->group_count; i++) {
        if (strcmp(store->groups[i].group_id, group_id) == 0) {
            if (!label && !store->groups[i].label) {
                xSemaphoreGiveRecursive(store->mutex);
                return ESP_OK;
            }
            if (label && store->groups[i].label
                && strcmp(store->groups[i].label, label) == 0) {
                xSemaphoreGiveRecursive(store->mutex);
                return ESP_OK;
            }
            xSemaphoreGiveRecursive(store->mutex);
            return ESP_ERR_INVALID_STATE;
        }
    }
    if (store->group_count >= store->group_capacity) {
        int new_cap = store->group_capacity * 2;
        prsl_group_meta_t *new_groups = realloc(store->groups, new_cap * sizeof(prsl_group_meta_t));
        if (!new_groups) {
            xSemaphoreGiveRecursive(store->mutex);
            return ESP_ERR_NO_MEM;
        }
        store->groups = new_groups;
        store->group_capacity = new_cap;
    }
    store->groups[store->group_count].group_id = group_id;
    store->groups[store->group_count].label = label;
    store->group_count++;
    xSemaphoreGiveRecursive(store->mutex);
    return ESP_OK;
}

bool prsl_store_has_group(prsl_store_t *store, const char *group_id) {
    if (!store || !group_id) return false;
    for (int i = 0; i < store->group_count; i++) {
        if (strcmp(store->groups[i].group_id, group_id) == 0) return true;
    }
    return false;
}

const char *prsl_store_get_label(prsl_store_t *store, const char *group_id) {
    if (!store || !group_id) return NULL;
    for (int i = 0; i < store->group_count; i++) {
        if (strcmp(store->groups[i].group_id, group_id) == 0)
            return store->groups[i].label;
    }
    return NULL;
}

esp_err_t prsl_store_load_values(prsl_store_t *store) {
    if (!store) return ESP_ERR_INVALID_ARG;
    xSemaphoreTakeRecursive(store->mutex, portMAX_DELAY);
    for (int i = 0; i < store->count; i++) {
        prsl_field_t *f = &store->fields[i];
        if (!f->on_get) continue;
        const char *val = f->on_get();
        cJSON_Delete(f->value);
        f->value = NULL;
        if (!val) {
            f->value = cJSON_CreateNull();
        } else {
            f->value = cJSON_CreateString(val);
        }
    }
    store->dirty = false;
    xSemaphoreGiveRecursive(store->mutex);
    return ESP_OK;
}

esp_err_t prsl_store_reset_values(prsl_store_t *store) {
    if (!store) return ESP_ERR_INVALID_ARG;
    xSemaphoreTakeRecursive(store->mutex, portMAX_DELAY);
    for (int i = 0; i < store->count; i++) {
        prsl_field_t *f = &store->fields[i];
        const char *val = f->on_get ? f->on_get() : NULL;
        cJSON_Delete(f->value);
        f->value = NULL;
        if (!val) {
            f->value = cJSON_CreateNull();
        } else {
            f->value = cJSON_CreateString(val);
        }
    }
    store->dirty = false;
    xSemaphoreGiveRecursive(store->mutex);
    return ESP_OK;
}
