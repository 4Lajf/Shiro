/*
 * Lets the sound start again by itself after Android switched it off.
 *
 * Android switches off a sound track that had nothing to play for over a second (the app was held up on a slow TV) and
 * wakes the track's thread to start it again. On a Xiaomi TV with Android 11 that wake-up can get lost, and the thread
 * waits for it without an end: no sound, and the picture, which follows the sound, stands still.
 *
 * AudioTrack::processAudioBuffer() waits without an end only when it has no position updates to tell. libmpv does not ask
 * for any, so this library stands before libmpv's slCreateEngine() and asks for them on every player that is made. The
 * wait then ends after about half of that time, the thread sees the track is off, and starts it.
 */
#include <SLES/OpenSLES.h>
#include <dlfcn.h>
#include <string.h>

#define UPDATE_EVERY_MS 200

typedef SLresult (*create_engine_fn)(SLObjectItf *, SLuint32, const SLEngineOption *, SLuint32, const SLInterfaceID *,
                                     const SLboolean *);

static const struct SLObjectItf_ *real_object;
static struct SLObjectItf_ our_object;
static const struct SLEngineItf_ *real_engine;
static struct SLEngineItf_ our_engine;

static int is_interface(const SLInterfaceID a, const SLInterfaceID b) {
    return a == b || (a && b && memcmp(a, b, sizeof(*a)) == 0);
}

static void on_position(SLPlayItf play, void *context, SLuint32 event) {
    (void)play;
    (void)context;
    (void)event;
}

static void ask_for_position_updates(SLPlayItf play) {
    if ((*play)->RegisterCallback(play, on_position, NULL) != SL_RESULT_SUCCESS) return;
    if ((*play)->SetPositionUpdatePeriod(play, UPDATE_EVERY_MS) != SL_RESULT_SUCCESS) return;
    (*play)->SetCallbackEventsMask(play, SL_PLAYEVENT_HEADATNEWPOS);
}

/* An interface is a pointer to its table of functions: give it our copy of that table. */
static void watch_object(SLObjectItf object);

static SLresult create_audio_player(SLEngineItf self, SLObjectItf *player, SLDataSource *source, SLDataSink *sink,
                                    SLuint32 count, const SLInterfaceID *ids, const SLboolean *required) {
    SLresult result = real_engine->CreateAudioPlayer(self, player, source, sink, count, ids, required);
    if (result == SL_RESULT_SUCCESS && player && *player) watch_object(*player);
    return result;
}

static SLresult get_interface(SLObjectItf self, const SLInterfaceID id, void *out) {
    SLresult result = real_object->GetInterface(self, id, out);
    if (result != SL_RESULT_SUCCESS || !out) return result;
    if (is_interface(id, SL_IID_PLAY)) {
        ask_for_position_updates(*(SLPlayItf *)out);
    } else if (is_interface(id, SL_IID_ENGINE)) {
        const struct SLEngineItf_ **table = *(const struct SLEngineItf_ ***)out;
        if (*table != &our_engine) {
            real_engine = *table;
            our_engine = *real_engine;
            our_engine.CreateAudioPlayer = create_audio_player;
            *table = &our_engine;
        }
    }
    return result;
}

static void watch_object(SLObjectItf object) {
    const struct SLObjectItf_ **table = (const struct SLObjectItf_ **)object;
    if (*table == &our_object) return;
    real_object = *table;
    our_object = *real_object;
    our_object.GetInterface = get_interface;
    *table = &our_object;
}

__attribute__((visibility("default"))) SLresult SLAPIENTRY slCreateEngine(
    SLObjectItf *engine, SLuint32 option_count, const SLEngineOption *options, SLuint32 count, const SLInterfaceID *ids,
    const SLboolean *required) {
    static create_engine_fn real_create;
    if (!real_create) {
        void *library = dlopen("libOpenSLES.so", RTLD_NOW);
        if (library) real_create = (create_engine_fn)dlsym(library, "slCreateEngine");
        if (!real_create) return SL_RESULT_FEATURE_UNSUPPORTED;
    }
    SLresult result = real_create(engine, option_count, options, count, ids, required);
    if (result == SL_RESULT_SUCCESS && engine && *engine) watch_object(*engine);
    return result;
}
