#ifndef PRSL_HTTP_H
#define PRSL_HTTP_H

#include <stdbool.h>
#include <stddef.h>
#include <string.h>
#include <strings.h>

/* True when Content-Type's media type is application/json (case-insensitive),
 * tolerating optional whitespace and parameters after ';'. */
static inline bool prsl_json_content_type(const char *ct) {
    if (!ct) return false;
    while (*ct == ' ' || *ct == '\t') ct++;
    const char *end = ct;
    while (*end && *end != ';') end++;
    while (end > ct && (end[-1] == ' ' || end[-1] == '\t')) end--;
    static const char json[] = "application/json";
    return (size_t)(end - ct) == sizeof(json) - 1 &&
           strncasecmp(ct, json, sizeof(json) - 1) == 0;
}

/* Missing Origin is allowed for non-browser clients. Otherwise the Origin
 * must be exactly http://<Host> or https://<Host>, case-insensitively. */
static inline bool prsl_origin_matches(const char *origin, const char *host) {
    if (!origin || !origin[0]) return true;
    if (!host || !host[0]) return false;
    if (strncasecmp(origin, "http://", 7) == 0 &&
        strcasecmp(origin + 7, host) == 0) return true;
    if (strncasecmp(origin, "https://", 8) == 0 &&
        strcasecmp(origin + 8, host) == 0) return true;
    return false;
}

/* Route match mirroring ESPAsyncWebServer's backward-compatible matcher:
 * exact path or path followed by '/'. */
static inline bool prsl_route_matches(const char *url, const char *route) {
    size_t n = strlen(route);
    return strncmp(url, route, n) == 0 && (url[n] == '\0' || url[n] == '/');
}

/* POST routes that mutate state via a JSON body require application/json. */
static inline bool prsl_post_requires_json(const char *url) {
    if (!url) return false;
    return prsl_route_matches(url, "/api/settings/save") ||
           prsl_route_matches(url, "/api/settings/reset") ||
           prsl_route_matches(url, "/api/system/reboot") ||
           prsl_route_matches(url, "/api/button") ||
           prsl_route_matches(url, "/api/upload");
}

#endif
