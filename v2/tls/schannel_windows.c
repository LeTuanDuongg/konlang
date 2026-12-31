#define SECURITY_WIN32
#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <security.h>
#include <schannel.h>
#include <wincrypt.h>
#include <limits.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

enum { wire_capacity = 65536, hostname_capacity = 254 };

typedef struct {
    SOCKET socket;
    CredHandle credential;
    CtxtHandle context;
    SecPkgContext_StreamSizes sizes;
    uint8_t wire[wire_capacity];
    uint8_t outgoing[wire_capacity];
    size_t used;
    size_t extra;
    size_t plain_at;
    size_t plain_size;
    int32_t failure;
    int closed;
    int server;
    int sent_close;
} Client;

typedef struct { void *handle; int32_t status; } TlsOpen;
typedef struct { uint64_t bytes; int32_t status; } TlsIO;

typedef struct {
    SOCKET socket;
    HCERTSTORE store;
    PCCERT_CONTEXT certificate;
} Listener;

static int32_t ready(SOCKET socket, int writing, ULONGLONG deadline) {
    ULONGLONG now = GetTickCount64();
    if (now >= deadline)
        return WSAETIMEDOUT;
    DWORD remaining = (DWORD)(deadline - now);
    struct timeval wait = {remaining / 1000, (remaining % 1000) * 1000};
    fd_set set;
    FD_ZERO(&set);
    FD_SET(socket, &set);
    fd_set errors = set;
    int result = select(0, writing ? NULL : &set, writing ? &set : NULL, &errors, &wait);
    if (result > 0)
        return 0;
    return result == 0 ? WSAETIMEDOUT : WSAGetLastError();
}

static int32_t send_all(Client *client, const void *buffer, size_t size, ULONGLONG deadline) {
    const char *data = buffer;
    while (size != 0) {
        int32_t status = ready(client->socket, 1, deadline);
        if (status != 0)
            return status;
        int sent = send(client->socket, data, size > INT_MAX ? INT_MAX : (int)size, 0);
        if (sent > 0) {
            data += sent;
            size -= (size_t)sent;
        } else if (sent == 0) {
            return WSAECONNRESET;
        } else {
            status = WSAGetLastError();
            if (status != WSAEWOULDBLOCK)
                return status;
        }
    }
    return 0;
}

static int32_t recv_wire(Client *client, ULONGLONG deadline) {
    if (client->used == wire_capacity)
        return SEC_E_INVALID_TOKEN;
    for (;;) {
        int32_t status = ready(client->socket, 0, deadline);
        if (status != 0)
            return status;
        int received = recv(client->socket, (char *)client->wire + client->used,
                            (int)(wire_capacity - client->used), 0);
        if (received > 0) {
            client->used += (size_t)received;
            return 0;
        }
        if (received == 0)
            return WSAECONNRESET;
        status = WSAGetLastError();
        if (status != WSAEWOULDBLOCK)
            return status;
    }
}

static void keep_extra(Client *client, size_t extra) {
    memmove(client->wire, client->wire + client->used - extra, extra);
    client->used = extra;
    client->extra = 0;
}

