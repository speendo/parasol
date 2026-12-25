#include "prsl_json.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

char *prsl_json_fix_attrs_quotes(const char *attrs_str) {
    if (!attrs_str || attrs_str[0] == '\0') return strdup("{}");
    size_t len = strlen(attrs_str);
    char *fixed = malloc(len + 1);
    if (!fixed) return strdup("{}");
    for (size_t i = 0; i < len; i++) {
        fixed[i] = (attrs_str[i] == '\'') ? '"' : attrs_str[i];
    }
    fixed[len] = '\0';
    return fixed;
}

static cJSON *build_options_array(prsl_field_t *f) {
    cJSON *options_arr = cJSON_CreateArray();
    for (int j = 0; j < f->option_count; j++) {
        cJSON *pair = cJSON_CreateArray();
        cJSON_AddItemToArray(pair, cJSON_CreateString(f->options[j][0]));
        cJSON_AddItemToArray(pair, cJSON_CreateString(f->options[j][1]));
        cJSON_AddItemToArray(options_arr, pair);
    }
    return options_arr;
}

static cJSON *build_field_array(prsl_field_t *f) {
    cJSON *field_arr = cJSON_CreateArray();
    cJSON_AddItemToArray(field_arr, cJSON_CreateString(
        f->type == PRSL_TEXT ? "text" :
        f->type == PRSL_NUMBER ? "number" :
        f->type == PRSL_PASSWORD ? "password" :
        f->type == PRSL_EMAIL ? "email" :
        f->type == PRSL_TEL ? "tel" :
        f->type == PRSL_URL ? "url" :
        f->type == PRSL_COLOR ? "color" :
        f->type == PRSL_SWITCH ? "switch" :
        f->type == PRSL_CHECKBOX ? "checkbox" :
        f->type == PRSL_RANGE ? "range" :
        f->type == PRSL_TEXTAREA ? "textarea" :
        f->type == PRSL_RADIO ? "radio" :
        f->type == PRSL_FILE ? "file" : "select"
    ));
    cJSON_AddItemToArray(field_arr, cJSON_CreateString(f->label));

    cJSON *opts = cJSON_CreateObject();

    if (f->type == PRSL_PASSWORD) {
        cJSON_AddBoolToObject(opts, "set", prsl_store_password_is_set(f));
        if (!f->is_status && f->clear_disabled) {
            cJSON_AddBoolToObject(opts, "clearable", false);
        }
    } else if (f->value) {
        cJSON_AddItemToObject(opts, "value", cJSON_Duplicate(f->value, 1));
    } else {
        cJSON_AddNullToObject(opts, "value");
    }

    if (f->type == PRSL_FILE) {
        if (f->accept && f->accept[0]) {
            cJSON_AddStringToObject(opts, "accept", f->accept);
        }
        if (f->max_size != 0) {
            cJSON_AddNumberToObject(opts, "max_size", (double)f->max_size);
        }
        /* idle_timeout_ms is device policy, never sent to clients. */
    }

    if (f->help && f->help[0]) {
        cJSON_AddStringToObject(opts, "help", f->help);
    }

    if (f->option_count > 0) {
        cJSON_AddItemToObject(opts, "options", build_options_array(f));
    }

    if (f->parsed_attrs) {
        cJSON_AddItemToObject(opts, "attrs", cJSON_Duplicate(f->parsed_attrs, 1));
    }

    cJSON_AddItemToArray(field_arr, opts);
    return field_arr;
}

static cJSON *build_button_array(const prsl_button_t *b) {
    cJSON *button_arr = cJSON_CreateArray();
    cJSON_AddItemToArray(button_arr, cJSON_CreateString("button"));
    cJSON_AddItemToArray(button_arr, cJSON_CreateString(b->label));

    cJSON *opts = cJSON_CreateObject();
    cJSON_AddBoolToObject(opts, "enabled", !b->disabled);
    if (b->variant == PRSL_BUTTON_SECONDARY) {
        cJSON_AddStringToObject(opts, "variant", "secondary");
    } else if (b->variant == PRSL_BUTTON_CONTRAST) {
        cJSON_AddStringToObject(opts, "variant", "contrast");
    }
    if (b->outline) {
        cJSON_AddBoolToObject(opts, "outline", true);
    }
    if (b->help && b->help[0]) {
        cJSON_AddStringToObject(opts, "help", b->help);
    }

    cJSON_AddItemToArray(button_arr, opts);
    return button_arr;
}

