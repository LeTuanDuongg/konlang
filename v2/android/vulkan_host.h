/* Optional Android Vulkan present backend for the NativeActivity canvas.
   One in-flight upload. The acquire fence protects both the staging memory
   and the command pool. Present and transfer share the graphics queue. */
#define VK_USE_PLATFORM_ANDROID_KHR
#include <vulkan/vulkan.h>
#include <android/log.h>

static struct {
    VkInstance instance;
    VkPhysicalDevice physical;
    VkSurfaceKHR surface;
    VkDevice device;
    uint32_t family;
    VkQueue queue;
    VkSwapchainKHR chain;
    VkExtent2D extent;
    VkImage *images;
    VkBuffer upload;
    VkDeviceMemory memory;
    void *pixels;
    VkFence ready;
    VkCommandPool pool;
    VkCommandBuffer command;
    int first;
} host;

static void drop_vulkan(void) {
    VkDevice dev = host.device;
    if (dev) {
        vkDeviceWaitIdle(dev);
        if (host.pixels) vkUnmapMemory(dev,host.memory);
        vkDestroyBuffer(dev,host.upload,NULL);
        vkFreeMemory(dev,host.memory,NULL);
        vkDestroyFence(dev,host.ready,NULL);
        vkDestroyCommandPool(dev,host.pool,NULL);
        vkDestroySwapchainKHR(dev,host.chain,NULL);
        vkDestroyDevice(dev,NULL);
    }
    free(host.images);
    if (host.surface) vkDestroySurfaceKHR(host.instance,host.surface,NULL);
    if (host.instance) vkDestroyInstance(host.instance,NULL);
    memset(&host,0,sizeof host);
}