static int32_t validate_peer(Client *client, WCHAR *name, const uint8_t *root, uint64_t root_size) {
    PCCERT_CONTEXT certificate = NULL;
    SECURITY_STATUS status = QueryContextAttributesW(&client->context, SECPKG_ATTR_REMOTE_CERT_CONTEXT, &certificate);
    if (status != SEC_E_OK)
        return status;

    HCERTSTORE store = NULL;
    HCERTCHAINENGINE engine = NULL;
    PCCERT_CHAIN_CONTEXT chain = NULL;
    if (root_size != 0) {
        store = CertOpenStore(CERT_STORE_PROV_MEMORY, 0, 0, 0, NULL);
        if (store == NULL ||
            !CertAddEncodedCertificateToStore(store, X509_ASN_ENCODING, root, (DWORD)root_size,
                                              CERT_STORE_ADD_NEW, NULL)) {
            status = (SECURITY_STATUS)GetLastError();
            goto cleanup;
        }
        CERT_CHAIN_ENGINE_CONFIG config = {0};
        config.cbSize = sizeof config;
        config.hExclusiveRoot = store;
        if (!CertCreateCertificateChainEngine(&config, &engine)) {
            status = (SECURITY_STATUS)GetLastError();
            goto cleanup;
        }
    }

    CERT_CHAIN_PARA parameters = {0};
    parameters.cbSize = sizeof parameters;
    LPSTR server_eku = szOID_PKIX_KP_SERVER_AUTH;
    parameters.RequestedUsage.dwType = USAGE_MATCH_TYPE_AND;
    parameters.RequestedUsage.Usage.cUsageIdentifier = 1;
    parameters.RequestedUsage.Usage.rgpszUsageIdentifier = &server_eku;
    if (!CertGetCertificateChain(engine, certificate, NULL, certificate->hCertStore, &parameters,
                                 CERT_CHAIN_CACHE_ONLY_URL_RETRIEVAL | CERT_CHAIN_DISABLE_AUTH_ROOT_AUTO_UPDATE,
                                 NULL, &chain)) {
        status = (SECURITY_STATUS)GetLastError();
        goto cleanup;
    }

    SSL_EXTRA_CERT_CHAIN_POLICY_PARA tls = {0};
    tls.cbSize = sizeof tls;
    tls.dwAuthType = AUTHTYPE_SERVER;
    tls.pwszServerName = name;
    CERT_CHAIN_POLICY_PARA policy = {sizeof policy, 0, &tls};
    CERT_CHAIN_POLICY_STATUS result = {sizeof result, 0, 0, 0, NULL};
    status = CertVerifyCertificateChainPolicy(CERT_CHAIN_POLICY_SSL, chain, &policy, &result)
        ? (SECURITY_STATUS)result.dwError : (SECURITY_STATUS)GetLastError();

cleanup:
    if (chain != NULL)
        CertFreeCertificateChain(chain);
    if (engine != NULL)
        CertFreeCertificateChainEngine(engine);
    if (store != NULL)
        CertCloseStore(store, 0);
    CertFreeCertificateContext(certificate);
    return status;
}

static int32_t handshake(Client *client, WCHAR *name, ULONGLONG deadline, int server) {
    const ULONG client_flags = ISC_REQ_ALLOCATE_MEMORY | ISC_REQ_CONFIDENTIALITY | ISC_REQ_STREAM |
                               ISC_REQ_REPLAY_DETECT | ISC_REQ_SEQUENCE_DETECT | ISC_REQ_MANUAL_CRED_VALIDATION;
    const ULONG server_flags = ASC_REQ_ALLOCATE_MEMORY | ASC_REQ_CONFIDENTIALITY | ASC_REQ_STREAM |
                               ASC_REQ_REPLAY_DETECT | ASC_REQ_SEQUENCE_DETECT;
    int first = 1;
    for (;;) {
        if (GetTickCount64() >= deadline)
            return WSAETIMEDOUT;
        SecBuffer input[] = {{(ULONG)client->used, SECBUFFER_TOKEN, client->wire}, {0, SECBUFFER_EMPTY, NULL}};
        SecBufferDesc incoming = {SECBUFFER_VERSION, 2, input};
        SecBuffer output = {0, SECBUFFER_TOKEN, NULL};
        SecBufferDesc outgoing = {SECBUFFER_VERSION, 1, &output};
        ULONG attributes = 0;
        if (first && server && client->used == 0) {
            int32_t received = recv_wire(client, deadline);
            if (received != 0)
                return received;
            input[0].cbBuffer = (ULONG)client->used;
        }
        SECURITY_STATUS status = server
            ? AcceptSecurityContext(&client->credential, first ? NULL : &client->context, &incoming,
                                    server_flags, SECURITY_NATIVE_DREP, &client->context, &outgoing,
                                    &attributes, NULL)
            : InitializeSecurityContextW(&client->credential, first ? NULL : &client->context, name,
                                         client_flags, 0, SECURITY_NATIVE_DREP, first ? NULL : &incoming,
                                         0, &client->context, &outgoing, &attributes, NULL);
        first = !SecIsValidHandle(&client->context);
        int32_t sent = 0;
        if (output.pvBuffer != NULL) {
            if (status == SEC_I_CONTINUE_NEEDED || status == SEC_E_OK)
                sent = send_all(client, output.pvBuffer, output.cbBuffer, deadline);
            FreeContextBuffer(output.pvBuffer);
        }
        if (sent != 0)
            return sent;
        if (status == SEC_E_OK || status == SEC_I_CONTINUE_NEEDED)
            keep_extra(client, input[1].BufferType == SECBUFFER_EXTRA ? input[1].cbBuffer : 0);
        if (status == SEC_E_OK)
            return (attributes & (server ? ASC_RET_CONFIDENTIALITY : ISC_RET_CONFIDENTIALITY)) != 0
                ? 0 : SEC_E_QOP_NOT_SUPPORTED;
        if (status != SEC_E_INCOMPLETE_MESSAGE && status != SEC_I_CONTINUE_NEEDED)
            return status;
        if (client->used == 0 || status == SEC_E_INCOMPLETE_MESSAGE) {
            status = recv_wire(client, deadline);
            if (status != 0)
                return status;
        }
    }
}