typedef struct {
    int order;
    bool is_button;
    prsl_field_t *field;
    prsl_button_t *button;
} control_ref_t;

static int compare_control_order(const void *a, const void *b) {
    const control_ref_t *left = (const control_ref_t *)a;
    const control_ref_t *right = (const control_ref_t *)b;
    if (left->order < right->order) return -1;
    if (left->order > right->order) return 1;
    return 0;
}

static cJSON *build_group(prsl_store_t *store, bool is_status) {
    cJSON *root = cJSON_CreateObject();
    int max_controls = store->count + store->button_count;
    control_ref_t *controls = NULL;
    if (max_controls > 0) {
        controls = malloc((size_t)max_controls * sizeof(*controls));
        if (!controls) return root;
    }

    for (int g = 0; g < store->group_count; g++) {
        const char *group_id = store->groups[g].group_id;
        int control_count = 0;

        for (int i = 0; i < store->count; i++) {
            prsl_field_t *f = &store->fields[i];
            if (strcmp(f->group_id, group_id) != 0) continue;
            if (f->is_status != is_status) continue;
            controls[control_count].order = f->order;
            controls[control_count].is_button = false;
            controls[control_count].field = f;
            controls[control_count].button = NULL;
            control_count++;
        }
        if (!is_status) {
            for (int i = 0; i < store->button_count; i++) {
                prsl_button_t *b = &store->buttons[i];
                if (strcmp(b->group_id, group_id) != 0) continue;
                controls[control_count].order = b->order;
                controls[control_count].is_button = true;
                controls[control_count].field = NULL;
                controls[control_count].button = b;
                control_count++;
            }
        }
        if (control_count == 0) continue;

        qsort(controls, (size_t)control_count, sizeof(*controls),
              compare_control_order);

        cJSON *group_obj = cJSON_CreateObject();
        const char *label = prsl_store_get_label(store, group_id);
        if (label) {
            cJSON_AddStringToObject(group_obj, "label", label);
        }
        for (int i = 0; i < control_count; i++) {
            if (controls[i].is_button) {
                cJSON_AddItemToObject(group_obj, controls[i].button->key,
                                      build_button_array(controls[i].button));
            } else {
                cJSON_AddItemToObject(group_obj, controls[i].field->key,
                                      build_field_array(controls[i].field));
            }
        }
        cJSON_AddItemToObject(root, group_id, group_obj);
    }

    free(controls);
    return root;
}

cJSON *prsl_json_build_settings(prsl_store_t *store) {
    return build_group(store, false);
}

cJSON *prsl_json_build_status(prsl_store_t *store) {
    return build_group(store, true);
}

cJSON *prsl_json_build_settings_payload(prsl_store_t *store, bool dirty,
                                        bool show_reset, bool show_reboot,
                                        bool uploading) {
    cJSON *root = cJSON_CreateObject();
    cJSON_AddStringToObject(root, "type", "settings");

    cJSON *meta = cJSON_AddObjectToObject(root, "_meta");
    cJSON_AddBoolToObject(meta, "dirty", dirty);
    cJSON_AddBoolToObject(meta, "show_reset", show_reset);
    cJSON_AddBoolToObject(meta, "show_reboot", show_reboot);
    cJSON_AddBoolToObject(meta, "uploading", uploading);

    cJSON_AddItemToObject(root, "data", prsl_json_build_settings(store));
    return root;
}

cJSON *prsl_json_build_options_patch(prsl_store_t *store, const char *group_id,
                                     const char *key) {
    prsl_field_t *f = prsl_store_find(store, group_id, key);
    if (!f) return NULL;
    cJSON *root = cJSON_CreateObject();
    cJSON_AddStringToObject(root, "type", "options");
    cJSON_AddStringToObject(root, "group", group_id);
    cJSON_AddStringToObject(root, "key", key);
    cJSON_AddItemToObject(root, "options", build_options_array(f));
    return root;
}

cJSON *prsl_json_build_button_patch(prsl_store_t *store, const char *group_id,
                                    const char *key) {
    prsl_button_t *b = prsl_store_find_button(store, group_id, key);
    if (!b) return NULL;
    cJSON *root = cJSON_CreateObject();
    cJSON_AddStringToObject(root, "type", "button");
    cJSON_AddStringToObject(root, "group", group_id);
    cJSON_AddStringToObject(root, "key", key);
    cJSON_AddItemToObject(root, "entry", build_button_array(b));
    return root;
}