#define KON_VK(call) do { VkResult r_ = (call); if (r_ != VK_SUCCESS) { \
    __android_log_print(ANDROID_LOG_ERROR,"kon","%s failed (%d)",#call,r_); goto fail; } } while(0)

static int open_vulkan(ANativeWindow *window,int width,int height) {
    const char *extensions[] = {VK_KHR_SURFACE_EXTENSION_NAME,VK_KHR_ANDROID_SURFACE_EXTENSION_NAME};
    VkInstanceCreateInfo ic = {.sType=VK_STRUCTURE_TYPE_INSTANCE_CREATE_INFO,
        .enabledExtensionCount=2,.ppEnabledExtensionNames=extensions};
    KON_VK(vkCreateInstance(&ic,NULL,&host.instance));
    VkAndroidSurfaceCreateInfoKHR sc = {.sType=VK_STRUCTURE_TYPE_ANDROID_SURFACE_CREATE_INFO_KHR,.window=window};
    KON_VK(vkCreateAndroidSurfaceKHR(host.instance,&sc,NULL,&host.surface));
    uint32_t count = 0;
    KON_VK(vkEnumeratePhysicalDevices(host.instance,&count,NULL));
    if (!count) goto fail;
    VkPhysicalDevice *devices = calloc(count,sizeof *devices);
    if (!devices) goto fail;
    if (vkEnumeratePhysicalDevices(host.instance,&count,devices) != VK_SUCCESS) { free(devices); goto fail; }
    for (uint32_t i=0;i<count && !host.physical;i++) {
        uint32_t n=0;
        vkGetPhysicalDeviceQueueFamilyProperties(devices[i],&n,NULL);
        VkQueueFamilyProperties *props = calloc(n,sizeof *props);
        if (!props) break;
        vkGetPhysicalDeviceQueueFamilyProperties(devices[i],&n,props);
        for (uint32_t j=0;j<n;j++) {
            VkBool32 available = 0;
            if ((props[j].queueFlags & VK_QUEUE_GRAPHICS_BIT) &&
                vkGetPhysicalDeviceSurfaceSupportKHR(devices[i],j,host.surface,&available)==VK_SUCCESS && available) {
                host.physical=devices[i]; host.family=j; break;
            }
        }
        free(props);
    }
    free(devices);
    if (!host.physical) goto fail;
    float priority=1;
    VkDeviceQueueCreateInfo qc={.sType=VK_STRUCTURE_TYPE_DEVICE_QUEUE_CREATE_INFO,
        .queueFamilyIndex=host.family,.queueCount=1,.pQueuePriorities=&priority};
    const char *swap=VK_KHR_SWAPCHAIN_EXTENSION_NAME;
    VkDeviceCreateInfo dc={.sType=VK_STRUCTURE_TYPE_DEVICE_CREATE_INFO,.queueCreateInfoCount=1,
        .pQueueCreateInfos=&qc,.enabledExtensionCount=1,.ppEnabledExtensionNames=&swap};
    KON_VK(vkCreateDevice(host.physical,&dc,NULL,&host.device));
    vkGetDeviceQueue(host.device,host.family,0,&host.queue);
    VkSurfaceCapabilitiesKHR caps;
    KON_VK(vkGetPhysicalDeviceSurfaceCapabilitiesKHR(host.physical,host.surface,&caps));
    if (!(caps.supportedUsageFlags & VK_IMAGE_USAGE_TRANSFER_DST_BIT)) goto fail;
    VkSurfaceFormatKHR format={0};
    KON_VK(vkGetPhysicalDeviceSurfaceFormatsKHR(host.physical,host.surface,&count,NULL));
    VkSurfaceFormatKHR *formats=calloc(count,sizeof *formats);
    if (!formats) goto fail;
    if (vkGetPhysicalDeviceSurfaceFormatsKHR(host.physical,host.surface,&count,formats)==VK_SUCCESS) {
        for (uint32_t i=0;i<count;i++) if (formats[i].format==VK_FORMAT_R8G8B8A8_UNORM) { format=formats[i]; break; }
    }
    free(formats);
    if (!format.format) goto fail;
    uint32_t n=caps.minImageCount+1;
    if (caps.maxImageCount && n>caps.maxImageCount) n=caps.maxImageCount;
    host.extent=(VkExtent2D){width,height};
    if (host.extent.width<caps.minImageExtent.width || host.extent.height<caps.minImageExtent.height ||
        host.extent.width>caps.maxImageExtent.width || host.extent.height>caps.maxImageExtent.height) goto fail;
    VkSwapchainCreateInfoKHR ci={.sType=VK_STRUCTURE_TYPE_SWAPCHAIN_CREATE_INFO_KHR,
        .surface=host.surface,.minImageCount=n,.imageFormat=format.format,.imageColorSpace=format.colorSpace,
        .imageExtent=host.extent,.imageArrayLayers=1,.imageUsage=VK_IMAGE_USAGE_TRANSFER_DST_BIT,
        .imageSharingMode=VK_SHARING_MODE_EXCLUSIVE,.preTransform=caps.currentTransform,
        .compositeAlpha=caps.supportedCompositeAlpha & (0u-caps.supportedCompositeAlpha),
        .presentMode=VK_PRESENT_MODE_FIFO_KHR,.clipped=VK_TRUE};
    KON_VK(vkCreateSwapchainKHR(host.device,&ci,NULL,&host.chain));
    KON_VK(vkGetSwapchainImagesKHR(host.device,host.chain,&n,NULL));
    host.images=calloc(n,sizeof *host.images);
    if (!host.images) goto fail;
    KON_VK(vkGetSwapchainImagesKHR(host.device,host.chain,&n,host.images));
    VkBufferCreateInfo bc={.sType=VK_STRUCTURE_TYPE_BUFFER_CREATE_INFO,.size=(VkDeviceSize)width*height*4,
        .usage=VK_BUFFER_USAGE_TRANSFER_SRC_BIT,.sharingMode=VK_SHARING_MODE_EXCLUSIVE};
    KON_VK(vkCreateBuffer(host.device,&bc,NULL,&host.upload));
    VkMemoryRequirements req;
    vkGetBufferMemoryRequirements(host.device,host.upload,&req);
    VkPhysicalDeviceMemoryProperties props;
    vkGetPhysicalDeviceMemoryProperties(host.physical,&props);
    uint32_t type=0, bits=VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT|VK_MEMORY_PROPERTY_HOST_COHERENT_BIT;
    for (;type<props.memoryTypeCount;type++) if ((req.memoryTypeBits & (1u<<type)) &&
        (props.memoryTypes[type].propertyFlags & bits)==bits) break;
    if (type==props.memoryTypeCount) goto fail;
    VkMemoryAllocateInfo ma={.sType=VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO,.allocationSize=req.size,.memoryTypeIndex=type};
    KON_VK(vkAllocateMemory(host.device,&ma,NULL,&host.memory));
    KON_VK(vkBindBufferMemory(host.device,host.upload,host.memory,0));
    KON_VK(vkMapMemory(host.device,host.memory,0,bc.size,0,&host.pixels));
    VkCommandPoolCreateInfo cp={.sType=VK_STRUCTURE_TYPE_COMMAND_POOL_CREATE_INFO,.queueFamilyIndex=host.family};
    KON_VK(vkCreateCommandPool(host.device,&cp,NULL,&host.pool));
    VkCommandBufferAllocateInfo ca={.sType=VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO,
        .commandPool=host.pool,.commandBufferCount=1,.level=VK_COMMAND_BUFFER_LEVEL_PRIMARY};
    KON_VK(vkAllocateCommandBuffers(host.device,&ca,&host.command));
    VkFenceCreateInfo fc={.sType=VK_STRUCTURE_TYPE_FENCE_CREATE_INFO};
    KON_VK(vkCreateFence(host.device,&fc,NULL,&host.ready));
    host.first=1;
    return 1;
fail:
    drop_vulkan();
    return 0;
}

static int present_vulkan(void) {
    uint32_t i;
    VkResult acquire=vkAcquireNextImageKHR(host.device,host.chain,1000000000ULL,VK_NULL_HANDLE,host.ready,&i);
    if (acquire==VK_ERROR_OUT_OF_DATE_KHR || acquire==VK_ERROR_SURFACE_LOST_KHR) goto resize;
    if (acquire==VK_TIMEOUT) return 0;
    if (acquire!=VK_SUBOPTIMAL_KHR && acquire!=VK_SUCCESS) goto fail;
    KON_VK(vkWaitForFences(host.device,1,&host.ready,VK_TRUE,UINT64_MAX));
    KON_VK(vkResetFences(host.device,1,&host.ready));
    KON_VK(vkResetCommandPool(host.device,host.pool,0));
    VkCommandBufferBeginInfo begin={.sType=VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO,.flags=VK_COMMAND_BUFFER_USAGE_ONE_TIME_SUBMIT_BIT};
    KON_VK(vkBeginCommandBuffer(host.command,&begin));
    VkImageMemoryBarrier barrier={.sType=VK_STRUCTURE_TYPE_IMAGE_MEMORY_BARRIER,.image=host.images[i],
        .oldLayout=VK_IMAGE_LAYOUT_UNDEFINED,.newLayout=VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL,
        .srcQueueFamilyIndex=VK_QUEUE_FAMILY_IGNORED,.dstQueueFamilyIndex=VK_QUEUE_FAMILY_IGNORED,
        .dstAccessMask=VK_ACCESS_TRANSFER_WRITE_BIT,.subresourceRange={VK_IMAGE_ASPECT_COLOR_BIT,0,1,0,1}};
    vkCmdPipelineBarrier(host.command,VK_PIPELINE_STAGE_TOP_OF_PIPE_BIT,VK_PIPELINE_STAGE_TRANSFER_BIT,0,0,NULL,0,NULL,1,&barrier);
    VkBufferImageCopy copy={.imageSubresource={VK_IMAGE_ASPECT_COLOR_BIT,0,0,1},
        .imageExtent={host.extent.width,host.extent.height,1}};
    vkCmdCopyBufferToImage(host.command,host.upload,host.images[i],VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL,1,&copy);
    barrier.srcAccessMask=VK_ACCESS_TRANSFER_WRITE_BIT;
    barrier.dstAccessMask=0;
    barrier.oldLayout=VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL;
    barrier.newLayout=VK_IMAGE_LAYOUT_PRESENT_SRC_KHR;
    vkCmdPipelineBarrier(host.command,VK_PIPELINE_STAGE_TRANSFER_BIT,VK_PIPELINE_STAGE_BOTTOM_OF_PIPE_BIT,0,0,NULL,0,NULL,1,&barrier);
    KON_VK(vkEndCommandBuffer(host.command));
    VkSubmitInfo submit={.sType=VK_STRUCTURE_TYPE_SUBMIT_INFO,.commandBufferCount=1,.pCommandBuffers=&host.command};
    KON_VK(vkQueueSubmit(host.queue,1,&submit,host.ready));
    KON_VK(vkWaitForFences(host.device,1,&host.ready,VK_TRUE,UINT64_MAX));
    KON_VK(vkResetFences(host.device,1,&host.ready));
    VkPresentInfoKHR present={.sType=VK_STRUCTURE_TYPE_PRESENT_INFO_KHR,.swapchainCount=1,.pSwapchains=&host.chain,.pImageIndices=&i};
    VkResult result=vkQueuePresentKHR(host.queue,&present);
    if (result==VK_ERROR_OUT_OF_DATE_KHR || result==VK_ERROR_SURFACE_LOST_KHR || result==VK_SUBOPTIMAL_KHR) goto resize;
    if (result!=VK_SUCCESS) goto fail;
    if (host.first) __android_log_print(ANDROID_LOG_INFO,"kon","Vulkan presented %ux%u",host.extent.width,host.extent.height);
    host.first=0;
    return 0;
resize:
    drop_vulkan();
    return 0;
fail:
    drop_vulkan();
    return -1;
}
#undef KON_VK