static Client *new_stream(SOCKET socket) {
    Client *client = calloc(1, sizeof *client);
    if (client != NULL) {
        SecInvalidateHandle(&client->context);
        SecInvalidateHandle(&client->credential);
        client->socket = socket;
    }
    return client;
}

static int32_t stream_sizes(Client *client) {
    int32_t status = QueryContextAttributesW(&client->context, SECPKG_ATTR_STREAM_SIZES, &client->sizes);
    if (status == 0 && (client->sizes.cbMaximumMessage == 0 ||
                        (uint64_t)client->sizes.cbHeader + client->sizes.cbMaximumMessage +
                        client->sizes.cbTrailer > sizeof client->outgoing))
        return SEC_E_BUFFER_TOO_SMALL;
    return status;
}

void kon_tls_close(void *handle) {
    Client *client = handle;
    if (client == NULL)
        return;
    if (SecIsValidHandle(&client->context))
        DeleteSecurityContext(&client->context);
    if (SecIsValidHandle(&client->credential))
        FreeCredentialsHandle(&client->credential);
    if (client->socket != INVALID_SOCKET)
        closesocket(client->socket);
    SecureZeroMemory(client, sizeof *client);
    free(client);
    WSACleanup();
}

TlsOpen kon_tls_connect(uint32_t ipv4, uint32_t port, const char *host, uint64_t host_size,
                       const uint8_t *root, uint64_t root_size, uint32_t timeout) {
    if (port == 0 || port > 65535 || host_size == 0 || host_size >= hostname_capacity ||
        root_size > UINT32_MAX || timeout == 0 || memchr(host, 0, (size_t)host_size) != NULL)
        return (TlsOpen){NULL, WSAEINVAL};
    WCHAR name[hostname_capacity];
    int chars = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, host, (int)host_size, name, hostname_capacity - 1);
    if (chars == 0)
        return (TlsOpen){NULL, (int32_t)GetLastError()};
    name[chars] = L'\0';

    WSADATA winsock;
    int32_t status = WSAStartup(MAKEWORD(2, 2), &winsock);
    if (status != 0)
        return (TlsOpen){NULL, status};
    Client *client = new_stream(INVALID_SOCKET);
    if (client == NULL) {
        WSACleanup();
        return (TlsOpen){NULL, WSA_NOT_ENOUGH_MEMORY};
    }
    client->socket = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (client->socket == INVALID_SOCKET)
        goto socket_error;
    u_long nonblocking = 1;
    if (ioctlsocket(client->socket, FIONBIO, &nonblocking) != 0)
        goto socket_error;
    struct sockaddr_in address = {0};
    address.sin_family = AF_INET;
    address.sin_addr.s_addr = htonl(ipv4);
    address.sin_port = htons((u_short)port);
    ULONGLONG deadline = GetTickCount64() + timeout;
    if (connect(client->socket, (const struct sockaddr *)&address, sizeof address) != 0) {
        status = WSAGetLastError();
        if (status != WSAEWOULDBLOCK)
            goto failure;
        status = ready(client->socket, 1, deadline);
        if (status != 0)
            goto failure;
        int length = sizeof status;
        if (getsockopt(client->socket, SOL_SOCKET, SO_ERROR, (char *)&status, &length) != 0)
            goto socket_error;
        if (status != 0)
            goto failure;
    }

    SCHANNEL_CRED settings = {0};
    settings.dwVersion = SCHANNEL_CRED_VERSION;
    settings.grbitEnabledProtocols = SP_PROT_TLS1_2_CLIENT;
    settings.dwFlags = SCH_CRED_MANUAL_CRED_VALIDATION | SCH_CRED_NO_DEFAULT_CREDS | SCH_USE_STRONG_CRYPTO;
    status = AcquireCredentialsHandleW(NULL, (WCHAR *)UNISP_NAME_W, SECPKG_CRED_OUTBOUND,
                                       NULL, &settings, NULL, NULL, &client->credential, NULL);
    if (status == 0)
        status = handshake(client, name, deadline, 0);
    if (status == 0)
        status = validate_peer(client, name, root, root_size);
    if (status == 0 && GetTickCount64() >= deadline)
        status = WSAETIMEDOUT;
    if (status == 0)
        status = stream_sizes(client);
    if (status == 0)
        return (TlsOpen){client, 0};
    goto failure;

