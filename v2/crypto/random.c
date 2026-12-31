#include <stdint.h>

#ifdef _WIN32
#include <windows.h>
#include <bcrypt.h>

int32_t kon_crypto_random(uint8_t *output, uint64_t size) {
    if (size == 0)
        return 0;
    if (size > UINT32_MAX)
        return -1;
    return BCryptGenRandom(NULL, output, (ULONG)size, BCRYPT_USE_SYSTEM_PREFERRED_RNG);
}
#elif defined(__linux__)
#include <errno.h>
#include <sys/random.h>

int32_t kon_crypto_random(uint8_t *output, uint64_t size) {
    while (size != 0) {
        // Linux can return fewer bytes than requested and can interrupt a blocking call.
        size_t chunk = size > 262144 ? 262144 : (size_t)size;
        ssize_t received = getrandom(output, chunk, 0);
        if (received < 0) {
            if (errno == EINTR)
                continue;
            return errno;
        }
        if (received == 0)
            return EIO;
        output += received;
        size -= (uint64_t)received;
    }
    return 0;
}
#else
#error "No system random source is defined for this target"
#endif
