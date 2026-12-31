#include <windows.h>
#include <bcrypt.h>
#include <stdint.h>
#include <string.h>

static int32_t digest(LPCWSTR name, ULONG digest_size, const uint8_t *key, uint64_t key_size,
                      const uint8_t *input, uint64_t input_size, uint8_t *output,
                      uint64_t output_size, ULONG flags) {
    uint8_t result[32];
    if (digest_size > sizeof result || output_size != digest_size ||
        key_size > UINT32_MAX || input_size > UINT32_MAX)
        return -1;

    BCRYPT_ALG_HANDLE algorithm;
    NTSTATUS status = BCryptOpenAlgorithmProvider(&algorithm, name, NULL, flags);
    if (status != 0)
        return status;

    BCRYPT_HASH_HANDLE hash;
    status = BCryptCreateHash(algorithm, &hash, NULL, 0, (PUCHAR)key, (ULONG)key_size, 0);
    if (status == 0) {
        if (input_size != 0)
            status = BCryptHashData(hash, (PUCHAR)input, (ULONG)input_size, 0);
        if (status == 0)
            status = BCryptFinishHash(hash, result, digest_size, 0);

        NTSTATUS destroyed = BCryptDestroyHash(hash);
        if (status == 0)
            status = destroyed;
    }
    NTSTATUS closed = BCryptCloseAlgorithmProvider(algorithm, 0);
    if (status == 0)
        status = closed;
    if (status == 0)
        memcpy(output, result, digest_size);
    SecureZeroMemory(result, sizeof result);
    return status;
}

int32_t kon_crypto_sha256(const uint8_t *input, uint64_t input_size,
                          uint8_t *output, uint64_t output_size) {
    return digest(BCRYPT_SHA256_ALGORITHM, 32, NULL, 0, input, input_size, output, output_size, 0);
}

int32_t kon_crypto_hmac_sha256(const uint8_t *key, uint64_t key_size,
                               const uint8_t *input, uint64_t input_size,
                               uint8_t *output, uint64_t output_size) {
    return digest(BCRYPT_SHA256_ALGORITHM, 32, key, key_size, input, input_size,
                  output, output_size, BCRYPT_ALG_HANDLE_HMAC_FLAG);
}

/* RFC 6455 signs a fixed 24-byte ASCII nonce followed by a 36-byte protocol GUID. */
int32_t kon_ws_accept_sha1(const uint8_t *input, uint64_t input_size,
                           uint8_t *output, uint64_t output_size) {
    if (input_size != 60)
        return -1;
    return digest(BCRYPT_SHA1_ALGORITHM, 20, NULL, 0, input, input_size, output, output_size, 0);
}
