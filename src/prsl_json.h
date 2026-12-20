#pragma once
#include "cJSON.h"
#include "prsl_store.h"

#ifdef __cplusplus
extern "C" {
#endif

cJSON *prsl_json_build_settings(prsl_store_t *store);
cJSON *prsl_json_build_status(prsl_store_t *store);
cJSON *prsl_json_build_settings_payload(prsl_store_t *store, bool dirty,
                                        bool show_reset, bool show_reboot,
                                        bool uploading);
cJSON *prsl_json_build_options_patch(prsl_store_t *store, const char *group_id,
                                     const char *key);
cJSON *prsl_json_build_button_patch(prsl_store_t *store, const char *group_id,
                                    const char *key);
char *prsl_json_fix_attrs_quotes(const char *attrs_str);

#ifdef __cplusplus
}
#endif
