#include "unity.h"
#include "prsl_http.h"

void setUp(void) {}
void tearDown(void) {}

void test_json_content_type_media_type(void) {
    TEST_ASSERT_TRUE(prsl_json_content_type("application/json"));
    TEST_ASSERT_TRUE(prsl_json_content_type("Application/JSON"));
    TEST_ASSERT_TRUE(prsl_json_content_type("application/json; charset=utf-8"));
    TEST_ASSERT_TRUE(prsl_json_content_type("application/json ; charset=utf-8"));
    TEST_ASSERT_TRUE(prsl_json_content_type("  application/json\t; charset=utf-8"));
    TEST_ASSERT_FALSE(prsl_json_content_type(NULL));
    TEST_ASSERT_FALSE(prsl_json_content_type(""));
    TEST_ASSERT_FALSE(prsl_json_content_type("text/plain"));
    TEST_ASSERT_FALSE(prsl_json_content_type("text/json"));
    TEST_ASSERT_FALSE(prsl_json_content_type("application/jsonp"));
    TEST_ASSERT_FALSE(prsl_json_content_type("application/json, text/plain"));
    TEST_ASSERT_FALSE(prsl_json_content_type("application/x-www-form-urlencoded"));
}

void test_origin_matches_exact_host(void) {
    TEST_ASSERT_TRUE(prsl_origin_matches(NULL, "dev.local"));
    TEST_ASSERT_TRUE(prsl_origin_matches("", "dev.local"));
    TEST_ASSERT_FALSE(prsl_origin_matches("null", "dev.local"));
    TEST_ASSERT_TRUE(prsl_origin_matches("http://dev.local", "dev.local"));
    TEST_ASSERT_TRUE(prsl_origin_matches("https://dev.local", "dev.local"));
    TEST_ASSERT_TRUE(prsl_origin_matches("HTTP://DEV.LOCAL", "dev.local"));
    TEST_ASSERT_TRUE(prsl_origin_matches("HtTpS://Dev.Local", "dev.local"));
    TEST_ASSERT_TRUE(prsl_origin_matches("http://dev.local:8080", "dev.local:8080"));
    TEST_ASSERT_TRUE(prsl_origin_matches("https://dev.local:8080", "dev.local:8080"));
    TEST_ASSERT_FALSE(prsl_origin_matches("ftp://dev.local", "dev.local"));
    TEST_ASSERT_FALSE(prsl_origin_matches("http://other.local", "dev.local"));
    TEST_ASSERT_FALSE(prsl_origin_matches("http://dev.local", "other.local"));
    TEST_ASSERT_FALSE(prsl_origin_matches("http://dev.local:8080", "dev.local"));
    TEST_ASSERT_FALSE(prsl_origin_matches("http://dev.local/", "dev.local"));
    TEST_ASSERT_FALSE(prsl_origin_matches("http://dev.local", ""));
    TEST_ASSERT_FALSE(prsl_origin_matches(" http://dev.local", "dev.local"));
    TEST_ASSERT_FALSE(prsl_origin_matches("http://dev.local ", "dev.local"));
}

void test_post_requires_json_routes(void) {
    TEST_ASSERT_TRUE(prsl_post_requires_json("/api/settings/save"));
    TEST_ASSERT_TRUE(prsl_post_requires_json("/api/settings/save/extra"));
    TEST_ASSERT_TRUE(prsl_post_requires_json("/api/settings/reset"));
    TEST_ASSERT_TRUE(prsl_post_requires_json("/api/settings/reset/extra"));
    TEST_ASSERT_TRUE(prsl_post_requires_json("/api/system/reboot"));
    TEST_ASSERT_TRUE(prsl_post_requires_json("/api/button"));
    TEST_ASSERT_TRUE(prsl_post_requires_json("/api/upload"));
    TEST_ASSERT_TRUE(prsl_post_requires_json("/api/upload/audio/clip"));
    TEST_ASSERT_FALSE(prsl_post_requires_json("/api/settings/savex"));
    TEST_ASSERT_FALSE(prsl_post_requires_json("/api/uploadx/a/b"));
    TEST_ASSERT_FALSE(prsl_post_requires_json("/"));
    TEST_ASSERT_FALSE(prsl_post_requires_json("/api/settings"));
    TEST_ASSERT_FALSE(prsl_post_requires_json(NULL));
}

int main(void) {
    UNITY_BEGIN();
    RUN_TEST(test_json_content_type_media_type);
    RUN_TEST(test_origin_matches_exact_host);
    RUN_TEST(test_post_requires_json_routes);
    return UNITY_END();
}