socket_error:
    status = WSAGetLastError();
failure:
    kon_tls_close(client);
    return (TlsOpen){NULL, status};
}

void kon_tls_stop(void *handle) {
    Listener *listener = handle;
    if (listener == NULL)
        return;
    if (listener->certificate != NULL)
        CertFreeCertificateContext(listener->certificate);
    if (listener->store != NULL)
        CertCloseStore(listener->store, 0);
    if (listener->socket != INVALID_SOCKET)
        closesocket(listener->socket);
    free(listener);
    WSACleanup();
}

TlsOpen kon_tls_listen(uint32_t ipv4, uint32_t port, const uint8_t *thumbprint, uint64_t size) {
    if (port > 65535 || size != 32)
        return (TlsOpen){NULL, WSAEINVAL};
    HCERTSTORE store = CertOpenStore(CERT_STORE_PROV_SYSTEM_W, 0, 0,
                                     CERT_SYSTEM_STORE_CURRENT_USER | CERT_STORE_READONLY_FLAG |
                                     CERT_STORE_OPEN_EXISTING_FLAG, L"MY");
    if (store == NULL)
        return (TlsOpen){NULL, (int32_t)GetLastError()};

    PCCERT_CONTEXT certificate = NULL;
    while ((certificate = CertEnumCertificatesInStore(store, certificate)) != NULL) {
        uint8_t hash[32];
        DWORD bytes = sizeof hash;
        if (CertGetCertificateContextProperty(certificate, CERT_SHA256_HASH_PROP_ID, hash, &bytes) &&
            bytes == sizeof hash && memcmp(hash, thumbprint, sizeof hash) == 0)
            break;
    }
    if (certificate == NULL) {
        CertCloseStore(store, 0);
        return (TlsOpen){NULL, SEC_E_NO_CREDENTIALS};
    }

    WSADATA winsock;
    int32_t status = WSAStartup(MAKEWORD(2, 2), &winsock);
    if (status != 0) {
        CertFreeCertificateContext(certificate);
        CertCloseStore(store, 0);
        return (TlsOpen){NULL, status};
    }
    Listener *listener = malloc(sizeof *listener);
    if (listener == NULL) {
        WSACleanup();
        CertFreeCertificateContext(certificate);
        CertCloseStore(store, 0);
        return (TlsOpen){NULL, WSA_NOT_ENOUGH_MEMORY};
    }
    listener->store = store;
    listener->certificate = certificate;
    listener->socket = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);

    u_long nonblocking = 1;
    struct sockaddr_in endpoint = {0};
    endpoint.sin_family = AF_INET;
    endpoint.sin_addr.s_addr = htonl(ipv4);
    endpoint.sin_port = htons((u_short)port);
    if (listener->socket == INVALID_SOCKET ||
        ioctlsocket(listener->socket, FIONBIO, &nonblocking) != 0 ||
        bind(listener->socket, (const struct sockaddr *)&endpoint, sizeof endpoint) != 0 ||
        listen(listener->socket, SOMAXCONN) != 0) {
        status = WSAGetLastError();
        kon_tls_stop(listener);
        return (TlsOpen){NULL, status};
    }
    return (TlsOpen){listener, 0};
}

