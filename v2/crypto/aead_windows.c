#include <windows.h>
#include <bcrypt.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

enum { key_bytes = 32, nonce_bytes = 12, tag_bytes = 16 };
enum { invalid_length = -1, out_of_memory = -2, invalid_result_size = -3 };

static int32_t gcm(const uint8_t *key, uint64_t key_size, const uint8_t *nonce, uint64_t nonce_size,
                   const uint8_t *aad, uint64_t aad_size, const uint8_t *input, uint64_t input_size,
                   uint8_t *output, uint64_t output_size, bool encrypt) {
    if (key_size != key_bytes || nonce_size != nonce_bytes || aad_size > UINT32_MAX ||
        input_size > UINT32_MAX || output_size > UINT32_MAX)
        return invalid_length;
    if (encrypt ? output_size != input_size + tag_bytes : input_size != output_size + tag_bytes)
        return invalid_length;

    BCRYPT_ALG_HANDLE algorithm;
    NTSTATUS status = BCryptOpenAlgorithmProvider(&algorithm, BCRYPT_AES_ALGORITHM, NULL, 0);
    if (status != 0)
        return status;

    BCRYPT_KEY_HANDLE handle = NULL;
    uint8_t *staging = NULL;
    uint8_t tag[tag_bytes];
    ULONG length = (ULONG)(encrypt ? input_size : output_size);
    // A non-null buffer requests the actual operation even when the message is empty.
    size_t capacity = length == 0 ? 1 : length;
    status = BCryptSetProperty(algorithm, BCRYPT_CHAINING_MODE, (PUCHAR)BCRYPT_CHAIN_MODE_GCM,
                               sizeof BCRYPT_CHAIN_MODE_GCM, 0);
    if (status != 0)
        goto cleanup;

    status = BCryptGenerateSymmetricKey(algorithm, &handle, NULL, 0, (PUCHAR)key, key_bytes, 0);
    if (status != 0)
        goto cleanup;

    staging = malloc(capacity);
    if (staging == NULL) {
        status = out_of_memory;
        goto cleanup;
    }

    BCRYPT_AUTHENTICATED_CIPHER_MODE_INFO info;
    BCRYPT_INIT_AUTH_MODE_INFO(info);
    info.pbNonce = (PUCHAR)nonce;
    info.cbNonce = nonce_bytes;
    info.pbAuthData = (PUCHAR)aad;
    info.cbAuthData = (ULONG)aad_size;
    info.pbTag = tag;
    info.cbTag = tag_bytes;

    ULONG written = 0;
    if (encrypt) {
        status = BCryptEncrypt(handle, (PUCHAR)input, length, &info, NULL, 0, staging, length, &written, 0);
    } else {
        memcpy(tag, input + length, tag_bytes);
        status = BCryptDecrypt(handle, (PUCHAR)input, length, &info, NULL, 0, staging, length, &written, 0);
    }
    if (status == 0 && written != length)
        status = invalid_result_size;

cleanup:
    if (handle != NULL) {
        NTSTATUS destroyed = BCryptDestroyKey(handle);
        if (status == 0)
            status = destroyed;
    }
    NTSTATUS closed = BCryptCloseAlgorithmProvider(algorithm, 0);
    if (status == 0)
        status = closed;
    if (status == 0) {
        if (length != 0)
            memcpy(output, staging, length);
        if (encrypt)
            memcpy(output + length, tag, tag_bytes);
    }
    if (staging != NULL) {
        SecureZeroMemory(staging, capacity);
        free(staging);
    }
    return status;
}

int32_t kon_crypto_aes_gcm_seal(const uint8_t *key, uint64_t key_size,
                               const uint8_t *nonce, uint64_t nonce_size,
                               const uint8_t *aad, uint64_t aad_size,
                               const uint8_t *input, uint64_t input_size,
                               uint8_t *output, uint64_t output_size) {
    return gcm(key, key_size, nonce, nonce_size, aad, aad_size, input, input_size, output, output_size, true);
}

int32_t kon_crypto_aes_gcm_open(const uint8_t *key, uint64_t key_size,
                               const uint8_t *nonce, uint64_t nonce_size,
                               const uint8_t *aad, uint64_t aad_size,
                               const uint8_t *input, uint64_t input_size,
                               uint8_t *output, uint64_t output_size) {
    return gcm(key, key_size, nonce, nonce_size, aad, aad_size, input, input_size, output, output_size, false);
}
