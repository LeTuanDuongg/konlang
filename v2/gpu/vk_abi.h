#ifndef KON_VK_ABI_H
#define KON_VK_ABI_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* Canonical Vulkan 1.3 C ABI subset verified by bindgen_c.kon + Clang _Static_assert. The functions of the old
   C bridge are gone: v2/gpu/vulkan.kon calls the Vulkan loader from Kon. */

typedef struct {
    uint32_t sType;
    const void *pNext;
    const char *pApplicationName;
    uint32_t applicationVersion;
    const char *pEngineName;
    uint32_t engineVersion;
    uint32_t apiVersion;
} KonVkApplicationInfo;

typedef struct {
    uint32_t sType;
    const void *pNext;
    uint32_t flags;
    const void *pApplicationInfo;
    uint32_t enabledLayerCount;
    const void *ppEnabledLayerNames;
    uint32_t enabledExtensionCount;
    const void *ppEnabledExtensionNames;
} KonVkInstanceCreateInfo;

typedef struct {
    uint32_t queueFlags;
    uint32_t queueCount;
    uint32_t timestampValidBits;
    uint32_t minImageTransferGranularityW;
    uint32_t minImageTransferGranularityH;
    uint32_t minImageTransferGranularityD;
} KonVkQueueFamilyProperties;

typedef struct {
    uint32_t sType;
    const void *pNext;
    uint32_t flags;
    uint64_t codeSize;
    const uint32_t *pCode;
} KonVkShaderModuleCreateInfo;

typedef struct {
    uint32_t sType;
    const void *pNext;
    uint32_t flags;
    uint32_t queueFamilyIndex;
    uint32_t queueCount;
    const float *pQueuePriorities;
} KonVkDeviceQueueCreateInfo;

enum {
    KON_VK_SUCCESS = 0,
    KON_VK_STRUCTURE_TYPE_APPLICATION_INFO = 0,
    KON_VK_STRUCTURE_TYPE_INSTANCE_CREATE_INFO = 1,
    KON_VK_STRUCTURE_TYPE_DEVICE_QUEUE_CREATE_INFO = 2,
    KON_VK_STRUCTURE_TYPE_DEVICE_CREATE_INFO = 3,
    KON_VK_STRUCTURE_TYPE_SHADER_MODULE_CREATE_INFO = 16,
    KON_VK_STRUCTURE_TYPE_COMPUTE_PIPELINE_CREATE_INFO = 29,
    KON_VK_STRUCTURE_TYPE_PIPELINE_LAYOUT_CREATE_INFO = 30,
    KON_VK_STRUCTURE_TYPE_DESCRIPTOR_SET_LAYOUT_CREATE_INFO = 32,
    KON_VK_QUEUE_GRAPHICS_BIT = 1,
    KON_VK_QUEUE_COMPUTE_BIT = 2
};


#ifdef __cplusplus
}
#endif

#endif