TlsIO kon_tls_port(void *handle) {
    Listener *listener = handle;
    if (listener == NULL)
        return (TlsIO){0, WSAEINVAL};
    struct sockaddr_in endpoint;
    int length = sizeof endpoint;
    if (getsockname(listener->socket, (struct sockaddr *)&endpoint, &length) != 0)
        return (TlsIO){0, WSAGetLastError()};
    return (TlsIO){ntohs(endpoint.sin_port), 0};
}

TlsOpen kon_tls_accept(void *handle, uint32_t timeout) {
    Listener *listener = handle;
    if (listener == NULL || timeout == 0)
        return (TlsOpen){NULL, WSAEINVAL};
    ULONGLONG deadline = GetTickCount64() + timeout;
    SOCKET socket;
    for (;;) {
        int32_t status = ready(listener->socket, 0, deadline);
        if (status != 0)
            return (TlsOpen){NULL, status};
        socket = accept(listener->socket, NULL, NULL);
        if (socket != INVALID_SOCKET)
            break;
        status = WSAGetLastError();
        if (status != WSAEWOULDBLOCK)
            return (TlsOpen){NULL, status};
    }

    WSADATA winsock;
    int32_t status = WSAStartup(MAKEWORD(2, 2), &winsock);
    if (status != 0) {
        closesocket(socket);
        return (TlsOpen){NULL, status};
    }
    Client *client = new_stream(socket);
    if (client == NULL) {
        closesocket(socket);
        WSACleanup();
        return (TlsOpen){NULL, WSA_NOT_ENOUGH_MEMORY};
    }
    client->server = 1;

    SCHANNEL_CRED settings = {0};
    settings.dwVersion = SCHANNEL_CRED_VERSION;
    settings.grbitEnabledProtocols = SP_PROT_TLS1_2_SERVER;
    settings.dwFlags = SCH_USE_STRONG_CRYPTO;
    settings.cCreds = 1;
    settings.paCred = &listener->certificate;
    status = AcquireCredentialsHandleW(NULL, (WCHAR *)UNISP_NAME_W, SECPKG_CRED_INBOUND,
                                       NULL, &settings, NULL, NULL, &client->credential, NULL);
    if (status == 0)
        status = handshake(client, NULL, deadline, 1);
    if (status == 0)
        status = stream_sizes(client);
    if (status == 0)
        return (TlsOpen){client, 0};
    kon_tls_close(client);
    return (TlsOpen){NULL, status};
}

TlsIO kon_tls_read(void *handle, uint8_t *output, uint64_t capacity, uint32_t timeout) {
    Client *client = handle;
    if (client == NULL || timeout == 0)
        return (TlsIO){0, WSAEINVAL};
    if (client->failure != 0 || capacity == 0 || client->closed)
        return (TlsIO){0, client->failure};
    ULONGLONG deadline = GetTickCount64() + timeout;
    while (client->plain_size == 0) {
        int32_t status;
        if (client->used == 0) {
            status = recv_wire(client, deadline);
        } else {
            SecBuffer buffers[] = {{(ULONG)client->used, SECBUFFER_DATA, client->wire},
                                   {0, SECBUFFER_EMPTY, NULL}, {0, SECBUFFER_EMPTY, NULL},
                                   {0, SECBUFFER_EMPTY, NULL}};
            SecBufferDesc message = {SECBUFFER_VERSION, 4, buffers};
            status = DecryptMessage(&client->context, &message, 0, NULL);
            if (status == SEC_E_OK) {
                for (size_t index = 0; index < 4; ++index) {
                    if (buffers[index].BufferType == SECBUFFER_DATA && buffers[index].cbBuffer != 0) {
                        client->plain_at = (uint8_t *)buffers[index].pvBuffer - client->wire;
                        client->plain_size = buffers[index].cbBuffer;
                    }
                    if (buffers[index].BufferType == SECBUFFER_EXTRA)
                        client->extra = buffers[index].cbBuffer;
                }
                if (client->plain_size == 0)
                    keep_extra(client, client->extra);
            } else if (status == SEC_E_INCOMPLETE_MESSAGE) {
                status = recv_wire(client, deadline);
            } else if (status == SEC_I_CONTEXT_EXPIRED) {
                client->closed = 1;
                return (TlsIO){0, 0};
            }
        }
        if (status != 0) {
            /* A read that runs out of time keeps what came of a record and leaves the connection usable. */
            if (status != WSAETIMEDOUT)
                client->failure = status;
            return (TlsIO){0, status};
        }
    }
    size_t count = capacity < client->plain_size ? (size_t)capacity : client->plain_size;
    memcpy(output, client->wire + client->plain_at, count);
    client->plain_at += count;
    client->plain_size -= count;
    if (client->plain_size == 0)
        keep_extra(client, client->extra);
    return (TlsIO){count, 0};
}

