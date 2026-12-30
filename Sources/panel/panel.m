// Keeps the app in the background when the person clicks into the small window with a question.
// Loaded by Electron. Its only function takes what BrowserWindow.getNativeWindowHandle() returns, and says whether it could do it.
#import <AppKit/AppKit.h>
typedef void *napi_env, *napi_value, *napi_callback_info; typedef int napi_status; typedef napi_value (*napi_callback)(napi_env, napi_callback_info);
extern napi_status napi_get_cb_info(napi_env, napi_callback_info, size_t *, napi_value *, napi_value *, void **);
extern napi_status napi_get_buffer_info(napi_env, napi_value, void **, size_t *);
extern napi_status napi_create_function(napi_env, const char *, size_t, napi_callback, void *, napi_value *);
extern napi_status napi_get_boolean(napi_env, bool, napi_value *);
static napi_value still(napi_env env, napi_callback_info info) {
  size_t n = 1, size = 0; napi_value arg = NULL, out = NULL; void *data = NULL; BOOL ok = NO;
  if (!napi_get_cb_info(env, info, &n, &arg, NULL, NULL) && n == 1 && !napi_get_buffer_info(env, arg, &data, &size) && size == sizeof(void *)) {
    NSView *view = (__bridge NSView *)*(void **)data; NSWindow *w = view.window;
    // Electron's panel says it does not activate, but the window server never hears of it (electron/electron#53889).
    SEL quiet = NSSelectorFromString(@"_setPreventsActivation:");
    if ([w respondsToSelector:quiet]) { ((void (*)(id, SEL, BOOL))[w methodForSelector:quiet])(w, quiet, YES); ok = YES; }
  }
  napi_get_boolean(env, ok, &out); return out;
}
__attribute__((visibility("default"))) napi_value napi_register_module_v1(napi_env env, napi_value exports) { napi_value f = NULL; napi_create_function(env, "still", 5, still, NULL, &f); return f; }
