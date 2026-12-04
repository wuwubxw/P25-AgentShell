#include "napi/native_api.h"
#include <vector>

static napi_value Failure(napi_env env, const char* message)
{
    napi_throw_error(env, nullptr, message);
    return nullptr;
}

// App-owned NAPI boundary: measure the real UTF-8 bytes and round-trip text.
// This module is NOT exposed to untrusted Web page JavaScript.
static napi_value InspectText(napi_env env, napi_callback_info info)
{
    size_t argc = 1;
    napi_value args[1] = {nullptr};
    if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok || argc != 1) {
        return Failure(env, "ONE_TEXT_ARGUMENT_REQUIRED");
    }
    napi_valuetype type;
    if (napi_typeof(env, args[0], &type) != napi_ok || type != napi_string) {
        return Failure(env, "TEXT_ARGUMENT_REQUIRED");
    }
    size_t bytes = 0;
    if (napi_get_value_string_utf8(env, args[0], nullptr, 0, &bytes) != napi_ok || bytes > 65536) {
        return Failure(env, "TEXT_TOO_LARGE");
    }
    std::vector<char> buffer(bytes + 1);
    size_t copied = 0;
    if (napi_get_value_string_utf8(env, args[0], buffer.data(), buffer.size(), &copied) != napi_ok) {
        return Failure(env, "TEXT_READ_FAILED");
    }
    napi_value output = nullptr, text = nullptr, length = nullptr;
    if (napi_create_object(env, &output) != napi_ok ||
        napi_create_string_utf8(env, buffer.data(), copied, &text) != napi_ok ||
        napi_create_uint32(env, static_cast<uint32_t>(copied), &length) != napi_ok ||
        napi_set_named_property(env, output, "text", text) != napi_ok ||
        napi_set_named_property(env, output, "utf8Bytes", length) != napi_ok) {
        return Failure(env, "TEXT_RESULT_FAILED");
    }
    return output;
}

static napi_value Init(napi_env env, napi_value exports)
{
    napi_property_descriptor properties[] = {
        {"inspectText", nullptr, InspectText, nullptr, nullptr, nullptr, napi_default, nullptr}
    };
    if (napi_define_properties(env, exports, 1, properties) != napi_ok) {
        return Failure(env, "MODULE_INIT_FAILED");
    }
    return exports;
}

static napi_module module = {
    .nm_version = 1,
    .nm_flags = 0,
    .nm_filename = nullptr,
    .nm_register_func = Init,
    .nm_modname = "p25_bridge",
    .nm_priv = nullptr,
    .reserved = {0}
};

extern "C" __attribute__((constructor)) void RegisterP25Bridge()
{
    napi_module_register(&module);
}