TlsIO kon_tls_write(void *handle, const uint8_t *input, uint64_t size, uint32_t timeout) {
    Client *client = handle;
    if (client == NULL || client->closed || client->sent_close || timeout == 0)
        return (TlsIO){0, WSAEINVAL};
    if (client->failure != 0)
        return (TlsIO){0, client->failure};
    if (size == 0)
        return (TlsIO){0, 0};
    ULONG count = size < client->sizes.cbMaximumMessage ? (ULONG)size : client->sizes.cbMaximumMessage;
    uint8_t *buffer = client->outgoing;
    ULONG header = client->sizes.cbHeader;
    memcpy(buffer + header, input, count);
    SecBuffer buffers[] = {{header, SECBUFFER_STREAM_HEADER, buffer},
                           {count, SECBUFFER_DATA, buffer + header},
                           {client->sizes.cbTrailer, SECBUFFER_STREAM_TRAILER, buffer + header + count},
                           {0, SECBUFFER_EMPTY, NULL}};
    SecBufferDesc message = {SECBUFFER_VERSION, 4, buffers};
    int32_t status = EncryptMessage(&client->context, 0, &message, 0);
    if (status == 0) {
        size_t length = (size_t)buffers[0].cbBuffer + buffers[1].cbBuffer + buffers[2].cbBuffer;
        status = send_all(client, buffer, length, GetTickCount64() + timeout);
    }
    if (status != 0)
        client->failure = status;
    return (TlsIO){status == 0 ? count : 0, status};
}

int32_t kon_tls_shutdown(void *handle, uint32_t timeout) {
    Client *client = handle;
    if (client == NULL || timeout == 0)
        return WSAEINVAL;
    if (client->failure != 0 || client->sent_close)
        return client->failure;

    DWORD control = SCHANNEL_SHUTDOWN;
    SecBuffer token = {sizeof control, SECBUFFER_TOKEN, &control};
    SecBufferDesc request = {SECBUFFER_VERSION, 1, &token};
    SECURITY_STATUS status = ApplyControlToken(&client->context, &request);
    if (status == 0) {
        SecBuffer output = {0, SECBUFFER_TOKEN, NULL};
        SecBufferDesc outgoing = {SECBUFFER_VERSION, 1, &output};
        ULONG attributes = 0;
        status = client->server
            ? AcceptSecurityContext(&client->credential, &client->context, NULL,
                                    ASC_REQ_ALLOCATE_MEMORY | ASC_REQ_STREAM, SECURITY_NATIVE_DREP,
                                    &client->context, &outgoing, &attributes, NULL)
            : InitializeSecurityContextW(&client->credential, &client->context, NULL,
                                         ISC_REQ_ALLOCATE_MEMORY | ISC_REQ_STREAM, 0, SECURITY_NATIVE_DREP,
                                         NULL, 0, &client->context, &outgoing, &attributes, NULL);
        if (status == SEC_E_OK || status == SEC_I_CONTEXT_EXPIRED)
            status = send_all(client, output.pvBuffer, output.cbBuffer, GetTickCount64() + timeout);
        if (output.pvBuffer != NULL)
            FreeContextBuffer(output.pvBuffer);
    }
    if (status == 0)
        client->sent_close = 1;
    else
        client->failure = status;
    return status;
}
